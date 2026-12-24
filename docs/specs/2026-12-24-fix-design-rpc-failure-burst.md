# Fix design: one RPC hiccup switches an explorer off (2026-12-24)
Reviewed: `origin/develop` 9a69c9e2 (5.19.46), production logs and database (read-only).
Choice: count outages, not failed requests; treat gateway 5xx as "slow"; let a struggling RPC catch up gradually.
This repo is public: the affected explorer is not named here.

## Triage (one free-plan public explorer, rate limit 25 requests / 5 s)
Its RPC gateway answers `HTTP 503 {"ok":false,"error":"upstream_unavailable"}`. Two switch-offs captured live (UTC):

| | Repair burst queued | First 503 | Switched off | Final count (threshold 3) |
|---|---|---|---|---|
| 1 | 05:40:07 (202 blocks) | 05:40:31 | 05:40:31 | 23 |
| 2 | 05:55:02 (200 blocks) | 05:55:27 | 05:55:27 | 54 |

- The 05:15:49 incident (count 50) left no logs. Same shape: a repair burst stored 44 old blocks, the last at 05:15:24, then sync was off.
- **Not caused by 5.19.46** (workers replaced 04:54). Pauses in storing blocks longer than 3 min: 108 from 17 to 23 Dec, 9 more on 24 Dec before the release. 5.19.46 did not change how a 503 is counted.
- The RPC also fails without a burst (pauses at 01:52, 03:24, 04:40; the 06:05 recovery check failed with our sync off), and once took a 200-block burst fine (04:10). It is weak, not dead.
- About 4,300 of the last 24 h of blocks (~64,500) were missing at 05:41.

## Root cause (CONFIRMED in code and live)
General cause: **the failure count measures how many requests were in flight, not how long the RPC has been failing.**
1. `syncHelpers.js` `reportRpcFailure` adds one per failed job. 5 workers x 10 slots = up to 50 block requests at once, so one bad second passes the threshold of 3. All of them had read "sync is on" before the first failure.
2. `explorer.js:358` `incrementSyncFailures` keeps counting and disabling an explorer that is already off. Each disable moves `syncDisabledAt` and the next recovery check later.
3. Each disable also fires the `afterUpdate` hook (`explorer.js:940`), which queues `updateExplorerSyncingProcess`. If the health check says unreachable, that job counts again as `rpc_unreachable` (4 times in capture 2).
4. A 503 is classed as `failure`, so it never triggers the "one request at a time" mode of `slowRpc.js`.
5. The loop: off 5-20 min, hundreds of blocks missing, back on, repair sends a burst, 503, off again. 9 of today's 10 repair bursts ended in a switch-off or pause.

Same mistake elsewhere: `receiptSync` (same helper); refused connections and HTTP 500, also counted per request. 176 of 335 auto-disabled explorers have a count above 3 (max 398). That fits causes 1-3 but was not traced case by case.

## Options
| Option | Right on this case and neighbours | Run cost | Verdict |
|---|---|---|---|
| Raise the threshold | No: up to 50 failures arrive in one second | none | Drop |
| Only class gateway 5xx as slow | Stops this switch-off, not a refused-connection blip. With the present all-or-nothing slow mode, one success releases the next burst | none | Not enough alone |
| Only count once per minute | Stops switch-offs for every error type, but bursts keep choking the RPC | 1 Redis write per failure | Not enough alone |
| **Both, plus a gradual slow mode** | Yes | a few Redis commands per request, only while an RPC is struggling | **Choose** |
| Queue library's per-group concurrency (BullMQ Pro) | Would not adapt to what the RPC can take | paid product (price not checked) | Drop |

This revises one point of the 2026-12-23 note ("5xx still count"). New evidence: a gateway 503 here is overload, and the health check already switches off an RPC that stays down.

## Build brief for @dev
**Goal:** a short or partial RPC outage never switches an explorer off, and the explorer catches up afterwards; a dead RPC is still switched off.
**Read first:** this note, `CLAUDE.md`, `run/lib/{syncHelpers,slowRpc,blockRetry,rpc}.js`, `run/jobs/{blockSync,receiptSync,updateExplorerSyncingProcess}.js`, `run/models/explorer.js:340-450`, `run/tests/e2e/backfill.stack.js`.

**Build, one commit each:**
1. **Failing tests first.** In the e2e fake RPC add modes `503` (always), `refused` (drop the socket) and `overload` (more than 8 requests in flight: hold them 5 s, then 503 them all). Run on base and keep the output: base must switch off.
2. **Classifier.** HTTP 502, 503, 504 and 520-524 (use `error.status`) return `timeout`. Remove the special case for 520 in `blockSync.js`. 401, 403, 404, 500, 530 and refused connections stay `failure`.
3. **Count outages.** In `reportRpcFailure`, count at most one failure per explorer per 60 s (Redis `SET NX EX`). Skipped ones return `shouldStop: false`.
4. **Already off means off.** `incrementSyncFailures` increments only where `shouldSync` is true, atomically in the query. If already off, it returns `disabled: true` and writes nothing. In `updateExplorerSyncingProcess`, an explorer that is off only gets its process deleted, with no count.
5. **Gradual slow mode** in `slowRpc.js`, replacing the single probe:
   - A timeout or gateway 5xx sets the workspace's allowed in-flight requests to 1. While already limited, it halves them (minimum 1), at most once per 35 s.
   - Each success adds 1/limit. The limit expires 10 min after the last failure, as today.
   - In-flight requests are leases that expire after 35 s, so a killed worker frees its slot. Acquire atomically.
   - Held-back jobs return after a random 1-15 s instead of a fixed 15 s, so slots stay used.
   - A healthy RPC keeps today's cost: one Redis read.

**Settled:** threshold stays 3; no migration; no new setting or UI; block and receipt limits stay separate.
**Out of bounds:** health check rules, recovery schedule, queue caps, integrity check, `lib/backfill.js`, per-explorer exceptions.

**Done when**
- Must change: `503` for 2 min, then healthy: explorer stays on, all blocks stored. `overload` with a 1,000-block gap and one live block every 1.5 s: explorer stays on, the gap closes, live blocks keep being stored.
- Independent case: 50 parallel `refused` failures count once; the explorer stays on if the RPC is back within 60 s.
- Must still switch off: 401 for 4 min (`rpc_error`, count exactly 3); 503 through 3 health cycles (`rpc_unreachable`, count exactly 3).
- 50 parallel failures on an explorer at count 2: count ends at 3, one disable, one `syncDisabledAt`.
- Must not move: every other e2e scenario, 429 and hanging RPCs included. The 401 scenarios need a longer wait (60 s today, allow 240 s). The unit test that expects 503 to be a failure changes on purpose.
- Table in the report: each error shape in `syncHelpers.test.js` plus the captured 503, class before and after, each change explained.
- Related tests while iterating, the full backend suite once at the end. Run them on Freestyle through `~/.local/bin/fs-run.sh`, never on the box; the e2e setup is in the 2026-12-23 note.

**Report:** branch, commit, base and candidate e2e output, the table, deviations, cases left unhandled.
**On return:** send the branch to @tech-lead for owner review.
**Size:** medium, one PR. Do not ship steps 2-4 without 5: the explorer would stay on but could fall behind the chain.

## Live check after deploy
Same explorer, 24 h: no `rpc_error` switch-off, missing blocks falling. `rpc_unreachable` is still correct if its RPC fails 3 health checks in a row with no block fetched in between.

## Unverified
- The exact response behind the 05:15:49 failures (logs gone; inferred from two identical later cycles).
- How many parallel requests this RPC can take.
- No real capture of a second provider with this pattern; the independent case is synthetic.
