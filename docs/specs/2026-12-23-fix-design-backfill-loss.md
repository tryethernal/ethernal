# Fix design: lost backfill ranges (#56), 2026-12-23, base 57efa7be
Choice: store each requested range in Postgres and work through it window by window until its blocks are stored.

## Root cause (CONFIRMED on real Postgres/Redis/BullMQ, HTTP 429 after 60 blocks)
1,000 requested: 60 stored, 938 jobs "completed" unstored. 45 s after recovery: 62 stored, queue empty.
Repro: `2026-12-23-backfill-loss-repro.js` (copy into run/).
1. The only record of owed blocks is the queue. `blockSync.js:99,189`, `batchBlockSync.js:69-73` return (= success) when sync is off.
2. Nothing re-derives them: the integrity check starts at the first stored block (`block.js:304`), above a backfill.
3. Slow/limited RPCs count as dead. Measured: HTTP 429 on a block, and ethers `code=TIMEOUT` on block or receipt, count as failures (`syncHelpers.js:24` only matches "Timed out after"). Rate-limit JSON codes other than -32005 return null: block silently dropped (`rpc.js`, "processing response error").
4. Three failures disable (`explorer.js:358`); success never resets the count.
5. Other losses: low-tier cap keeps 200 of each 5,000 chunk; receipts dropped while disabled get their block deleted after 60 min (`block.js:230`).
Tester's claims: 3 errors disable = true. Failed health check = partly: it drops the rest of the range (next chunk) and uncached jobs, not queued cached jobs (they read a snapshot, `blockSync.js:84`), and does not itself disable.

## Options
| Option | Verdict |
|---|---|
| Lower integrity-check start to `from` | No: hourly scan of the whole history, fetches unrequested blocks, skips trials |
| Keep jobs delayed in BullMQ while disabled | No: dead RPCs hold thousands of jobs; cap/trim/exhausted attempts still lose blocks |
| **Range row + existing batchBlockSync + existing 5-min starter** | Yes: a dead RPC holds no new jobs |

## Libraries considered
| Need | Chosen | Rejected |
|---|---|---|
| Track a range | Postgres row | BullMQ Flows: guarded returns look like success; raw Lua trim bypasses parents |
| Wait on limits | BullMQ `delay` per job | Worker rate limit: whole queue, not per workspace |
| One driver per range | `pass` number in the row | Fixed jobId: retained finished jobs block re-adds |

## Build
**Table `block_backfills`** (additive): workspaceId (FK, cascade), fromBlock, toBlock, nextBlock, windowEnd null, firstQueuedBlock null, missingBlocks 0, sweeps 0, stalls 0, pass 0, status `pending|completed|incomplete`, nextRunAt, lastProgressAt, timestamps. Index (status, nextRunAt); unique (workspaceId, fromBlock, toBlock) where pending.
**syncRange**: validate integers, from<=to; find-or-create the row, enqueue `batchBlockSync` with `{backfillId, pass}` plus today's fields. Response unchanged.
**batchBlockSync with `backfillId`** (without it: unchanged, for integrity/recovery/resume and old jobs). Put it in `lib/backfill.js`:
1. Exit unless row is pending and `pass` matches. Sync off, RPC unreachable, no subscription or quota reached: set windowEnd=null, exit. Starter resumes it.
2. No window: scan at most 5,000 numbers from nextBlock. None missing: advance (max 10 scans per pass). Else keep the first K missing, set windowEnd, enqueue once. K = 5,000; with a limiter, one minute's allowance; low tier, also cap minus waiting. K=0: retry next pass.
3. Block jobs: name `blockSync-<ws>-<n>-b<id>-<pass>`, delay `i*interval/max` (add optional per-job `delay` to `bulkEnqueue`).
4. Window open: count missing. Zero: advance. No progress for 10 min of passes: if some stored, advance (next sweep retries); if none, windowEnd=null and wait 5m/15m/1h/6h, then daily; 10 stalls: `incomplete`.
5. End of range: nothing queued this sweep = `completed`. Else sweep again from firstQueuedBlock after 70 min (catches blocks deleted for missing receipts). 5 sweeps: `incomplete` with missingBlocks.
6. Update row `WHERE pass=:pass`, pass+1, nextRunAt; only if 1 row changed, enqueue next pass (15 s).
**integrityCheckStarter**: also enqueue pending rows with nextRunAt older than 2 min, explorer syncing and subscribed (or custom L1 parent), oldest per workspace, max 500. Isolate errors from the existing loop.
**Errors**: one classifier in syncHelpers. 429 (ethers "failed response"), JSON rate-limit codes/messages: 'Rate limited', requeue with `interval || 5000`. `TIMEOUT`: requeue, not counted. 401/5xx/connection refused still count. After a successful fetch, if syncFailedAttempts>0 reset with `Explorer.update(..., {where})` (no hooks).
**GET /api/status**: add `backfill` {from, to, nextBlock, missingBlocks, status}, latest row; `paused` when sync is off.
**Workspace reset** deletes its rows.

## Acceptance
- A: RPC fails mid-range, explorer disabled, RPC recovers: every block stored, row completed. Same with the Redis queue emptied during the outage.
- B: 429 or timeouts for 2 min: explorer stays enabled, range completes. Dead RPC (refused/401): disabled after 3, no new block jobs.
- C: low tier, 1,000 blocks: all stored. Block deleted after its window: refetched. Two drivers: no duplicate chain.
- D (independent): one permanently null block: others stored, row incomplete, status shows 1 missing.
- E: failures separated by a success never disable. Jobs without backfillId behave as before.

## @dev brief
Goal: a requested range always ends stored or visibly incomplete. Read this note, CLAUDE.md, the files named above.
Own: new migration, models/blockBackfill.js, lib/backfill.js; api/{blocks,status}.js; jobs/{batchBlockSync,blockSync,receiptSync,integrityCheckStarter}.js; lib/{syncHelpers,rpc,queue}.js; models/workspace.js (association, reset); their tests/mocks.
Do not touch: queueCaps.js and its tests, test_and_deploy.yml, UI, settings, alerts, thresholds, #57 files. JSDoc on new code; public repo, no secrets.
Order: failing test A first, classifier, table, driver, starter, status.
Iterate: `~/.local/bin/fs-run.sh ethernal "$PWD" 'cd run && npm install && npx jest tests/jobs/batchBlockSync.test.js tests/jobs/blockSync.test.js tests/jobs/receiptSync.test.js tests/jobs/integrityCheckStarter.test.js tests/lib/syncHelpers.test.js tests/lib/rpc.test.js tests/lib/queue.test.js tests/api/blocks.test.js tests/api/status.test.js'`
A must also run on real Postgres+Redis: extend the repro to the API path and all of A-D, commit the output, delete the repro script. Setup: timescale/timescaledb:2.11.1-pg14, redis:6.2-alpine, `npx sequelize db:migrate`, SELF_HOSTED=1.
Once at the end: same wrapper, `cd run && npm install && npm test tests/`. Migration up/down/up.
Report branch, commit, results, deviations. On return: send to @tech-lead for owner review.

## Hosted risks
- No rows exist at deploy, so no restart wave of old backfills.
- Read-only production check: a 5,000-block scan took 3-6 ms, index-only (`blocks_number_workspace_id`).
- Migration runs before rollout: old code ignores the table. Rollback strands pending rows harmlessly.
- Flaky RPCs stay enabled longer: watch blockSync failures and queue depth for a day.
- The uncommitted queueCaps work makes the cap count real; names above fit both versions. No conflict.
- #57: no expected overlap; check if it edits api/status.js or models/workspace.js.

## Notes, not requirements
Trials get no integrity check. A pruned RPC ends incomplete at the pruned part. Free-plan retention may delete old backfilled blocks. Resume catch-up keeps its current path.
