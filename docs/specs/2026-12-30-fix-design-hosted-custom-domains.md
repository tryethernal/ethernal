# Fix design: hosted custom domains return 502 (2026-12-30, revision 2)

Reviewed at cc1fdde9: `Caddyfile`, `fly.caddy.toml`, `run/jobs/updateApproximatedRecord.js`, `run/models/explorerdomain.js`, `run/api/caddy.js`, `run/lib/publicExplorer.js`.

**Choice:** Approximated targets `custom-domains.tryethernal.com` with its default Host behaviour. Caddy restores the visitor's hostname from the `Apx-Incoming-Host` header, for that one hostname only.

**Tech check (30 Dec, evening): approach confirmed, ready to build.** What changed:

- Brief B can be built now. The trial gates its **release**, not its build: the change does nothing until an Approximated entry targets the new hostname.
- Brief A is built (PR #1515, 2996ef60): **signed off**, see the end of this note.
- The core Caddy rows below were re-run from scratch on 2.9.1 and match. The file has no other `request_header`, so the new ordering moves nothing else. An empty header is served as before the change.
- Added a known limit: shared visitor address.

**Revision 1 failed its live trial.** It used a hostname target with `keep_host: true`, and predicted that Approximated would still name the target in TLS. It appears to name the customer's domain instead.

## Root cause

Approximated's TLS server name appears to follow the Host it sends:

| Entry | Host sent | TLS server name | Result |
|---|---|---|---|
| IP target, default Host (today) | the IP | none: an IP is not allowed (RFC 6066 §3) | Caddy has no certificate to offer: 502 in about 1.5 s |
| Hostname target, `keep_host: true` (trial) | customer domain | customer domain | Caddy starts a certificate order whose validation needs this same connection: hangs, then 502 |
| Hostname target, default Host (chosen) | target | target (expected) | Caddy already has that certificate |

The first two results are observed live. The server names are inferred from them and from the Caddy log; no handshake was captured.

No Caddyfile change broke this. An IP target cannot work with the design in place since 7a484c44 (2025-07-12). The start date is unknown.

## Evidence for the choice

Production Caddyfile on Caddy 2.9.1, run locally with a test backend, locally issued certificates and a certificate authority that never answers:

| Case | Result |
|---|---|
| Unchanged file, no server name | refused |
| Unchanged file, registered custom domain as server name | hangs, one certificate order: the trial's symptom |
| **Chosen change**, through a stand-in proxy that verifies the certificate | 200; backend receives the custom domain as Host and X-Forwarded-Host |
| Same, websocket | 101 |
| Same, `noindex` header and tenant `robots.txt` | not applied, so customer sites stay indexable |
| Visitor forges the header through the stand-in, which overwrites it | overwritten value used |
| Header sent to `app.` | ignored |
| `custom-domains.` without the header | served as before the change |
| Header naming a blocked deep host (`a.b.tryethernal.com`) | connection closed, as today |
| Unregistered name in TLS | still refused |

Live, before revision 1: `custom-domains.tryethernal.com` already resolves to our Caddy and serves a valid wildcard certificate.

**Is the header safe?** Revision 1 rejected it as forgeable. That was too strict. Anyone can already send any Host to our Caddy, so on this hostname the header gives no extra access. The backend still ignores it: only Caddy reads it.

**Still unproven, only Approximated can answer:** that with the default Host it names the target in TLS, and that it sends `Apx-Incoming-Host` correctly. Its documentation says it always injects that header and rewrites Host to the target by default. Supporting sign: its proxy answers as `server: Caddy`, and Caddy uses the target's host as TLS server name unless told otherwise (caddyserver.com, read 30 Dec 2026).

**Known limit, not fixed here:** our Caddy sees Approximated's address, not the visitor's, so visitors on custom domains share per-address limits. The one that matters there is contract verification: 30 attempts per 5 minutes. Not worth building for now, as no active customer uses a custom domain. Do not trust a forwarded address without a published Approximated address range: visitors could then choose their own.

## Options

| Option | Depends on | Verdict |
|---|---|---|
| **Header restored in Caddy** | Two documented Approximated behaviours | **Chosen**: real certificate, works whether or not Approximated verifies it |
| Locally issued certificates for registered custom domains, with `keep_host: true` | Approximated not verifying certificates (undocumented) | **Backup**: one line, `issuer internal`. Tested: works with a proxy that does not verify, 502 with one that does. Domains pointed straight at Caddy would get browser warnings |
| Serve the existing certificate through `fallback_sni` | Same | Rejected: tested, on-demand issuance runs first and still hangs |
| Let the challenge complete | Challenge traffic reaching Caddy outside the pending connection | Rejected: Approximated redirects the challenge to HTTPS, which needs the certificate being requested. DNS validation needs customer DNS changes |
| Target each explorer's own `<slug>.tryethernal.com` | Approximated's default Host only | Rejected: loses the visitor's hostname, marks customer sites `noindex`, breaks if the slug changes |
| `keep_host: true` with a hostname target | - | Failed live |
| Port 80 | - | Rejected: redirect loop, or sign-ins sent unencrypted |

No new library or service.

## Trial plan (writes to Approximated: owner's go-ahead)

One throwaway hostname, `T = <random>.37-16-1-34.sslip.io`. No customer entry and no production change. Omit `keep_host` everywhere.

| # | Write | Check | Pass | Fail means |
|---|---|---|---|---|
| 1 | Create `T`, target `custom-domains.tryethernal.com` | `GET https://T/` and a websocket to `/app/x` | 200 with response header `apx-incoming-host: custom-domains.tryethernal.com`; 101 | Chosen option is dead: do 3 |
| 2 | Update `T`, target `postman-echo.com` | `GET https://T/headers`, then again sending `Apx-Incoming-Host: forged.example` | `apx-incoming-host` is exactly `T` both times | Missing: chosen option is dead, do 3. Forged value added or kept: send the output to @tech-lead |
| 3 | Only if 1 or 2 fails: update `T`, target `self-signed.badssl.com` | `GET https://T/` | 200: certificates are not verified, backup is possible | 502: backup is dead too; ask Approximated support |
| Undo | Delete `T` | Read it back | 404 | |

Wait for `T`'s own visitor certificate before judging check 1. `sslip.io` is shared, so public certificate limits may block it. If there is none after 10 minutes, delete `T` and use a spare hostname we control.

## Rollout

1. Ship the job fix (brief A) at any time.
2. Build and review the Caddy change (brief B) at any time. Run the trial (owner's go-ahead). Continue only if checks 1 and 2 pass; if either fails, close the brief B branch.
3. Release the Caddy change.
4. Save one broken, unused customer entry, then set its target to `custom-domains.tryethernal.com` with `keep_host` null. Run the acceptance checks.
5. Set `APPROXIMATED_TARGET_IP=custom-domains.tryethernal.com` in production.
6. Save, then bulk-update the other non-BuildBear entries.

**Rollback:** restore the saved entries and the environment value first, then revert the Caddy change. No data migration.

## Acceptance

- The step 4 domain returns 200 with a public certificate, shows its own explorer, has response header `apx-incoming-host: <that domain>`, has no `x-robots-tag`, and live updates connect.
- After step 5, a domain added through the normal screen loads with no manual step; removing it deletes the entry.
- `app.`, a normal explorer subdomain and the landing site are unchanged; an unregistered hostname gets no certificate.
- Self-hosted installs are unaffected: they use their own Caddy file and skip the job.

## Brief A: job fix (built, PR #1515)

Entries without `keep_host` use the cluster default, as today, so visitors see no change.

- **Build**, in `run/jobs/updateApproximatedRecord.js` and its test only:
  - Look the domain up by name (`findOne({ where: { domain } })`), not by id, so a late delete retry cannot remove a re-added domain.
  - Exists: `POST /api/vhosts` with `incoming_address` and `target_address`. On 422, `POST /api/vhosts/update/by/incoming` with `current_incoming_address` and `target_address`. Any other failure, or a failed update, throws.
  - Gone: `DELETE` as today. 404 is success; any other failure throws.
  - Throw a plain `Error` with operation, domain and HTTP status. Never log or throw the raw axios error: it contains the API key.
- **Tests:** create; 422 then update; 422 then failed update throws; 401, 500 and no response throw; delete 404 succeeds; delete 500 throws; an old delete job for a re-added domain deletes nothing; the error does not contain the key; no payload contains `keep_host`.
- **Out of bounds:** everything else. **Size:** small.

## Brief B: Caddy (build now, release only after trial checks 1 and 2 pass)

- **Build**, in `Caddyfile`:
  - Global options: `order request_header first`. Without it, the `noindex` rule runs before the hostname is restored.
  - First lines of the `*.tryethernal.com` block:
    ```
    @viaApproximated {
        host custom-domains.tryethernal.com
        header Apx-Incoming-Host *
    }
    request_header @viaApproximated Host {header.Apx-Incoming-Host}
    ```
  - A short comment on why, including that the header is trusted on this hostname only.
- **Docs:** in `.claude/references/ENV.md`, `APPROXIMATED_TARGET_IP` is the hostname Approximated connects to, not an IP. Keep the variable name.
- **Prove it** on Caddy 2.9.1 with a temporary copy (local certificates, test backend): every row of the evidence table from "Chosen change" down. Put the output in the report; commit no test harness.
- **Out of bounds:** the `:443` catch-all, `validDomain`, Fly config, backend, UI, self-hosted files, BuildBear. **Size:** small.

## The same mistake elsewhere, and what was saved

*An outside call fails and the job reports success, so retries never run.* Five candidates in `run/jobs`: the create and delete paths of this job are faulty (brief A); `integrityCheck.js:141`, `:145` and `sendTrialEmail.js:101` are right. Existing Approximated entries need step 6. Domains missing from Approximated can stay: none belongs to an active customer.

BuildBear stays separate: Cloudflare names the sandbox in TLS, so this change does not touch it, and the integration is retired.

## Owner review of brief A

```
VERDICT: SIGN OFF
COMMIT: 2996ef60 (PR #1515)   CORPUS: N/A, no captured inputs in this area
UNVERIFIED: the live update call on a 422, first exercised at rollout step 5
```

- Every point of brief A is met. A failed call now fails the job, and the queue retries it 15 times, 30 s apart.
- The API key reaches neither the thrown error nor the logs. Backend checks pass on the commit.
- Non-blocking: three test helpers lack the JSDoc the repository requires (Greptile). Fix before merge.
