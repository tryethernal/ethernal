# Fix design: Stripe subscription webhooks act on the current subscription, not the event copy (2026-12-13)

Tracker #33 (parent #15, dropped by the owner 2026-12-12: "daily Stripe reconciliation not needed").
Reviewed: `run/webhooks/stripe.js`, `run/lib/stripe.js`, `run/lib/firebase.js` (create/update/end/cancel explorer subscription),
`run/lib/syncStopped.js`, `run/models/explorer.js`, `run/tests/lib/stripe.test.js`, `run/tests/webhooks/stripe.test.js`
at develop `e8fb294b` (5.19.25, trial rework #1435 merged). Read-only production check on the standby DB, 2026-12-13.

**Choice: when a subscription notice arrives, fetch that subscription from Stripe once in the webhook router and pass
the fresh object to the handlers we already have. The routing by event type stays as it is.**
This is Stripe's own advice, it costs one read per notice, and it changes no handler logic.

## Problem and root cause
- The router passes Stripe's snapshot (`event.data.object`) straight to the handlers (`run/webhooks/stripe.js:24-35`).
  The snapshot is the subscription *as it was when the event was generated*. Stripe does not deliver events in order
  (library entry "Stripe webhook delivery guarantees", 1 day old, Stripe docs read 2026-12-12).
- Two drift paths follow, both CONFIRMED by reading the code:
  1. **"created" after "deleted"** (the 7845 case). The cancel notice finds no record and answers 200 with "Cannot find
     explorer" (`run/lib/stripe.js:64-65`), so Stripe never retries it. The late "created" notice still says `trialing`
     and writes a trial record (`run/lib/stripe.js:182-185`).
     Prod (re-read 2026-12-13): 7845 is the only one of the 5 Stripe-backed rows that drifted. Its record was created
     22:08:07, 3 s after Stripe cancelled the subscription at 22:08:04 (the spec on `needs-spec-explorer-subscription`).
     So the late handler ran *after* the cancel: a fetch would have returned `canceled`.
  2. **Any "updated" after "deleted"**. The trial rework's cancel removes the record (`endExplorerSubscription`). A late
     `updated` copy saying `active` then goes down the "no record → create" branch and brings the subscription back.
     Neighbours of the same class: a cancel-at-period-end followed by its revert, delivered in the wrong order,
     leaves "pending cancelation" while Stripe is active. A late `trial_will_end` sends the "trial ending" email to a
     trial that has already converted or been cancelled.
- Since #15 was dropped, nothing corrects these after the fact. This fix is now the only guard.

## Options
| Option | Right on 7845 + neighbours | Cost / limits | Fit | Build / run | Verdict |
|---|---|---|---|---|---|
| **A. Fetch in the router, keep event-type routing** (Stripe's advice) | Fixes 7845: the late "created" sees `canceled`, and the existing "Inactive subscription" check skips it. Also fixes the late-update re-create, the cancel/revert order and the late trial email | +1 Stripe read per subscription notice. Low volume today: 4 live subs, 458 cancelled over the account's life. Even 100x is far below any Stripe read limit (exact live-mode limit **unverified**: Stripe docs didn't load; usually quoted at around 100 reads/s) | One place. Handlers stay "apply this state" functions that any future caller can reuse | ~0.5 day S. Nothing new to run | **Chosen** |
| B. Same, but route by the fetched status (canceled → cancel handling, otherwise update) | Same as A, and heals a lost "deleted" only if another `updated` arrives later, which Stripe rarely sends after a cancel | Same | Changes which handler runs for every notice, so a larger behaviour change | S+ | Dropped: little gain for a bigger change |
| C. Answer an error when a cancel finds no record, so Stripe retries | Fixes only the cancel-first order, not the late update | Stripe retries for 3 days and emails about a failing endpoint for every cancelled subscription we never stored (demo, user-level ones) | Poor | S | Dropped |
| D. Per-subscription lock (Postgres advisory lock or Redis) plus fetch | Also closes the concurrent race (below) | No unique constraint and no lock helper exist today | New mechanism | M | Not now. Next step if the residual race ever shows up |

## Choice and why
A fixes the whole class of "stale copy applied late", which is the only cause seen in production, with one read per
notice and no change to handler logic. B adds risk for a case Stripe barely produces. C is noisy. D solves a race we
have no evidence of yet.

**Residual, accepted:** two notices *in flight at the same time*. "Created" fetches just before the cancel happens in
Stripe, and the "deleted" notice reads our database before "created" has written. The window is the created handler's
fetch-to-write time (one customer read plus DB writes, under ~1 s). It is not the 7845 case: there the write came
3 s after the cancel. If it ever happens, option D is the fix.

## Build brief for @dev
Read first: this note, `run/webhooks/stripe.js`, `run/lib/stripe.js`, `run/tests/lib/stripe.test.js`, `run/tests/webhooks/stripe.test.js`.
- **Build:** in `run/webhooks/stripe.js`, for `customer.subscription.created|updated|deleted|trial_will_end`, retrieve the
  subscription by `event.data.object.id` with the router's existing Stripe client and pass the retrieved object to the
  **same** handler as today. Keep the event-type routing. `invoice.payment_succeeded` is unchanged (it already retrieves).
- **Not found:** if Stripe answers `resource_missing` for that id, log a warning and answer 200 with a short reason
  (a retry would never succeed). Any other Stripe error is thrown into the existing error path, which answers non-2xx,
  so Stripe retries. That is the wanted behaviour for a transient Stripe outage.
- **Out of bounds:** no change to the handler logic in `run/lib/stripe.js` or `run/lib/firebase.js`. No routing by
  status (option B). No locks, no event-id store, no reconciliation job. No SDK upgrade. No `expand` on the retrieve,
  because the handlers expect `customer` as an id. No change to the 401 status code. No UI.
- **Settled:**
  - Fetched objects use the SDK's pinned API version: stripe-node 15.4.0 pins 2024-04-10 (stripe-node wiki, read
    2026-12-13). Every field the handlers read exists in that version (`status`, `metadata.explorerId`, `customer`,
    `items.data[0].price.id`, `plan.id`, `cancel_at_period_end`, `current_period_end`, `trial_end`, `ended_at`,
    `canceled_at`, `default_payment_method`). The invoice path already uses fetched subscriptions with this version.
    Don't override `apiVersion`.
  - Cancelled subscriptions can still be retrieved, so "deleted" notices keep working.
  - The fetch happens in the router rather than in each handler, so a future caller that already holds a fresh object
    doesn't fetch twice.
- **Acceptance (unit tests, Stripe mocked):**
  1. 7845 shape: a "created" event whose snapshot is `trialing` while the retrieve returns `canceled`. No subscription
     record is created and no analytics event or trial-start side effect fires.
  2. Independent case: an `updated` event whose snapshot is `active` arrives after the cancel removed the record, and
     the retrieve returns `canceled`. No record is re-created.
  3. Cancel/revert order: an `updated` event whose snapshot has `cancel_at_period_end: true`, while the retrieve returns
     `false` on a record that is pending cancelation. The cancelation is reverted, not applied.
  4. `trial_will_end` whose retrieve returns `active`: no email is queued.
  5. Normal path: when snapshot and retrieve agree, behaviour is identical to today (the existing tests pass with the
     retrieve mocked to return the same object).
  6. `resource_missing` gives 200 and no handler call. Another Stripe error gives non-2xx and no handler call.
  7. `invoice.payment_succeeded` makes no extra retrieve call.
  - Run the two Stripe test files plus `vitest/jest related` on the changed files. Run the full backend suite once on a
    Freestyle VM before review (user rule: heavy runs off this box).
- **Size:** S (~0.5 day), one PR, backend only.
- **On return:** send the branch to @reviewer (billing isn't an area I own), or back to @tech-lead if the lead wants an
  owner review.

## After merge: live check the lead runs
In Stripe's dashboard (read-only), check the webhook endpoint's deliveries for the first 48 h of
`customer.subscription.*` events: all 2xx, and none answered "Subscription not found". Then compare the 4 live
Stripe-backed explorers (1100, 1966, 2225, plus 2040 until its cancel lands) with Stripe: status and period end must
match.

## Decisions for the user (recommendation first)
1. **Ship option A as the only guard against drift now that #15 is dropped** (recommended). The same-moment race stays
   accepted. A lost notice that is never applied (endpoint down for more than 3 days, or a handler bug answering 200)
   is still not caught by anything; that was #15's job.
2. **Explorer 7845 is still drifted**: it shows a trial that ended in 2025, and this fix won't correct existing rows.
   It needs a one-off replay of its cancellation (filed separately).

## Unverified
- Stripe's live-mode read rate limit (assumed around 100/s; irrelevant at today's volume of a few events a day).
- The webhook endpoint's configured API version (assumed ≥ the "prices" era, because the handlers already read
  `items.data[0].price.id` from event payloads).
