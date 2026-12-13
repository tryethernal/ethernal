# Fix design: contract-API explorer lookup (#42) and faucet drip workspace (#44) (2026-12-13)

Reviewed: `origin/develop` at 84a02729 (v5.19.27): `run/api/contracts.js`, `run/api/faucets.js`, `run/lib/publicExplorer.js`, `run/middlewares/workspaceAuth.js`, `run/models/explorer.js`, `run/lib/firebase.js`, `Caddyfile`, existing tests. Read-only prod checks on the Fly standby (SELECT only, `default_transaction_read_only=on`) and four GETs on prod.
Choice: **#42** - close the real hole (no "workspace is public" check on any contract-API lookup), drop the header, factor the three copy-pasted lookup blocks (plus a fourth route) into one helper. **#44** - stop reading the RPC from the request: the RPC always comes from the faucet's own workspace, and the workspace the caller names only counts as proof of ownership when it IS the faucet's workspace.
Severity: **#42 Low** (latent), **#44 Medium** (exploit-ready, bounded impact, dormant feature).

Assumption: no area brief or area log was given for Ethernal, so this is a fix design pass, not an owned-area loop; no area log was written.

---

## #42 - header trust in the contract ABI routes

### What is wrong (CONFIRMED)
- `run/api/contracts.js:63,112,183`: `/getabi`, `/sourceCode`, `POST /verify` look up the explorer first by the `apx-incoming-host` request header. Caddy only *sets* that name as a response header (`Caddyfile`, `header { Apx-Incoming-Host "{host}" }`), so a real client never sends it; anyone can. Confirmed live: a custom-domain explorer resolves from a spoofed header (control: `getabi` with the header set to a public custom domain answers "Contract source code not verified", i.e. the explorer was found; without it, "Could not find explorer").
- **The deeper hole is not the header.** None of the lookups (`getPublicExplorerParamsBySlug`, `...ByDomain`, `run/models/explorer.js:102,181`) check that the explorer's workspace is public. Same blind spot in the `apikey` slug path (supported, documented use) and in a fourth route, `POST /api/contracts/:address/verify` (`contracts.js:430`, the in-app verification form). `/api/explorers/search` was already fixed for exactly this in #1454 (`explorers.js:1411`); the contract API was missed.
- Confirmed live: `?apikey=pulsechain` (explorer 1486, private workspace) and `?apikey=swisstronik-mainnet` (4521, private) both resolve ("Contract source code not verified" instead of "Could not find explorer"). The header does NOT reach those two: their custom domains did not resolve (1486 has no subscription, 4521's plan has no custom-domain capability, `explorer.js:262`). So in prod today the header adds no reach beyond what the slug already gives; it is a trust smell, and the slug path is the working door.
- `x-forwarded-host` is only trustworthy behind Caddy (it has no `trusted_proxies`, so it overwrites client values). The backend app also answers directly on `ethernal.fly.dev` (public service in `fly.toml`; I got HTTP 401 from `/api/status`), where any client can send any `x-forwarded-host`/`Host`. So host headers are selectors, never a security boundary: the boundary must be "only public workspaces are served", which holds even when the header is forged (a forged host can only pick an explorer anyone can already open).

### What the routes can return, for which explorers
| Route | Returns | Explorers reachable today |
|---|---|---|
| `GET /getabi` | ABI of a **verified** contract only (else "not verified") | any explorer found by slug / domain, **private workspaces included** |
| `GET /sourceCode` | verified source, compiler settings, constructor args, ABI; also holds the connection ~6 s per request when the address is unknown (3 sleeps of 2 s) | same |
| `POST /verify`, `POST /:address/verify` | writes a verification for an unverified contract (bytecode must match, so only the true source gets in); runs a compile | same |

Never returned: RPC address, admin id, workspace name (the explorer object is used server-side only; error text is generic).

### Prod numbers (standby read, 2026-12-13)
- 2,642 explorers on public workspaces; **36 on private workspaces** (2 have a custom domain; 6 have a subscription).
- Those 36 hold **216 contracts, 0 verified**. So today nothing sensitive is returned (a private explorer has nothing to leak through ABI/source), and the only live effect is an existence oracle ("not verified" vs "could not find explorer") plus the ability to submit a verification (true source only) on 216 contracts.
- 373 public-workspace explorers have **no subscription and are not "sync stopped"**; they work on this API through the legacy lookup (and on the slug route). This rules out simply swapping in `resolveExplorerParamsFallback` for the legacy block: that resolver demands a subscription or the stopped marker (`publicExplorer.js:65`) and would break ABI/verification for those 373.

### Severity: Low
No sensitive data is exposed today (0 verified contracts on private explorers), nothing a public explorer does not already publish. Becomes Medium-Low the day a private explorer verifies a contract (its source would be served to anyone who guesses the slug). Cheap to close, so do it now.

### Options
| Option | Right on failing + neighbours | Cost / fit | Verdict |
|---|---|---|---|
| A. Delete the header lines only | fixes the smell; leaves the slug path and `/:address/verify` open | 3 lines | no: does not fix the class |
| B. Replace the legacy block with `resolveExplorerParamsFallback` (host-only, subscription required) | public-only, but breaks 373 live explorers | small | no: regression |
| C. Keep today's lookups (x-forwarded-host domain, apikey slug, then the additive fallback), delete the header, **gate every lookup on `workspace.public === true`**, in one shared helper used by all four routes | closes header, slug, domain and the fourth route; no behaviour change for any public explorer | small; the data needed (`workspace.public`) is already in the loaded object, no extra query | **choose** |
| D. Cache/redis-based resolver everywhere | same as C plus cache | larger, touches Etherscan API | not needed |

Factorisation: the same 12-line block is copy-pasted three times, plus a fourth variant: past the third case, so extract now. One plain function, no flags.

### Build (for @dev, see brief)
In `run/lib/publicExplorer.js` add `isPublicExplorer(explorer)` (`explorer && explorer.workspace && explorer.workspace.public === true`, fail closed when `workspace` is missing) and `resolveContractApiExplorer(req, params)`:
1. `x-forwarded-host` header (as today, raw value, ByDomain) -> keep only if `isPublicExplorer`.
2. `params.apikey`, only when `typeof === 'string'` (an array/object today becomes an SQL `IN`), BySlug -> keep only if public.
3. `resolveExplorerParamsFallback(req, params)` (unchanged).
Each step is gated on its own, so a private host match never shadows a valid public `apikey`. `apx-incoming-host` is not read anywhere. The three routes call the helper; `POST /:address/verify` gates its slug lookup with `isPublicExplorer`. Error text stays exactly as today so a private explorer is indistinguishable from an unknown one.

---

## #44 - faucet drip through another workspace's RPC

### What is wrong (CONFIRMED by code; not exercised against prod)
- `run/api/faucets.js:150-156`: when the request "has credentials" the RPC is `req.query.workspace.rpcServer`, the workspace the caller names. Nothing ties the faucet to that workspace (`getFaucet` loads `faucet.explorer.workspace`, used only on the anonymous branch).
- **"Credentials" is only a claim.** `hasCredentials` (`faucets.js:118`) is true when the body merely contains `firebaseUserId` or `workspace`. `workspaceAuth` accepts a request with no token at all if it names an existing user + a **public** workspace (`workspaceAuth.js:66-86`: `authenticated` stays falsy, but it still calls `next()`). So no login is needed: anyone can name any public workspace and make the server use *that* workspace's RPC. The #1454 anonymous branch is correct; this sibling branch bypasses it.
- A second variant needs a real login: an authenticated caller (`authenticated` true for their own workspace) passes `!faucet.active && !authenticated` for **any** faucet id, so can drip **inactive** faucets of other owners and faucets in private workspaces.
- The faucet's signing key is the faucet's own; the caller never sees it. What the caller gets is control of everything the signing code asks the RPC: chain id, nonce, gas estimate and fees (`WalletConnector.send`, `lib/rpc.js:249`, ethers v5 `sendTransaction` fills all of them from the RPC), and it receives the signed transaction.

### Whose funds, whose RPC
- **Funds:** the faucet owner's. An attacker with a free account and a public workspace whose RPC address they run can point it at any active faucet id (ids are sequential). The RPC controls fees: on chains without EIP-1559 (e.g. BSC-style, many app chains) the signed transaction can carry an arbitrary gas price, so up to the faucet's whole balance can leave as fee; the fee goes to the block producer, so it is a drain/grief unless the attacker also produces blocks (small or dev chains). On EIP-1559 chains ethers v5 fixes the tip at 1.5 gwei, so inflation is bounded (real base fee only). Chain-id games (HYPOTHESIS, not tested): the signed transaction is valid wherever the reported chain id matches.
- **RPC:** a victim's RPC (any public workspace's, possibly a paid key) takes a few calls per drip for a faucet that is not theirs: quota use, no data leak. The faucet is also marked as having dripped (cooldown consumed) with a hash the RPC chose.
- **Scale:** 104 faucets: 88 active in public workspaces, 8 active in **private** workspaces (also reachable via the claim path), 8 inactive (reachable by any logged-in user). I did not read faucet balances (that means calling customers' RPCs).
- **Evidence of abuse:** none. 414 drips ever, all on the 88 active public faucets; **0 drips ever on inactive or private-workspace faucets**; 0 drips in the last 30 days (last one 2026-02-03). The feature is dormant.

### Severity: Medium
Anonymous, trivial to reach, breaks the rule that a drip is signed and sent through the faucet's own chain. Bounded by faucet balances (test tokens, dormant feature, no sign of abuse), no key exposure. Not High. Not Low because the exploit needs nothing but a free account and the code path is the one #1454 just touched.

### Related, same class (Low)
`GET /:id/transactionHistory`, `/tokenVolume`, `/requestVolume`, `/balance` also load any faucet by id behind `workspaceAuth` without checking the faucet belongs to the authorised workspace. Anyone who can pass `workspaceAuth` (any public explorer host) can read drip recipients, tx hashes and volumes of any faucet id, including private-workspace and inactive ones. Public chain data mostly; fixed with the same one-line rule so the class is closed.

### Options
| Option | Right on failing + neighbours | Verdict |
|---|---|---|
| A. Strict: credentialed drip requires `faucet.explorer.workspace.id === req.query.workspace.id`, else 404 | closes it; but a logged-in visitor of someone else's explorer, whose frontend sends their own workspace, now gets "could not find" where today it works through the wrong RPC | acceptable, causes a visible regression risk |
| B. **Derive, don't trust:** RPC always from the faucet's own workspace; the named workspace counts only as *ownership proof* when `authenticated` and its id equals the faucet's workspace id. A mismatched or merely-claimed workspace is treated exactly like the anonymous claim (active + public faucet only) | closes both variants; same outcome as A for every attacker request; legitimate visitors keep working; one rule for both branches | **choose** |
| C. Delete the credentialed branch, always use the anonymous rule | breaks the owner testing an inactive faucet | no |

Why B: the user's suggestion (A) is right for security; B is the same check expressed so that the request input has no say in the RPC at all, and it never widens anonymous access (anonymous = active + public workspace, unchanged).

### Build (for @dev, see brief)
In the drip handler, after loading the faucet: `faucetWorkspace = faucet.explorer && faucet.explorer.workspace` (missing -> "Could not find faucet"). `isOwner = hasCredentials && !!req.query.authenticated && req.query.workspace && Number(req.query.workspace.id) === Number(faucetWorkspace.id)`. Refuse unless `isOwner || (faucet.active && faucetWorkspace.public === true)`. Additionally refuse an inactive faucet unless `isOwner`. `rpcServer = faucetWorkspace.rpcServer` for every case. For the four GET routes: a small helper loads the faucet and returns it only when its workspace id equals `req.query.workspace.id` (otherwise the existing "Could not find faucet" error). Keep `dripAuth`/`hasCredentials` as they are.

---

## Out of bounds (both)
- No change to anonymous access beyond what is stated; no new user-facing control; no Caddy change (the header is deleted from the backend; leaving the response header in Caddy is harmless, removing it is optional later).
- Do not touch `workspaceAuth`, `resolvePublicExplorer`, Etherscan API, openapi, or the search route.
- No schema change, no migration. Backend-only release.
- Do not add a feature flag, env switch, or per-route options to the shared helper.

## Out of scope, noted
- `/sourceCode` holds a connection ~6 s for unknown addresses (anonymous, per request): small DoS amplifier, same for every public explorer. Separate item.
- Other routes with "resource id + `workspaceAuth` but no ownership check" may exist; faucets were the ones named. Worth a one-off grep sweep, separate item.

## Acceptance (tests must fail on develop, pass on the branch)
See the brief. Live check after the lead deploys:
1. `GET /api/contracts/getabi?address=0x…01&apikey=pulsechain` and `apikey=swisstronik-mainnet` now answer "Could not find explorer" (today: "Contract source code not verified").
2. A known public explorer's `apikey` (and a public custom domain) still resolves; a known no-subscription public explorer still resolves.
3. `apx-incoming-host: <public custom domain>` alone now answers "Could not find explorer".
4. **Do not run a live drip check before the fix is deployed** (before the fix a spoofed drip would really send tokens). After deploy, one POST to the drip route of a private-workspace active faucet (ids exist in prod: 8) that names any public workspace must answer 400 "Could not find faucet".
5. Monitor: `faucet_drips` on inactive/private faucets stay at 0.
