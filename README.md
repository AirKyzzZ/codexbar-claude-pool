# Claude Pool for CodexBar

One weekly bar for all your Claude subscriptions.

If you pay for two Claude plans, [CodexBar](https://github.com/steipete/CodexBar) shows two bars with two resets, and you do the maths in your head to know if you are burning too fast. This plugin adds them up: one bar, one pace marker, one average reset.

```
Claude Pool
All accounts · 8% in deficit               54% left
[ ━━━━━━━━━━━━━━━━━━━━━━━━━━   |                    ]
Resets in 4d 7h
main · Ultra · 43% in deficit              31% left
[ ━━━━━━━━━━━━━━━                     |             ]
Resets in 5d 3h
work · Max 5x · 62% in reserve             99% left
[ ━━━━━━━━━━━━━━━━━━|━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ ]
Resets in 2d 13h

Pace
  All accounts   ⚠ 8% in deficit      46% used, 39% expected
  main           ⚠ 43% in deficit     69% used, 26% expected
  work           62% in reserve       1% used, 63% expected

Pool
  Left           8.1 of 15 Pro weeks
  Next reset     work                 in 2d 13h
  Use first      work                 99% left
```

## What you need

- macOS with CodexBar (built and checked against 0.87.0)
- [claude-swap](https://github.com/realiti4/claude-swap) with your accounts in it, `cswap list` should show them all
- Python 3.9 or newer

## Install

```sh
git clone https://github.com/AirKyzzZ/codexbar-claude-pool.git
cd codexbar-claude-pool
python3 install.py
```

Then in CodexBar, open **Settings > Plugins > Claude Pool**:

1. Set **Bridge URL** to `http://127.0.0.1:47615`. The field has no border, click the empty space on the right of the row.
2. Click **Approve…** and type the same address when asked. CodexBar does this for every plugin that talks to your own machine.
3. Enable the plugin and refresh.
4. Set **Menu bar metric** to **All accounts**. On Auto, CodexBar shows the most used account instead of the pool.

The bars start full and go down as you use Claude. To make them fill up instead, set **Settings > Menu > Usage bars fill** to **As used**.

The green or red pace marker on the bars needs CodexBar 0.87.1 or newer, with **Show pace** on. Up to 0.87.0, CodexBar does not draw it for plugins, so read the deficit or reserve written above each bar.

To update, `git pull`, run `python3 install.py` again, then click **Refresh** next to **Plugins directory** so CodexBar loads the new file.

Port already taken? `python3 install.py --port 5000`, and use that port in the Bridge URL.

## How the numbers work

**Used.** Plans don't have the same size, so a plain average is wrong. Each account is weighted by its weekly allowance, counted in Pro weeks, from [Claude's pricing page](https://claude.com/pricing) in December 2026:

| Plan | Weight |
|---|---|
| Pro | 1 |
| Max (5x) | 5 |
| Ultra (formerly Max 20x) | 10 |

Ultra is twice Max over a week, not four times: the old 5x and 20x names were about the 5-hour limit. So Ultra at 80% and Max at 20% gives (10 × 80 + 5 × 20) / 15 = 60% used.

**Average reset.** The time left on each account, averaged with the same weights. No account really resets at that moment. It is the date that makes the pace marker right for the whole pool, so you can read the bar like a normal one. The real resets are listed under it.

**Pace.** Used minus expected, where expected is what you would have used by spreading each week evenly. Above it you are in deficit, below it you are in reserve.

**Use first.** The account with the most allowance left per hour before its reset, so the one most likely to expire unused.

For other plans (Team, Enterprise) or if the sizes change, set **Weights** in the plugin settings with the account alias or number: `work=5, 3=10`. An account without a known weight is listed under **Not counted**, same for disabled accounts and expired logins.

## Limits

- CodexBar gives a plugin three bars: the pool and your first two accounts. From the third one, accounts are in a list below, without a pace marker.
- Only the weekly limit is pooled. 5-hour and Fable limits stay in CodexBar's Claude tab.
- The pool can look fine while one account is about to lose its unused week. Check **Use first**.
- It only displays. Switching accounts is claude-swap's job.

## Privacy

CodexBar plugins can't run commands or read files, so `install.py` also starts a small bridge (`bridge.py`, standard library only) at login. It runs `cswap list --json` and serves the result on `127.0.0.1`.

It serves the account alias, plan, weekly percentage and reset time. No token, no email, no organization name. It only answers requests from your Mac, and any program running on it can read those numbers.

## Uninstall

```sh
python3 install.py --uninstall
```

You can also remove it from CodexBar with **Delete…**, but that leaves the bridge running.

## Troubleshooting

| Problem | Fix |
|---|---|
| CodexBar can't reach the plugin | `curl http://127.0.0.1:47615/accounts` should print your accounts. If not, run `python3 install.py` again. |
| Error 502 | `cswap` failed. Run `cswap list`, then read `~/Library/Logs/codexbar-claude-pool.log`. |
| An account is under "Not counted" | The reason is next to it. |

## Development

```sh
node --test tests/plugin.test.js
python3 tests/test_bridge.py
```

`claude-pool.js` does all the maths, `bridge.py` only passes the data along.

Not affiliated with Anthropic, CodexBar or claude-swap. MIT license.
