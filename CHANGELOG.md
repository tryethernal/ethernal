# Changelog
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [5.19.63] - 2026-12-30
### Changed
- Hosted platform: custom domains are reached through `custom-domains.tryethernal.com`
### Fixed
- Hosted platform: failed custom domain registrations are retried and reported

## [5.19.62] - 2026-12-30
### Added
- Contract verification: "Partial match" label when the code matches but the metadata differs, or when constructor arguments or immutable values could not be checked
- Hosted platform: new custom domains need a TXT record at `_ethernal.<domain>`, shown when adding the domain
### Changed
- The link to keep a demo explorer is sent by email to the address used to create it
- Self-hosted: demo explorers can no longer be created
- Firebase sign-in uses the verified identity for queries and account setup
- QuickNode dashboard sign-in needs `QUICKNODE_SSO_SECRET`; without it, the link opens the sign-in page
### Fixed
- Contract verification explains extra data after the contract code and unsupported source formats
- Choosing a paid plan during a demo's grace period restores public access

## [5.19.61] - 2026-12-25
### Changed
- Hosted platform: replies read from RPC nodes have a maximum size

## [5.19.60] - 2026-12-25
### Changed
- The backend runs on Node 24
- The pm2 image installs the block sync CLI from a committed lockfile

## [5.19.59] - 2026-12-25
### Changed
- API: request bodies are limited to 5 MB, and compressed request bodies are not accepted

## [5.19.58] - 2026-12-25
### Added
- Monitoring raises an alert when a background queue is paused
### Fixed
- The API reference describes the real responses of contract verification

## [5.19.57] - 2026-12-24
### Fixed
- A short burst of RPC errors no longer switches an explorer's sync off; requests slow down and speed up again as the RPC recovers
### Changed
- Self-hosted: Redis 6.2 or later is required (already the version in `docker-compose.prod.yml`)

## [5.19.56] - 2026-12-24
### Fixed
- Monitoring no longer sends repeated close requests to OpsGenie for alerts that are already closed

## [5.19.55] - 2026-12-24
### Fixed
- NFT collection links open the collection page
- Old contract links keep the contract address
### Changed
- Website: updated the description of Blockscout's license

## [5.19.54] - 2026-12-24
### Added
- NFT transfer lists can be paged
### Fixed
- Contract events filtered by signature load faster on busy contracts
- Self-hosted: live updates and public explorers work on a non-standard port
- A contract is removed only after two checks, five minutes apart, find no code at its address
- Contract processing no longer undoes name and ABI edits
- Token balance changes are retried after rate limits and short RPC outages
- Signed-in users without a workspace no longer bounce between sign-in and overview

## [5.19.53] - 2026-12-24
### Added
- Self-hosted: explorers' custom domains are served over HTTPS (standard port only; existing installs: see the README upgrade step)
### Fixed
- Contract verification uses the import remappings submitted with standard JSON input
- The contract events API applies its `signature` filter
- Token transfers sorted by amount follow the chosen direction
- A connection dropped during a contract call is retried instead of being read as a revert
- Orbit batch finalization skips parent chains without a child chain
- The explorer footer shows the version on the hosted site

## [5.19.52] - 2026-12-24
### Changed
- Self-hosted: certificates are issued only for the main domain, existing explorers and registered custom domains
### Fixed
- Removing a QuickNode endpoint deletes its workspace

## [5.19.51] - 2026-12-24
### Fixed
- Deleting an explorer keeps its workspace and data, unless the request asks to delete them

## [5.19.50] - 2026-12-24
### Changed
- Custom explorer links accept only web and email addresses
### Fixed
- Page controls are right on the last page of every list
- Self-hosted: certificates are issued when https runs on a custom port

## [5.19.49] - 2026-12-24
### Changed
- Explorer banners can hold text, links, images (https) and basic formatting, up to 2,000 characters
- Self-hosted: sign-up no longer asks for a hosted plan
### Fixed
- Self-hosted: signing in after an interrupted setup resumes where it stopped
- Self-hosted: links to explorers use the protocol the install is served on

## [5.19.48] - 2026-12-24
### Changed
- Token transfers and contract events are returned in block order, so paging no longer repeats or skips rows
- Address token transfers no longer show a total, and can no longer be sorted by value
### Fixed
- Public lists load faster on large explorers, and say so when a query takes too long
- Page controls are right on the last page of an address's transactions and token transfers

## [5.19.47] - 2026-12-24
### Fixed
- Contract verification compares the full code, leaving out only compiler metadata
- Contract verification refuses more than 1,000 libraries, or library names over 1,000 characters

## [5.19.46] - 2026-12-24
### Fixed
- A requested block range is remembered until all its blocks are stored, so an RPC outage or rate limit no longer loses part of it
- Slow or rate-limited RPCs are retried without piling up jobs

## [5.19.45] - 2026-12-24
### Fixed
- fix(api): bound page sizes and date ranges (#1488)
- fix(onboarding): explain the missing public link on installs without a domain (#1487)


## [5.19.44] - 2026-12-24
### Changed
- Claiming a demo explorer and opening the app from it no longer puts sign-in details in the page address
- Self-hosted installs keep their settings across upgrades and use the images of the installed release

### Fixed
- Self-hosted installs without a domain finish setup with a clear explanation instead of a dead link

## [5.19.43] - 2026-12-23
### Fixed
- Explorers using a websocket RPC reconnect after their connection drops, instead of waiting for a restart
- Contract name and source lookups are retried after a temporary scanner failure
- A verified contract keeps its name and ABI when a later lookup runs

## [5.19.42] - 2026-12-23
### Fixed
- fix(sync): queue no follow-up job for a block that is already stored (#1482)


## [5.19.41] - 2026-12-23
### Changed
- NFT names and images are loaded from public addresses over a direct connection on every install: self-hosted servers that only reach the internet through a proxy no longer load them
- Self-hosted servers no longer accept RPC URLs on link-local addresses (169.254.0.0/16, fe80::/10)
- SVG images of NFTs no longer load outside resources, and interactive NFTs are limited
- NFT images served as a generic file type, or wrapped in other HTML, show a placeholder
- Updated the websocket library

### Fixed
- NFT images show in the token transfer list
- Checking a websocket RPC closes its connection when the check ends

## [5.19.40] - 2026-12-23
### Changed
- Contract verification runs in a separate process, with limits on time, memory and number of attempts
- An existing contract verification is only replaced when an exact match supersedes a looser one

### Fixed
- Contract names and source code are looked up by the explorer's network ID
- Signing in returns you to the page you came from on the same site

## [5.19.38] - 2026-12-23
### Fixed
- API routes consistently use the signed-in user and the selected workspace

## [5.19.37] - 2026-12-23
### Fixed
- Corrected contract addresses on the Base, Base Sepolia, Cyber, Degen, Mint, ProofOfPlay Apex and Redstone pages
- Paging and sorting on Orbit batch pages handle unexpected values consistently

## [5.19.36] - 2026-12-19
### Fixed
- The Anvil page now says internal calls are recorded and shown under Internal Transactions

## [5.19.35] - 2026-12-15
### Fixed
- Syncing resumes when local-network access is allowed, whichever page you're on

## [5.19.34] - 2026-12-14
### Fixed
- Local-network access messages point at the right address-bar icon, and syncing resumes on its own once access is allowed

## [5.19.33] - 2026-12-14
### Fixed
- The wallet widget follows a corrected network without a page reload

## [5.19.32] - 2026-12-14
### Changed
- Onboarding no longer promises tracing for local nodes

## [5.19.31] - 2026-12-14
### Changed
- Developer and local-explorer pages no longer say Ethernal doesn't record Anvil call traces
- Frontend tests run on Node 25+ (#1462)

## [5.19.30] - 2026-12-14
### Fixed
- test: pin frontend suite timezone to Europe/Paris (#1461)


## [5.19.29] - 2026-12-13
### Changed
- Anvil landing page no longer says Ethernal doesn't record call traces

## [5.19.28] - 2026-12-13
### Security
- Contract ABI, source and verification lookups only resolve public explorers
- Faucet drips always use the faucet's own network
### Fixed
- Large transaction amounts and fees are stored exactly instead of rounded
- Stripe subscription events act on the subscription's current state, so late events can't revive a cancelled plan
- Screens no longer keep polling after you leave them; font search in explorer branding works again

## [5.19.27] - 2026-12-13
### Security
- Explorer search no longer exposes the admin's user id, workspace names or private workspace details
- Explorer owners can only subscribe to self-serve plans
### Fixed
- Private workspaces are no longer saved as Ethereum mainnet; the browser reads the local node's real network
- Billing reconciliation now checks actively syncing explorers
- Stranded paid explorers get a sync recovery check again

## [5.19.26] - 2026-12-13
### Fixed
- Storing the same transaction trace twice no longer creates duplicate records
- Demo-migration and QuickNode signups report their real source
### Changed
- Frontend lint passes cleanly

## [5.19.25] - 2026-12-13
### Added
- "Connect to local node" button when the browser hasn't yet allowed access to a local node
### Fixed
- Large native-token amounts in traces are recorded exactly

## [5.19.24] - 2026-12-13
### Fixed
- Security hardening of the background sync machine

## [5.19.23] - 2026-12-13
### Fixed
- Failed and delegate calls are no longer recorded as native transfers on hosted explorers

## [5.19.22] - 2026-12-12
### Added
- Local (Anvil/Hardhat) workspaces record call traces by default
### Fixed
- Failed and delegate calls are no longer recorded as transfers in local traces

## [5.19.21] - 2026-12-12
### Added
- Private workspace dashboard explains when the browser blocks access to the local node
### Changed
- BuildBear partner integration retired
- Pricing pages match the plans in the app

## [5.19.20] - 2026-12-12
### Fixed
- Private workspace data retention follows the plan for older workspaces

## [5.19.19] - 2026-12-12
### Added
- Contracts created by factories can now be verified (thanks @bloclabs-britney)

## [5.19.18] - 2026-12-12
### Fixed
- Security hardening of real-time updates and token metadata loading

## [5.19.17] - 2026-12-12
### Fixed
- fix(demo): real expiry in banner, no AI enrichment, demo_migrate event, atomic free claim (#1436)


## [5.19.16] - 2026-12-12
### Added
- feat(billing): hosted-explorer trial rework (Team/App Chain choice, not-syncing instead of switch-off) (#1435)


## [5.19.15] - 2026-12-12
### Fixed
- fix(onboarding): show trial start failure in the wizard (#23) (#1434)


## [5.19.14] - 2026-12-12
### Fixed
- fix(contracts): look up contract metadata via Etherscan API V2 (#19) (#1433)


## [5.19.13] - 2026-12-11
### Fixed
- Redeploy of v5.19.12 (backend build failed during a Docker Hub outage)


## [5.19.12] - 2026-12-11
### Fixed
- feat(drip): redesigned 4-step demo emails; keep a demo on free Starter (#1430)


## [5.19.11] - 2026-12-11
### Fixed
- fix(retention): private workspace retention follows the plan (Premium unlimited, Free 7 days) (#1429)
- fix(reset): only delete the reset workspace's accounts, not every account in the database (#1432)


## [5.19.10] - 2026-12-11
### Fixed
- fix(security): RPC SSRF guard, real client IP + demo rate limits, BuildBear fail-soft (#1426)


## [5.19.9] - 2026-12-11
### Fixed
- fix(onboarding): handle Chrome Local Network Access in the private flow (#1425)


## [5.19.8] - 2026-12-11
### Fixed
- URGENT: wizard explorers start on free Starter instead of the expiring demo plan (#14) (#1428)
- fix(landing): dev-tool pages match the product; local block explorer comparison page (#1424)
- fix(analytics): keep landing PostHog identity into signup; one signup event; explorer_create source (#1422)


## [5.19.7] - 2026-12-11
### Fixed
- Tighter authorization scoping on workspace API routes (#1423)

## [5.19.6] - 2026-11-25
### Fixed
- Add security policy (#1420)


## [5.19.5] - 2026-11-24
### Fixed
- Security hardening of authentication and contract verification (see GHSA-h95w-84r3-2wmx and GHSA-gcv3-72c3-2jq3). Self-hosted operators should upgrade.

## [5.19.4] - 2026-11-20
### Fixed
- Block sync no longer slows to a crawl when receipts are queued: blocks still waiting on receipts get time to finish instead of being deleted and re-synced
- Removing a block no longer deletes analytics data belonging to other explorers that share the same timestamp
- Reverting a block is much faster and holds database locks far more briefly
- Demo explorers now stop syncing as soon as they reach their transaction limit
- Explorer setup now rejects high-volume chains that aren't supported for free explorers

## [5.19.3] - 2026-11-20
### Fixed
- Self-hosted explorers now process contracts found during block sync, so their tokens and NFTs appear on the Tokens and NFTs pages (#1414)
- NFTs whose metadata is stored fully on chain (data: URIs) now show their name, description and image (#1415)


## [5.19.2] - 2026-11-13
### Fixed
- docs: self-hosted Ethernal is out of beta (#1413)


## [5.19.1] - 2026-11-13
### Fixed
- Live updates (websockets) work again on all explorers
- SSL certificates are only issued for the main domain, direct subdomains and registered custom domains
- The OP Stack "Challenge Period" setting is now saved
- The Arbitrum Orbit page lists every field the Orbit setup needs
### Changed
- Landing pages use the maintained @unhead/vue head manager
- CI actions upgraded off deprecated Node runtimes

## [5.19.0] - 2026-11-13
### Added
- Block explorer guides: create a block explorer, self-host with Docker, OP Stack and Arbitrum Orbit setup
### Changed
- Clearer search titles and descriptions on the homepage, launch, pricing and comparison pages
- Signup attribution: the dashboard now reports analytics again (only on app.tryethernal.com)
### Fixed
- Unknown pages on tryethernal.com return a real 404 page instead of the homepage
- www.tryethernal.com redirects to tryethernal.com
- The App Chains page no longer returns an error
- Structured data (FAQ, pricing, breadcrumbs) is now included in landing pages

## [5.18.7] - 2026-11-13
### Fixed
- chore(blog): wind down automated blog pipeline, noindex posts without search traction (#1409)
- ci: retry Fly deploys in release_back on transient API errors (#1408)


## [5.18.6] - 2026-11-12
### Fixed
- ci: build arm64 release images on a native arm64 runner (#1407)


## [5.18.5] - 2026-11-12
### Fixed
- Self-hosted Docker images: each release tag on Docker Hub now includes both amd64 and arm64 builds (previously only one architecture per tag), and `latest` now tracks the newest release. If you run on `latest`, back up Postgres before `make update`: this release moves `latest` from a May 2025 build to the current one.

## [5.18.4] - 2026-11-12
### Fixed
- Self-hosted: stalled-block checks no longer fail on every block trying to queue hosted-only billing work (#1403)
- Self-hosted: an explorer's sync process now restarts after a host or PM2 restart instead of being silently skipped when only one explorer exists; existing installs recover automatically within a few minutes of upgrading (#1404)

## [5.18.3] - 2026-11-06
### Fixed
- fix(monitoring): stop paging on a single slow WAL upload (#1400)


## [5.18.2] - 2026-11-03
### Removed
- Lisk chain page and all Lisk mentions on the landing site and blog (old Lisk links now redirect to the OP Stack page)


## [5.18.1] - 2026-10-26
### Fixed
- Frontend deploy failing because the app build ran out of memory


## [5.18.0] - 2026-10-26
### Added
- Interactive API reference on every public explorer at /docs/api, and a central reference at tryethernal.com/docs/api
- Public explorer API: call any public explorer's API on its own domain (or with the explorer slug as `apikey`), no workspace parameters needed
- Etherscan-compatible actions: account balance/balancemulti/txlist, transaction getstatus/gettxreceiptstatus, block getblocknumberbytime and logs getLogs
- Contract verification now also works on `<slug>.tryethernal.com` explorer domains without an `apikey`


## [5.17.278] - 2026-10-25
### Fixed
- blog: publish - The 12% Problem: What Actually Helps Humans Catch Business-Logic Bugs


## [5.17.277] - 2026-10-23
### Fixed
- blog: publish - The Security Scanner You Trust Was Never Benchmarked


## [5.17.276] - 2026-10-21
### Fixed
- blog: publish - RANCID, Not ACID: A New Framework for Why Cross-Chain Systems Keep Failing


## [5.17.275] - 2026-10-19
### Fixed
- blog: publish - Ethereum's Gas Limit Jumped 5x. Your Keeper Bots Didn't Notice.


## [5.17.274] - 2026-10-16
### Fixed
- fix(blocks): only show rollup status on workspaces with an Orbit config (#1390)


## [5.17.273] - 2026-10-15
### Fixed
- blog: publish - The Config Line That Cost $292 Million


## [5.17.272] - 2026-10-13
### Fixed
- blog: publish - The Two Functions That Make a Modular Proxy Legible: ERC-8167


## [5.17.271] - 2026-10-01
### Fixed
- blog: publish - 720 IP Addresses Is All It Takes to Isolate an Ethereum Node in 2026


## [5.17.270] - 2026-09-27
### Fixed
- blog: publish - Four Slots, Sixteen Chunks: Inside EIP-7864 and the New Cost of Contract Storage Layout


## [5.17.269] - 2026-09-13
### Fixed
- blog: publish - Ethereum's Block Gossip Has a Bandwidth Problem. The Fix Trades Away Security on Purpose.


## [5.17.268] - 2026-09-09
### Fixed
- blog: publish - One Agent Contract, Six Draft Standards: Ethereum's Composability Tax


## [5.17.267] - 2026-09-07
### Fixed
- blog: publish - Ethereum Fixed Its Block-Broadcast Speed Problem. It Just Found a Second Deadline to Worry About.


## [5.17.266] - 2026-09-05
### Fixed
- blog: publish - The Transaction State Your Block Explorer Can't See Yet


## [5.17.265] - 2026-08-23
### Fixed
- blog: publish - The DEX Trade That Was Never on a DEX


## [5.17.264] - 2026-08-13
### Fixed
- fix(sync): stop a single out-of-range field from losing the whole block (#1367)


## [5.17.263] - 2026-08-13
### Fixed
- blog: publish - Trustless, Except for Three Bugs: OpenZeppelin's Audit of ERC-7888's Cross-Chain Broadcaster


## [5.17.262] - 2026-08-09
### Fixed
- blog: publish - AUCIL Was Built to Remove Ethereum's Inclusion-List Trust Problem. A Sybil Attack Just Moved It.


## [5.17.261] - 2026-08-01
### Fixed
- fix(monitoring): restore the queue paging condition and drop prioritized from it (#1361)


## [5.17.260] - 2026-07-31
### Fixed
- fix(sync): stop the integrity check rescan storm and make queue drops visible (#1360)


## [5.17.259] - 2026-07-31
### Fixed
- chore(sentry): remove the triage agent's production database access (#1359)


## [5.17.258] - 2026-07-31
### Fixed
- blog: publish - The Gas Number That Just Became Two: Inside EIP-8037's Multidimensional Gas Metering


## [5.17.257] - 2026-07-29
### Fixed
- fix(blog): never reset the card once the article is public (#1358)


## [5.17.256] - 2026-07-29
### Fixed
- feat(blog): enable the schedule now the Hetzner timer is off (#1357)
- blog: publish - PeerDAS Has Been Live for 8 Months. Here's How Ethereum Verifies It's Actually Working.
- feat(blog): run the draft pipeline on GitHub Actions (#1356)


## [5.17.255] - 2026-07-29
### Fixed
- fix(ci): run migrations over a Fly tunnel instead of the retired database (#1355)


## [5.17.254] - 2026-07-29
### Fixed
- Fix/sentry trace sampling (#1354)
- fix(sentry): sample traces against the span quota instead of blowing through it (#1353)


## [5.17.253] - 2026-07-28
### Fixed
- chore(sentry): move error tracking to the hosted service (#1352)


## [5.17.252] - 2026-07-28
### Fixed
- blog: publish - Zero-Capital Bootstrapping: The Stablecoin That Mints Its Own Equity Layer


## [5.17.251] - 2026-07-27
### Fixed
- feat(monitoring): alert on replication lag and stalled WAL archiving (#1351)


## [5.17.250] - 2026-07-27
### Fixed
- fix(config): make DB and Redis IP family configurable for IPv6 networks (#1350)


## [5.17.249] - 2026-07-26
### Fixed
- blog: publish - After the Scanner Runs: The Audit Workflow Step That Lets Logical Vulnerabilities Through


## [5.17.248] - 2026-07-24
### Fixed
- blog: publish - The Mempool Rule That Blocked Privacy Pools: How EIP-8272 Works Around It


## [5.17.247] - 2026-07-22
### Fixed
- blog: publish - The Execution Window Your Reentrancy Guard Leaves Open


## [5.17.246] - 2026-07-20
### Fixed
- blog: publish - ERC-8004: The Registry Under the Agent Economy


## [5.17.245] - 2026-07-16
### Fixed
- blog: publish - Expire at Midnight: EIP-8130 Session Keys, Expiry, and Policy Gates


## [5.17.244] - 2026-07-16
### Fixed
- fix(retention): paginate workspaceReset by indexed id, drop 30s timeout (#1347)


## [5.17.243] - 2026-07-12
### Fixed
- feat(retention): enable 7-day data cap for free/demo tier explorers (#1346)


## [5.17.242] - 2026-07-12
### Fixed
- fix(db): address two unbounded DB-growth leaks (#1345)


## [5.17.241] - 2026-07-12
### Fixed
- blog: publish - The 2x Mint: When Wrapping a Token Creates Its Own Liquidity


## [5.17.240] - 2026-07-08
### Fixed
- blog: publish - The Triage Problem: Why Your Smart Contract Scanner's 87 Findings Contain One Real Bug


## [5.17.239] - 2026-07-06
### Fixed
- blog: publish - The 22-Byte Tax on Every Solidity Addition (And How EIP-8219 Ends It)


## [5.17.238] - 2026-07-04
### Fixed
- blog: publish - The Transfer Event Ethereum Was Missing: How EIP-7708 Makes ETH Observable


## [5.17.237] - 2026-07-02
### Fixed
- blog: publish - Lanes, Not Lines: EIP-8130's 2D Nonce Channels and Nonce-Free Mode


## [5.17.236] - 2026-06-30
### Fixed
- blog: publish - The Payer That Can't Send: EIP-8130's Owner Scope Model


## [5.17.235] - 2026-06-28
### Fixed
- blog: publish - Who Called You? EIP-8130's Self-Call Model, TX_CONTEXT, and Phase Atomicity


## [5.17.234] - 2026-06-27
### Fixed
- fix(sync): keep retrying recovery daily instead of giving up at max a… (#1341)


## [5.17.233] - 2026-06-26
### Fixed
- blog: publish - The Handshake That Finally Admits What History You Have


## [5.17.232] - 2026-06-24
### Fixed
- blog: publish - The Prover Ran. The Property Was Wrong.


## [5.17.231] - 2026-06-22
### Fixed
- blog: publish - The Implicit Rule Your Auditor Couldn't Check


## [5.17.230] - 2026-06-20
### Fixed
- blog: publish - The Attack Window Your Audit Can't Close: Proxy Security Beyond Code Review


## [5.17.229] - 2026-06-18
### Fixed
- blog: publish - The Free Option Hidden in ePBS: Why Builders Can Walk Away From a Committed Block


## [5.17.228] - 2026-06-16
### Fixed
- blog: publish - Why the Ethereum Blobpool Consumes 4x More Bandwidth Than the Consensus Layer


## [5.17.227] - 2026-06-14
### Fixed
- blog: publish - The EVM Has No CALL/RET. Here's What It Costs Every L2.


## [5.17.226] - 2026-06-12
### Fixed
- blog: publish - Your NVMe Is Fast. Your Ethereum Node Doesn't Care.


## [5.17.225] - 2026-06-10
### Fixed
- blog: publish - The Sync That Never Finishes: How snap/2 Replaces Trie Healing


## [5.17.224] - 2026-06-08
### Fixed
- blog: publish - The Call Graph Your Auditor Never Drew


## [5.17.223] - 2026-06-06
### Fixed
- feat(blog-pipeline): scored GEO quality gate + source verification (Phase 6) (#1334)


## [5.17.222] - 2026-06-06
### Fixed
- feat(blog-pipeline): sitemap re-ping to Search Console (Phase 5) (#1333)
- feat(blog-pipeline): search-feedback layer — SERP draft grounding + GSC refresh mode (Phases 3+4) (#1332)


## [5.17.221] - 2026-06-06
### Fixed
- blog: publish - Valid Signature, Wrong Intent: The Unsolved Authorization Problem for Onchain AI Agents


## [5.17.220] - 2026-06-06
### Fixed
- ci(blog): activate search-feedback layer in trend-scan workflow (#1330)


## [5.17.219] - 2026-06-06
### Fixed
- feat(blog-pipeline): search-feedback layer — GSC signals + DataForSEO keyword enrichment + SERP hints (#1329)


## [5.17.218] - 2026-06-05
### Fixed
- fix(seo): retarget 19 chain pages for '<chain> explorer' queries (#1328)


## [5.17.217] - 2026-06-05
### Fixed
- feat(seo): search-feedback sprint — GSC-driven CTR rewrites, converter/explorer targeting, launch page (#1327)


## [5.17.216] - 2026-06-04
### Fixed
- blog: publish - The Agent Franchise Model: How ERC-8170's Genesis Contract Makes AI Ownership Trustless


## [5.17.215] - 2026-06-02
### Fixed
- blog: publish - The Callability Gap: Why Smart Contracts Still Can't Trade Like Professionals


## [5.17.214] - 2026-05-30
### Fixed
- blog: publish - After the Audit: The Monitoring Stack That Catches What Static Analysis Can't


## [5.17.213] - 2026-05-28
### Fixed
- blog: publish - The Oracle Your Auditor Can't Read


## [5.17.212] - 2026-05-26
### Fixed
- fix(queue): decouple cap sweep into 10s job (#1319) (#1321)
- fix(block): lazy-require enqueue/bulkEnqueue inside afterCreate (#1318) (#1322)


## [5.17.211] - 2026-05-26
### Fixed
- blog: publish - The Security Bug in Your Font: How ERC-8117 Turns Address Display Into a Defense Layer


## [5.17.210] - 2026-05-25
### Fixed
- chore(tweet-pipeline): deactivate via repo-level kill switch (#1315)


## [5.17.209] - 2026-05-25
### Fixed
- chore(deps): npm audit fix across all npm manifests + remove stale pm2-server/yarn.lock (#1312)
- chore: ignore local-only files; track AGENTS.md (#1311)


## [5.17.208] - 2026-05-25
### Fixed
- docs: document ArgoCD deploy mechanism + Sentry server config (#1310)


## [5.17.207] - 2026-05-25
### Fixed
- feat: pipeline resilience — tweet circuit breaker + Sentry scanner preflight (#1309)


## [5.17.206] - 2026-05-25
### Fixed
- fix(rpc): swallow Substrate-EVM DispatchError (-32603) in tracer (#1306)


## [5.17.205] - 2026-05-20
### Fixed
- blog: regenerate 8 covers missed by the bespoke-prompt batch (#1294)


## [5.17.204] - 2026-05-20
### Fixed
- blog: publish - After Governance Capture: The Math of ETH-Staked Oracle Security


## [5.17.203] - 2026-05-19
### Fixed
- feat(blog): bespoke per-article cover image prompts (#1293)


## [5.17.202] - 2026-05-18
### Fixed
- blog: publish - The Agent That Can't Prove What It Did


## [5.17.201] - 2026-05-16
### Fixed
- blog: publish - What Does It Mean to Sell an AI Agent? Three Standards, Three Incompatible Answers


## [5.17.200] - 2026-05-14
### Fixed
- blog: publish - How an AI Auditor Learned to Find Bugs by Reading 270 Hack Reports


## [5.17.199] - 2026-05-12
### Fixed
- blog: publish - The EVM Has No Subroutines. Here's Why That's a ZK Problem, and the Fix


## [5.17.198] - 2026-05-10
### Fixed
- blog: publish - When the Oracle Is the Attack: Governance Capture in Prediction Markets


## [5.17.197] - 2026-05-08
### Fixed
- blog: publish - Hardhat, Foundry, Brownie, Truffle, or Ape: Which EVM Framework Does Your Team Actually Need in 2026?


## [5.17.196] - 2026-05-06
### Fixed
- blog: publish - Block Explorer for Your Arbitrum Orbit Chain: Arbiscan, Blockscout, Ethernal, and Routescan Compared


## [5.17.195] - 2026-05-04
### Fixed
- blog: publish - Six Ways to Read a Transaction: EVM Tracing Tools Compared


## [5.17.194] - 2026-05-04
### Fixed
- Bias blog picker toward proven-performing clusters; schedule comparison-listicles every 4 articles (#1287)
- docs: document PostHog identity bridge, UTM convention, and full event catalog (#1286)
- Wire signup attribution, UTM tag every outbound link, and improve blog/chain CTAs (#1285)
- fix(tweet-pipeline): require Write tool and fix temp file paths in prompts (#1283)


## [5.17.193] - 2026-05-02
### Fixed
- fix: add missing workspaceId indexes for rpc_health_checks and integrity_checks (#1225)


## [5.17.192] - 2026-05-02
### Fixed
- Remove typing indicator cursor from terminal display (#1281)
- blog: publish - The Missing Verb: How ERC-8165 Gives AI Agents an Execution Model


## [5.17.191] - 2026-04-30
### Fixed
- Auto-close queue monitoring alerts and cap demo plans (#1277)


## [5.17.190] - 2026-04-28
### Fixed
- fix(queueCaps): lazy-require models to break circular import (#1271)


## [5.17.189] - 2026-04-28
### Fixed
- fix(test): drop requireActual on queueCaps in queue.test.js (#1269)


## [5.17.188] - 2026-04-28
### Fixed
- feat(queue): per-workspace cap for low-tier workspaces (#1268)


## [5.17.187] - 2026-04-26
### Fixed
- fix(rpc): reclassify Infura 'failed response' errors as transient on receipt fetch (#1256)
- fix(tweet-pipeline): stop re-promoting old blog posts and uploading HTML as cover image (#1255)


## [5.17.186] - 2026-04-26
### Fixed
- blog: publish - One Block Field, Three Hard Problems: Inside EIP-7928's Block-Level Access Lists


## [5.17.185] - 2026-04-24
### Fixed
- fix: clean up token_transfer_events during workspace deletion (#1249)


## [5.17.184] - 2026-04-24
### Fixed
- fix(rpc): widen debug_traceTransaction timeout window from 5m to 1h
- fix(lpworker): serialize cascade-delete jobs to prevent lock storms (#1245)


## [5.17.183] - 2026-04-24
### Fixed
- fix(seo): emit real newlines in tenant robots.txt via heredoc (#1235)


## [5.17.182] - 2026-04-24
### Fixed
- Fix Sentry scanner false-incident storm + add RPC capability cache (#1234)
- fix(seo): noindex tenant subdomains to reclaim crawl budget (#1233)


## [5.17.181] - 2026-04-24
### Fixed
- blog: publish - The Token Approval Attack Surface That Grows With Every Fix


## [5.17.180] - 2026-04-23
### Fixed
- fix: add null checks in trace parsing for CREATE/CREATE2 operations (#1228)


## [5.17.179] - 2026-04-22
### Fixed
- blog: publish - Blobs as a Message Bus: How ERC-8180 Adds Authentication to EIP-4844


## [5.17.178] - 2026-04-20
### Fixed
- blog: publish - The Attack Taxonomy DeFi Security Has Been Ignoring


## [5.17.177] - 2026-04-19
### Fixed
- feat(emails): redesign demo drip email sequence (#1215)
- chore(security): add CODEOWNERS to gate PR approvals to @antoinedc (#1213)


## [5.17.176] - 2026-04-19
### Fixed
- fix: add required config parameter to debug_traceTransaction for other tracer types (#1211)


## [5.17.175] - 2026-04-18
### Fixed
- fix: prevent finalizePendingOpBatches job overlap causing timeouts (#1206)


## [5.17.174] - 2026-04-18
### Fixed
- fix: improve foreign key constraint error detection in receiptSync (#1207)


## [5.17.173] - 2026-04-18
### Fixed
- blog: publish - The Agent That Owns Itself: How ERC-8181 Builds Self-Sovereign AI on EVM


## [5.17.172] - 2026-04-17
### Fixed
- feat(seo): foundation sprint, canonical fix + pillar links + meta rewrites + perf (#1199)


## [5.17.171] - 2026-04-17
### Fixed
- fix: optimize TokenTransfer afterBulkCreate to prevent N+1 queries (#1198)


## [5.17.170] - 2026-04-17
### Fixed
- fix: handle TokenTransfer deletion race condition in safeCreateBalanceChanges (#1126)
- fix: optimize rpcHealthCheckStarter query to prevent connection timeouts (#1154)
- fix: add missing index on stripe_quota_extensions.stripeSubscriptionId (#1189)
- fix: parallelize workspace and explorer lookups in processBlock job (#1182)
- fix: optimize Block lookup query in increaseStripeBillingQuota for TimescaleDB hypertables (#1179)


## [5.17.169] - 2026-04-17
### Fixed
- test: catch up tests with constants tuned in b9ba20cd (#1195)
- fix(blog): retry push with rebase when develop moves mid-pipeline (#1194)
- perf: cache activeWalletCount result in Redis (#1193)


## [5.17.168] - 2026-04-16
### Fixed
- fix: move transaction state update outside receipt transaction


## [5.17.167] - 2026-04-16
### Fixed
- fix: reduce hworker concurrency to 10 to prevent pool exhaustion
- fix: increase hworker lockDuration to 120s to prevent stalled job loops
- fix: set synchronous_commit=off and handle FK errors gracefully


## [5.17.166] - 2026-04-16
### Fixed
- fix: handle FK constraint error gracefully when skipExistenceCheck is true


## [5.17.165] - 2026-04-16
### Fixed
- Remove FOR UPDATE lock in receipt sync to eliminate DB lock contention causing queue buildup

## [5.17.164] - 2026-04-15
### Fixed
- fix: remove statement_timeout and reduce pool to 20


## [5.17.163] - 2026-04-15
### Fixed
- fix: reduce mworker concurrency to 20 and lockDuration to 60s
- fix: increase DB pool to 40 and reduce hworker concurrency to 20
- perf: tune block sync queue settings for throughput
- fix: correct Dockerfile reference in fly.toml
- fix: add HTTP health check and prevent worker crash on DB failure


## [5.17.162] - 2026-04-15
### Fixed
- hotfix: move statement_timeout to afterConnect hook for PgBouncer compatibility


## [5.17.161] - 2026-04-15
### Fixed
- perf: fix slow queries and N+1 patterns (issues #1099, #1100, #1101) (#1105)


## [5.17.160] - 2026-04-15
### Fixed
- fix: prevent database connection drops with keepAlive, retry, and graceful shutdown (#1102)
- fix: blog pipeline stuck when all topics are published (#1095)


## [5.17.159] - 2026-04-10
### Fixed
- blog: publish - From Ciphertext to Commitment: How LUCID and EIP-8182 Carve Up Ethereum's Privacy Problem


## [5.17.158] - 2026-04-07
### Fixed
- fix: fail early in blog pipeline when chown fails
- blog: publish - The Missing Subscription Primitive: How ERC-8191 Standardizes On-Chain Recurring Payments


## [5.17.157] - 2026-04-06
### Fixed
- fix: handle transient RPC errors, prevent hypertable deadlocks, tune PGBouncer (#1087)


## [5.17.156] - 2026-04-04
### Fixed
- blog: publish - The Provenance Gap: Why Smart Contracts Can't See NFT Transfer History


## [5.17.155] - 2026-04-03
### Fixed
- fix: sync tweet pipeline with server, fix audit phase permission crash (#1077)


## [5.17.154] - 2026-04-03
### Fixed
- fix: prevent recovery mode after PM2 deploys and alert on degraded sync (#1076)


## [5.17.153] - 2026-04-03
### Fixed
- fix: add retry logic for HTTP 520 errors in blockSync job (#1075)


## [5.17.152] - 2026-04-03
### Fixed
- fix: handle null block in Transaction.safeCreateReceipt (#1069)


## [5.17.151] - 2026-04-02
### Fixed
- fix: optimize receiptSync query performance by selecting only needed columns (#1067)


## [5.17.150] - 2026-04-02
### Fixed
- Eliminate TimescaleDB deadlocks on token_transfer_events during high-concurrency inserts
- Prevent deadlock cascade from exhausting database connection pool

## [5.17.149] - 2026-04-02
### Fixed
- fix: prevent double 0x prefix in CREATE2 salt validation (#1048)


## [5.17.148] - 2026-04-02
### Fixed
- blog: publish - The State Growth Tax: Inside Ethereum's Proposal to Charge You for Dormant State


## [5.17.147] - 2026-04-01
### Fixed
- chore: remove Hetzner maintenance banner and page (#1046)


## [5.17.146] - 2026-04-01
### Fixed
- fix: resolve race condition in contract creation (#1045)


## [5.17.145] - 2026-03-31
### Fixed
- fix: eliminate N+1 queries in blockSync L2 config loading (#1043)


## [5.17.144] - 2026-03-30
### Fixed
- fix(blog): improve CTA button contrast for light mode
- fix: mount marketing router unconditionally


## [5.17.143] - 2026-03-30
### Fixed
- fix: address Sentry issues #1034, #1035, #1036 (#1038)


## [5.17.142] - 2026-03-30
### Fixed
- fix: add null/type check for data.domain before calling endsWith() (#1037)


## [5.17.141] - 2026-03-30
### Fixed
- feat(blog): analytics improvements + newsletter capture (#1033)
- fix: harden Sentry auto-fix pipeline against systemic incidents (#1031)


## [5.17.140] - 2026-03-30
### Fixed
- fix: correct issues in auto-merged Sentry pipeline PRs (#1030)


## [5.17.139] - 2026-03-30
### Fixed
- blog: publish - FOCIL Explained: How Ethereum Is Hardcoding Censorship Resistance Into the Protocol


## [5.17.138] - 2026-03-30
### Fixed
- fix: add timeout wrapper for getRpcHealthCheck query to prevent database query timeouts (#1020)
- fix: add timeouts to database queries in rpcHealthCheck job to prevent connection pool saturation (#1019)
- fix: wrap processTransactionTrace DB queries in transaction to reduce connection pool pressure (#1018)
- fix: increase database connection acquire timeout for better resilience (#1014)
- fix: prevent connection timeout in Block afterCreate hook (#1010)
- fix: optimize receiptSync query to prevent connection pool exhaustion (#1008)
- fix: prevent connection pool exhaustion in OP batch finalization job (#1012)
- fix: add database connection pool limits to development config (#1007)


## [5.17.137] - 2026-03-29
### Fixed
- fix: add DESC index for blocks ORDER BY number DESC queries (#975)
- fix: preserve cached workspace data in blockSync retry logic (#976)


## [5.17.136] - 2026-03-29
### Fixed
- fix: add validation for rpcServer parameter in workspace settings (#967)


## [5.17.135] - 2026-03-28
### Fixed
- fix: add validation and error handling for Soketi WebSocket connections (#965)


## [5.17.134] - 2026-03-28
### Fixed
- Update erc-8185-8186-counterfactual-identity.md (#963)
- feat(blog-pipeline): auto-publish articles, remove manual review step (#961)


## [5.17.133] - 2026-03-28
### Fixed
- blog: add draft - The Address That Existed Before the Contract: ERC-8185 and ERC-8186


## [5.17.132] - 2026-03-27
### Fixed
- fix(tweet-pipeline): deduplicate GitHub issue creation on repeated failures


## [5.17.131] - 2026-03-26
### Fixed
- blog: publish — The Mandate Pattern: Bounded Execution Authority for ERC-4626 Vaults (#896)


## [5.17.130] - 2026-03-26
### Fixed
- fix: add missing workspaceId indexes to resolve blockSync performance regression (#891)
- fix: add missing compound index for removeStalledBlock query optimization (#892)


## [5.17.129] - 2026-03-26
### Fixed
- fix: prevent processDetectedProspects queue enqueue on self-hosted instances (#887)


## [5.17.128] - 2026-03-26
### Fixed
- fix(prospecting): fix L2Beat scraper for actual API response format
- fix: add missing queue definitions for prospect processing jobs (#884)
- fix: add missing processDetectedProspects and enrichProspect queues (#885)


## [5.17.127] - 2026-03-26
### Fixed
- perf: tune Sequelize pool to reduce connection churn (#881)
- fix: add admin package-lock.json for Caddy Docker build


## [5.17.126] - 2026-03-26
### Fixed
- fix: comprehensive connection pool leak sweep across all models (#872)
- feat: outbound prospecting engine — automated L2 lead detection and outreach (#873)


## [5.17.125] - 2026-03-26
### Fixed
- blog: add draft - The Mandate Pattern: Bounded Execution Authority for ERC-4626 Vaults


## [5.17.124] - 2026-03-25
### Fixed
- feat: add RB2B visitor identification to blog
- feat: add RB2B visitor identification to landing page


## [5.17.123] - 2026-03-25
### Fixed
- feat: add maintenance banner and page for Hetzner network maintenance (April 1) (#876)


## [5.17.122] - 2026-03-25
### Fixed
- fix: force IPv4 database connections to prevent ENETUNREACH errors (#871)


## [5.17.121] - 2026-03-25
### Fixed
- fix: complete connection leak fixes in additional safeDestroy methods (#870)


## [5.17.120] - 2026-03-25
### Fixed
- fix: prevent connection leaks in Block.safeDestroy (#864)
- fix: reduce database connection acquire timeout to prevent pool exhaustion (#865)


## [5.17.119] - 2026-03-24
### Fixed
- blog: publish — The Frame Wallet: What EIP-8141 Means for Every EOA (#856)


## [5.17.118] - 2026-03-24
### Fixed
- blog: add draft - The Frame Wallet: What EIP-8141 Means for Every EOA
- feat(landing): free developer tools - calldata decoder, 4byte lookup, unit converter, block date converter (#855)
- fix(blog-pipeline): reset working tree before pull to prevent recurring failures
- perf: incremental integrity check scan to reduce CPU spikes (#848)


## [5.17.117] - 2026-03-23
### Fixed
- Marketing pipeline improvements + competitor comparison pages (#842)


## [5.17.116] - 2026-03-23
### Fixed
- fix: reduce Redis N+1 queries in queueMonitoring job (#838)
- fix: handle Greptile editing reviews instead of posting new ones
- fix: add base_branch and tighten Sentry triage rules


## [5.17.115] - 2026-03-23
### Fixed
- fix: add performance issue triage rules to Sentry pipeline
- fix: add missing index on orbit_chain_configs.parentWorkspaceId (#820)
- fix: eliminate N+1 queries in Block afterCreate hooks during bulk sync (#827)
- fix: add 30-second timeout to viem HTTP transport to prevent RPC timeout errors (#831)
- fix: enforce git diff verification for review processing + remove redundant limit:1


## [5.17.114] - 2026-03-23
### Fixed
- fix: optimize getFilteredTokenTransfers to prevent N+1 query in blockSync (#829)


## [5.17.113] - 2026-03-23
### Fixed
- fix: optimize getTransactionCount to avoid expensive block query for total counts (#826)


## [5.17.112] - 2026-03-23
### Fixed
- fix: optimize blockSync workspace query to avoid expensive JOINs (#823)


## [5.17.111] - 2026-03-22
### Fixed
- blog: publish — When Provers Race: The Coordination Problem in Decentralized ZK (#813)


## [5.17.110] - 2026-03-22
### Fixed
- blog: add cover images for ZK prover coordination article


## [5.17.109] - 2026-03-22
### Fixed
- blog: add ZK prover coordination article (draft)


## [5.17.108] - 2026-03-21
### Fixed
- fix: eliminate N+1 query regression in Transaction.safeDestroy (#806)


## [5.17.107] - 2026-03-21
### Fixed
- feat(tweet-pipeline): add competitor monitoring via Reddit scanning (#809)


## [5.17.106] - 2026-03-21
### Fixed
- docs: add job error handling and cross-repo caller rules
- fix: throw on invalid job params instead of silent return (#808)


## [5.17.105] - 2026-03-21
### Fixed
- fix: install ethernal-light from git tag with workspaceId fix (#807)


## [5.17.104] - 2026-03-21
### Fixed
- fix: require workspaceId in blockSync to prevent N+1 query regressions (#804)


## [5.17.103] - 2026-03-21
### Fixed
- fix(tweet-pipeline): add 90min minimum gap between tweets


## [5.17.102] - 2026-03-21
### Fixed
- blog: add best block explorers for EVM chains comparison (#801)


## [5.17.101] - 2026-03-21
### Fixed
- fix: prevent N+1 queries in blockSync via batchBlockSync backward compatibility path (#800)


## [5.17.100] - 2026-03-20
### Fixed
- feat(tweet-pipeline): replace flat-file state with SQLite (#798)


## [5.17.99] - 2026-03-20
### Fixed
- fix(contact): differentiate email subject for contact page vs enterprise


## [5.17.98] - 2026-03-20
### Fixed
- feat(landing): redesign contact page with two-panel layout


## [5.17.97] - 2026-03-20
### Fixed
- fix: optimize revertIfPartial queries for TimescaleDB hypertables (#795)
- fix: optimize processTransactionTrace job database queries (#796)
- docs: update CLAUDE.md with PostHog, subscription statuses, cross-app URLs


## [5.17.96] - 2026-03-20
### Fixed
- feat(tweet-pipeline): add dedup debug logging to stderr
- fix(tweet-pipeline): raise dedup threshold to reduce false positives


## [5.17.95] - 2026-03-20
### Fixed
- blog: publish — The Bug Your Auditor's Tools Will Never Catch (#797)


## [5.17.94] - 2026-03-20
### Fixed
- fix(tweet-pipeline): remove User/Group from user-level systemd services


## [5.17.93] - 2026-03-20
### Fixed
- chore: gitignore .cursor/
- chore: remove .cursor/ from git tracking
- chore: remove docs/superpowers/ from git tracking
- chore: gitignore .claude/plans/ to keep planning artifacts out of public repo
- feat: isolate tweet pipeline from shared git checkout (#786)
- fix: eliminate N+1 queries in token transfer contract lookups (#784)
- fix: address unhandled Greptile review from PR #782 + prevent recover-stuck bypass (#785)


## [5.17.92] - 2026-03-20
### Fixed
- blog: add draft - The Bug Your Auditor's Tools Will Never Catch


## [5.17.91] - 2026-03-20
### Fixed
- fix: validate block number parameter to prevent database type casting error (#782)


## [5.17.90] - 2026-03-19
### Fixed
- fix(pipeline): filter stop words after stemming to catch plurals (#779)
- fix(pipeline): add domain stop words to prevent false positive dedup (#777)


## [5.17.89] - 2026-03-19
### Fixed
- feat(pipeline): post-draft semantic dedup + enriched feature tip titles (#775)


## [5.17.88] - 2026-03-18
### Fixed
- fix(pipeline): align slot detection ranges with timer schedule (#770)
- fix(pipeline): prevent scheduling tweets in the past (#769)
- feat(pipeline): semantic dedup for tweet source selection (#768)


## [5.17.87] - 2026-03-18
### Fixed
- fix(pipeline): use fetch+merge instead of pull in promote-blog (#767)
- fix: eliminate N+1 query in blockSync workspace browser sync update (#760)


## [5.17.86] - 2026-03-18
### Fixed
- fix(pipeline): use --autostash on promote-blog git pull
- docs: note that blog/landing auto-deploys on push to develop
- fix(blog): regenerate EIP-8130 cover images with blue-themed chips
- docs: add llms.txt update instructions to CLAUDE.md and LANDING.md
- feat(blog): auto-regenerate llms.txt on article publish
- feat(seo): add llms.txt for landing and blog
- chore: gitignore superpowers skills and session artifacts


## [5.17.85] - 2026-03-18
### Fixed
- feat(landing): add 21 chain directory pages with SEO (#756)
- blog: publish — One Signature, Every Chain: EIP-8130's Protocol-Level Account Abstraction (#758)
- fix: revert pool config, fix hypertable query in processBlock, add workspace scope (#757)


## [5.17.84] - 2026-03-18
### Fixed
- fix: optimize database connection pool configuration for workspace lookups (#755)
- blog: add draft - One Signature, Every Chain: EIP-8130's Protocol-Level Account Abstraction


## [5.17.83] - 2026-03-18
### Fixed
- fix: add missing workspaceId filter in address transaction queries (#751)


## [5.17.82] - 2026-03-17
### Fixed
- fix: gracefully handle connection errors in native token balance API (#749)


## [5.17.81] - 2026-03-17
### Fixed
- fix(tweet-pipeline): newsletter scanner Claude scoring failure (#747)


## [5.17.80] - 2026-03-17
### Fixed
- docs: update Claude auth setup in MARKETING.md (#744)


## [5.17.79] - 2026-03-17
### Fixed
- docs: add feature-gated landing page reminders for ZK chains and Polygon CDK
- feat(landing): add structured data, FAQ sections, and GEO optimization (#739)


## [5.17.78] - 2026-03-17
### Fixed
- feat(landing): migrate to SSG with per-page SEO (#738)


## [5.17.77] - 2026-03-17
### Fixed
- docs: update MARKETING.md — tweet pipeline timers now deployed
- docs: update MARKETING.md — tweet pipeline timers now deployed


## [5.17.76] - 2026-03-17
### Fixed
- docs: add comprehensive MARKETING.md reference for blog + Twitter + drip pipeline
- chore(blog): remove blog-draft.yml GitHub Actions workflow
- fix(blog): add id-token permission and fix allowed_tools for claude-code-action
- fix(blog): use GH_PAT instead of GITHUB_TOKEN for project API calls


## [5.17.75] - 2026-03-17
### Fixed
- feat(tweets): add writing quality rules to draft prompt
- feat(tweets): add references, inline links, and @mentions to tweet pipeline


## [5.17.74] - 2026-03-17
### Fixed
- fix(emails): replace broken logo image with text in drip email header


## [5.17.73] - 2026-03-16
### Fixed
- fix(tweets): add humanizer rules to blog promo prompt
- fix(tweets): merge blog humanizer rules into tweet humanizer prompt
- fix(tweets): detect Claude auth errors before posting, add git pull for fresh images


## [5.17.72] - 2026-03-16
### Fixed
- fix(blog): regenerate cover image with proper text layout, improve prompt
- fix(blog): regenerate cover image without text/numbers, update prompt


## [5.17.71] - 2026-03-16
### Fixed
- fix: handle Opsgenie API failures gracefully in queue monitoring (#733)
- fix: eliminate N+1 query regression in blockSync L2 config cache detection (#731)


## [5.17.70] - 2026-03-16
### Fixed
- fix(blog+tweets): fix markdown rendering issues and tweet image text overflow


## [5.17.69] - 2026-03-16
### Fixed
- fix(deploy): improve semver rules to correctly detect minor bumps
- blog: publish — How Three Infrastructure Failures Turned a $50M Collateral Swap into $36K (#728)


## [5.17.68] - 2026-03-16
### Fixed
- fix(blog): remove duplicate ogImage key and set status to draft
- fix: replace N+1 INSERT queries in transaction logs with bulk insert (#725)


## [5.17.67] - 2026-03-16
### Fixed
- fix(blog): standardize reference format in draft prompt
- fix(blog): standardize first reference in the-commerce-layer-erc-8183
- fix(blog): standardize reference format to plain markdown links
- fix(twitter): promo tweets include transition phrase before link
- blog: publish — How Three Infrastructure Failures Turned a $50M Collateral Swap into $36K (#727)
- fix(twitter): check article is live before posting promo tweet
- fix(twitter): enforce uppercase I and sentence-start capitalization in tweets
- fix(twitter): promote-blog.sh uses proper log file instead of /dev/stderr
- feat(twitter): slot 4 skips articles published within 48h
- chore: add .promoted-articles to gitignore
- feat(twitter): call promote-blog.sh from publish timer
- feat(twitter): add blog promo tweet script
- feat(twitter): add blog promo tweet hook generation prompt
- fix(twitter): blog-worthy newsletter stories skip tweet thread
- blog: add cover and OG images for 50m-defi-routing-failure
- blog: add draft - How Three Infrastructure Failures Turned a $50M Collateral Swap into $36K
- fix(twitter): scanner matches forwarded newsletters, tracks processed threads locally
- feat(blog): check for newsletter blog candidates before card picking
- feat(twitter): slot 3 checks newsletter source before product tips
- feat(twitter): add systemd units for newsletter scanner
- feat(twitter): add newsletter scanner script
- feat(twitter): add newsletter scoring prompt for scan pipeline
- feat: add GH issue error reporting to tweet and blog pipelines
- docs: strengthen credential security warning in CLAUDE.md
- fix: remove docs/ from git tracking
- fix: remove set -e from watchdog to prevent premature exit on empty redis results


## [5.17.66] - 2026-03-16
### Added
- External watchdog for worker crash detection with AI-powered diagnosis
- Worker heartbeat writes to Redis for external monitoring
- Auto-fix workflow support for worker-crash label

### Fixed
- Include emails directory in backend Docker image

## [5.17.65] - 2026-03-16
### Fixed
- fix: handle TLS connection errors in updateExplorerSyncingProcess job (#720)
- fix: add emails directory to Docker build
- feat: replace Playwright image generator with Gemini API (#718)


## [5.17.64] - 2026-03-16
### Fixed
- fix: clear redis mocks in queueMonitoring test beforeEach (#717)
- feat: marketing pipeline (drip emails, twitter, PostHog tracking) (#707)
- ui: widen RPC URL input field on landing homepage (#716)


## [5.17.63] - 2026-03-16
### Fixed
- fix: throttle legacy Redis key cleanup to reduce N+1 queries (#715)
- fix: optimize activeWalletCount API by reducing unnecessary JOINs in workspace auth (#713)


## [5.17.62] - 2026-03-16
### Fixed
- Change publication date and status for blog post


## [5.17.61] - 2026-03-16
### Fixed
- fix: include workspace id in processTransactionTrace job query (#711)
- fix: include workspace id in processTransactionTrace query to prevent global update error (#710)


## [5.17.60] - 2026-03-15
### Fixed
- fix: optimize /api/blocks endpoint performance by using direct DB query (#701)


## [5.17.59] - 2026-03-15
### Fixed
- Change publication date to March 14, 2026 (#706)


## [5.17.58] - 2026-03-15
### Fixed
- perf: optimize batchBlockDelete by replacing complex nested joins with focused queries (#699)
- fix: eliminate N+1 query in POST /api/transactions endpoint (#675)


## [5.17.57] - 2026-03-14
### Fixed
- fix: optimize RPC balance queries to prevent consecutive HTTP calls (#705)


## [5.17.56] - 2026-03-14
### Fixed
- fix: optimize updateExplorerSyncingProcess database query performance (#703)


## [5.17.55] - 2026-03-14
### Fixed
- fix: parallelize independent operations in integrityCheck (#698)


## [5.17.54] - 2026-03-14
### Fixed
- fix: add null check for req.body.data in POST /api/users (#695)


## [5.17.53] - 2026-03-14
### Fixed
- fix: add wildcard TLS cert for *.tryethernal.com subdomains
- feat(blog): auto-update project board on publish (#693)
- fix(blog): guard PR step on publish outputs (#692)
- fix(blog): use GH_PAT for publish workflow to bypass branch protection (#691)
- blog: publish — The Shape-Shifting Agent: Mutable Configuration Is Ethereum's Next AI Security Problem (#690)
- fix(blog): publish via PR instead of direct push (#689)


## [5.17.52] - 2026-03-14
### Fixed
- fix: improve processBlock performance by eliminating expensive JOINs (#688)
- fix: optimize removeStalledBlock query performance (#687)
- fix: drop invalid transactions index causing 20+ second UPDATE queries (#686)


## [5.17.51] - 2026-03-14
### Fixed
- fix: add missing foreign key indexes to token_transfers table (#681)


## [5.17.50] - 2026-03-13
### Fixed
- fix: optimize processTransactionTrace query to reduce JOIN complexity (#679)


## [5.17.49] - 2026-03-13
### Fixed
- fix: eliminate N+1 queries in blockSync by restoring L2 config JOINs (#677)


## [5.17.48] - 2026-03-13
### Fixed
- fix: increase timeout for RPC block fetch operations to prevent timeouts (#673)
- fix(blog): shorten description to ≤160 chars, add build validation to pipeline (#672)


## [5.17.47] - 2026-03-13
### Fixed
- feat: PostHog analytics for blog and landing page (#670)


## [5.17.46] - 2026-03-13
### Fixed
- fix: remove projects_v2_item trigger from blog-publish workflow
- fix: optimize blockSync workspace query by deferring L2 config loading (#650)
- fix: prevent Sentry noise from expected RPC rate limiting (#660)
- fix: handle debug_traceTransaction RPC failures gracefully (#657)
- fix: increase timeout for debug_traceTransaction calls to prevent regression (#669)
- fix: add missing blockId indexes to transactions table (#649)


## [5.17.45] - 2026-03-13
### Fixed
- blog: regenerate covers with explicit flow labels
- blog: regenerate cover images with consistent style
- fix(blog): improve cover image generation prompt to match existing style
- fix(blog): improve cover image generation prompt to match existing style
- blog: regenerate cover images to match existing style


## [5.17.44] - 2026-03-13
### Fixed
- fix: restore ERC-20 token transfer processing (#666)


## [5.17.43] - 2026-03-13
### Fixed
- fix: handle all 'failed response' errors from Hyperliquid (#664)


## [5.17.42] - 2026-03-12
### Fixed
- fix: handle ethers.js "failed response" errors for Hyperliquid rate limiting (#662)
- blog: add draft - The Commerce Layer: How ERC-8183 Makes AI Agent Payments Verifiable
- fix(blog): trim whitespace from article-path extraction in pipeline
- fix(blog): trim whitespace from article-path extraction in pipeline


## [5.17.41] - 2026-03-12
### Fixed
- Merge feature/blog-stack: 3-phase blog pipeline
- blog: add cover images for the-shape-shifting-agent-erc-8172
- feat(blog): 3-phase pipeline with research, draft, and humanize prompts
- blog: remove V1 and V2 test articles, keep V3
- fix: handle HTTP 429 rate limiting in debug_traceTransaction calls (#656)
- blog: fix references in v3 draft (strip inline SVG)
- blog: add draft articles from pipeline v2 and v3 tests
- fix: resolve N+1 query regression in processBlock job (#658)
- fix(blog): add failure() to reset step condition
- fix(blog): pin claude-code-action to commit SHA
- fix(blog): use git commit -F for safe title handling in publish workflow
- fix(blog): address Greptile review round 10
- fix(blog): address Greptile review round 9
- docs: use check-runs API for Greptile review monitoring
- fix(blog): check GraphQL errors in setProjectFields
- fix(blog): address Greptile review round 7
- fix(blog): remove Ghost/Inkwell references from remaining blog skills
- fix(blog): remove Ghost references from blog:draft skill
- fix(blog): check GraphQL errors in setArticlePath
- fix(blog): address Greptile review round 6
- fix(blog): check GraphQL errors in updateCardStatus + fix null body handling
- feat(blog): add OG images (1200x630) and enforce description length
- fix(blog): warn when GitHub API per_page=50 cap is hit
- docs: comprehensive code review instructions in CLAUDE.md
- fix(blog): address Greptile review round 4
- docs: add reaction rule to code review instructions
- fix(blog): pass event payload fields via env to prevent expression injection
- fix(blog): move card to Researched before Claude run in draft.sh
- fix(blog): address Greptile review round 3
- fix(blog): address Greptile review round 2
- fix(blog): address Greptile review findings
- docs: add blog pipeline to CLAUDE.md quick reference
- fix(blog): use OAuth token instead of API key for claude-code-action
- refactor(blog): extract shared collectProposals helper for EIP/ERC collectors
- feat(blog): draft directly to develop, publish via project board
- docs: add blog pipeline section to README
- feat(blog): add trend scanning pipeline with GitHub Projects integration
- fix(blog): switch OG images to PNG for Twitter card support, add blog.tryethernal.com redirect


## [5.17.40] - 2026-03-12
### Fixed
- fix: configure RPC provider timeout to prevent hanging calls (#652)


## [5.17.39] - 2026-03-12
### Fixed
- blog: regenerate cover images with brighter background
- blog: regenerate cover images for who-evaluates-the-agent-erc-8183


## [5.17.38] - 2026-03-12
### Fixed
- blog: add draft — Who Evaluates the Agent? The Hardest Problem in Onchain AI Commerce
- fix: make blog draft prompt fully autonomous
- fix: make blog pipeline env file path configurable
- fix: handle ethers.js response processing errors for large blocks (#646)
- fix: remove blog-draft GitHub Actions workflow
- fix: optimize removeStalledBlock performance with workspaceId query optimization (#645)
- fix: optimize processBlock query performance (#642)
- fix: eliminate complex JOIN query in increaseStripeBillingQuota job (#644)
- fix: accept slug or auto-pick oldest draft in blog-publish workflow


## [5.17.37] - 2026-03-12
### Fixed
- fix: eliminate N+1 query in blockSync L2 config loading (#638)
- fix: eliminate N+1 database query regression in blockSync cached path (#637)
- Blog trend scanning pipeline (#622)
- fix: increase postgres health check timeout from 5s to 10s


## [5.17.36] - 2026-03-12
### Fixed
- fix: add id-token:write permission to infra-auto-remediation workflow


## [5.17.35] - 2026-03-12
### Fixed
- fix: eliminate N+1 workspace query in blockSync cached path (#628)
- feat: infrastructure health monitoring & auto-remediation (#606)


## [5.17.34] - 2026-03-12
### Fixed
- fix: eliminate N+1 query regression in blockSync with cached workspace (#627)
- fix: reduce N+1 Redis calls in queue monitoring (#626)


## [5.17.33] - 2026-03-11
### Fixed
- fix(blog): switch OG images to PNG for Twitter card support, add blog.tryethernal.com redirect (#608)


## [5.17.32] - 2026-03-11
### Fixed
- fix(blog): wrap landing handler to fix blog routing priority

## [5.17.31] - 2026-03-11
### Fixed
- feat: replace Ghost blog with Astro app at /blog (#593)


## [5.17.30] - 2026-03-11
### Fixed
- fix: use Sentry v8-compatible tracesSampler API to fix app crash


## [5.17.29] - 2026-03-11
### Fixed
- fix: remove CONCURRENTLY from hypertable index migration (#603)
- fix: limit BullMQ stacktrace storage to prevent Redis OOM (#604)


## [5.17.28] - 2026-03-11
### Fixed
- fix: resolve Redis OOM causing Sentry infrastructure outage (#601)


## [5.17.27] - 2026-03-11
### Fixed
- fix: add removeOnFail configuration to prevent Redis OOM (#599)


## [5.17.26] - 2026-03-10
### Fixed
- docs: clarify PostgreSQL database requirement in prerequisites (#597)


## [5.17.25] - 2026-03-10
### Fixed
- fix: remove non-existent workspace.settings from processBlock job (#595)


## [5.17.24] - 2026-03-10
### Fixed
- fix: optimize blockSync database query performance (#592)


## [5.17.23] - 2026-03-10
### Fixed
- refactor: split CLAUDE.md into slim core + on-demand reference files
- fix: sample 100% of API requests in Sentry for slow query detection
- fix: add index on token_transfer_events(workspaceId, tokenType) for slow tokenTransfers query (#590)


## [5.17.22] - 2026-03-10
### Fixed
- fix: remove wsPath from Pusher config to prevent double /app prefix in WSS URL (#589)
- fix: eliminate N+1 query pattern in blockSync workspace lookup (#566)
- fix: optimize processBlock job database queries (#567)
- fix: eliminate N+1 query in blockSync job for Orbit withdrawals (#579)


## [5.17.21] - 2026-03-10
### Fixed
- fix: add compound index to optimize transaction queries (#587)
- fix: eliminate N+1 Redis pattern in queueMonitoring by conditionally fetching failed jobs (#585)
- fix: preserve WebSocket path when routing to Soketi (#586)


## [5.17.20] - 2026-03-10
### Fixed
- fix: eliminate N+1 Redis pattern in queueMonitoring by batching getFailed calls (#581)
- fix: optimize blockSync transaction access to prevent N+1 queries (#580)


## [5.17.19] - 2026-03-10
### Fixed
- fix: optimize billing quota query performance (#574)
- fix: eliminate N+1 query in block processing (#575)
- fix: optimize processTokenTransfer query performance (#573)


## [5.17.18] - 2026-03-10
### Fixed
- fix: increase stall tolerance for high-priority BullMQ jobs (#569)


## [5.17.17] - 2026-03-10
### Fixed
- fix: eliminate N+1 query pattern in storeTokenBalanceChanges (#562)


## [5.17.16] - 2026-03-09
### Fixed
- fix: optimize receiptSync performance by lazy loading orbit/OP configs (#558)


## [5.17.15] - 2026-03-09
### Fixed
- fix: add continue-on-error to conversation streamer steps
- feat: Claude sessions dashboard with real-time streaming (#554)
- fix: optimize Workspace query in blockSync job to reduce query time (#557)


## [5.17.14] - 2026-03-09
### Fixed
- fix: increase timeout for external API calls in job processing (#552)


## [5.17.13] - 2026-03-09
### Fixed
- fix: remove transactions_state_idx migration (partial index already exists)
- fix: optimize OP batch transaction lookup to prevent O(n²) performance regression (#550)

## [5.17.12] - 2026-03-09
### Fixed
- fix: optimize workspace query in blockSync to reduce excessive joins (#542)
- fix: prevent race condition in transaction receipt creation (#548)
- fix: add transactions.state concurrent index, document large table rules (#544)
- fix: handle null receipts gracefully in receiptSync job (#547)


## [5.17.11] - 2026-03-09
### Fixed
- fix: eliminate N+1 Redis pattern by batching getFailed() calls in queueMonitoring (#541)
- fix: limit completed jobs fetched in queueMonitoring to prevent N+1 queries (#538)
- fix: increase lock duration for low priority workers to prevent batchBlockDelete stalls (#539)
- chore: remove Hetzner maintenance banner and page (#536)
- fix: add claude[bot] to allowed_bots for triage-and-fix (#535)


## [5.17.10] - 2026-03-09
### Fixed
- fix: allow scanner-created issues to trigger auto-fix pipeline (#528)


## [5.17.9] - 2026-03-09
### Fixed
- fix: improve scanner efficiency, fix auto-resolve, increase max-turns (#525)


## [5.17.8] - 2026-03-09
### Fixed
- fix: verify review comments before reacting with emoji (#521)
- fix: combine scanners into single hourly job, fix statsPeriod, add regression priority (#522)
- fix: optimize blockSync DB queries to reduce latency from 130ms+ to <50ms (#519)


## [5.17.7] - 2026-03-09
### Added
- Batch deploy workflow for sentry auto-fix pipeline (#514)

### Fixed
- Harden sentry pipeline with dedup check, confidence gate, stagger, and stuck PR recovery (#518, #520)
- Optimize Redis queries in queueMonitoring job to eliminate N+1 pattern (#512)
- Add gasPrice null safety check before Transaction.bulkCreate (#495)


## [5.17.6] - 2026-03-09
### Fixed
- fix: replace virtual field with actual database column in Transaction query (#517)


## [5.17.5] - 2026-03-09
### Fixed
- fix: use actual database column instead of virtual field in Transaction query (#516)


## [5.17.4] - 2026-03-09
### Fixed
- fix: optimize removeStalledBlock job database queries (#510)


## [5.17.3] - 2026-03-09
### Fixed
- fix: add 30-second timeout for RPC calls in processBlock job (#511)
- fix: add null check in _sanitize function to prevent TypeError (#509)
- fix: send Claude conversation log to sentry dashboard webhook
- Hetzner maintenance banner and page (March 10) (#508)
- fix: route /webhooks* to backend in Caddy and allow scanner issues in auto-fix
- chore: change performance scan to daily at 6am UTC
- feat: add performance scanning to Sentry scanner workflow
- fix: add id-token permission and remove deprecated direct_prompt from sentry scanner
- docs: update CLAUDE.md with CI migrations and Redis/BullMQ gotcha
- ci: run database migrations automatically before deploy


## [5.17.2] - 2026-03-09
### Fixed
- fix: add null check in _sanitize function to prevent TypeError (#509)
- fix: send Claude conversation log to sentry dashboard webhook
- Hetzner maintenance banner and page (March 10) (#508)
- fix: route /webhooks* to backend in Caddy and allow scanner issues in auto-fix
- chore: change performance scan to daily at 6am UTC
- feat: add performance scanning to Sentry scanner workflow
- fix: add id-token permission and remove deprecated direct_prompt from sentry scanner
- docs: update CLAUDE.md with CI migrations and Redis/BullMQ gotcha
- ci: run database migrations automatically before deploy


## [5.17.0] - 2026-03-09
### Added
- Sentry proactive scanner and auto-fix pipeline dashboard (#502)

### Fixed
- Clean up legacy BullMQ priority keys to prevent Redis OOM (#503)
- Improved sentry auto-fix pipeline error handling and transient error guidance


## [5.16.17] - 2026-03-06
### Fixed
- fix: add error handling for database connection failures in processBlock job (#498)
- fix: handle database connection errors in updateExplorerSyncingProcess job (#480)
- fix: prevent race condition in safeCreateOrUpdateContract causing unique constraint error (#500)
- fix: prevent database connection timeouts in increaseStripeBillingQuota job (#499)
- fix: handle invalid JSON in processTransactionError job (#494)


## [5.16.16] - 2026-03-06
### Fixed
- fix: handle database connection errors in updateExplorerSyncingProcess job (#480)
- fix: prevent race condition in safeCreateOrUpdateContract causing unique constraint error (#500)
- fix: prevent database connection timeouts in increaseStripeBillingQuota job (#499)
- fix: handle invalid JSON in processTransactionError job (#494)
- fix: handle database connection errors in Explorer quota methods (#490)
- fix: add retry logic for database connection errors in removeStalledBlock (#492)
- fix: apply gasPrice fallback in bulk transaction creation (#482)


## [5.16.15] - 2026-03-06
### Fixed
- fix: prevent race condition in safeCreateOrUpdateContract causing unique constraint error (#500)
- fix: prevent database connection timeouts in increaseStripeBillingQuota job (#499)


## [5.16.14] - 2026-03-06
### Fixed
- fix: prevent database connection timeouts in increaseStripeBillingQuota job (#499)
- fix: handle invalid JSON in processTransactionError job (#494)


## [5.16.13] - 2026-03-06
### Fixed
- fix: handle invalid JSON in processTransactionError job (#494)
- fix: handle database connection errors in Explorer quota methods (#490)
- fix: add retry logic for database connection errors in removeStalledBlock (#492)
- fix: apply gasPrice fallback in bulk transaction creation (#482)
- fix: add missing transaction parameters in safeCreatePartialBlock (#483)


## [5.16.12] - 2026-03-06
### Fixed
- fix: handle database connection errors in Explorer quota methods (#490)
- fix: add retry logic for database connection errors in removeStalledBlock (#492)
- fix: apply gasPrice fallback in bulk transaction creation (#482)
- fix: add missing transaction parameters in safeCreatePartialBlock (#483)


## [5.16.11] - 2026-03-06
### Fixed
- fix: add retry logic for database connection errors in removeStalledBlock (#492)
- fix: apply gasPrice fallback in bulk transaction creation (#482)
- fix: add missing transaction parameters in safeCreatePartialBlock (#483)


## [5.16.10] - 2026-03-06
### Fixed
- fix: apply gasPrice fallback in bulk transaction creation (#482)


## [5.16.9] - 2026-03-06
### Fixed
- fix: add missing transaction parameters in safeCreatePartialBlock (#483)
- fix: add complete pool configuration to prevent database connection termination (#481)


## [5.16.8] - 2026-03-06
### Fixed
- fix: add complete pool configuration to prevent database connection termination (#481)


## [5.16.7] - 2026-03-06
### Fixed
- fix: handle null gasPrice in transactions for EIP-1559 compatibility (#472)


## [5.16.6] - 2026-03-06
### Fixed
- fix: handle RPC block size errors in ProviderConnector (#471)
- fix: remove unsupported pull_request_review_thread trigger
- fix: complete workflow_dispatch support for sentry auto-fix pipeline
- fix: restore issues.opened trigger + update CLAUDE.md sentry docs
- feat: detect Sentry regressions and link to previous fix PRs
- fix: move Sentry resolution after deploy to avoid regression reopening
- feat: resolve Sentry issue when fix PR is merged
- fix: debounce process-review to handle rapid Greptile events
- fix: dead code in Tracer error handling + workflow thread trigger


## [5.16.5] - 2026-03-06
### Fixed
- fix: handle RPC rate limiting and block size errors gracefully (#461)
- fix: validate number input in searchForNumber to prevent database error (#462)
- fix: WebSocket 404 error - add path prefix for Caddy routing (#460)
- fix: process-review job triggers and bash syntax error
- fix: prevent duplicate Sentry Auto-Fix workflow runs


## [5.16.4] - 2026-03-06
### Fixed
- fix: validate number input in searchForNumber to prevent database error (#462)
- fix: WebSocket 404 error - add path prefix for Caddy routing (#460)
- fix: process-review job triggers and bash syntax error
- fix: prevent duplicate Sentry Auto-Fix workflow runs


## [5.16.3] - 2026-03-06
### Fixed
- fix: WebSocket 404 error - add path prefix for Caddy routing (#460)
- fix: process-review job triggers and bash syntax error
- fix: prevent duplicate Sentry Auto-Fix workflow runs


## [5.16.2] - 2026-03-06
### Fixed
- Add proper landing page images (avatars, NFTs) blocked by .git/info/exclude rules
- Revert accidental landing page component regression

## [5.16.1] - 2026-03-06
### Fixed
- Reduce Sentry trace/profile sample rate from 100% to 10% to prevent Relay overload
- Optimize blockSync DB query performance with fast path for sequential blocks
- Add null check in getWorkspaceBlock to prevent TypeError
- Wait for CI checks before merging sentry auto-fix PRs
- Use PAT for merge/deploy steps to bypass branch protection

### Changed
- Make sentry auto-fix merge/deploy conditional on Claude's review assessment
- Restrict sentry workflow to trusted senders only

## [5.16.0] - 2026-03-06
### Added
- Automated Sentry error triage and fix pipeline via GitHub Actions

## [5.15.2] - 2026-03-05
### Added
- Sentry queue monitoring spans (`queue.publish`/`queue.process`) for BullMQ workers
- Frontend Sentry build args in Dockerfile.caddyfile and CI workflow

## [5.15.1] - 2026-03-04
### Changed
- Fix pricing page to match actual DB plan capabilities (Starter/Team/App Chain)
- Add transaction quota pill to pricing cards
- Add Use Cases mega dropdown to navbar (Developers, Teams, App Chains)
- Reorder navbar: Features / Integrations / Use Cases / Pricing / Contact
- Rewrite Developers, Teams, and App Chains pages with browser preview mockups

## [5.15.0] - 2026-03-04
### Changed
- Add composite DB indexes for transaction_logs and token_transfers hot-path queries
- Parallelize RPC calls in balance queries and contract standard detection (2-4x faster)
- Split high and medium priority workers into separate processes for event loop isolation
- Replace N+1 queries with bulk operations in OP/Orbit finalization and deposit linking jobs
- Add cross-job LRU bytecode cache for Tracer (60-80% fewer eth_getCode RPC calls)
- Decouple OP batch detection from blockSync into separate medium-priority job
- Increase V2 DEX batch insert size from 10 to 500
- Filter explorerSyncCheck to only load active explorers
- Cursor-based pagination for reprocessWorkspaceTransactionTraces/Errors
- Move L2 finalization jobs to medium priority, removeStalledBlock to high

### Fixed
- Update README and fix Makefile for self-hosted setup

## [5.14.4] - 2026-03-04
### Changed
- Remove unused frontend Soketi env vars, derive WebSocket params from window.location
- Remove dead API_ENDPOINT, SERVE_FRONTEND, and MIXPANEL_API_TOKEN env vars
- Make APP_URL optional for cloud deployments (derived from APP_DOMAIN)
- Merge high and medium priority workers into single process, reducing Fly.io machines from 5 to 4

## [5.14.3] - 2026-03-04
### Changed
- Serve both landing and app frontend from Caddy on Fly.io, fully removing Netlify dependency
- Fix app.ethernal.com references to app.tryethernal.com in landing site

## [5.14.2] - 2026-03-04
### Changed
- Serve landing site directly from Caddy on Fly.io, removing Netlify dependency
- Add PostHog and Sentry proxy rules to Caddyfile

## [5.14.1] - 2026-03-04
### Changed
- Switch Netlify deploy from app frontend to landing site

## [5.14.0] - 2026-03-04
### Added
- Landing site with Vue 3 + Vuetify (marketing pages, pricing, integration pages, L2 support pages)
- Mobile-responsive feature showcase, integration pages, and pricing cards
- Demo explorer form with RPC URL validation
- Brand kit specification and product marketing context

### Changed
- Docker compose dev ports remapped to 8000 range to avoid OrbStack conflicts

## [5.13.3] - 2026-03-03
### Fixed
- OP deposits page showing value unit twice (e.g. "2.1 ether ether")
- OP deposits page L1 transaction hash not copiable

### Changed
- Removed redundant Status column from OP deposits page (L2 Transaction column already shows pending state)

## [5.13.2] - 2026-03-03
### Fixed
- Custom L1 parent sync processes not recovering after PM2 restarts

## [5.13.1] - 2026-03-03
### Fixed
- OP Stack log listener and Orbit log listener not starting due to missing scripts in PM2 Docker image

## [5.13.0] - 2026-03-03
### Added
- OP Stack deposit detection via dedicated log listener, catching deposits through intermediary contracts (e.g. L1StandardBridge) that were previously missed

## [5.12.6] - 2026-03-02
### Fixed
- OP Stack settings update failing with "Selected parent workspace is not a valid L1 parent" for custom L1 parents

## [5.12.5] - 2026-03-02
### Fixed
- Block confirmations on transaction page now update in real-time instead of staying fixed at page load value

## [5.12.4] - 2026-03-02
### Changed
- Faster receipt syncing with batch RPC calls and inline storage for small blocks
- Reduced database load during receipt sync by caching workspace data across jobs

## [5.12.3] - 2026-03-02
### Changed
- Optimized batch block sync for smaller chunks, pre-filtering, and reduced database load

## [5.12.2] - 2026-02-27
### Changed
- Better queue monitoring

## [5.12.1] - 2026-02-27
### Changed
- Better queue monitoring

## [5.12.0] - 2026-01-22
### Added
- Custom L1 network for Orbit/OP chains

## [5.11.1] - 2026-01-09
### Changed
- We now collect rpc errors in more places for faster detection of unreachable rpcs

## [5.11.0] - 2026-01-09
### Added
- More efficient system to track and deactivate unreachable rpcs. Will save resources for pm2 instances

## [5.10.1] - 2026-01-09
### Changed
- Selection of parent workspace for OP stack is easier for user. They can just pick the network, we handle picking our workspace internally.

## [5.10.0] - 2026-01-09
### Added
- Op stack full support. Easy to setup, just go to the settings page of your explorer, "Op Stack" tab, fill out contract addresses, and indexing will start right away. 
Explorer will track all OP related informations:
  - L1 => L2 deposits
  - L2 => L1 withdrawals
  - Batches with included blocks, transactions, blob, etc...
  - State output with proposer, dispute info, etc...

## [5.9.24] - 2025-12-04
### Changed
- Allow all chain params

## [5.9.23] - 2025-09-11
### Changed
- Avoid unnessary trace processing

## [5.9.22] - 2025-09-11
### Fixed
- Better trace step detroy when destroying a proctransaction

## [5.9.21] - 2025-09-11
### Fixed
- Handle token transfer deletion when reverting partial block

## [5.9.20] - 2025-09-11
### Fixed
- Receipt sync

## [5.9.19] - 2025-09-11
### Fixed
- Contract verification insertion

## [5.9.18] - 2025-09-11
### Fixed
- Contract deletion

## [5.9.17] - 2025-09-11
### Fixed
- Contract deletion

## [5.9.16] - 2025-09-11
### Fixed
- Workspace cleanup on delete

## [5.9.15] - 2025-09-11
### Fixed
- Transaction trace processing

## [5.9.14] - 2025-09-11
### Fixed
- Orbit data deletion

## [5.9.13] - 2025-09-11
### Fixed
- Orbit data deletion
- Token transfer backfilling^

## [5.9.12] - 2025-09-11
### Fixed
- Block deletion (token transfers)

## [5.9.11] - 2025-09-11
### Fixed
- Block deletion (dex pool reserves)

## [5.9.10] - 2025-09-11
### Fixed
- Tagging

## [5.9.9] - 2025-09-11
### Fixed
- Block deletion

## [5.9.8] - 2025-09-11
### Fixed
- Domain name setup

## [5.9.7] - 2025-09-11
### Fixed
- Accidentally broke email job

## [5.9.6] - 2025-09-09
### Fixed
- PM2

## [5.9.5] - 2025-09-09
### Fixed
- Fly file

## [5.9.4] - 2025-09-09
### Fixed

- Docker
## [5.9.3] - 2025-09-08
### Fixed
- Docker

## [5.9.2] - 2025-09-08
### Fixed
- Deployment

## [5.9.1] - 2025-09-08
### Changed
- Hide "More" sections for non-orbit configs

## [5.9.0] - 2025-09-08
### Added
- Orbit tracking:
 - Batches
 - Withdrawals / Claim
 - Deposits

## [5.8.2] - 2025-09-02
### Changed
- Optional IC

## [5.8.1] - 2025-08-23
### Changed
- Improve token transfers UI for NFTs

## [5.8.0] - 2025-08-23
### Changed
- Better token type detection

### Fixed
- Bug when displaying call results with 0/false

## [5.7.3] - 2025-08-23
### Changed
- Switched to Mailjet

## [5.7.2] - 2025-08-13
### Fixed
- Self hosted env file generation

## [5.7.1] - 2025-08-13
### Fixed
- Frontend tests

## [5.7.0] - 2025-08-13
### Changed
- Switched to Mailgun

## [5.6.10] - 2025-08-04
### Fixed
- Tentative fix for wallet mismatch

## [5.6.9] - 2025-08-04
### Fixed
- Contract interaction result display

## [5.6.8] - 2025-08-04
### Fixed
- Contract interaction result display

## [5.6.7] - 2025-08-04
### Changed
- Clearer "To" label on transaction pages

## [5.6.6] - 2025-08-04
### Fixed
- Contract interaction result display

## [5.6.5] - 2025-08-02
### Changed
- Default baseFeePerGas if it doesn't exist

## [5.6.4] - 2025-08-02
### Changed
- Better duplicate insertion handling

## [5.6.3] - 2025-08-02
### Fixed
- Logging

## [5.6.2] - 2025-08-02
### Added
- Error logging

## [5.6.1] - 2025-08-02
### Fixed
- Receipt sync edge case bugs

## [5.6.0] - 2025-08-01
### Added
- Gradual "Top Accounts" page release

### Changed
- Better check if we should process token transfer

## [5.5.12] - 2025-08-01
### Fixed
- Address header stats display

## [5.5.11] - 2025-07-31
### Added
- Toggle for native token processing

## [5.5.10] - 2025-07-31
### Changed
- Improved token transfer processing job (better performances)
- Improved token transfer backfilling job

## [5.5.9] - 2025-07-30
### Fixed
- Navbar fix

## [5.5.8] - 2025-07-30
### Fixed
- Native token transfer backfilling edge case

## [5.5.7] - 2025-07-30
### Fixed
- Various counts on address page
- Token transfers list bug

## [5.5.6] - 2025-07-30
### Fixed
- HashLink component edge cases bugs
- Token transfers list bug

## [5.5.5] - 2025-07-29
### Fixed
- Tests

## [5.5.4] - 2025-07-29
### Fixed
- Tests

## [5.5.3] - 2025-07-29
### Fixed
- Decoded transaction log display

## [5.5.2] - 2025-07-29
### Changed
- No alternate links for native tokens

## [5.5.1] - 2025-07-28
### Changed
- Native tokens are not clickable

## [5.5.0] - 2025-07-28
### Added
- Native token transfers indexing

### Fixed
- Issue when displaying some transactions to field in the overview page

## [5.4.18] - 2025-07-28
### Fixed
- Token name in token transfer lists

## [5.4.17] - 2025-07-28
### Fixed
- Tests

## [5.4.16] - 2025-07-28
### Changed
- Better contract name display

## [5.4.15] - 2025-07-28
### Changed
- Improved token transfer list design

## [5.4.14] - 2025-07-28
### Changed
- Displayed contract name 

### Added
- Chip next to transaction status

## [5.4.13] - 2025-07-28
### Fixed
- Display method name in transaction list

## [5.4.12] - 2025-07-22
### Changed
- Display created contract info on block transaction list

## [5.4.11] - 2025-07-22
### Fixed
- Incorrect display of "token tracker" label

## [5.4.10] - 2025-07-22
### Changed
- Display created contract name + verification chip

## [5.4.9] - 2025-07-18
### Changed
- Display created contract address on tx list

## [5.4.8] - 2025-07-18
### Changed
- Host check

## [5.4.7] - 2025-07-18
### Changed
- Host check

## [5.4.6] - 2025-07-18
### Changed
- Host check

## [5.4.5] - 2025-07-18
### Changed
- Host check

## [5.4.4] - 2025-07-18
### Changed
- Host check

## [5.4.3] - 2025-07-18
### Changed
- Redeploy

## [5.4.2] - 2025-07-18
### Fixed
- Tests

## [5.4.1] - 2025-07-18
### Fixed
- Contract verification for hosts not going through Approximated

## [5.4.0] - 2025-07-15
### Changed
- Frontend RPC server is now exposed in the UI & API

## [5.3.16] - 2025-07-12
### Fixed
- Chain id hotfix

## [5.3.15] - 2025-07-05
### Changed
- Caddy config

## [5.3.14] - 2025-07-05
### Changed
- Caddy config

## [5.3.13] - 2025-07-05
### Added
- Caddy config

## [5.3.12] - 2025-07-05
### Fixed
- L1 block link styling

## [5.3.11] - 2025-07-05
### Fixed
- Alignments issue on small screens on transaction page

## [5.3.10] - 2025-07-04
### Fixed
- tryethernal.com subdomains displayed in the explorer details pages

## [5.3.9] - 2025-07-04
### Fixed
- tryethernal.com subdomains displayed in the explorers list

## [5.3.8] - 2025-07-04
### Fixed
- tryethernal.com subdomains displayed in the explorers list
- Cleaner & simpler explorer creation internal frontend flow

## [5.3.7] - 2025-07-04
### Fixed
- Tests

## [5.3.6] - 2025-07-04
### Removed
- Broken counter API

## [5.3.5] - 2025-07-03
### Fixed
- Password reset bug

## [5.3.4] - 2025-07-02
### Fixed
- Demo migration redirection bug

## [5.3.3] - 2025-07-02
### Fixed
- Bugs related to demo migration

## [5.3.2] - 2025-07-02
### Fixed
- Bugs related to demo migration

## [5.3.1] - 2025-07-02
### Fixed
- Bugs related to plan switching

## [5.3.0] - 2025-07-02
### Added
- Support for a free public explorer plan

## [5.2.19] - 2025-06-15
### Fixed
- Address stats endpoint

## [5.2.18] - 2025-06-15
### Changed
- Better UI for embedded demo setup

## [5.2.17] - 2025-06-15
### Changed
- Slide fields instead of modal window to ask for email in embedded demo setup

## [5.2.16] - 2025-06-13
### Added
- Ask for email when creating a demo explorer

## [5.2.15] - 2025-06-11
### Fixed
- Make start command was not working properly if files were already initialized

## [5.2.14] - 2025-05-15
### Fixed
- Arm64 image build permission

## [5.2.13] - 2025-05-15
### Fixed
- Fly image

## [5.2.12] - 2025-05-15
### Changed
- Improved build workflow

## [5.2.11] - 2025-05-15
### Fixed
- wss connection on saas version using custom soketi host

## [5.2.10] - 2025-05-15
### Fixed
- Vuetify 2 => 3 bug with themes

## [5.2.9] - 2025-05-14
### Fixed
- Custom theme bug

## [5.2.8] - 2025-05-14
### Added
- Debugging log

## [5.2.7] - 2025-05-13
### Fixed
- Separate fly image

## [5.2.6] - 2025-05-13
### Fixed
- Deployment fix

## [5.2.5] - 2025-05-13
### Fixed
- fly.io build

## [5.2.4] - 2025-05-13
### Fixed
- Build workflow

## [5.2.3] - 2025-05-13
### Fixed
- Build workflow

## [5.2.2] - 2025-05-13
### Fixed
- Install docker buildx before building images during deployment

## [5.2.1] - 2025-05-13
### Changed
- Update build process

## [5.2.0] - 2025-05-13
### Added
- Instructions on how to self host
- docker-compose.prod.yml that contains everything needed to self host Ethernal
- Self hosted installation scripts. `make start` should install everything.

### Changed
- Flagging for self hosted version

## [5.1.1] - 2025-04-31
### Changed
- Reduce app bar size + better styling for text there

## [5.1.0] - 2025-04-30
### Added
- Dark theme mode

## [5.0.0] - 2025-04-27
### Changed
- Massive redesign of the explorer
- Updated a lot of component with Vue 3 composition API
- Verified contract now have a file explorer
- Search bar for read/write methods
- License is changing from BSL to MIT. We really are open-source now 🚀

### Added
- Internal transactions page
- Top tokens page (ERC20/721)
- Token transfers page
- Verified contracts page
- Etherscan-like page structure
- A lot more info is now displayed on the transaction/block pages

## [4.7.0] - 2025-03-10
### Changed
- Add ads file

## [4.6.4] - 2025-03-10
### Fixed
- Significant digits

## [4.6.3] - 2025-03-10
### Fixed
- Significant digits

## [4.6.2] - 2025-03-10
### Fixed
- Reset password

## [4.6.1] - 2025-03-10
### Fixed
- Bug preventing login when no workspaces setup

## [4.6.0] - 2025-03-08
### Changed
- Resetting a workspace with a lot of data will now be done in the background + switch immediately to a new empty one

## [4.5.0] - 2025-02-28
### Changed
- Demo explorer migration modal

## [4.4.8] - 2025-02-26
### Fixed
- Removed hardcoded dev values

## [4.4.7] - 2025-02-26
### Fixed
- Avoid counter api cache

## [4.4.5] - 2025-02-26
### Added
- Limit number of demo explorers for per network id

## [4.4.4] - 2025-02-26
### Added
- Dex / Faucet / Bridge links in admin & demo explorers

## [4.4.3] - 2025-02-23
### Fixed
- Performance issues on transactions list

## [4.4.2] - 2025-02-22
### Added
- "All time" option for analytics

## [4.4.1] - 2025-02-21
### Fixed
- Gas page link typo

## [4.4.0] - 2025-02-21
### Added
- Gas page link

## [4.3.4] - 2025-02-21
### Added
- Added custom date range selector for analytics charts

## [4.3.3] - 2025-02-20
### Fixed
- Gas spender/consumer tables

## [4.3.2] - 2025-02-20
### Changed
- Optimized gas queries

## [4.3.1] - 2025-02-19
### Fixed
- Analytics charts

## [4.3.0] - 2025-02-19
### Added
- Gas analytics

## [4.2.38] - 2025-02-19
### Fixed
- Removed test value

## [4.2.37] - 2025-02-19
### Fixed
- Contract verification

## [4.2.36] - 2025-02-19
### Fixed
- Tests

## [4.2.35] - 2025-02-19
### Changed
- Cleaner gas tracker UI

## [4.2.34] - 2025-02-19
### Fixed
- Gas stats typo

## [4.2.33] - 2025-02-19
### Fixed
- Batch deletion of block events

## [4.2.32] - 2025-02-18
### Fixed
- Batch deletion of block events

## [4.2.31] - 2025-02-18
### Changed
- Gas stats formatting for very small values

## [4.2.30] - 2025-02-18
### Changed
- Better display of gas consumers and spenders % gas used

## [4.2.29] - 2025-02-18
### Changed
- Removed chart borders

## [4.2.28] - 2025-02-18
### Fixed
- Line chart tooltip

## [4.2.27] - 2025-02-18
### Fixed
- Redirects

## [4.2.26] - 2025-02-18
### Fixed
- Contract verification redirects

## [4.2.25] - 2025-02-18
### Fixed
- Contract verification redirects

## [4.2.24] - 2025-02-18
### Fixed
- Add logging

## [4.2.23] - 2025-02-18
### Fixed
- Forge contract verification

## [4.2.22] - 2025-02-18
### Changed
- Optional apikey for contract verification status endpoint

## [4.2.21] - 2025-02-18
### Fixed
- Forge contract verification

## [4.2.20] - 2025-02-18
### Fixed
- Line chart

## [4.2.19] - 2025-02-18
### Fixed
- Tests

## [4.2.18] - 2025-02-18
### Fixed
- Graphs
- Contract verification status endpoint

## [4.2.17] - 2025-02-18
### Fixed
- Tests

## [4.2.16] - 2025-02-18
### Fixed
- Contract verification status endpoint

## [4.2.15] - 2025-02-18
### Fixed
- Removed datasetIdKey from line charts

## [4.2.14] - 2025-02-18
### Fixed
- Gas tracker charts
- Gas spender/consumer tables

## [4.2.13] - 2025-02-18
### Fixed
- Fixed previous release

## [4.2.12] - 2025-02-18
### Added
- Gas tracker page soft launch

## [4.2.11] - 2025-02-16
### Fixed
- Block event creation when duplicate

## [4.2.10] - 2025-02-16
### Changed
- Disable gas analytics if the rpc doesn't support eth_feeHistory

## [4.2.9] - 2025-02-16
### Added
- Block event processing

## [4.2.8] - 2025-02-12
### Changed
- Improve blacklisted chainIds for demo explorers

## [4.2.7] - 2025-02-10
### Fixed
- ABI copy button

## [4.2.6] - 2025-02-10
### Changed
- Improved array/tuples display

## [4.2.5] - 2025-02-10
### Fixed
- Contract read method

## [4.2.4] - 2025-02-07
### Fixed
- Smartsupp config

## [4.2.3] - 2025-02-07
### Fixed
- Deploy workflow

## [4.2.2] - 2025-02-07
### Fixed
- Frontend build

## [4.2.1] - 2025-02-07
### Fixed
- Deploy workflow

## [4.2.0] - 2025-02-07
### Added
- Web3-onboard for more wallet options
- Smartsupp live chat is back in-app

## [4.1.1] - 2025-01-21
### Fixed
- Custom font

## [4.1.0] - 2025-01-21
### Added
- Customizable addresses

## [4.0.11] - 2025-01-21
### Fixed
- Transaction list debouncing

## [4.0.10] - 2025-01-21
### Fixed
- Token symbol display

## [4.0.9] - 2025-01-20
### Fixed
- Added skeleton loader on overview page stats

## [4.0.8] - 2025-01-20
### Fixed
- Count on some lists

## [4.0.7] - 2025-01-20
### Fixed
- Frontend build

## [4.0.6] - 2025-01-20
### Fixed
- Release log

## [4.0.5] - 2025-01-20
### Fixed
- Build time env variables

## [4.0.4] - 2025-01-20
### Fixed
- Netlify files

## [4.0.3] - 2025-01-20
### Fixed
- Custom sidebar links

## [4.0.2] - 2025-01-20
### Fixed
- Contract edit modal
- App initialization

### Changed
- Use envStore instead of userStore for admin checks

## [4.0.1] - 2025-01-20
### Fixed
- Backend build process

## [4.0.0] - 2025-01-18
### Changed
- Upgraded Vue2 => Vue3

## [3.51.7] - 2025-01-07
### Fixed
- Workspace reset job tests

## [3.51.6] - 2025-01-07
### Fixed
- Workspace reset job

## [3.51.5] - 2024-12-20
### Fixed
- Trace processing error handling

## [3.51.4] - 2024-12-18
### Fixed
- Bug preventing block deletion when including token balance changes

## [3.51.3] - 2024-12-18
### Fixed
- Bug prenveting block deletion when including token balance changes

## [3.51.2] - 2024-12-18
### Fixed
- Bug prenveting block deletion when including token balance changes

## [3.51.1] - 2024-12-18
### Fixed
- Bug prenveting block deletion when including token transfers

## [3.51.0] - 2024-12-17
### Changed
- Deletion mechanism

## [3.50.4] - 2024-12-17
### Fixed
- Transaction deletion bug

## [3.50.3] - 2024-12-16
### Fixed
- Tests

## [3.50.2] - 2024-12-16
### Changed
- Cache provider instances

## [3.50.1] - 2024-12-12
### Changed
- More accurate expiration date calculation

## [3.50.0] - 2024-12-12
### Added
- Auto removal of explorers based on plan property

## [3.49.12] - 2024-12-10
### Fixed
- Tests

## [3.49.11] - 2024-12-10
### Changed
- Monitor queues for processes that are within quota

## [3.49.10] - 2024-12-10
### Changed
- Stricter integrity check starter

## [3.49.9] - 2024-12-10
### Fixed
- Previous release

## [3.49.8] - 2024-12-10
### Added
- Monitoring on block sync lag

## [3.49.7] - 2024-12-10
### Added
- Queue monitoring if blocks stop being enqueued

## [3.49.6] - 2024-12-09
### Fixed
- OpsGenie integration

## [3.49.5] - 2024-12-04
### Fixed
- Queue monitoring issue

## [3.49.4] - 2024-12-04
### Changed
- Less verbose queue monitoring logs

## [3.49.3] - 2024-12-04
### Fixed
- Contract verification duplication bug
- Queue monitoring

## [3.49.2] - 2024-11-30
### Changed
- Upgraded integrity check mechanism

## [3.49.1] - 2024-11-28
### Changed
- Queue monitoring interval

## [3.49.0] - 2024-11-28
### Added
- Queue monitoring

## [3.48.14] - 2024-11-27
### Changed
- Changed stalled block job priority

## [3.48.13] - 2024-11-26
### Fixed
- Real time block UI update

## [3.48.12] - 2024-11-26
### Fixed
- Bug when trying to inserting duplicate row

## [3.48.11] - 2024-11-26
### Changed
- Stopped using individual hooks for batch inserts (otherwise sequelize doesn't use generate the correct sql statements + better performances)

## [3.48.10] - 2024-11-24
### Changed
- More efficient token balance change deduplication
- Fix bug when inserting duplicate token balance changes

## [3.48.9] - 2024-11-24
### Added
- Add unique constraint on token balance changes
- Token balance change deduplication job

## [3.48.8] - 2024-11-23
### Changed
- Improve token transfer processing performances

## [3.48.7] - 2024-11-22
### Fixed
- Bug prevening contract deletion with multiple verifications

## [3.48.6] - 2024-11-22
### Fixed
- Bug when trying to delete the transaction that deployed a contract

## [3.48.5] - 2024-11-21
### Fixed
- Bug with workspace reset parameters
- Handle issues with Ghost API

## [3.48.4] - 2024-11-21
### Fixed
- Tests

## [3.48.3] - 2024-11-21
### Fixed
- Typo
- Transaction error processing when receipt is missing

## [3.48.2] - 2024-11-21
### Fixed
- Issue when contract metadata endpoint is not available

## [3.48.1] - 2024-11-21
### Fixed
- Issue when contract metadata endpoint is not available

## [3.48.0] - 2024-11-21
### Changed
- Improve performances of transaction trace processing

## [3.47.6] - 2024-11-21
### Fixed
- Better trace error handling

## [3.47.5] - 2024-11-21
### Fixed
- Failed transaction tracing doesn't throw error if there is an issue with the rpc

## [3.47.4] - 2024-11-20
### Added
- Integrity check skipping

## [3.47.3] - 2024-11-13
### Fixed
- Chain ids list

## [3.47.2] - 2024-11-07
### Changed
- More fields available in custom transaction fields

## [3.47.1] - 2024-11-07
### Fixed
- Contract processing bug

## [3.47.0] - 2024-11-07
### Added
- Explorer volume pricing

## [3.46.0] - 2024-11-05
### Added
- Contract post-processing

## [3.45.22] - 2024-11-01
### Fixed
- Contract processing

## [3.45.21] - 2024-10-31
### Fixed
- Possible Big Number overflow

## [3.45.20] - 2024-10-31
### Fixed
- Bug when accessing explorer through a custom domain

## [3.45.19] - 2024-10-31
### Fixed
- Bug in native balance endpoint

### Changed
- Do not handled errors to Sentry

## [3.45.18] - 2024-10-31
### Fixed
- Bug in native balance endpoint

## [3.45.17] - 2024-10-31
### Fixed
- Tests

## [3.45.16] - 2024-10-31
### Fixed
- Bug when address balance is not fetched

### Changed
- Upsert contracts for better performance

## [3.45.15] - 2024-10-31
### Changed
- Handle timeout in background job

## [3.45.14] - 2024-10-31
### Changed
- Handle timeout when fetching balance

## [3.45.13] - 2024-10-31
### Changed
- Bette timeout handling

## [3.45.12] - 2024-10-31
### Fixed
- Missing extra parameter

## [3.45.11] - 2024-10-31
### Changed
- Limit tracked Sentry errors

## [3.45.10] - 2024-10-31
### Fixed
- Bug preventing explorer creation without a plan

## [3.45.9] - 2024-10-29
### Added
- Logs to debug BB integration

## [3.45.8] - 2024-10-29
### Fixed
- Log headers when using Etherscan API mode

## [3.45.7] - 2024-10-29
### Fixed
- Explorer params from ethernal-host header

## [3.45.6] - 2024-10-29
### Removed
- Sentry releases during deploy as it's causing issues

## [3.45.5] - 2024-10-29
### Fixed
- Explorer params from ethernal-host header

## [3.45.4] - 2024-10-29
### Added
- Get explorer params from ethernal-host header

## [3.45.3] - 2024-10-29
### Fixed
- Logger level

## [3.45.2] - 2024-10-29
### Added
- Headers logging

## [3.45.1] - 2024-10-29
### Added
- Netlify redirects

### Fixed
- Bug when trying to get abi from a contract through Etherscan's API

## [3.45.0] - 2024-10-29
### Added
- Etherscan endpoint API to support forge contract verification

## [3.44.0] - 2024-10-24
### Added
- Scanner contract verification now pulls up source code, compilation info, etc... and marks the contract as verified
- Buildbear scanner

## [3.43.1] - 2024-10-23
### Changed
- Add message when trace is not available in embedded component

### Fixed
- Bug preventing message from being displayed when transaction does not exist

## [3.43.0] - 2024-10-23
### Added
- Better tracing option for geth-based chains

### Fixed
- Issue with trace step display

## [3.42.31] - 2024-10-20
### Fixed
- Make sure jobs reenqueued because of rate limiting have unique ids

## [3.42.30] - 2024-10-16
### Fixed
- Bug when explorer are created from a workspace

## [3.42.29] - 2024-10-16
### Fixed
- Add not null constraint on transactions("blockId")
- Do not delete contracts when deployment transaction is deleted

## [3.42.28] - 2024-10-14
### Fixed
- Transaction safe deletion

## [3.42.27] - 2024-10-14
### Fixed
- Receipt create hooks were not triggered
- Migration to defer some fk checks at the end of the transaction

## [3.42.26] - 2024-10-14
### Fixed
- Transaction typo

## [3.42.25] - 2024-10-14
### Fixed
- Delete deployed contract when transaction is deleted

## [3.42.24] - 2024-10-14
### Fixed
- Defer foreign key constraints on delete

## [3.42.23] - 2024-10-10
### Added
- Fly deployment files

### Fixed
- Race condition when adding domains during explorer creations through the API

## [3.42.22] - 2024-10-07
### Fixed
- Allow non public plan subscription

## [3.42.21] - 2024-10-04
### Fixed
- Allow non public plan setup

## [3.42.20] - 2024-10-04
### Fixed
- 24h tx count

## [3.42.19] - 2024-10-04
### Fixed
- 24h tx count

## [3.42.18] - 2024-10-04
### Fixed
- 24h tx count

## [3.42.17] - 2024-10-04
### Fixed
- Integrity check start block number

## [3.42.16] - 2024-10-03
### Changed
- HP worker settings

## [3.42.15] - 2024-10-03
### Changed
- HP worker settings

## [3.42.14] - 2024-10-03
### Removed
- Debugging log

## [3.42.13] - 2024-10-03
### Changed
- Debuug redis

## [3.42.12] - 2024-10-03
### Changed
- Worker lock duration

## [3.42.11] - 2024-10-03
### Fixed
- Better receipt processing

## [3.42.10] - 2024-10-03
### Added
- Block processing job

## [3.42.9] - 2024-10-02
### Changed
- Run individual hooks on block/transaction creation

## [3.42.8] - 2024-10-02
### Changed
- Better raw log storing

## [3.42.7] - 2024-10-02
### Changed
- Faster receipt sync

## [3.42.6] - 2024-10-02
### Changed
- Faster block sync

## [3.42.5] - 2024-10-02
### Changed
- Adjust lock duration for high priority workers

## [3.42.4] - 2024-10-02
### Changed
- Increase lock duration for high priority workers

## [3.42.3] - 2024-10-02
### Fixed
- Client side contract processing

## [3.42.2] - 2024-10-01
### Added
- Redis connection family option

## [3.42.1] - 2024-09-26
### Fixed
- Bug in env lib

## [3.42.0] - 2024-09-26
### Changed
- Use a connection string to connect to Redis to prepare for hosting provider change (DO => upstash)

## [3.41.0] - 2024-09-23
### Added
- fromBlock parameter to the explorer creation endpoint (available on request)
- Explorer cancelation / subscription endpoints
- Embedded transaction trace endpoint

## [3.40.12] - 2024-09-19
### Fixed
- Bug with some blocks when tracing is activated

## [3.40.11] - 2024-09-17
### Changed
- Optimization when inserting blocks with a lot of transactions

## [3.40.10] - 2024-09-17
### Fixed
- Bug when calling getContractByHashedBytecode

## [3.40.9] - 2024-09-17
### Changed
- DB optimization when finding contract by hashed bytecode

## [3.40.8] - 2024-09-16
### Changed
- Better Sentry worker instrumentation

## [3.40.7] - 2024-09-14
### Changed
- Make sure rate limited receipt syncs are not duplicated

## [3.40.6] - 2024-09-14
### Changed
- More thorough payment source check

## [3.40.5] - 2024-09-12
### Fixed
- Bug preventing proper error propagation

## [3.40.4] - 2024-09-11
### Changed
- Updated UI in workspace list

## [3.40.3] - 2024-09-10
### Fixed
- Bug preventing contract verification error messages from being propagated properly to the frontend

## [3.40.2] - 2024-09-04
### Fixed
- Bug with scientific notation conversion in latest chrome/firefox versions

## [3.40.1] - 2024-09-04
### Fixed
- Bug preventing autocomplete component from refreshing properly
- Bug preventing some components from refreshing properly

## [3.40.0] - 2024-09-04
### Changed
- Optimize storage of transactions/receipts/logs

## [3.39.19] - 2024-09-03
### Fixed
- Faucet bug

## [3.39.18] - 2024-09-03
### Changed
- Reactivate Sentry PG instrumentation

## [3.39.17] - 2024-09-03
### Fixed
- Tests

## [3.39.16] - 2024-09-03
### Fixed
- Bug when trying to insert duplicate receipt
- Bug when erc721 token does not exist

## [3.39.15] - 2024-09-03
### Fixed
- Bug when user doesn't exist when checking if user can sync contract

## [3.39.14] - 2024-09-03
### Fixed
- Fix header with banner

## [3.39.13] - 2024-09-03
### Fixed
- Bug on a contract endpoint if workspace is wrong

## [3.39.12] - 2024-09-03
### Fixed
- Unit tests

## [3.39.11] - 2024-09-03
### Fixed
- Fixed height of RpcConnector component
- Fixed bug with default hidden imported libraries on verification info page

## [3.39.10] - 2024-09-02
### Fixed
- Handle requests to non-existing contracts
- Handle requests to invalid addresses for erc721 transfers

## [3.39.9] - 2024-09-02
### Fixed
- Bug on block page when block does not exist

## [3.39.8] - 2024-08-31
### Changed
- Do not throw error if block sync returns null, it means the block already exists

## [3.39.7] - 2024-08-31
### Changed
- Ignore all types of duplicate when inserting blocks

## [3.39.5] - 2024-08-31
### Fixed
- Fix bug when logs not formatted properly

## [3.39.4] - 2024-08-31
### Fixed
- Concurrency issue with block sync

## [3.39.3] - 2024-08-26
- Add instrumentation file to Dockerfile

## [3.39.2] - 2024-08-26
- Sentry API/worker instrumentation cleanup

## [3.39.1] - 2024-08-26
### Changed
- Handle worker errors with Sentry

## [3.39.0] - 2024-08-26
### Changed
- Integrate Sentry with all API endpoints to catch errors

## [3.38.40] - 2024-08-23
### Changed
- Harmonize versioning

## [3.38.39] - 2024-08-23
### Changed
- Versioning (hopefully everything works this time)

## [3.38.38] - 2024-08-23
### Removed
- Debugging flag

## [3.38.37] - 2024-08-23
### Fixed
- Env var name for release version in frontend

## [3.38.36] - 2024-08-23
### Changed
- Use artifact to pass around deploy id because GA is stupid

## [3.38.35] - 2024-08-23
### Fixed
- YAML syntax

## [3.38.34] - 2024-08-23
### Fixed
- Netlify deploy id
- Frontend release version

## [3.38.33] - 2024-08-23
### Fixed
- Release name

## [3.38.32] - 2024-08-23
### Fixed
- More debug logs

## [3.38.31] - 2024-08-23
### Fixed
- Another typo in release name

## [3.38.30] - 2024-08-23
### Added
- Debugging logs

## [3.38.29] - 2024-08-23
### Fixed
- Typo in release name variable in deploy file

## [3.38.28] - 2024-08-23
### Fixed
- Release name
- Deploy URL

## [3.38.27] - 2024-08-23
### Fixed
- Deploy to Netlify in deploy file

## [3.38.26] - 2024-08-23
### Fixed
- Actually set release name

## [3.38.25] - 2024-08-23
### Fixed
- Typo in deploy file
- Github Actions decided to not pass around a variable anymore (???), so here is a tentative to fix that

## [3.38.24] - 2024-08-23
### Changed
- Better release name setup

## [3.38.23] - 2024-08-23
### Added
- _headers file for Netli

## [3.38.22] - 2024-08-23
### Added
- _headers file for Netlify

## [3.38.21] - 2024-08-23
### Fixed
- Deploy file. Setup Sentry DSN properly

## [3.38.20] - 2024-08-23
### Added
- Shadow proxying Sentry requests

### Changed
- Global app loader to avoid white screen

## [3.38.19] - 2024-08-22
### Removed
- Logrocket

## [3.38.18] - 2024-08-22
### Removed
- Logrocket

## [3.38.17] - 2024-08-22
### Fixed
- Sourcemap release

## [3.38.16] - 2024-08-22
### Fixed
- Remove duplicate key

## [3.38.15] - 2024-08-22
### Fixed
- Tests

## [3.38.14] - 2024-08-22
### Fixed
- Bug with version tagging in Sentry

### Added
- Sentry init is now tag with release on frontend/backend

## [3.38.13] - 2024-08-22
### Changed
- Tag Sentry releases with semver

## [3.38.12] - 2024-08-22
### Fixed
- Github action deploy file syntax

## [3.38.11] - 2024-08-22
### Added
- Sentry release integration

### Removed
- Newrelic integration

## [3.38.10] - 2024-08-22
### Fixed
- Sentry sourcemap upload

## [3.38.9] - 2024-08-22
### Fixed
- Deploy file (env variables)

## [3.38.8] - 2024-08-22
### Fixed
- Sourcemap setup

## [3.38.7] - 2024-08-22
### Fixed
- Bug preventing receipt sync

## [3.38.6] - 2024-08-22
### Changed
- Stricter rules for receipt sync

## [3.38.5] - 2024-08-22
### Changed
- No integrity checks for demo explorers
- Start setting up releases on sentry

## [3.38.4] - 2024-08-22
### Changed
- Switched to self-hosted Sentry
- Integrate sourcemap upload

## [3.38.3] - 2024-08-20
### Added
- List of forbidden demo networks. Main reason is that most of the time, people are using public rpc that can't support the load of all the request, it can result in backend issues and/or malfunctioning explorers.

## [3.38.2] - 2024-08-20
### Fixed
- Bug preventing verified contract tick to appear in transaction lists

## [3.38.1] - 2024-08-20
### Added
- Convert # to 'tab' query parameter equivalent (Etherscan API compatibility)

## [3.38.0] - 2024-08-20
### Changed
- /contract/:address => /address/:address
- Better tabs for Address, ERC20Contract, ERC721Collection components

## [3.37.10] - 2024-08-19
### Added
- Small delay if indexing is late for contract verification

## [3.37.9] - 2024-08-19
### Fixed
- Etherscan API redirect

## [3.37.8] - 2024-08-19
### Added
- Added Etherscan compatible endpoint for compatibility with hardhat verify standalone plugin

## [3.37.7] - 2024-08-18
### Changed
- Re-enqueuned blocks for rate limiting uses job uniqueness to avoid overloading worker

## [3.37.6] - 2024-08-18
### Fixed
- Integrity check bug

## [3.37.5] - 2024-08-18
### Changed
- Allow for deeper nesting in FormattedSolVar component

## [3.37.4] - 2024-08-18
### Changed
- Fixed small UI bug

## [3.37.3] - 2024-08-18
### Changed
- Improved transaction lists UI

## [3.37.2] - 2024-08-18
### Changed
- Demos now comes with a faucet 

## [3.37.1] - 2024-08-18
### Fixed
- Dex tokens loading

## [3.37.0] - 2024-08-18
### Added
- Dex for public explorers. In the explorer's settings, you can create a Dex UI
from just a UniswapV2Router & wrapped native token address. Users will have access to
a fully featured DEX UI, with all the pools automatically setup, right from their browsers.

## [3.36.46] - 2024-08-17
### Fixed
- Bug locking indefinitely contract verification when trying to reverify a contract

## [3.36.45] - 2024-08-17
### Fixed
- Netlify redirect file (again)

## [3.36.44] - 2024-08-17
### Fixed
- Netlify redirect file

## [3.36.43] - 2024-08-17
### Added
- Etherscan API compatibility for contract verification - now works with Hardhat
- Multi-file contract verification through the UI

## [3.36.42] - 2024-08-16
### Fixed
- Bug preventing workspace reset

## [3.36.41] - 2024-08-15
### Added
- Small helper

## [3.36.40] - 2024-08-15
### Fixed
- Query params for Netlify rewriting

### Added
- Support for etherscan style contract verification status endpoint

## [3.36.39] - 2024-08-15
### Changed
- Better handling of etherscan endpoint rewrite

## [3.36.38] - 2024-08-15
### Added
- Etherscan like contract verification api preparation

## [3.36.37] - 2024-08-15
### Fixed
- Various contract sorting bugs

### Changed
- Reduced mpworker concurrency

## [3.36.35] - 2024-08-15
### Fixed
- Tests

## [3.36.34] - 2024-08-14
### Removed
- Cumulative wallet count for now, as it's taking too long to load

## [3.36.33] - 2024-08-14
### Changed
- Contract transaction creation backfilled process

## [3.36.32] - 2024-08-14
### Fixed
- Bug preventing proper insertion of contract transaction creation id

## [3.36.31] - 2024-08-14
### Changed
- Use fk for contract transaction creation handling

## [3.36.30] - 2024-^08-14
### Fixed
- Typo causing contract creation transaction hash not registering properly

## [3.36.29] - 2024-08-14
### Changed
- Faster explorer load

## [3.36.28] - 2024-08-14
### Changed
- Improve performances for explorer search

## [3.36.27] - 2024-08-14
### Added
- Job to insert hashes

## [3.36.26] - 2024-08-13
### Added
- Contract creation transaction hash on contract table

## [3.36.25] - 2024-08-13
### Changed
- Make jobs unique when batch enqueued

## [3.36.24] - 2024-08-13
### Changed
- Split stat loading on overview

## [3.36.23] - 2024-08-13
### Changed
- Updated tests

## [3.36.22] - 2024-08-13
### Changed
- Reduce sent requests

## [3.36.21] - 2024-08-13
### Fixed
- Typo

## [3.36.20] - 2024-08-13
### Changed
- Instrument Sentry differently

## [3.36.19] - 2024-08-13
### Fixed
- Tests

## [3.36.18] - 2024-08-13
### Changed
- Fix instrument.js

## [3.36.17] - 2024-08-13
### Changed
- Update deploy workflow

## [3.36.16] - 2024-08-13
### Added
- Sentry

## [3.36.15] - 2024-08-13
### Changed
- Reduce amount of data logged when there is an error

## [3.36.14] - 2024-08-13
### Changed
- Do not display contract storage if not available

## [3.36.13] - 2024-08-13
### Changed
- Optimizing unique wallet count query

## [3.36.12] - 2024-08-13
### Fixed
- Tests

## [3.36.11] - 2024-08-13
### Changed
- Improve homepage analytics (more to follow)

## [3.36.10] - 2024-08-08
### Changed
- Do not throw when missing parameter in removeStalledBlock job

## [3.36.9] - 2024-06-25
### Changed
- Creating an explorer is now fully transactional, it either creates the workspace, the explorer and all optional services at the same time, or everything fails
- It's possible to create an explorer with all options, allowing one API call only to setup branding, domains, etc...

## [3.36.8] - 2024-06-22
### Changed
- Return domain id on domain creation
- Slugify new explorer slug on update

## [3.36.7] - 2024-06-19
### Added
- Compilation with viaIR option in contract verification

### Fixed
- Bug with constructors in contract verification

## [3.36.6] - 2024-06-16
### Fixed
- More faucet cooldown frontend issues
- Related tests

## [3.36.5] - 2024-06-16
### Fixed
- Bug preventing faucet balance to be updated in real-time in some cases

## [3.36.4] - 2024-06-16
### Fixed
- Bug when editing/deleting a faucet from a different workspace
- Bug preventing faucet cooldown to be properly displayed

## [3.36.3] - 2024-06-14
### Changed
- Default rate limiting for new explorer
- If less than 1000 blocks, automatically set integrity check start block number to 0

## [3.36.2] - 2024-06-14
### Fixed
- Bug preventing real-time refresh on public explorers
- Bug preventing some events to be inserted in tsdb

## [3.36.1] - 2024-06-12
### Fixed
- Bug preventing explorer from loading when using a custom domain
- Bug with custom domains status request

## [3.36.0] - 2024-06-12
### Added
- Faucet: explorers can integrate a faucet for their users. Enter the request interval & the drip amount, fill your assigned address with your tokens, and your faucet is ready! It comes with analytics, transaction history, address history.

## [3.35.6] - 2024-06-05
### Fixed
- Bug preventing transaction rollback if an event is not inserted properly

## [3.35.5] - 2024-05-21
### Fixed
- Receipt re-enqueing bug

## [3.35.4] - 2024-05-28
### Changed
- Cleaner skeleton loading

### Fixed
- Typo

## [3.35.3] - 2024-05-28
### Fixed
- Transaction page when syncing receipt

## [3.35.2] - 2024-05-28
### Changed
- Do not fail if no block is returned from provider
- More reliable receipt sync

## [3.35.1] - 2024-05-27
### Fixed
- Priority for blockSync / receiptSync jobs

## [3.35.0] - 2024-05-27
### Added
- Introduce Rate Limiter

### Chnaged
- Receipt processing is queued in the block processing job, not anymore in the Block mode afterCommit hook

## [3.34.9] - 2024-05-22
### Removed
- Skipping some tests

## [3.34.8] - 2024-05-22
### Changed
- Deactivate filtering on some columns where it wasn't useful and causing display issues on mobile
- Add to Metamask button will now use a custom domain if available (first one in the list)

## [3.34.7] - 2024-05-20
### Changed
- Do not try to remove expired blocks on integrity checks

## [3.34.6] - 2024-05-20
### Fixed
- Git commits were messed up, this releases previous changelog

## [3.34.5] - 2024-05-20
### Changed
- Optimized expired blocks fetching
- Better development Dockerfile
- Better handling of env variables in frontend

## [3.34.4] - 2024-05-20
### Fixed
- NFT gallery image display

## [3.34.3] - 2024-04-30
### Changed
- Better block/tx loading screens

## [3.34.2] - 2024-04-29
### Added
- Feedback widget

## [3.34.1] - 2024-04-27
### Changed
- Check RPC server side for public explorer creation/update (avoid CORS issues)

## [3.34.0] - 2024-04-27
### Added
- Explorers list on billing page
- Explaination between private/public explorers on billing page

## [3.33.3] - 2024-04-25
### Fixed
- Bug preventing integrityCheckStartBlockNumber to be 0
- Better handling of data retention limit

## [3.33.2] - 2024-04-25
### Fixed
- shouldEnforceQuota flag should be checked

## [3.33.1] - 2024-04-12
### Fixed
- Infinite loading in NFT gallery if not possible to load NFT

## [3.33.0] - 2024-04-12
### Changed
- Better NFT gallery. Proxied via server when possible to avoid cors issues

## [3.32.0] - 2024-04-11
### Added
- Transaction quota management system: it is now possible to buy transactions if you need to go over the plan transaction limit

## [3.31.7] - 2024-04-10
### Changed
- Always display imported contracts last

## [3.31.6] - 2024-04-10
### Fixed
- Contract creation transaction retrieval

## [3.31.5] - 2024-04-10
### Changed
- Integrity check is now automatically set for all explorers when a block is synced

## [3.31.4] - 2024-03-25
### Fixed
- IPFS axios fetch

## [3.31.3] - 2024-03-15
### Changed
- Changed BullMQ parameters to retry stalled jobs

### Added
- Backend tests for log pagination

## [3.31.2] - 2024-03-14
### Changed
- Paginate logs on transaction pages

## [3.31.1] - 2024-03-14
### Fixed
- Bug making frontend crash when units were returned with scientific notation

## [3.31.0] - 2024-03-12
### Added
- It's now possible to display L1 explorer links for public explorers

### Changed
- Block links styling
- Large numbers formatting on charts

## [3.30.4] - 2024-03-11
### Changed
- Allow invalid RPC for Quicknode addons testing

## [3.30.3] - 2024-03-11
### Changed
- Debug realtime

## [3.30.2] - 2024-03-11
### Changed
- Parse Soketi port

## [3.30.1] - 2024-03-11
### Added
- CI env variables for front build

## [3.30.0] - 2024-03-10
### Changed
- Replace Pusher by Soketi (https://soketi.app/)

## [3.29.2] - 2024-03-09
### Changed
- More efficient hypertable querying

### Removed
- Duplicate migrations

## [3.29.1] - 2024-03-08
### Fixed
- Typo

## [3.29.0] - 2024-03-08
### Added
- Quicknode marketplace integration

## [3.28.8] - 2024-03-01
### Fixed
- Actually release latest release

## [3.28.7] - 2024-03-01
### Fixed
- Bug when block timestamp is in ms
- Bug when value field is converted to scientific notation

## [3.28.6] - 2024-02-27
### Changed
- Better analytics timeline

### Fixed
- Analytics typo

## [3.28.5] - 2024-02-23
### Changed
- Demo banner text

### Fixed
- Graphs not loading when no data available

## [3.28.4] - 2024-02-22
### Changed
- Better error message when trying to use unavailable subdomain

## [3.28.3] - 2024-02-22
### Changed
- Display analytics up to current day

## [3.28.2] - 2024-02-22
### Removed
- Materialized views (replaced by tsdb)

## [3.28.1] - 2024-02-22
### Changed
- Do no take into account blocks with timestamp = 0 in analytics

## [3.28.0] - 2024-02-22
### Added
- Analytics page
- Token analytics

## [3.27.7] - 2024-02-21
### Fixed
- Contract verification bug

## [3.27.6] - 2024-02-20
### Fixed
- Receipt fails to be inserted if gas price wasn't present

## [3.27.5] - 2024-02-17
### Fixed
- Token balance change event insertion

## [3.27.4] - 2024-02-17
### Fixed
- Missing explorer function

## [3.27.3] - 2024-02-17
### Fixed
- Background workspace reset bug

## [3.27.2] - 2024-02-16
### Fixed
- Another workspace reset bug

## [3.27.1] - 2024-02-16
### Fixed
- Bug preventing workspace from being reset properly

## [3.27.0] - 2024-02-16
### Added
- Start inserting analytics events in tsdb

## [3.26.11] - 2024-02-16
### Fixed
- Gas limit bug

## [3.26.10] - 2024-02-15
### Added
- Background job to clean dangling token transfers
- Migration to add missing foreign keys on token_transfers

## [3.26.9] - 2024-02-06
### Fixed
- Bug that prevented blocks from being reverted if not synced properly

## [3.26.8] - 2024-01-29
### Fixed
- Undefined posthog instance

## [3.26.7] - 2024-01-19
### Added
- Raw ERC721 metadata display

### Changed
- Display ERC721 gallery if circulating supply > total supply

## [3.26.6] - 2024-01-17
### Added
- More configuration options for backend sync: skipFirstBlock & emitMissedBlocks

## [3.26.5] - 2024-01-16
### Changed
- When a contract matches bytecode, only copy abi

## [3.26.4] - 2024-01-16
### Changed
- Make polling interval configurable

## [3.26.3] - 2024-01-16
### Fixed
- Tests

## [3.26.2] - 2024-01-16
### Fixed
- Bug when processing ERC721 contracts

## [3.26.1] - 2024-01-10
### Fixed
- Reset process when migrating demo

### Changed
- Set up integrity check on demo from latest block

## [3.26.0] - 2024-01-04
### Changed
- Use materialized views for token analytics

## [3.25.18] - 2024-01-02
### Changed
- Update Worker option to fix lock issue

## [3.25.17] - 2024-01-02
### Changed
- Update Worker option to fix lock issue
- Happy New Year 🎆!

## [3.25.16] - 2023-12-31
### Changed
- Refresh materialized views concurrently

## [3.25.15] - 2023-12-31
### Changed
- Bull + Bullboard packages upgrade

## [3.25.14] - 2023-12-29
### Changed
- Different queue for MV refresh

## [3.25.13] - 2023-12-29
### Fixed
- Case when attributes doesn't have a filter function

## [3.25.12] - 2023-12-29
### Manage
- Use managed transactions
- Update Sequelize pool settings

## [3.25.11] - 2023-12-28
### Fixed
- Transactional deletions

## [3.25.10] - 2023-12-27
### Changed
- Use managed sequelize transactions

## [3.25.9] - 2023-12-27
### Changed
- Improve background workspace deletion

## [3.25.8] - 2023-12-27
### Changed
- Batch contract deletion when resetting workspace

## [3.25.7] - 2023-12-27
### Fixed
- Return something after sequelize transaction

## [3.25.6] - 2023-12-27
### Fixed
- Demo explorer deletion interval

### Changed
- Remove deferrable when batch deleting blocks & contracts

## [3.25.5] - 2023-12-27
### Fixed
- Do not throw error if workspace does not exist when doing healthchecks

## [3.25.4] - 2023-12-27
### Fixed
- Typo

## [3.25.3] - 2023-12-27
### Fixed
- Demo explorer deletion interval

## [3.25.2] - 2023-12-27
### Fixed
- Check subscription exists before making operations

## [3.25.1] - 2023-12-27
### Changed
- RPC healtcheck interval 1 minute > 5 minutes

### Fixed
- Demo explorer deletin

### Removed
- Marketing job

## [3.25.0] - 2023-12-27
### Changed
- Improved explorer cleanup
- Improved RPC healthcheck (better workspace filtering)
- ERC721 loading is not cached anymore by default

### Fixed
- Trying to delete a non existent pm2 process doesn't error anymore

## [3.24.3] - 2023-12-23
### Changed
- Improved block sync

## [3.24.2] - 2023-12-23
### Fixed
- Use stripe id

## [3.24.1] - 2023-12-23
### Changed
- Use shouldSync flag

## [3.24.0] - 2023-12-23
### Changed
- Demo explorers are stopped after 24 hours
- Sync is stopped if no active subscription

## [3.23.5] - 2023-12-20
### Changed
- Remove border on logo

## [3.23.4] - 2023-12-18
### Fixed
- Use node 18 for pm2

## [3.23.3] - 2023-12-18
### Fixed
- Specs

## [3.23.2] - 2023-12-18
### Changed
- Wording

## [3.23.1] - 2023-12-18
### Changed
- Wording

## [3.23.0] - 2023-12-16
### Changed
- Deletion is done in a background jobs if lot of blocks
- Data retention enforcement has now separate jobs for each workspace

## [3.22.4] - 2023-12-12
### Changed
- More efficient error processing (do not call rpc if receipt.status != 0)

## [3.22.3] - 2023-12-12
### Fixed
- Transaction error processing

### Added
- Admin endpoint to reprocess all transaction errors of a workspace

## [3.22.2] - 2023-12-09
### Added
- Metered billing

## [3.22.1] - 2023-12-06
### Fixed
- Transaction fee calculation
- Transaction tracing when memory is not available
- Transaction tracing UI
- Hash display component bug
- Search bug

## [3.22.0] - 2023-12-04
### Changed
- Transaction quota is handled better, actually counted now

## [3.21.24] - 2023-11-29
### Fixed
- Admin endpoint was deleted by mistake

## [3.21.23] - 2023-11-29
### Added
- Display ABI for verified contracts

### Fixed
- Copy bytecode button
- Display of raw/formatted constructor arguments for verified contracts

## [3.21.22] - 2023-11-28
### Fixed
- Contract verification bug
- Solidity formatter component bug

## [3.21.21] - 2023-11-23
### Fixed
- More frontend bug fix

## [3.21.20] - 2023-11-23
### Fixed
- Minor frontend bugs

## [3.21.19] - 2023-11-23
### Changed
- Use effective gas price if available

## [3.21.18] - 2023-11-22
### Added
- Embeddable demo explorer setup for landing page

## [3.21.17] - 2023-11-20
### Added
- Inapp chatbox for support

## [3.21.16] - 2023-11-20
### Changed
- Better contract verification

## [3.21.15] - 2023-11-18
### Fixed
- Bug when storing transactions if index field is named differently

## [3.21.14] - 2023-11-16
### Changed
- Better handling of different syncing states in the UI

## [3.21.13] - 2023-11-15
### Fixed
- Bug when changing ethernal subdomain on explorer
- Transaction quota wasn't incrementing anymore

### Changed
- Only allow one explorer per workspace

## [3.21.12] - 2023-11-15
### Fixed
- Healthcheck bug

## [3.21.11] - 2023-11-15
### Fixed
- Integrity check bug

## [3.21.10] - 2023-11-15
### Fixed
- Bug in subscription management, especially regarding demo conversion

## [3.21.9] - 2023-11-15
### Changed
- Ingest endpoint

## [3.21.8] - 2023-11-15
### Changed
- Better handling of Posthog variables

## [3.21.7] - 2023-11-15
### Changed
- Added redirect for Posthog reverse proxy

## [3.21.6] - 2023-11-03
### Changed
- Trial is now started without going through Stripe hosted page
- Better plan selector across the app

## [3.21.5] - 2023-11-01
### Changed
- Improved in-app explorer plans display

## [3.21.4] - 2023-10-31
### Changed
- Add https on generated demo link

## [3.21.3] - 2023-10-31
### Changed
- Updated demo setup process

### Added
- "Custom fields" in plan display
- Handling of "Enterprise" plan option

## [3.21.2] - 2023-10-26
### Fixed
- Tests

## [3.21.1] - 2023-10-26
### Changed
- Temporary hotfix

## [3.21.0] - 2023-10-18
### Added
- Demo app

## [3.20.3] - 2023-10-05
### Changed
- Wording update

## [3.20.2] - 2023-10-04
### Fixed
- Update networkId/chainId on workspaces/explorers table when updating rpc server

## [3.20.1] - 2023-10-01
### Fixed
- Fix enqueue/bulk priorities

## [3.20.0] - 2023-09-29
### Added
- [Public Explorer] Ability to stop/start sync from explorer settings
- [Public Explorer] After 3 failed RPC requests attempts, jobs will start failing gracefully until RPC is back up

## [3.19.8] - 2023-09-15
### Changed
- [Public Explorer] Changing RPC check for reachability & restarts the PM2 process

## [3.19.7] - 2023-09-12
### Fixed
- Variable decoder

## [3.19.6] - 2023-09-06
### Added
- Link to external domain on explorer settings page

## [3.19.5] - 2023-09-01
### Fixed
- Forgot to rebase. This will actually deploy the previous release

## [3.19.4] - 2023-09-01
### Fixed
- Token processing for private workspaces

## [3.19.3] - 2023-09-01
### Fixed
- Previous fix was wrong

### Changed
- Faster block height loading on overview


## [3.19.2] - 2023-09-01
### Fixed
- Block count parameter on blocks components

## [3.19.1] - 2023-09-01
### Fixed
- API login error on some endpoints

## [3.19.0] - 2023-09-01
### Removed
- Block counter & transaction counter on /blocks & /transactions page. Counting everything was really slowing down loading speed. Next step will be to replace with an approximate counting.

## [3.18.27] - 2023-08-30
### Fixed
- Delete everything when resetting db (not using pg cascade constraint anymore)

## [3.18.26] - 2023-08-29
### Fixed
- Defer constraints when reseting workspace on delete

## [3.18.25] - 2023-08-29
### Fixed
- Deleting workspace was spiking db CPU

## [3.18.24] - 2023-08-27
### Fixed
- [Public Explorer] Bug when falling to raw request during block fetching

## [3.18.23] - 2023-08-27
### Fixed
- [Public Explorer] Bug preventing creating new explorer from new workspace

## [3.18.22] - 2023-08-27
### Changed
- [Public Explorer] Do not allow sync without an active subscription

## [3.18.21] - 2023-08-27
### Changed
- [Public Explorer] Check for flag before processing ERC721 tokens

## [3.18.20] - 2023-08-27
### Changed
- [Public Explorer] Fail receipt sync gracefully

## [3.18.19] - 2023-08-27
### Fixed
- [Public Explorer] Bug preventing receipt processing queuing happening when tracing is enabled

## [3.18.18] - 2023-08-27
### Fixed
- [Public Explorer] Enqueue receipt processing after commit

## [3.18.17] - 2023-08-27
### Fixed
- Tests

## [3.18.16] - 2023-08-27
### Changed
- Fail on bad receipt processing

## [3.18.15] - 2023-08-27
### Fixed
- Bug in receipt processing

## [3.18.14] - 2023-08-25
### Added
- Possibility to delete a workspace
### Changed
- Block sync won't work anymore for users on a free plan with multiple workspaces. They will either have to upgrade or delete their workspace.

## [3.18.13] - 2023-08-24
### Fixed
- [Public Explorer] More performante mv refresh

## [3.18.12] - 2023-08-23
### Fixed
- [Public Explorer] Discover network id

## [3.18.10] - 2023-08-23
### Fixed
- [Public Explorer] Check if rpc is publicly accessible before creating explorer

## [3.18.9] - 2023-08-23
### Fixed
- [Public Explorer] Demo account flag

## [3.18.8] - 2023-08-22
### Fixed
- [Public Explorer] Hooks and logs

## [3.18.7] - 2023-08-19
### Fixed
- [Public Explorer] Modal was showing wrong DNS setup info

## [3.18.6] - 2023-08-19
### Fixed
- [Public Explorer] Bug in case no workspace for transaction

## [3.18.5] - 2023-08-19
### Fixed
- UI race condition on block page
- [Public Explorer] Prevent processing receipts twice

## [3.18.4] - 2023-08-19
### Changed
- Reduced concurrency for high priority jobs

## [3.18.3] - 2023-08-19
### Changed
- [Public Explorer] Fix typo

## [3.18.2] - 2023-08-19
### Changed
- [Public Explorer] Better naming for receipt jobs

## [3.18.1] - 2023-08-19
### Changed
- [Public Explorer] Fix events emitting related to transactions

## [3.18.0] - 2023-08-19
### Changed
- [Public Explorer] Updated backend sync system to better handle high loads

## [3.17.20] - 2023-08-19
### Changed
- More flexible data structure

## [3.17.19] - 2023-08-19
### Fixed
- [Public Explorer] Display more info regarding DNS setup

## [3.17.18] - 2023-08-19
### Fixed
- [Public Explorer] Fix susbcription checking for trials

## [3.17.17] - 2023-08-19
### Fixed
- [Public Explorer] Do not show contract limit warning

## [3.17.16] - 2023-08-18
### Fixed
- [Public Explorer] Fix ordering for overview stats

## [3.17.15] - 2023-08-18
### Changed
- [Public Explorer] Overview stats are now in materialized views (refreshed daily), which should significantly improve loading time 🚀

## [3.17.14] - 2023-08-17
### Fixed
- Tests

## [3.17.13] - 2023-08-17
### Fixed
- PM2 process starter

## [3.17.12] - 2023-08-17
### Changed
- [Public Explorer] Improved how pm2 process creation/deletions are done
- [Public Explorer] Use ethernal-light to synchronize blocks

## [3.17.11] - 2023-08-15
### Added
- [Public Explorer] Add a 7 days free trial for all plans
- [Public Explorer] Add explainer
- Happy Assumption of Mary ✨

## [3.17.10] - 2023-08-10
### Fixed
- Activate explorers UI (see release 3.17.0 for details)

## [3.17.9] - 2023-08-10
### Fixed
- Domain name discovery

### Added
- Introduced an env lib, cleaner + more testable

## [3.17.8] - 2023-08-10
### Fixed
- PM2 server release workflow typo

## [3.17.7] - 2023-08-10
### Fixed
- PM2 server release workflow

## [3.17.6] - 2023-08-10
### Fixed
- PM2 process not starting if workspace has spaces in its name

## [3.17.5] - 2023-08-10
### Fixed
- Infinite reload

## [3.17.4] - 2023-08-10
### Added
- Relisten on ipv6

## [3.17.3] - 2023-08-10
### Changed
- Listen on all interfaces

## [3.17.2] - 2023-08-10
### Added
- Also listen on ipv6

## [3.17.1] - 2023-08-10
### Fixed
- Bug when google auth json file is missing

## [3.17.0] - 2023-08-10
### Added
- Anyone can now spin up a public explorer
  - UI that lists all your explorers
  - Possibility to create an explorer from an existing workspace or a new one
  - 3 different plans are available, depending on the level of customization you need
  - From the UI, you can customize:
    - Native token
    - Domain names (you can add as many as you want)
    - Colors / Font / Logo / Favicon / Banner / Custom links
  - Once you start an explorer, blocks will start syncing automatically
  - For current explorers, you don't need to take any actions, but you are now able to manage your subscription and explorer settings directly.
  - For self-hosting: docker-compose.prod.yml is not ready yet. However, the code already works in this mode (that mostly means that you don't need to integrate Stripe). So if you want to run it already, you should just need to add the pm2-server service to it from docker-compose.yml
  - This is just a first version, there will be more regular & incremental improvements from here.

## [3.16.1] - 2023-07-05
### Fixed
- Token holders & circulating supply calculations

### Changed
- Reduce workers concurrency for lighter db load

## [3.16.0] - 2023-07-04
### Changed
- Updated code runner API to be able to override native transaction fields + added quorum library

### Fixed
- Bug on the token transfer API

## [3.15.8] - 2023-07-02
### Fixed
- Previous release had a test that was not passing

## [3.15.7] - 2023-07-02
### Added
- [Public Explorer] Added "fromBlock" parameter to the token transfers API, that only returns transfers made after the specified block number. Thanks @lgalant for the PR

## [3.15.6] - 2023-07-01
### Added
- [Public Explorer] Different user facing rpc

## [3.15.5] - 2023-07-01
### Fixed
- Bug preventing partial block revertion

## [3.15.4] - 2023-06-29
### Removed
- Bun. Makes too many things break (bunner...). Not enough of a priority.

## [3.15.3] - 2023-06-29
### Fixed
- Block syncing could fail if the miner field is not an address because ethers.js doesn't handle this case even so this appears to be standard. This can happen for example when using Polygon POA chains.

## [3.15.2] - 2023-06-29
### Changed
- [Public Explorer] Optimized processing for erc721 tokens

### Fixed
- [Public Explorer] Bug preventing token from being processed if the contract wasn't in the db before

## [3.15.1] - 2023-06-29
### Removed
- Backend processing for transaction errors on private workspaces

### Fixed
- Error when trying to process a failed transaction that got removed already

## [3.15.0] - 2023-06-29
### Changed
- More efficient contract processing, especially for public explorer instances

## [3.14.5] - 2023-06-28
### Changed
- [Public Explorer] Better handling of syncing/expired block in integrity checks

## [3.14.4] - 2023-06-28
### Added
- [Public Explorer] Fix reverting pending block when including transaction

## [3.14.3] - 2023-06-28
### Added
- [Public Explorer] Integrity check is now handling expired pending blocks

### Changed
- [Public Explorer] Block sync should revert pending blocks better

## [3.14.2] - 2023-06-27
### Fixed
- If code retrieval during tracing fails, the whole tracing fails. Fixes this.

## [3.14.1] - 2023-06-26
### Changed
- Improve case when balance change request fails

## [3.14.0] - 2023-06-26
### Changed
- Transactions are now processed in the creation job, if it fails, then all is reverted. Only operations that require a request to the node are processed separately (processing errors & traces)
- Error processing & trace processing now have their own dedicated jobs, for better error isolation and debugging

### Added
- Job & endpoint to reprocess all traces for a given workspace

## [3.13.31] - 2023-06-17
### Fixed
- Tentative fix for stalled jobs

## [3.13.30] - 2023-06-17
### Changed
- Optimize returned token transfer object for processing

## [3.13.29] - 2023-06-17
### Changed
- Optimize returned transaction object for processing

## [3.13.28] - 2023-06-17
### Changed
- Start cleaning transaction processing

## [3.13.27] - 2023-06-17
### Fixed
- Hanging transaction processing

## [3.13.26] - 2023-06-16
### Changed
- Stop block syncing process job if the block already exists, to avoid relying on lower level constraints (more annoying to check)

## [3.13.25] - 2023-06-16
### Fixed
- Bad code throwing an error where it shouldn't, in case Pusher fails

## [3.13.24] - 2023-06-16
### Fixed
- Prevent duplicated transaction trace steps if reprocessed

## [3.13.23] - 2023-06-16
### Fixed
- Infinite transaction processing

## [3.13.22] - 2023-06-16
### Fixed
- Logger loading

## [3.13.21] - 2023-06-16
### Changed
- Batching size for reprocessing transactions

## [3.13.20] - 2023-06-16
### Added
- Jobs to force reprocessing all txs for one workspace

## [3.13.19] - 2023-06-16
### Fixed
- Transaction tracing when no memory available is now handled
- Bug preventing from interacting with contracts using loaded accounts

## [3.13.18] - 2023-06-10
### Fixed
- Bulk enqueuing jobId

## [3.13.17] - 2023-06-08
### Changed
- Queues settings

## [3.13.16] - 2023-06-08
### Fixed
- bulkEnqueue logic for jobId

## [3.13.15] - 2023-06-08
### Changed
- Changed bulkEnqueue uniqueness

## [3.13.14] - 2023-06-08
### Changed
- Queues tuning

## [3.13.13] - 2023-06-07
### Added
- Timeout chain request in integrityCheck
- Queue all block gaps

## [3.13.12] - 2023-06-07
### Changed
- Fixed block sync

## [3.13.11] - 2023-06-07
### Changed
- Improve integrity checks enqueuing

## [3.13.10] - 2023-06-07
### Changed
- Improve integrity checks batching

## [3.13.9] - 2023-06-07
### Fixed
- Test

## [3.13.8] - 2023-06-07
### Changed
- Improve integrity checks batching

## [3.13.7] - 2023-06-07
### Changed
- Remove uniqueness for repeatable queues

## [3.13.6] - 2023-06-06
### Changed
- Improved enqueuing system

## [3.13.5] - 2023-06-06
### Changed
- Improved block batching for large ranges

## [3.13.4] - 2023-06-06
### Changed
- Improved block batching for large ranges

## [3.13.3] - 2023-06-06
### Changed
- Improved block batching for large ranges

## [3.13.2] - 2023-05-24
### Fixed
- Deployment issue

## [3.13.1] - 2023-05-24
### Fixed
- Deployment issue

## [3.13.0] - 2023-05-24
### Added
- [Public Explorer] When a contract is verified, it will show source code, compiler info, constructor arguments and linked libraries. Note that existing contracts will need to be reverified.

## [3.12.8] - 2023-05-11
### Added
- Timeout for workspace processing

## [3.12.7] - 2023-05-02
### Added
- Endpoint to reprocess deployment txs

## [3.12.6] - 2023-05-02
### Added
- Endpoint to reprocess deployment txs

## [3.12.5] - 2023-05-02
### Changed
- Performance improvement by sending way less requests to the backend

## [3.12.4] - 2023-04-26
### Fixed
- Dev Dockerfile package issue

### Changed
- Integrity checks work as expected when updating the start block number
- [Public Explorer] Now possible to host on more than one subdomain level deep (ex sub.sub.app.com)

## [3.12.3] - 2023-04-21
### Changed
- Return instead of throwing error in some jobs if parameters are missing

## [3.12.2] - 2023-04-21
### Changed
- Scheduler intervals to prod values

### Removed
- Status link in private explorers

## [3.12.1] - 2023-04-21
### Fixed
- Tentative performance fix for long running blockSync jobs

## [3.12.0] - 2023-04-21
### Added
- [Public Explorer] Integrity checks: a background process makes sure no blocks are missing, blocks are now guaranteed to be fully synced (block/txs/logs) or not at all
- [Public Explorer] Status page showing the integrity of the explorer, and the health of the RPC (both can be displayed or not to the end user)

## [3.11.9] - 2023-04-07
### Changed
- Add CORS warning in case the app can't connect to the remote RPC when creating a workspace

## [3.11.8] - 2023-04-04
### Changed
- Force uniqueness in job names (to avoid completed jobs to block new ones)

## [3.11.7] - 2023-04-03
### Fixed
- Bug preventing some RPC endpoints (include Alchemy ones) to be checked properly when creating a workspace

## [3.11.6] - 2023-04-01
### Fixed
- ERC721 token transfer processing bug for private explorers

## [3.11.5] - 2023-03-31
### Fixed
- Contract storage was not available if contract doesn't have dependencies

### Added
- Logging

## [3.11.4] - 2023-03-30
### Fixed
- [Public Explorer] Pusher bug preventing real time updates

### Changed
- Docker images tagging

## [3.11.3] - 2023-03-30
### Changed
- Prod Dockerfile image now default to https on the frontend

## [3.11.2] - 2023-03-28
### Added
- Dockerfile for self-hosted production environment - It will be pushed to Docker Hub @antoinedc44/ethernal for each release.
- API endpoint to create explorers

### Fixed
- Encryption when creating user without Firebase auth enabled

## [3.11.1] - 2023-03-28
### Fixed
- Display Public Explore prompt

## [3.11.0] - 2023-03-23
### Added
- Browser sync as default for new workspaces. Workspaces will start syncing as soon as they are created. This will make onboarding *much* easier! Browser sync will automatically be deactivated when blocks will be synced from one of the plugins.

## [3.10.7] - 2023-03-21
### Fixed
- Bug causing accounts not being synced properly

## [3.10.6] - 2023-03-18
### Changed
- Upgraded bullboard for bug fixes

## [3.10.5] - 2023-03-17
### Fixed
- Tests

## [3.10.4] - 2023-03-17
### Fixed
- Fix API token display

## [3.10.3] - 2023-03-16
### Fixed
- Fix import contract UI button
- Fix account unlock with private key

## [3.10.2] - 2023-03-15
### Fixed
- Logrocket analytics

## [3.10.1] - 2023-03-13
### Fixed
- [Firebase Auth Migration] Firebase mem cost parameter

## [3.10.0] - 2023-03-13
### Changed
- [Firebase Auth Migration] Auth is now done by the backend, not by Firebase. We still need to create a Firebase user. This will be removed after a while once most clients (Hardhat plugins & CLI) will have upgraded.

## [3.9.5] - 2023-03-10
### Fixed
- Token transfers display wasn't showing token type/formatting

## [3.9.4] - 2023-03-09
### Fixed
- Token transfers could be returned duplicated by the API

## [3.9.3] - 2023-03-02
### Fixed
- ERC-721 Token transfers views were _always_ displaying ALL tokens transfers. It is now filterable by tokenId

## [3.9.2] - 2023-03-02
### Fixed
- [Public Explorer] Fix bug preventing gallery from being displayed

## [3.9.1] - 2023-03-02
### Fixed
- [Public Explorer] Code typo causing a bug in custom fields display

## [3.9.0] - 2023-03-01
### Added
- [Public Explorer] Customizable transaction fields
- [Firebase Auth Migration] Logging to figure out what's wrong during signup

## [3.8.8] - 2023-02-28
### Fixed
- Accidentally disabled billing in prod

## [3.8.7] - 2023-02-27
### Changed
- Temporarily allow null password hash/salt

## [3.8.6] - 2023-02-27
### Added
- Ability to convert raw transaction hex data to utf8

## [3.8.5] - 2023-02-27
### Fixed
- [Firebase Auth Migration] Track jobs with ids

## [3.8.4] - 2023-02-27
### Fixed
- [Firebase Auth Migration] Await script

## [3.8.3] - 2023-02-27
### Fixed
- Frontend build

## [3.8.2] - 2023-02-27
### Added
- [Firebase Auth Migration] Store Firebase encrypted hashes on signup
- [Firebase Auth Migration] Script to migrate existing hashes

## [3.8.1] - 2023-02-24
### Changed
- Flagged some feature to make it easier to self host

## [3.8.0] - 2023-02-23
### Changed
- Allow non standard data to be stored. JSON formatted event logs will be displayed if they are not EVM compliant instead of erroring

### Fixed
- Only display workspace logs

## [3.7.12] - 2021-02-23
## Fixed
- Node version for CI process

## [3.7.11] - 2021-02-23
## Fixed
- Connection to authenticated provider

## [3.7.10] - 2021-02-16
## Fixed
- Performance improvement on token holder history

## [3.7.9] - 2021-02-16
## Fixed
- Typo
- Cumulative token supply query

## [3.7.8] - 2021-02-16
### Fixed
- Bug preventing some trace steps from being displayed
- Bug preventing from updating tracing option

## [3.7.7] - 2021-02-10
### Changed
- Batch token processing

## [3.7.6] - 2021-02-10
### Changed
- Updated token processing script for more reliable balance change tracking

## [3.7.5] - 2021-02-07
### Changed
- Show full total supply on overview

## [3.7.4] - 2021-02-07
### Fixed
- Total Supply

## [3.7.3] - 2021-02-07
### Fixed
- Case insensitive addresses

## [3.7.2] - 2021-02-02
### Fixed
- Tests

## [3.7.1] - 2021-02-02
### Changed
- Hiding token analytics for now as it's buggy

## [3.7.0] - 2021-02-02
### Changed
- Major overhaul of the token page, added token stats. Feel free to give feedback on Discord

## [3.6.16] - 2023-01-31
### Changed
- Optimize migration script for speed

## [3.6.15] - 2023-01-31
### Fixed
- Private key bug

## [3.6.14] - 2023-01-31
### Fixed
- Bug preventing from creating workspace with RPC including Basic auth

## [3.6.13] - 2023-01-27$
### Fixed
- Logger

## [3.6.12] - 2023-01-27
### Fixed
- Logger

## [3.6.11] - 2023-01-27
### Fixed
- Catch transaction sync error

## [3.6.10] - 2023-01-27
### Fixed
- Better queuing tracking

## [3.6.9] - 2023-01-27
### Fixed
- Bug preventing some balance changes to be created in some cases

## [3.6.8] - 2023-01-26
### Fixed
- Bug preventing some balance changes to be created in some cases

## [3.6.7] - 2023-01-18
### Fixed
- Tests

## [3.6.6] - 2023-01-18
### Fixed
- [Public Explorer] Contract Verification

## [3.6.5] - 2023-01-15
### Fixed
- Token balance change calculation

## [3.6.4] - 2023-01-14
### Fixed
- Token balance change calculation wasn't correct if transfers happened in the token creation tx

## [3.6.3] - 2023-01-13
### Changed
- Auto reenqueue migration

## [3.6.2] - 2023-01-13
### Changed
- Changed how to migrate transfers & balance changes

## [3.6.1] - 2023-01-12
### Added
- Same than before but I tagged too quickly...

## [3.6.0] - 2023-01-12
### Added
- Prepare token_transfers & token_balance_changes migration

## [3.5.7] - 2023-01-12
### Fixed
- Double token transfer processing

## [3.5.6] - 2023-01-11
### Fixed
- Gas limit issue

## [3.5.5] - 2023-01-11
### Fixed
- Issue with gas set when calling Metamask

## [3.5.4] - 2023-01-11
### Fixed
- Onboarding when RPC doesn't support eth_getAccounts

## [3.5.3] - 2023-01-11
### Changed
- Reset workspace more gradually

## [3.5.2] - 2023-01-10
### Fixed
- CI

## [3.5.1] - 2023-01-10
### Fixed
- Bug triggering validation error when processing some token transfers

## [3.5.0] - 2023-01-10
### Added
- Added ids to token transfers & balance changes for better data reliability

## [3.4.6] - 2023-01-04
### Fixed
- [Public Explorer] Remove Authorization header when authenticating with Pusher

## [3.4.5] - 2023-01-04
### Fixed
- Re-enable analytics

## [3.4.4] - 2023-01-03
### Fixed
- [Public Explorer] Contract verification was not working if constructor deployed a new contract
- Happy new year 🍾!

## [3.4.3] - 2022-12-30
### Fixed
- Tests

## [3.4.2] - 2022-12-30
### Changed
- Improved CI/CD process to include everything

### Added
- Newrelic monitoring

## [3.4.1] - 2022-12-29
### Fixed
- Frontend auth

## [3.4.0] - 2022-12-27
### Changed
- Frontend auth is now done with the api token instead of firebase id

## [3.3.2] - 2022-12-21
### Fixed
- Bug preventing plans upgrade/downgrade

## [3.3.1] - 2022-12-20
### Changed
- Restrict server side sync to public workspaces (ie public explorer plans).

## [3.3.0] - 2022-12-20
### Added
- Contract logs endpoint

## [3.2.0] - 2022-12-14
### Changed
- Improve frontend id token management

## [3.1.6] - 2022-12-13
### Changed
- Keep Logrocket for frontend monitoring
- Better backend logging (avoid OOM due to circular JSON dependency)
- Fix ERC-721 reloading bugs

## [3.1.5] - 2022-12-13
### Added
- Datadog monitoring (back + front)

## [3.1.4] - 2022-12-07
### Added
- [Public Explorer] ERC-721 autoloading is now configurable

### Fixed
- Fixed ERC-721 infinite autoloading

## [3.1.3] - 2022-12-06
### Changed
- Display transaction gas limit instead of block gas limit
- Better transaction status detection

## [3.1.2] - 2022-12-05
### Changed
- Transaction status now handles cases with no status field

## [3.1.1] - 2022-12-04
### Fixed
- API for contract storage
- Contract storage loading

## [3.1.0] - 2022-12-04
### Changed
- [Public Explorer] Make storage tab activable

## [3.0.2] - 2022-12-03
### Changed
- [Public Explorer] Better banner display

## [3.0.1] - 2022-12-03
### Changed
- [Public Explorer] Better custom logo display
- Postgres connection config in dev mode

## [3.0.0] - 2022-11-30
### Added
- Docker files + docker compose

### Changed
- Apps is now hosted on [Fly.io](https://fly.io) instaed of GCP

### Removed
- All Google Cloud dependencies except Firebase Auth & Cloud Logging (optional)

## [2.14.1] - 2022-11-23
### Fixed
- Bug that caused read method calls to be called on the Metamask network when calling with loaded accounts

## [2.14.0] - 2022-11-22
### Fixed
- Bug that prevented contract call if the explorer is public and Metamask is not installed

### Added
- Shortcut to add network to Metamask

## [2.13.0] - 2022-11-15
### Added
- Bytecode & Assembly version are now displayed on contracts pages under the "Code" tab

### Fixed
- Bug preventing from reading storage

## [2.12.1] - 2022-11-14
### Added
- On subscription, add email to Ghost blog (if env variable is set)
- User processing task

### Changed
- Backend user analytics setup is done on the new user processing background task

## [2.12.0] - 2022-11-04
### Changed
- AST is now uploaded to Postgres. Make sure to update the CLI to 2.0.0 and the Hardhat plugin to 3.0.0 so that variable reading keeps working.

## [2.11.4] - 2022-11-01
### Fixed
- Infinite loading for call options if no ABI uploaded

## [2.11.3] - 2022-10-24
### Fixed
- Bug preventing call options to be changed

## [2.11.2] - 2022-10-24
### Fixed
- Fixed bug that prevented proxied erc20 contracts from being correctly processed

## [2.11.1] - 2022-10-23
### Fixed
- Fixed bug that prevented new blocks from being detected during onboarding

## [2.11.0] - 2022-10-22
### Added
- Arbiscan support for contract import (you can update your chain in the "Settings" tab)

## [2.10.1] - 2022-10-19
### Fixed
- [Public Explorer] Overview stats display bug

## [2.10.0] - 2022-10-18
### Added
- [Public Explorer] Possibility to interact with contracts using loaded accounts
- Added Metamask integration in private explorer

## [2.9.4] - 2022-10-13
### Changed
- [Public Explorer] Removed symbol display on total supply

## [2.9.3] - 2022-10-13
### Added
- [Public Explorer] Total supply option

## [2.9.2] - 2022-10-01
### Changed
- Data retention policy for free plan users. [Read More](https://blog.tryethernal.com)

## [2.9.1] - 2022-09-28
### Fixed
- Account unlocking using private keys
- Resetting a workspace now also clears accounts

## [2.9.0] - 2022-09-26
### Removed
- Firebase Functions dependencies. Should make the app faster overall 🚀
- Alchemy integration frontend (not Alchemy webhooks + unused + deprecated token auth)

## [2.8.6] - 2022-09-25
### Fixed
- Unit tests

## [2.8.5] - 2022-09-25
### Fixed
- Settings update (again)
- Contract importing

## [2.8.4] - 2022-09-25
### Fixed
- Settings update was broken

### Changed
- Batch syncing is now done in a separate queue to avoid slowing down normal syncing

## [2.8.3] - 2022-09-22
### Added
- [Public Explorer] Support of custom icons for external links

## [2.8.2] - 2022-09-22
### Changed
- [Public Explorer] Better support of custom logo

## [2.8.1] - 2022-09-21
### Added
- Spinning wheel when web app is loading

### Removed
- Some firebase dependencies, making startup time faster, especially when registering

## [2.8.0] - 2022-09-21
### Changed
- Api token authentication is now done at the user account level, not the workspace

## [2.7.3] - 2022-09-17
### Added
- [Public Explorer] "Powered By Ethernal" link

## [2.7.2] - 2022-09-17
### Fixed
- Bug preventing from interacting with contracts from app.tryethernal.com if the workspace is public

## [2.7.1] - 2022-09-14
### Changed
- Updated onboarding modal wording (previous update didn't actually include that)

## [2.7.0] - 2022-09-14
### Added
- Cloud Run endpoints to sync block range

### Changed
- Updated onboarding modal wording

## [2.6.2] - 2022-09-09
### Added
- ERC-721 tokens tab on each address page

### Fixed
- Retroactive token transfer detection during contract processing

## [2.6.1] - 2022-09-09
### Changed
- Updated error messaging for easier troubleshooting when connecting a new chain

## [2.6.0] - 2022-09-09
### Added
- ERC-721 Support

## [2.5.4] - 2022-09-01
### Fixed
- Timestamp was displayed incorrectly on block page

## [2.5.3] - 2022-08-30
### Fixed
- Boolean inputs are properly handled in contract interactions now (only supports 'true' and 'false').

## [2.5.2] - 2022-08-23
### Added
- Display modal for workspaces connected to a remote rpc to present public explorer offering.

## [2.5.1] - 2022-08-22
### Added
- If ABI is not available, function calls & events are going to be tried to be matched with an ERC-20 ABI. If there is a match it will be decoded.

## [2.5.0] - 2022-08-19
### Added
- [Public Explorer] Added UI for contract verification. Note that import support is limited for now (it will only work if imported files are in the same directory than contract file), but will be improved in the future.

## [2.4.4] - 2022-08-18
### Changed
- [Public Explorer] Contract verification is now done with partial matches (ie metadata are stripped before checking)

## [2.4.3] - 2022-08-17
### Fixed
- Actually fixed bug

## [2.4.2] - 2022-08-17
### Changed
- Fix feedback collector bug

## [2.4.1] - 2022-08-17
### Added
- Re-introduced feedback collector (new one is open-source). Data collected: message, domain, page, email if you are logged in. This data is stored in Firestore and will only be used internally.

## [2.4.0] - 2022-08-16
### Changed
- [Public Explorer] Improved contract verification mechanism (add support for evm version, optimizer, runs number)

### Fixed
- [Public Explorer] Fixed preventing from p calling contract methods

## [2.3.1] - 2022-08-15
### Changed
- Improved test coverage
- Factorized stat component

## [2.3.0] - 2022-08-14
### Added
- [Public Explorer] Added an overview page with analytics: Total tx count, 24h tx count, active wallets count, 14 days tx count graph, 14 days active wallet count

## [2.2.1] - 2022-08-13
### Changed
- Timestamps are now stored as timestamp with time zone instead of strings

## [2.2.0] - 2022-08-08
### Added
- ERC-20 token balances are displayed on the address pages

### Changed
- On token balances/transfers sections, symbols are now always displayed when available
- Small amounts that were previously displayed as 0 are now entirely displayed

### Fixed
- Amount formatted with decimals were not always correct 

## [2.1.4] - 2022-08-03
### Fixed
- Bug preventing from calling read methods

### Changed
- Better display of transactions function calls

### Added
- Contract creation data is now displayed
- Events emitted during contract creation are now displayed

## [2.1.3] - 2022-08-03
### Fixed
- From addresses couldn't be changed in contract pages

## [2.1.2] - 2022-08-03
### Fixed
- JSON parameters were not properly handled in contract call methods

## [2.1.1] - 2022-08-01
### Changed
- Better UI on mobile
- Import contract modal address field & message is now cleared when closing it
- Removed some messages that didn't make sense for the public explorer
- When ABI is not available, display function sig hash & data, and events emitter, topics and data

## [2.1.0] - 2022-08-01
### Added
- Search by address, contract name, token name & symbol, transaction hash, block number & hash

## [2.0.2] - 2022-07-28
### Fixed
- Error was thrown when loading contract page with no accounts available
- Contract verification was not shown in UI

## [2.0.1] - 2022-07-27
### Fixed
- Default contract call options

## [2.0.0] - 2022-07-26
### Changed
- Postgres replaces Firestore as the main datastore. RTDB is still kept for now to store contracts AST, but will be removed evenutally.
- Pusher is used for realtime updates. That means that you'll need to create an account if you want to self-host

## [1.12.3] - 2022-06-07
### Changed
- Updated ethers.js to 5.6.8

## [1.12.2] - 2022-05-17
### Fixed
- Check if error field is present before accessing it when write call fails

## [1.12.1] - 2022-05-06
- Removing total count in pagination for blocks & transactions (Firestore optimization)
- [Public Explorer] Improve favicon customization

## [1.12.0] - 2022-05-02
### Added
- [Public Explorer] Customization of favicon & page title
- [Public Explorer] Fixed theming issue on buttons

## [1.11.12] - 2022-04-16
### Fixed
- Unit tests

## [1.11.11] - 2022-04-15
### Fixed
- Aray parsing for fixed sized array parameters in functions

## [1.11.10] - 2022-04-06
### Fixed
- Transaction error formatting

## [1.11.9] - 2022-04-05
### Fixed
- [Public Explorer] Performance issue on address pages

## [1.11.8] - 2022-04-05
### Fixed
- Pagination with server-side syncing

## [1.11.7] - 2022-04-04
### Added
- Batch server side syncing, for more reliable historical block syncing

## [1.11.6] - 2022-04-04
### Added
- Server side sync: blocks & txs can now be fetched by the server, in background tasks for better reliability

## [1.11.5] - 2022-04-04
### Changed
- Stop automatically adding new detected contracts in the list for every transfers (except for public explorers)

## [1.11.4] - 2022-03-31
### Added
- [Public Explorer] Add custom banner option

## [1.11.3] - 2022-03-31
### Fixed
- Only record session with LR for logged in users on app.tryethernal.com

### Added
- [Public Explorer] More UI customization options: logo, extra links, font, colors

## [1.11.2] - 2022-03-31
### Fixed
- Fix LR session recording

## [1.11.1] - 2022-03-31
### Changed
- Only record sessions on Logrocket on app.tryethernal.com

## [1.11.0] - 2022-03-30
### Added
- Display error message for failed transactions

## [1.10.0] - 2022-03-29
### Changed
- Balance changes amounts & token transfers amounts are now formatted according to the number of decimals `decimals()` return, if this method doesn't esists, it is not formatted.
- Tokens detected during `Transfer`events processing are added to the list of tokens/contracts

## [1.9.1] - 2022-03-27
### Changed
- Updated wording on storage section

## [1.9.0] - 2022-03-21
### Added
- [Public Explorer] Add server side contract verification, see doc for more info
- [Public Explorer] Add billing for explorer plan

## [1.8.1] - 2022-03-20
### Changed
- [Public Explorer] Do not display metadata upload field unless you're logged in as an admin
- [Public Explorer] Do not display "Token" tab on the contract's page

## [1.8.0] - 2022-03-19
### Fixed
- Pagination was off if a tx or block was synced multiple times

### Added
- Logic to bill transactions & empty blocks for public explorer plans (an empty block is billed, a block including at least one transaction is not billed, all transactions are billed)

## [1.7.2] - 2022-03-14
### Changed
- Blocks & txs synced are now batched with counter increments for more accuracy

## [1.7.1] - 2022-03-14
### Changed
- Display trace step even if there isn't an input

## [1.7.0] - 2022-03-14
### Changed
- Tracing is now proccessed server side for public explorers
- Tracing steps are now formatted as others variables
- Read functions results have a more consistent display with the rest of the UI

## [1.6.3] - 2022-03-11
### Changed
- Balance changes is now processed server side for public explorers

### Removed
- Transaction top right menu for public explorers

## [1.6.2] - 2022-03-10
### Added
- Support for custom domains for public explorers

## [1.6.1] - 2022-03-09
### Fixed
- Bug that prevented storage from being displayed

## [1.6.0] - 2022-03-08
### Changed
- Token transfers are now processed server side & stored - they will be displayed even if there is no ABI associated to the contract
- Balance changes are now stored server side
- uint256 are not formatted anymore, too many use cases for this type to be able to infer how to process it automatically
- Arrays are better displayed now (in functions call parameters & in return values)

### Added
- "Reprocessing" option on a menu on the top right of the transaction page, that will reprocess token transfers & balance changes in case the automatic processing failed for some reason

## [1.5.6] - 2022-03-08
### Fixed
- Onboarding bug that prevented workspace creation
- Alchemy integration bug that prevented activation if url wasn't alchemy.io

## [1.5.5] - 2022-03-03
### Fixed
- Checksumed addresses now works for addresses pages

## [1.5.4] - 2022-03-03
### Changed
- Add /tx/:hash and /token/:hash routes for better Metamask integration

## [1.5.3] - 2022-03-03
### Changed
- Public explorer parameters are now loaded directly from Firestore for faster initial loading

## [1.5.2] - 2022-03-03
### Fixed
- Server side contract processing (token & proxy detection) in public explorer mode

## [1.5.1] - 2022-03-03
### Fixed
- When sending a transaction with Metamask, the value passed was wrong
- Display error messages when using Metamask

## [1.5.0] - 2022-02-28
### Changed
- README updated

### Added
- It's now possible to make your workspace public and accessible through an url like http://wagmi.tryethernal.com, turning it into a public explorer, it can't be activated through the interface yet, but if you are interested in setting this up for you, reach out to Antoine | Ethernal on the Discord server or by email.

## [1.4.2] - 2022-02-23
### Removed
- Accounts are not fetched anymore on workspace creation. This was preventing from connecting to chain without the eth_accounts endpoint

## [1.4.1] - 2022-02-22
### Changed
- Onboarding text when there are issues connecting on remote servers

## [1.4.0] - 2022-02-22
### Changed
- Pagination for blocks & transactions is now done server side

## [1.3.6] - 2022-02-15
### Fixed
- Function calls from proxied contracts are now properly decoded in tracing steps

## [1.3.5] - 2022-02-14
### Fixed
- All parameters were displayed in all inputs on the contract interaction page

## [1.3.4] - 2022-02-14
### Changed
- Better tuples handling on the contract interaction page, they can be entered like this `(param1,param2)`, function signatures on this page are also more precise and will display names when applicable
- Happy Valentine's day (even to those spending it releasing updates & bug fixes) 💝

## [1.3.3] - 2022-02-05
### Changed
- Wording on onboarding modal, to make the process clearer, especially around logging in client side.
- Moving around external links (doc, Discord)

### Added
- Feedback box on the top, maybe this'll work better than Product Road?

## [1.3.2] - 2022-02-03
### Fixed
- RPC server & chain were not displayed properly
- Small race condition where button loading would change state before request is finished
- Not all chains were properly on workspace creation

### Removed
- Obsolete frontend Stripe library

## [1.3.1] - 2022-02-01
### Added
- Avalanche support: contracts metadata can be imported from Snowtrace & the currency is set to Avax when selecting the chain

### Changed
- Technical refactor around multiple chain (only one source of available chains in the frontend now)

## [1.3.0] - 2022-01-31
### Removed
- Trial period: it made sense to have a trial when the transaction tracing feature was only included in the Premium plan, but now that it is available in the free plan as well, it doesn't anymore. The only difference between free/premium is now the 10 contracts/1 workspace limitation. And it doesn't make sense to have a trial for that (the free plan IS the trial already).

### Added
- Custom pricing column in the Billing section

### Changed
- Only include relevant info in the plan explanation in Billing section

## [1.2.10] - 2022-01-30
### Added
- Method name in transactions lists. Hovering it will display a tooltip with the decoded arguments. Updating the ABI updates this in real time. If the method name is not available, the function signature will be displayed instead.

## [1.2.9] - 2022-01-14
### Added
- Link to Product Road board to collect feature requests, you can ask for (almost) anything & I'll build it!!

## [1.2.8] - 2022-01-11
### Added
- It's now possible to edit a workspace server url

## [1.2.7] - 2022-01-07
### Added
- Mixpanel tracking for workspace creation (for better onboarding analytics)

### Fixed
- An analytics helper function wasn't working properly

### Changed
- Wording on the onboarding modal (clearer for Hardhat users)

## [1.2.6] - 2022-01-06
### Changed
- Artifacts stored in rtdb (ast) are deleted after 1 week of not being updated, for free users only. It's only useful for reading storage, and takes up a lot of space, increasing the bill.

## [1.2.5] - 2021-12-24
### Fixed
- Error handling when some write methods are failing
- Merry Christmas 🎅!

## [1.2.4] - 2021-12-21
### Changed
- Prevents from restarting Stripe subscription portal while the subscription webhook is still being processed, better messaging too.

### Removed
- RPC requests sent from the server. All is sent from the browser now. Might need some remote chains to be configured to accept app.tryethernal.com as a domain name but sending requests from Firebase Functions was really buggy

## [1.2.3] - 2021-12-21
### Fixed
- Bumped ethers.js to 5.5.0, fixing bug happening when a Solidity function has the same name than a javascript function (???? see https://github.com/ethers-io/ethers.js/issues/1432)

## [1.2.2] - 2021-12-20
### Added
- Data URI for application/json is parsed and formatted when returned by methods

## [1.2.1] - 2021-12-20
### Added
- Backend tracking to Mixpanel: an event is sent when the following actions happen: block sync, trace sync, artifact sync, contract imported, contract removed, signup, plan change. No blockchain data is sent, only user id, current plan, stripe subscription status, trial date.

### Changed
- Values emitted by events and returned by methods are now automatically parsed and formatted depending on their type. It's possible to switch between parsed/raw data

### Fixed
- Wording related to transaction tracing

## [1.2.0] - 2021-12-14
### Added
- Token balances changes on transaction page (between previous/current block)
- Token transfers on transaction page (based on Transfer event)
- Contracts are automatically tagged with "erc20" and "proxy" tags in the "Contracts" page
- New tokens pages that lists all ERC20 tokens
- On an address page that is a token, there is a new tab that shows the token balance in the latest block for all tracked addresses (addresses in the "Accounts" page)
- On transaction page, uint256 values are easily convertible to int by clicking on the button next to it

### Changed
- Transaction tracing is now included in the free plan
- Contract matching with local or mainnet is done asynchronously. A process in the frontend is monitoring new contracts on Firebase and triggers the matching process (this is done in the frontend so requests can be sent to the chain)
- Contract names are now displayed instead of addresses when applicable
- Function calls and events are now properly decoded with proxy contracts

### Fixed
- Properly set email in Logrocket analytics for premium accounts

## [1.1.4] - 2021-11-18
### Added
- Possibility to import unverified contracts

### Removed
- Open source banner

## [1.1.3] - 2021-10-28
### Changed
- Analytics are only loaded if ENABLE_ANALYTICS env variable is present
- Logrocket id is an env variable
- Logrocket users are tagged with their plan

## [1.1.2] - 2021-10-27
### Fixed
- Loader for contract deletion modal
- Unlocked accounts were showing up twice

### Changed
- Wording for transaction tracing section in transaction page, for free users

## [1.1.1] - 2021-10-26
### Fixed
- Wording for import contract modal (now depends on the chain setting)

## [1.1.0] - 2021-10-26
### Added
- Better support for BSC & Matic: native currencies, contract import, contract matching for tracing
- Technical improvement in how workspaces are created

### Fixed
- Handling of array of addresses for contract methods
- Handling of method responses that are not arrays

## [1.0.1] - 2021-10-25
### Fixed
- Handling of array parameters for contract methods
- Error message was not properly handled and not displayed in some scenario when interacting with contract methods (when gas limit was wrong for example)

## [1.0.0] - 2021-10-18
### Changed
- Ethernal is now open source 🥳 (see [https://blog.tryethernal.com/ethernal-is-going-open-source/](https://blog.tryethernal.com/ethernal-is-going-open-source/))
- Contracts list is now ordered by deploy time, which is displayed
- All writes action are now done on the backend, firestore/rtdb rules are now forbidding any direct write

### Added
- Premium plan 🤑
- Possiblity to remove contracts
- BSL license for Ethernal

### Fixed
- Github Action for backend tests (it wasn't running)

## [0.3.3] - 2021-10-18
### Fixed
- Solidity 'pure' functions are now properly showing under "Read Methods" in the contract's UI page.

## [0.3.2] - 2021-10-16
### Fixed
- Error handling on write functions

## [0.3.1] - 2021-09-16
### Fixed
- Ethernal now decodes & displays custom Solidity exceptions when thrown

### Added
- Unit tests that were missing for a frontend library

## [0.3.0] - 2021-09-03
### Changed
- Events emitted by contracts called internally in a transaction are now properly decoded
- Transaction tracing now handles proxy contracts

## [0.2.1] - 2021-07-31
### Fixed
- UI bug with the display of Alchemy integration enabled/disabled status.

### Added
- Storage API, see: https://doc.tryethernal.com/integrations/api.
- Copy to clipboard shortcut on hashes & addresses.

## [0.2.0] - 2021-07-29
### Changed
- Various internals (moved some stuff from frontend to backend).
- All account addresses are lowercased.

### Added
- Unit tests for all Vue components, frontend libraries, backend libraries and cloud functions.

### Fixed
- Addresses should all be lowercased now.
- When a write tx fails, the receipt will stop loading and it will show on the UI.
- When selecting a tx for the first time on the storage page, storage is automatically displayed after being decoded.

## [0.1.3] - 2021-06-27
### Changed
- Etherscan contract import is now done server side.
- Some actions are now done server side: workspace creation/switching, balance syncing and settings update.
- Code factorization between workspace creation in onboarding modal/workspace creation modal.
- Some components have been refactored for easier integration: event/functions display, transaction picker.
- All UI components are now unit tested!
- Github Actions workflow has been changed to do the following: test on all push/pr, deploy saas & sh on a new tag on master only if test pass.

### Fixed
- Function signature generation when syncing transaction.
- Some server side error logging.
- ABI import from a file.

## [0.1.2] - 2021-06-02
### Changed
- Allow contract dependencies to be updated one by one (if all are updated at once, we are more likely to hit the 10mb payload limit from Firebase).

## [0.1.1] - 2021-05-21
### Added
- Changelog file that will be updated at each release.

### Changed
- Firebase variables need to be set manually in app.js.
