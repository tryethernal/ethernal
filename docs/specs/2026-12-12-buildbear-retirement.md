# Spec: retire the BuildBear partner path (tracker #11)

Date: 2026-12-12 · Author: product-manager · Status: ready for build of part A; part B waits on the user's go-ahead (see Open questions)
Builds on: tech check `docs/reviews/2026-12-12-fix-design-buildbear-retirement.md` (branch `needs-tech-check-buildbear-is-pa`, 04856b82). Its claims below were re-checked against the code on 2026-12-12; production numbers are the tech lead's read of the prod standby on the same day, not re-measured.

## 1. Problem
BuildBear, a white-label partner, went into "hibernation" on 2026-08-31. Its sandboxes (the RPCs behind 593 Ethernal workspaces) are dead. Ethernal already contained it: the RPC health check disabled 299 BuildBear explorers on 2026-09-01, none syncs, no contract has been created there since 2026-05-21.

What is left is residue that misleads people:
- Whoever reads "active subscriptions" (the team, in the DB or analytics) counts 315 "Buildbear Live" subscriptions as active customers. They have no Stripe billing and no live chain behind them.
- 328 public BuildBear explorer pages still serve data frozen between May and September 2026 as if it were a live chain.
- Contract processing still has a BuildBear scanner case pointed at one hard-coded BuildBear sandbox, with a token secret still set. It is unreachable today and was wrong for every other sandbox when it was reachable.

**Success:** after the run, 0 subscriptions on the "Buildbear Live" plan (baseline 315), and the BuildBear scanner case and its token are gone from code and config.
**Guardrails (must not change):** subscriptions on every other plan (count before = count after); workspace, explorer, contract, block and transaction rows; the plan rows themselves; scanner metadata for other chains.

## 2. Appetite
One small PR plus one supervised one-off run, ~1 day. Rules out: purging data, any UI, notifying anyone, changing how plans or cancellations work in general.

## 3. Scope
**In**
- A. Remove the BuildBear case from contract processing (and its test, if any). BuildBear workspaces fall back to the default "no scanner" behaviour.
- B. A one-off, re-runnable script that exports, then ends, every subscription on the "Buildbear Live" plan, using the same removal the product already uses when a subscription without Stripe billing is cancelled (it deletes the subscription row; there is no "cancelled" status).
- C. After deploy: remove the BuildBear token secret from the backend (ops step, lead).
- D. Update the partner-plan line in `CLAUDE.md` to say BuildBear is retired.

**Out (no-gos)**
- Purging the 593 workspaces' data: irreversible, and its storage gain is unmeasured. Separate decision after a size measurement.
- Deleting or unpublishing the "Buildbear Live" / "Buildbear Demo" plan rows: they keep history readable and allow restore.
- Emailing explorer owners: the explorers were provisioned for BuildBear's users through BuildBear, whose product is gone; there is nothing they can act on. `[NEEDS CLARIFICATION: who owns the 315 explorers — one BuildBear service account or many end users? Not checked; does not change the build, only whether anyone might notice.]`
- A "cancelled" subscription status: not needed for this one-off; the export file is the record.
- The 13 BuildBear explorers that already have no subscription: already offline, nothing to do.

**Accepted limits**
- The 315 explorer pages go offline: a visitor gets the existing "This explorer is not active." response (confirmed in the explorer lookup: no subscription → that error). Acceptable because the data stopped updating months ago and presenting it as a live chain is worse. (User decision 2.)
- Restoring a subscription from the export re-attaches it, and creating a subscription restarts sync for that explorer, which would probe a dead RPC until the health check disables it again. Acceptable: restore is only for "BuildBear came back".
- Stopping sync on removal is a no-op here (none is syncing).

## 4. Options
1. Remove the dead code only. No behaviour change; 315 phantom subscriptions stay. Choose this if the user rejects pages going offline.
2. **Chosen (recommended):** remove the code and end the subscriptions, keep all data and plan rows.
3. Option 2 plus purge data through the existing workspace deletion. Not now; irreversible, unmeasured gain.

## 5. Edge cases (weighed)
| Case | Likelihood / damage | Placement |
|---|---|---|
| Script run twice | likely (re-run after a partial failure) / none if idempotent | Requirement: second run finds 0 and changes nothing |
| Count is not 315 at run time | possible / wrong rows touched if blind | Requirement: dry run prints the count; the live run needs an explicit confirm flag |
| Removal emits a "subscription deleted" analytics event per explorer (current behaviour of subscription removal) | certain / 315 fake churn events in PostHog, sent to an outside service | Requirement: these removals are not recorded as customer cancellations (see FR-005, Open question 3) |
| An explorer on "Buildbear Live" whose workspace is not on the `buildbear` chain | unknown, unlikely / a non-BuildBear customer goes offline | Requirement: dry run lists any such explorer; live run skips them and reports them |
| A subscription on another plan in a BuildBear workspace | unlikely / a paying customer goes offline | Default: script selects by plan only, never by chain, so it is untouched |
| Failure mid-run | possible / partial state | Default: each removal is independent; re-run finishes the rest |

## 6. User stories
**US-1 (P1) Dead scanner case is gone**
- Given a contract in a workspace on the `buildbear` chain, When contract processing looks up scanner metadata, Then no request is made to any BuildBear host and the contract gets no scanner metadata; And processing does not fail.
- Given a contract in a workspace on a supported scanner chain (e.g. `bsc`), When it is processed, Then scanner metadata is fetched exactly as before (existing scanner tests pass unchanged).

**US-2 (P1) Operator previews the retirement**
- Given the "Buildbear Live" plan has N subscriptions, When the operator runs the script without the confirm flag, Then it writes an export file of all N rows (subscription id, explorer id, workspace id, plan id, status, created date) and prints N plus any explorer whose workspace is not on the `buildbear` chain; And nothing in the database changes.

**US-3 (P1) Operator ends the subscriptions**
- Given the export from US-2 exists, When the operator runs the script with the confirm flag, Then every "Buildbear Live" subscription on a `buildbear`-chain workspace is removed through the existing removal, and the script prints how many were removed and skipped; And no workspace, explorer, contract, block, transaction or plan row changes, and no other plan's subscription count changes.
- Given the run already completed, When it runs again, Then it reports 0 to remove and changes nothing.

**US-4 (P1) Frozen pages stop presenting as live**
- Given a BuildBear explorer whose subscription was removed, When a visitor opens its public page, Then they get the existing "This explorer is not active." response.

**US-5 (P2) Restore is possible**
- Given the export file, When an operator re-creates a subscription for one explorer with the plan id and explorer id from it, Then that explorer's public page is served again. (Documented in the script's header; not automated.)

## 7. Requirements
- FR-001 Contract processing has no BuildBear-specific case and no reference to the BuildBear token.
- FR-002 The script defaults to dry run; only an explicit confirm flag changes data.
- FR-003 The script writes the export before any removal and refuses to remove if the export fails.
- FR-004 The script selects subscriptions by plan ("Buildbear Live"), removes only those whose workspace is on the `buildbear` chain, and is idempotent.
- FR-005 The removals are not recorded as customer subscription cancellations in product analytics (either not emitted, or emitted with a property marking them as a partner retirement — Open question 3).
- FR-006 The export file is kept outside the public repo (the repo is public; the file holds customer ids).
- FR-007 The script is deleted from the repo after the run (project convention for one-off scripts), or kept only if the lead wants it for restore.

## 8. Technical approach (high level)
- Contract processing: delete the BuildBear case; the default branch already returns "no scanner" when no key matches.
- Subscription removal already exists: for a subscription with no Stripe billing, cancelling deletes the row, and deleting it stops the explorer's sync and emits an analytics event. Reuse the removal; handle the analytics event per FR-005.
- Runs against production with the lead's credentials, supervised; batch size is trivial (315 rows).

## 9. Libraries considered
| Need | Chosen | Considered | Why |
|---|---|---|---|
| Select, export, delete rows | Existing ORM and models in `run/` | none | 315 rows, one table; no new dependency is warranted. No outside numbers fetched because no library is a candidate. |

## 10. Design
None. No UI change; the "not active" page already exists.

## 11. Risks
1. The removal touches a customer who is not BuildBear (mis-tagged plan or workspace) → mitigated by FR-004 and the dry-run listing.
2. 315 fake churn events skew PostHog funnels/retention → FR-005.
3. BuildBear comes back and wants its explorers → export + documented restore (US-5).

## 12. Open questions
1. **Retire the plan (end the 315 subscriptions, keep data)?** Blocking for part B only. Recommendation: yes. Part A (code removal) ships either way.
2. **Accept the 328 frozen BuildBear explorer pages going offline?** Blocking for part B. Recommendation: yes; if no, ship part A only (Option 1).
3. **Analytics for the removals: emit nothing, or emit a tagged "partner retirement" event?** Not blocking. Recommendation: emit nothing; the export file is the record.
4. **Purge the data later?** Not blocking. Recommendation: decide after a storage measurement; out of this spec.

## 13. Hand-off (for @dev and @reviewer)
- **Goal:** remove the dead BuildBear scanner case; provide a dry-run-first, idempotent script that exports then ends all "Buildbear Live" subscriptions on `buildbear`-chain workspaces.
- **Must keep:** all workspace/explorer/contract/block/transaction rows; plan rows; other plans' subscriptions; other chains' scanner lookups and their tests.
- **Acceptance criteria:** US-1 … US-4 above; FR-001 … FR-006.
- **Accepted limits:** pages go offline with the existing "not active" response; restore restarts sync against a dead RPC; no owner emails.
- **Not for @dev to do:** running the script against production, removing the backend secret. Those are the lead's, after the user answers Open questions 1–2.
- **How to check:** unit test that a `buildbear`-chain contract makes no outbound scanner call; existing scanner tests green; script tested against a local DB seeded with "Buildbear Live" subscriptions on `buildbear` and non-`buildbear` workspaces plus one other-plan subscription — dry run changes nothing, live run removes only the right rows, second run removes 0. Run targeted tests only (on a Freestyle VM per the box rule), full suite once before the PR.
