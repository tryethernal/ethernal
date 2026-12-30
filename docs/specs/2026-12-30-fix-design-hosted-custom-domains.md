# Fix design: hosted custom domains return 502 (2026-12-30)

Reviewed: `Caddyfile`, `fly.caddy.toml`, `run/jobs/updateApproximatedRecord.js`, `run/models/explorerdomain.js`, `run/api/{caddy,domains,explorers}.js`, `run/lib/publicExplorer.js` at cc1fdde9, plus Approximated, Caddy and Cloudflare docs read on 2026-12-30.

**Choice:** give Approximated a hostname that already has a certificate (`app.tryethernal.com`) as its target instead of our IP address, and tell it to keep the visitor's hostname. No Caddy change.

## Root cause

Approximated terminates the visitor's TLS, then opens a second TLS connection to our Caddy. We register a **bare IP address** as the target (`updateApproximatedRecord.js:30`, value of `APPROXIMATED_TARGET_IP`). TLS does not allow an IP address as a server name (RFC 6066 §3), so that connection names no site, Caddy has no certificate to offer, and refuses it. Approximated then answers 502.

Approximated documents this limit: "If your target address is a naked IP address, you won't be able to SSL encrypt a connection to it or use port 443". It recommends a hostname that already has a certificate.

Evidence (tested against production with ordinary read requests):

| Connection to our Caddy | Result |
|---|---|
| No server name | refused in 1.3–1.6 s (7 runs) |
| Server name = custom domain | no answer within 60 s, closed at 89 s in a second run (Caddy is trying to get a certificate) |
| Through Approximated today | 502, 1.2–1.5 s after the visitor's handshake (9 runs): matches "no server name", not "custom domain" |
| Server name = `app.tryethernal.com`, Host = custom domain | 200, valid certificate, right explorer from the API, script loads, websocket opens (101) |

Status: our side of the fix is CONFIRMED. That Approximated sends no server name today is a strong inference (timing, its documentation, the TLS standard), not a capture. The trial below settles it.

**Rival cause: the certificate circle** (Caddy needs a certificate, whose validation goes through the broken connection). It is real for connections that name the custom domain, and explains the Let's Encrypt errors in the log. It is not what visitors through Approximated hit: a valid certificate for the custom domain would not help a connection that never names it.

**History:** the job has sent `APPROXIMATED_TARGET_IP` as the target since 10bf062e (2023-08). Caddy has terminated TLS itself on a catch-all `:443` with on-demand certificates since 7a484c44 (2025-07-12), with no default certificate, so an IP target cannot work since that design. No later Caddyfile change explains the failure. When the production value began pointing at Caddy is not in git, so the start date stays unknown.

## The same mistake elsewhere

*An outside call fails and the job reports success, so the retries never run.* Searched `run/jobs` for a string returned within six lines of a `catch`; five hits, each opened:

| Place | Verdict |
|---|---|
| `updateApproximatedRecord.js:37` (create) | same fault, fix here |
| `updateApproximatedRecord.js:47` (delete) | same fault, fix here |
| `integrityCheck.js:141`, `:145` | looks alike but right: a periodic check reporting that the network was unreachable or had no usable block |
| `sendTrialEmail.js:101` | looks alike but right: the success path |

Both faulty places also log the raw request error, which carries the Approximated API key in its headers. Fixed by the same change.

## What the bug already saved

- Entries already in Approximated keep the IP target: they need one bulk update (step 4). List and save them first; the owner approves the write.
- Domains registered with us but missing from Approximated can stay: none belongs to an active customer. Removing and re-adding a domain registers it.

## Options

| Option | Fixes it? | Cost and limits | Verdict |
|---|---|---|---|
| **Hostname target + keep Host** | Yes for every Approximated domain; our side proven live | No certificate per customer on our side; Approximated $0.25/domain, $50 minimum covering 200 | **Chosen** |
| Default certificate in Caddy for connections without a name | Only if Approximated skips certificate checks (undocumented) | Caddy release | Rejected: rests on unknown behaviour |
| Self-signed certificates for custom domains | No: the connection does not name the domain | Caddy release | Rejected |
| Target port 80 | No: Caddy redirects to HTTPS, a loop; another plain port would carry sign-ins unencrypted | New listener | Rejected |
| Make the certificate challenge pass | No, for the reason above | A CA order per customer | Rejected |
| Customers point DNS straight at Caddy | Yes | Every customer changes DNS, new wording | Rejected |
| Default Host rewrite + `Apx-Incoming-Host` | Needs new code trusting a header any client can forge | Security surface | Rejected |

## Libraries considered

| Tool | Finding (2026-12-30) | Decision |
|---|---|---|
| Approximated (in use) | Supports hostname targets, per-domain `target_ports` and `keep_host`, and bulk updates of 100. Does not document certificate verification or a server-name setting | Keep |
| Caddy 2.9.1 (in use) | Serves the existing `app.` certificate with another Host, tested live | Keep, unchanged |
| Cloudflare for SaaS | Same job, but a migration and new DNS for customers | Not needed |
| New npm package | Two HTTP calls, `axios` already there | None |

## Rollout

1. **Trial before any code** (writes to Approximated: owner's go-ahead). Pick one already registered, unused, currently failing domain whose DNS is correct. Save its current entry, then `POST /api/vhosts/update/by/incoming` with `current_incoming_address`, `target_address: "app.tryethernal.com"`, `keep_host: true`. **If it still fails, stop and return to @tech-lead.**
2. Merge and release the job change.
3. Set `APPROXIMATED_TARGET_IP=app.tryethernal.com` in production. Only after step 2: the old job does not send `keep_host`, so a new domain could show the Ethernal app instead of the explorer.
4. Bulk-update the saved non-BuildBear entries with the same two values.

**Rollback:** restore the saved target and `keep_host` values with the same calls, restore the environment value, revert the job change. There is no data migration.

## Build brief for @dev

- **Build**, in `run/jobs/updateApproximatedRecord.js` only:
  - Look the domain up by name (`findOne({ where: { domain } })`), not by id. Retries now really run, and a late delete must not remove a domain that was re-added.
  - Domain exists: `POST /api/vhosts` with `incoming_address`, `target_address` and `keep_host: true`. On 422, `POST /api/vhosts/update/by/incoming` with `current_incoming_address` and the same target and `keep_host`. Any other failure, or a failed update, throws.
  - Domain gone: `DELETE` as today. 404 means already deleted (success); any other failure throws.
  - Throw a plain `Error` with the operation, domain and HTTP status. Never log or throw the raw axios error: it contains the API key.
- **Docs:** in `.claude/references/ENV.md`, say `APPROXIMATED_TARGET_IP` must be a hostname with a certificate on our Caddy, not an IP. Keep the variable name.
- **Out of bounds:** Caddyfile, Fly config, `validDomain`, DNS instructions, any UI, self-hosted files, BuildBear, new scripts or settings.
- **Tests:** created with `keep_host: true`; 422 then update; 422 then failed update throws; 401, 500 and no-response throw; delete 404 succeeds; delete 500 throws; an old delete job for a re-added domain does not delete; the thrown error does not contain the key.
- **Size:** small.

## Acceptance

- **Before release (step 1):** `https://<domain>/` returns 200 with a publicly trusted certificate, the page shows that domain's explorer, `/api/explorers/search?domain=<domain>` returns it, and live updates connect.
- **Before release, new certificate:** create an entry for a fresh hostname we control, outside `tryethernal.com`, pointed at the Approximated address. It must get a public certificate and return 200. Then delete the entry.
- **After release:** add a domain through the normal screen, TXT record included. It loads with no manual step. Remove it: the entry disappears.
- **Must not change:** `app.`, a `<slug>.` explorer and the landing site; an unregistered hostname still gets no certificate; self-hosted installs (they skip this job and use their own Caddy file).

## BuildBear: separate, no work proposed

Cloudflare is in front and does send the sandbox's hostname, so that one is a missing certificate at our Caddy. This fix does not cover it. The integration was retired in December 2026. If it returns, use one Cloudflare Origin CA certificate for its domain rather than one public certificate per sandbox: Let's Encrypt allows 50 new certificates per registered domain per week.

## Unverified

- The server name Approximated sends with a hostname target and `keep_host: true` (step 1).
- The cluster's default Host setting, which is why `keep_host` is sent explicitly.
- Why some registered domains are missing from Approximated: the discarded errors are not recoverable from the code.
