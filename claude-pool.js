const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const ON_PACE_POINTS = 2;
const MAX_ROWS = 24;
const PLAN_WEIGHTS = { "Pro": 1, "Max 5x": 5, "Max 20x": 10, "Ultra": 10 };

function parseWeights(text) {
  const weights = {};
  for (const entry of (text || "").split(",")) {
    if (!entry.trim()) continue;
    const separator = entry.lastIndexOf("=");
    const name = entry.slice(0, separator).trim();
    const weight = Number(entry.slice(separator + 1));
    if (separator < 1 || !name || !Number.isFinite(weight) || weight <= 0) {
      throw new Error(`Invalid weight "${entry.trim()}", expected account=number`);
    }
    weights[name] = weight;
  }
  return weights;
}

function parseTimestamp(text) {
  if (!text) return null;
  const time = Date.parse(text.replace(/(\.\d{3})\d+/, "$1"));
  if (Number.isNaN(time)) throw new Error(`Unreadable reset time "${text}"`);
  return time;
}

function readAccount(account, weights, now) {
  const { label, plan } = account;
  const name = plan ? `${label} · ${plan}` : label;
  const skip = (reason) => ({ label, name, skipped: reason });

  if (account.disabled) return skip("disabled in cswap");
  if (account.usageStatus !== "ok") return skip(String(account.usageStatus).replace(/_/g, " "));
  if (!account.sevenDay) return skip("no weekly limit");
  if (!Number.isFinite(account.sevenDay.pct)) return skip("usage unknown");

  const weight = weights[label] ?? weights[String(account.number)] ?? PLAN_WEIGHTS[plan];
  if (!weight) return skip("unknown plan, set a weight");

  const resetsAt = parseTimestamp(account.sevenDay.resetsAt);
  const windowIsOpen = resetsAt !== null && resetsAt > now;
  const windowHasEnded = resetsAt !== null && resetsAt <= now;
  const timeLeft = windowIsOpen ? Math.min(resetsAt - now, WEEK_MS) : WEEK_MS;
  return {
    label,
    name,
    weight,
    windowIsOpen,
    timeLeft,
    used: windowHasEnded ? 0 : Math.min(Math.max(account.sevenDay.pct / 100, 0), 1),
    expected: 1 - timeLeft / WEEK_MS,
  };
}

function poolAccounts(accounts) {
  const capacity = accounts.reduce((sum, account) => sum + account.weight, 0);
  const average = (field) =>
    accounts.reduce((sum, account) => sum + account.weight * account[field], 0) / capacity;
  return { capacity, used: average("used"), expected: average("expected"), timeLeft: average("timeLeft") };
}

function pickAccountToUseFirst(accounts) {
  const score = (account) => (account.weight * (1 - account.used)) / account.timeLeft;
  return accounts.reduce((best, account) => (score(account) > score(best) ? account : best));
}

function formatDuration(ms) {
  const minutes = Math.max(Math.round(ms / 60000), 0);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

function formatPercent(fraction) {
  return `${Math.round(fraction * 100)}%`;
}

function describePace(used, expected) {
  const points = Math.round((used - expected) * 100);
  if (Math.abs(points) < ON_PACE_POINTS) return "on pace";
  return points > 0 ? `${points}% in deficit` : `${-points}% in reserve`;
}

function paceRow(label, { used, expected }) {
  const tooFast = Math.round((used - expected) * 100) >= ON_PACE_POINTS;
  return {
    label,
    value: describePace(used, expected),
    secondaryValue: `${formatPercent(used)} used, ${formatPercent(expected)} expected`,
    severity: tooFast ? "warning" : null,
  };
}

function poolRows(pool, counted) {
  const rows = [{ label: "Left", value: `${((1 - pool.used) * pool.capacity).toFixed(1)} of ${pool.capacity} Pro weeks` }];

  const open = counted.filter((account) => account.windowIsOpen);
  if (open.length) {
    const next = open.reduce((soonest, account) => (account.timeLeft < soonest.timeLeft ? account : soonest));
    rows.push({ label: "Next reset", value: next.label, secondaryValue: `in ${formatDuration(next.timeLeft)}` });
  }

  const usable = counted.filter((account) => account.used < 1);
  if (counted.length > 1 && usable.length) {
    const first = pickAccountToUseFirst(usable);
    rows.push({ label: "Use first", value: first.label, secondaryValue: `${formatPercent(1 - first.used)} left` });
  }
  return rows;
}

function weeklyWindow(name, { used, expected, timeLeft, windowIsOpen }, now) {
  return {
    title: `${name} · ${describePace(used, expected)}`,
    usedPercent: used * 100,
    resetsAt: windowIsOpen ? new Date(now + timeLeft) : null,
    windowMinutes: WEEK_MS / 60000,
  };
}

function remainingRow(account) {
  return {
    label: account.name,
    value: `${formatPercent(1 - account.used)} left`,
    secondaryValue: account.windowIsOpen ? `resets in ${formatDuration(account.timeLeft)}` : "week not started",
    progress: 1 - account.used,
  };
}

function skippedRow(account) {
  return { label: account.name, value: account.skipped };
}

defineProvider({
  id: "claude-pool",
  name: "Claude Pool",
  icon: { monogram: "Σ", tint: "#D97757" },
  endpoints: [{ setting: "BRIDGE_URL", policy: "https-or-loopback-http" }],
  settings: [
    {
      key: "BRIDGE_URL",
      title: "Bridge URL",
      subtitle: "http://127.0.0.1:47615 unless you changed the port.",
      type: "plain",
    },
    {
      key: "WEIGHTS",
      title: "Weights (optional)",
      subtitle: "Override plan sizes in Pro weeks, for example: work=5, perso=10",
      type: "plain",
    },
  ],
  async fetchUsage(ctx) {
    const weights = parseWeights(ctx.settings.get("WEIGHTS"));
    const baseURL = ctx.settings.get("BRIDGE_URL").trim().replace(/\/+$/, "");
    const { json } = await ctx.http.getJSON(`${baseURL}/accounts`);

    const now = Date.now();
    const accounts = json.accounts.map((account) => readAccount(account, weights, now));
    const counted = accounts.filter((account) => !account.skipped);
    if (!counted.length) {
      const reasons = accounts.map((account) => `${account.label}: ${account.skipped}`).join(", ");
      throw ctx.fail.providerUnavailable(`No weekly limit to pool (${reasons || "no account in cswap"})`);
    }

    const pool = poolAccounts(counted);
    const [second, third, ...others] = counted.length > 1 ? counted : [];
    const sections = [
      { title: "Pace", rows: [paceRow("All accounts", pool), ...counted.map((account) => paceRow(account.label, account))] },
      { title: "Pool", rows: poolRows(pool, counted) },
      { title: "More accounts", rows: others.map(remainingRow) },
      { title: "Not counted", rows: accounts.filter((account) => account.skipped).map(skippedRow) },
    ];

    return {
      primary: weeklyWindow("All accounts", { ...pool, windowIsOpen: true }, now),
      secondary: second && weeklyWindow(second.name, second, now),
      tertiary: third && weeklyWindow(third.name, third, now),
      identity: { loginMethod: `${counted.length} of ${accounts.length} accounts` },
      dataConfidence: "estimated",
      details: sections
        .filter(({ rows }) => rows.length)
        .map(({ title, rows }) => ({ title, rows: rows.slice(0, MAX_ROWS) })),
    };
  },
});
