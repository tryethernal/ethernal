# Spec: only self-serve plans can be picked by explorer owners (tracker #34)

Date: 2026-12-13 · Author: product-manager · Status: ready for build · Size: authorization fix, no UI

## 1. Problem
An explorer owner who is signed in can name any plan when they subscribe an explorer. The API only checks the plan exists (and, depending on the route, that it is free, skips billing or has a Stripe price). Partner and custom plans (QuickNode, BuildBear, Magma, UZH, Demo) are meant to be assigned by us, but nothing stops an owner from picking one.

What an owner can do today (code on `develop` at v5.19.26, checked 2026-12-13):

| Route (existing) | What it checks today | What a non-entitled owner can get |
|---|---|---|
| Subscribe an explorer to a free plan: `POST /api/explorers/:id/subscription` (`planSlug`) | plan exists; free or "skip billing" | a permanent no-billing subscription on `demo-permanent`, `demo`, `buildbear-live`, `quicknode-demo`, `buildbear-demo`, even `transaction-quota` |
| Start a trial: `POST /api/explorers/:id/startTrial` (`stripePlanSlug`) | plan exists (then uses its Stripe price) | a 7-day trial on `magma-600`, `quicknode-production`, legacy `explorer-50` or `transaction-quota` |
| Create an explorer through the API: `POST /api/explorers` (`plan`) | plan exists | an active no-billing subscription on any "skip billing" partner plan |
| Change plan `PUT /:id/subscription`, Stripe checkout `POST /api/stripe/createExplorerCheckoutSession`, crypto `POST /:id/cryptoSubscription` | plan is marked `public` | nothing usable today, but `public` is not a reliable marker: `uzh` and `enterprise` are `public` in production |

Production plans (read from the prod standby, 2026-12-13): `public` = `explorer-150`, `explorer-500`, `free`, `enterprise`, `uzh`. So the `public` flag cannot be the rule; the user-stated rule is the three self-serve slugs.
No sign of abuse: every non-self-serve subscription created in the last 12 months traces to a partner flow (QuickNode webhook, BuildBear API, demo account). It is a latent hole, not an incident.

**Success:** every route above refuses any plan other than the self-serve ones, before anything is written or any Stripe call is made. Checked by tests.
**Must not change:** existing subscriptions on any plan; partner flows we run (listed in §3); self-serve flows for `free`, `explorer-150`, `explorer-500`; self-hosted instances (Stripe disabled).

## 2. Appetite
One small backend PR, half a day to a day. Rules out: UI changes, a partner-entitlement model, an admin screen, touching existing subscriptions, changing which plans are shown on the plans page.

## 3. Scope
**In**
- One shared list of self-serve plans: `free` (Starter), `explorer-150` (Team), `explorer-500` (App Chain), used by every route a signed-in owner names a plan on.
- Per route, the allowed plans:
  - Subscribe to a free plan: `free` only in practice (the route's existing "paid plans can't be used via the API" rule stays for Team/App Chain).
  - Start a trial: `explorer-150`, `explorer-500` (same list the demo-claim trial already uses).
  - Change plan, Stripe checkout, crypto subscription, create explorer through the API: the three self-serve plans (existing price/billing rules of each route stay as they are).
- Refusal happens before any Stripe call, database write or explorer creation.

**Partners and admins: no separate path needed.** Partner and custom plans keep being assigned only through the paths we already control, none of which change:
- QuickNode provisioning webhook (picks its own plan).
- Demo explorers and demo claim (already limited to Team/App Chain trials).
- Signup wizard (hard-coded `free`).
- Accounts flagged "can use demo plan" creating an explorer without naming a plan (gets the server's default plan).
- Stripe subscriptions we create by hand in the Stripe dashboard for an explorer (the Stripe webhook maps the price to the plan).
- Direct database changes by us.

**Out (no-gos)**
- A per-user partner entitlement (e.g. "this account may use Magma"): no partner needs to self-select a plan today; BuildBear, the only API partner that did, is retired. Revisit if a partner asks.
- Hiding `uzh` from the plans page: separate data fix, filed as its own tracker item (it is shown to every owner as a "Contact us" card).
- Moving existing subscriptions off partner plans.
- Any wording or screen change in the app.

**Accepted limits**
- An owner already on a partner plan who cancels and then tries to revert by re-picking the same partner plan is refused → they contact us. Same as today for every non-public partner plan; rare.
- A self-hosted instance (Stripe disabled) that passes a custom `plan` when creating an explorer through the API keeps today's behaviour: the check applies only when Stripe is enabled, because billing plans mean nothing there.
- Unknown slugs keep each route's current "can't find plan" message (400); only known-but-not-allowed plans get the new refusal.

## 4. Edge cases (weighed)
- Partner plan picked on any listed route → requirement (security hole). 
- `free` sent to start-trial or checkout → refused by the new rule (today it fails later at Stripe with a 500). Default.
- Slug casing / whitespace (`Explorer-150`) → refused (exact match). Default; the app always sends exact slugs.
- Plan row renamed or re-slugged in the DB → the list is in code; a slug change needs a code change. Accepted: slugs have been stable since 2023 and the user named these three.

## 5. User stories

**US-1 (P1) Owner can't subscribe to a partner plan for free**
Given a signed-in owner with an explorer that has no subscription
When they call subscribe with `planSlug` = `demo-permanent` (or any slug not in the self-serve list)
Then the response is 403 with the refusal message (§7)
And no subscription row is created.

**US-2 (P1) Owner can't start a trial on a partner or custom plan**
Given a signed-in owner who can still trial
When they start a trial with `stripePlanSlug` = `magma-600` (or `quicknode-production`, `explorer-50`, `transaction-quota`, `free`)
Then the response is 403 with the refusal message
And no Stripe subscription is created, no subscription row is written, and the owner's trial is not used up.

**US-3 (P1) API explorer creation can't pick a partner plan**
Given Stripe is enabled and a signed-in owner
When they create an explorer through the API with `plan` = `buildbear-live` (or any non-self-serve slug)
Then the response is 403 with the refusal message
And no explorer, subscription or Stripe subscription is created.

**US-4 (P1) Self-serve flows keep working**
Given a signed-in owner
When they subscribe to `free`, start a trial on `explorer-150` or `explorer-500`, check out or change plan to any of the three, or create an explorer through the API with `plan` = `free`
Then each behaves exactly as today (same status, same records, same Stripe calls).

**US-5 (P2) Change plan, checkout and crypto use the same list**
Given a signed-in owner
When they change plan, open a Stripe checkout or start a crypto subscription with `uzh` or `enterprise`
Then the response is 403 with the refusal message
And no Stripe call is made.

**US-6 (P1) Partner and default paths unchanged**
Given an account flagged "can use demo plan", or a self-hosted instance with Stripe disabled
When it creates an explorer through the API without naming a plan
Then it gets the server's default plan as today.
And the QuickNode webhook and demo routes are not affected (their existing tests pass unchanged).

## 6. Requirements
- FR-001 One list of self-serve plan slugs: `free`, `explorer-150`, `explorer-500`.
- FR-002 The six owner-facing routes in §1 refuse a known plan that is not allowed for that route (§3) with the response in §7.
- FR-003 The refusal happens before any Stripe call, database write, trial consumption or explorer creation.
- FR-004 Creating an explorer through the API applies the check only when Stripe is enabled and a plan was named.
- FR-005 Partner, demo, webhook and default-plan paths listed in §3 are unchanged.

## 7. Contract (pinned)
- Status: **403**
- Body (plain text, the API's usual error format): `This plan isn't available for self-serve. Reach out to contact@tryethernal.com to get it set up.`
- Unknown slug: unchanged per route (400, existing "can't find plan" text).
- The app already shows the error body in its existing error banner; no front-end change.

## 8. Technical approach (high level)
A shared self-serve list and a small check used by the routes in §1 (explorer routes and the Stripe checkout route). The demo claim's existing trial list can reuse it. No migration, no data change.

## 9. Libraries considered
| Need | Chosen | Considered | Why rejected |
|---|---|---|---|
| Restrict a request field to a fixed set of 3 values | Plain in-code list check | A schema validator (e.g. Joi/zod-style request validation); a permissions/ACL library | Not a validation-shape problem nor a role model; adding a dependency for a 3-value membership check is not justified. No package numbers fetched because no candidate is a realistic fit. |

## 10. Risks
- **A partner silently relies on picking its plan through the API.** Checked: the only such partner (BuildBear) is retired; QuickNode provisions by webhook. Last non-self-serve subscription created through the API: BuildBear, 2026-03-19.
- **Missing a route.** Every place an owner names a plan was listed by searching for plan lookups in the API (§1). @reviewer should re-run that search.
- **Self-hosted regressions.** Guarded by FR-004 and US-6.

## 11. Open questions
- None blocking. Not blocking: should the refusal message name the three plans? Recommendation: no, keep it short and point to contact (judgement call).

## 12. Hand-off to @dev
- **Goal:** owners can only pick `free`, `explorer-150`, `explorer-500` on the routes in §1; everything else is assigned by us.
- **Must keep:** all self-serve behaviour; QuickNode webhook, demo routes, signup wizard, default-plan path, Stripe webhook; self-hosted behaviour; existing subscriptions.
- **Acceptance criteria:** US-1 to US-6, FR-001 to FR-005, contract in §7.
- **Tests (backend Jest, existing files `run/tests/api/explorers.test.js`, `run/tests/api/stripe.test.js`):**
  - per route in §1: a disallowed known slug → 403 + exact message, and the Stripe mocks / subscription and explorer creation are not called;
  - start-trial with a disallowed slug does not use up the owner's trial;
  - per route: an allowed slug keeps today's result (existing tests stay green);
  - create explorer through the API with Stripe disabled and a custom `plan` → unchanged behaviour.
- **Accepted limits:** §3.
- **How to check:** run the two test files (targeted, on a Freestyle VM per box rules), then the full backend suite once before the PR.
- **Spec path:** `docs/specs/2026-12-13-self-serve-plan-allowlist.md`. PR targets `develop`.
