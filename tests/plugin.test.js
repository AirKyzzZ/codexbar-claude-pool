const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const HOUR = 60 * 60 * 1000;
const source = fs.readFileSync(path.join(__dirname, "..", "claude-pool.js"), "utf8");

let provider;
vm.runInNewContext(source, { defineProvider: (definition) => (provider = definition) });

function account(number, label, plan, pct, hoursLeft, extra = {}) {
  const resetsAt = hoursLeft === null ? null : new Date(Date.now() + hoursLeft * HOUR).toISOString();
  return { number, label, plan, usageStatus: "ok", disabled: false, sevenDay: { pct, resetsAt }, ...extra };
}

async function fetchUsage(accounts, weights = null) {
  const settings = { BRIDGE_URL: "http://127.0.0.1:47615/", WEIGHTS: weights };
  return provider.fetchUsage({
    settings: { get: (key) => settings[key] },
    fail: { providerUnavailable: (message) => new Error(message) },
    http: {
      getJSON: async (url) => {
        assert.equal(url, "http://127.0.0.1:47615/accounts");
        return { json: { accounts } };
      },
    },
  });
}

const row = (usage, section, label) =>
  usage.details.find(({ title }) => title === section).rows.find((item) => item.label.startsWith(label));
const hoursUntil = (date) => (date.getTime() - Date.now()) / HOUR;
const near = (actual, expected, margin = 0.05) =>
  assert.ok(Math.abs(actual - expected) < margin, `${actual} is not close to ${expected}`);

test("weighs each account by its plan", async () => {
  const usage = await fetchUsage([account(1, "main", "Ultra", 80, 84), account(2, "work", "Max 5x", 20, 84)]);
  near(usage.primary.usedPercent, 60);
});

test("the average reset gives the pace of the whole pool", async () => {
  const usage = await fetchUsage([account(1, "main", "Ultra", 69, 124), account(2, "work", "Max 5x", 1, 62)]);
  near(usage.primary.usedPercent, 46.33);
  near(hoursUntil(usage.primary.resetsAt), (10 * 124 + 5 * 62) / 15);
  assert.equal(row(usage, "Pace", "All accounts").value, "8% in deficit");
  assert.equal(usage.primary.title, "All accounts · 8% in deficit");
  assert.equal(row(usage, "Pool", "Next reset").value, "work");
  assert.equal(row(usage, "Pool", "Use first").value, "work");
});

test("gives the first two accounts their own bar, the others a remaining row", async () => {
  const usage = await fetchUsage([
    account(1, "main", "Ultra", 69, 124),
    account(2, "work", "Max 5x", 1, 62),
    account(3, "side", "Pro", 25, 84),
  ]);
  assert.equal(usage.secondary.title, "main · Ultra · 43% in deficit");
  near(usage.secondary.usedPercent, 69);
  near(hoursUntil(usage.secondary.resetsAt), 124);
  assert.equal(usage.tertiary.title, "work · Max 5x · 62% in reserve");
  assert.equal(row(usage, "More accounts", "side").value, "75% left");
  near(row(usage, "More accounts", "side").progress, 0.75, 0.001);
  assert.equal(row(usage, "Pace", "main").severity, "warning");
  assert.equal(row(usage, "Pace", "work").severity, null);
});

test("a single account is not shown twice", async () => {
  const usage = await fetchUsage([account(1, "main", "Ultra", 40, 84)]);
  assert.equal(usage.secondary, undefined);
  assert.deepEqual([...usage.details.map(({ title }) => title)], ["Pace", "Pool"]);
});

test("reports a reserve and an even pace", async () => {
  assert.equal(row(await fetchUsage([account(1, "a", "Pro", 20, 84)]), "Pace", "All accounts").value, "30% in reserve");
  assert.equal(row(await fetchUsage([account(1, "a", "Pro", 50, 84)]), "Pace", "All accounts").value, "on pace");
});

test("a week that has ended or not started counts as unused", async () => {
  const usage = await fetchUsage([account(1, "ended", "Pro", 90, -1), account(2, "idle", "Pro", 0, null)]);
  near(usage.primary.usedPercent, 0);
  near(hoursUntil(usage.primary.resetsAt), 168);
  assert.equal(row(usage, "Pool", "Next reset"), undefined);
});

test("reads microsecond reset times and refuses unreadable ones", async () => {
  const resetsAt = new Date(Date.now() + 84 * HOUR).toISOString().replace("Z", "684+00:00");
  const usage = await fetchUsage([account(1, "a", "Pro", 50, 0, { sevenDay: { pct: 50, resetsAt } })]);
  near(hoursUntil(usage.primary.resetsAt), 84);
  const broken = account(1, "a", "Pro", 50, 0, { sevenDay: { pct: 50, resetsAt: "soon" } });
  await assert.rejects(fetchUsage([broken]), /Unreadable reset time "soon"/);
});

test("lists accounts it cannot count, without counting them", async () => {
  const usage = await fetchUsage([
    account(1, "main", "Ultra", 40, 84),
    account(2, "off", "Ultra", 0, 84, { disabled: true }),
    account(3, "expired", "Ultra", 0, 84, { usageStatus: "token_expired" }),
    account(4, "team", "Team", 0, 84),
    account(5, "unread", "Ultra", null, 84),
    account(6, "key", null, 0, 84, { sevenDay: null }),
  ]);
  near(usage.primary.usedPercent, 40);
  assert.equal(usage.identity.loginMethod, "1 of 6 accounts");
  assert.equal(row(usage, "Not counted", "off").value, "disabled in cswap");
  assert.equal(row(usage, "Not counted", "expired").value, "token expired");
  assert.equal(row(usage, "Not counted", "team").value, "unknown plan, set a weight");
});

test("weights can be overridden by name or number", async () => {
  const accounts = [account(1, "main", "Ultra", 100, 84), account(2, "team", "Team", 0, 84)];
  near((await fetchUsage(accounts, "main=1, 2=3")).primary.usedPercent, 25);
  await assert.rejects(fetchUsage(accounts, "main=lots"), /Invalid weight "main=lots"/);
  await assert.rejects(fetchUsage(accounts, "main"), /Invalid weight "main"/);
});

test("never recommends an empty account", async () => {
  const usage = await fetchUsage([account(1, "a", "Pro", 100, 2), account(2, "b", "Pro", 50, 100)]);
  assert.equal(row(usage, "Pool", "Use first").value, "b");
  const empty = await fetchUsage([account(1, "a", "Pro", 100, 2), account(2, "b", "Pro", 100, 100)]);
  assert.equal(row(empty, "Pool", "Use first"), undefined);
});

test("fails clearly when there is nothing to pool", async () => {
  await assert.rejects(fetchUsage([]), /no account in cswap/);
  await assert.rejects(fetchUsage([account(1, "a", "Team", 0, 84)]), /a: unknown plan/);
});
