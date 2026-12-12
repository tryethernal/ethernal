# Local workspaces trace by default (tracker #10)

Status: draft, 2026-12-12. Author: @product-manager. Builds on branch `needs-build-local-anvil-workspac` (tracker #1, browser sync pushes call traces), which is not merged yet.

## 1. Problem

A developer runs Anvil (or Hardhat's node) on their laptop, signs up through the private flow, turns on browser sync and sends a few transactions. The onboarding screen told them "Transaction decoding and tracing work out of the box." They open a transaction: there is no Internal Transactions tab, no trace, and no hint why. Traces only appear if they find **Settings > Advanced Options > Transactions Tracing**, pick **"Trace on a Hardhat network"** (a label that reads as "not for Anvil"), save, and reload the page so browser sync restarts.

What happens today, in the product's own terms:
- New private workspaces are created with tracing unset. Neither the onboarding setup nor the workspace creation form sets it.
- With tracing unset, the app hides the Internal Transactions menu entry, the transaction's internal-transactions tab and the address page's internal-tx filter, even when traces were stored.
- Browser sync (on the #1 branch) pushes traces only when tracing is "Trace on a Hardhat network". The value is read once, when browser sync starts.
- "Trace on a non-Hardhat network" means Ethernal's servers fetch traces. Servers only do that for **public** explorers, so on a private workspace this option traces nothing, but it still shows the trace UI, which stays empty.
- "Disabled" is saved as the word `disabled`, and the code treats it as "on": the trace UI still shows, and on a public explorer the server still queues trace jobs.

Evidence (prod read-only query, 2026-12-12):
| Private workspaces created since 2026-06-01 | Count |
|---|---|
| Total | 113 |
| With at least one transaction | 33 |
| With at least one stored trace | **0** |
| Tracing unset | 100 |
| "Trace on a non-Hardhat network" (does nothing on private) | 8 |
| "Trace on a Hardhat network" | 5 |

Since 2026-09-01, 6 of the 8 users who turned tracing on picked the non-Hardhat option, which never traces a private workspace. The label sends Anvil users to the wrong option.

**Success:** share of new private workspaces with at least one transaction that also have at least one stored trace. Baseline: 0 of 33 (since 2026-06-01). Target: at least half, measured over 30 days after release. `[NEEDS CLARIFICATION: target is a judgement; CLI-only users won't count until the CLI switches to callTracer (#9)]`.
**Must not get worse:** browser sync keeps syncing blocks and transactions when the node has no trace support (a failed trace never blocks or drops a transaction).

## 2. Appetite

One small PR, 1–2 days, on top of the #1 branch. That rules out:
- any new control, screen, banner or onboarding step;
- changes to the CLI or the Hardhat plugin (other repos);
- a data migration of existing workspaces.

## 3. Options

| Option | What | Verdict |
|---|---|---|
| A. Default on for new local workspaces + clearer labels + make "off" mean off | New private workspaces start with client-pushed tracing; browser sync traces when tracing is on (either "on" value); labels no longer say Hardhat-only | **Chosen.** Fixes the default path with no new UI; also fixes the 8 users who picked the wrong option. |
| B. Rename the label only (the request's "label rename") | Users still have to find the setting | Rejected as the whole fix: baseline shows almost nobody finds it (13 of 113). Kept as part of A. |
| C. Remove the setting for private workspaces; always trace, show traces whenever they exist | Simplest model for users | Rejected for now: removes an existing control (user-visible change not approved) and touches every place the setting is read. Revisit if A works. |

Consequence of A: every transaction synced by browser sync costs one extra trace call to the local node and one extra request to Ethernal. Acceptable for local dev nodes; a user can switch tracing off.

## 4. Scope

**In**
- New private workspaces (onboarding private path and "create workspace") start with tracing = client-pushed (stored value `hardhat`).
- On a private workspace, browser sync pushes traces when tracing is either "on" value (`hardhat` or `other`).
- "Disabled" (`disabled`) and unset both count as off, everywhere tracing is checked: trace UI, browser sync, server trace jobs for public explorers.
- Relabel the three existing options (copy pinned in FR-004).
- Saving the tracing setting while browser sync runs restarts browser sync, so the new value applies without a page reload.

**Out (no-gos)**
- Backfilling existing private workspaces with tracing unset: changes live data for users who may not be active; decision for the user (Q2).
- Showing "this node doesn't support tracing" anywhere: new UI, not approved.
- Changing public explorer defaults (`createExplorerFromOptions` already defaults to `other`).
- Onboarding wizard and landing copy about traces: goes to claims check after this ships (see hand-off).

**Accepted limits**
- Node without `debug_traceTransaction` or without callTracer (e.g. some Ganache versions) → the trace call fails, is logged in the browser console, the transaction is still synced, the trace UI shows no internal transactions → acceptable, matches today's "no trace" outcome without blocking sync.
- Users syncing with the CLI or Hardhat plugin → unchanged by this spec except that the trace UI now shows by default, so traces those tools already push become visible → acceptable, strictly better.
- Existing workspaces that never set tracing → still off → acceptable until Q2 is answered; they can turn it on in Settings.

## 5. User stories

**US-1 (P1) New Anvil user gets traces with no setup**
Given a new account created through the private onboarding path against a local Anvil node, with browser sync on
When the user sends a transaction that calls another contract
Then the transaction page shows the internal-transactions tab with at least one call step within the usual sync delay
And the user did not open Settings
And blocks and transactions keep syncing as before.

**US-2 (P1) Node without trace support doesn't break sync**
Given a new private workspace on a node that rejects `debug_traceTransaction`
When browser sync receives a block with transactions
Then every transaction is stored as today
And no trace is stored, no error is shown to the user beyond the browser console.

**US-3 (P1) "Disabled" means disabled**
Given any workspace with Transactions Tracing set to "Disabled"
When the user opens a transaction, an address, or the navigation menu
Then no internal-transactions tab, filter or menu entry is shown
And browser sync sends no trace calls
And for a public explorer, no server trace job is queued for new blocks.

**US-4 (P2) Users who picked the "non-Hardhat" option on a local workspace get traces**
Given an existing private workspace with tracing = `other`
When browser sync syncs a transaction
Then the trace is pushed and shown, the same as with `hardhat`.

**US-5 (P2) Changing the setting applies at once**
Given browser sync is running
When the user saves a new Transactions Tracing value
Then the next synced transaction follows the new value without a page reload
And browser sync is still running afterwards.

**US-6 (P2) Labels describe where traces come from**
Given the Settings page
When the user opens the Transactions Tracing list
Then it shows the three labels in FR-004, and no option mentions only Hardhat.

## 6. Requirements

- FR-001 New private workspaces are created with tracing = `hardhat` (both creation paths). Public explorer creation is unchanged.
- FR-002 Browser sync pushes traces for a transaction when the workspace is private and tracing is `hardhat` or `other`.
- FR-003 Tracing is "on" only when it is `hardhat`, `other` or `geth` (legacy public value); unset and `disabled` are off. Every place that checks tracing (frontend trace UI gates, browser sync, server trace-job queuing, server trace processing, address stats) uses this one rule.
- FR-004 Option labels (stored values unchanged):
  - `disabled` → "Disabled"
  - `hardhat` → "Sent from my machine (browser sync, CLI, Hardhat plugin)"
  - `other` → "Fetched by Ethernal from the RPC (public explorers)"
  `[NEEDS CLARIFICATION: copy is a proposal; the user approves user-visible copy]`
- FR-005 Saving the tracing setting restarts browser sync if it was running.
- FR-006 A failed trace call never prevents the transaction from being stored (already true on #1; keep it covered by a test).

## 7. Technical approach (high level)

- Builds on the #1 branch: browser sync already requests callTracer and posts to the existing trace endpoint. No new routes, no payload changes, no migration.
- Default set where private workspaces are created (onboarding setup's private path; workspace creation API when the workspace is private and no value is given).
- One shared "is tracing on" rule on each side (frontend, backend) replaces the scattered truthiness checks.

## 8. Libraries considered

| Need | Chosen | Considered | Why |
|---|---|---|---|
| Default value, copy, on/off rule | Existing code | None | No library covers a settings default; nothing to fetch. |

Judgement call: no web-platform capability is involved (copy in an existing Vuetify select), so no modern-web-guidance guide applies.

## 9. Design

No new screens or flows. Only the three option labels change (FR-004); @product-designer is not needed unless the user wants the copy reworked.

## 10. Risks

1. **#1 doesn't merge or changes shape** → this spec has nothing to switch on. Merge #1 first.
2. **Extra trace call slows browser sync on busy local chains** (one call per transaction, sequential). Check by syncing a block with ~50 transactions on Anvil during review; if sync falls visibly behind, accept for v1 and note it.
3. **`disabled` fix changes public explorers**: public explorers currently set to `disabled` (4 in prod) stop queuing trace jobs and stop showing the trace UI. That's the intended meaning, but it is a visible change for those 4.

## 11. Open questions

- Q1 (blocking copy only): approve the FR-004 labels? Recommendation: yes; they say where traces come from instead of naming one tool.
- Q2 (not blocking): backfill existing private workspaces with tracing unset to `hardhat`? Recommendation: not in v1; decide after the 30-day check shows the default works.
- Q3 (not blocking): once US-1 ships, update the Anvil landing page and the wizard line "tracing work out of the box"? Recommendation: yes, through claims check, qualified to "with browser sync" until the CLI switches to callTracer (#9).

## 12. Hand-off

- **Goal:** a new local (private) workspace shows call traces for browser-synced transactions with no trip to Settings.
- **Must keep:** block/transaction sync unaffected by trace failures; public explorer creation default; stored tracing values (`disabled`, `hardhat`, `other`, `geth`) unchanged.
- **Acceptance criteria:** US-1 to US-6 above; FR-001 to FR-006.
- **Accepted limits:** section 4.
- **Depends on:** branch `needs-build-local-anvil-workspac` (#1).
- **How to check:** local Anvil + private onboarding + browser sync; send a contract-to-contract call; open the transaction. Repeat with tracing "Disabled" (no trace UI, no trace calls in the network tab). Unit tests for the on/off rule and for both creation defaults.
- **After release:** 30-day check of the success metric (tracker follow-up), then claims check for wizard/landing copy.
- **Spec path:** `docs/superpowers/specs/2026-12-12-local-workspace-tracing-default.md`.
