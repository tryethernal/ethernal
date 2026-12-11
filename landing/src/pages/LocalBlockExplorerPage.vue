<!--
    @fileoverview DRAFT. Local block explorer comparison page for Anvil and other dev chains.
    Primary query: "local block explorer". Page type: comparison + setup.
    Every competitor fact below comes from the project's own docs, fetched 2026-12-11 (see the Sources list on the page).
    Open items before publishing (not rendered):
      - Call traces: tested 2026-12-11 on Anvil 1.8.5. Ethernal's local trace path (CLI structLog parser, browser sync has none) gets no trace,
        so the page says so. Restore trace copy only after @dev switches the CLI to the callTracer and it is re-tested.
      - Confirm behaviour when Anvil restarts (chain reset) with browser sync. Not claimed on this page.
      - Hardhat 3: the hardhat-ethernal plugin declares Hardhat ^2.17.1 as a peer dependency. Do not claim Hardhat 3 support until verified.
      - Pricing and plan limits: check Pro price and free-plan limits again on the publish date.
    @component LocalBlockExplorerPage
-->
<template>
    <LandingLayout>
        <v-container style="max-width: 1200px; padding-top: 100px; padding-bottom: 60px;">
            <!-- Hero -->
            <div class="page-title-bar">
                <nav class="breadcrumb mb-3" aria-label="Breadcrumb">
                    <router-link to="/">Home</router-link>
                    <span class="sep">/</span>
                    <span class="current" aria-current="page">Local Block Explorer</span>
                </nav>
                <div class="text-overline mb-1" style="letter-spacing: 0.1em; color: #5DAAE0; font-size: 11px;">LOCAL DEVELOPMENT</div>
                <h1 class="font-heading text-white mb-2" style="font-weight: 700; font-size: clamp(1.5rem, 3vw, 2.2rem); letter-spacing: -0.02em;">Local block explorers for Anvil and dev chains, compared</h1>
                <p class="lede">
                    A local block explorer reads a chain you run on your own machine, such as Anvil, and shows its blocks, transactions and traces in a web UI.
                    For Anvil, Otterscan needs the node and one app, Blockscout runs in Docker Compose with Postgres, the ethui explorer runs in your browser, and Ethernal is a hosted private explorer with a free plan.
                </p>
                <div class="hero-cta">
                    <v-btn
                        size="large"
                        class="btn-primary hero-cta-btn"
                        :href="heroCtaUrl"
                        rounded="xl"
                        @click="trackHeroCta"
                    >
                        Create a free private explorer
                        <v-icon end size="18">mdi-arrow-right</v-icon>
                    </v-btn>
                    <p class="hero-cta-note">Free plan: 1 workspace, 10 synced contracts, 7-day data retention. No credit card required.</p>
                </div>
            </div>

            <!-- Choose -->
            <section class="my-12" aria-labelledby="choose-heading">
                <h2 id="choose-heading" class="section-title">Which one should you pick?</h2>
                <ul class="who-list">
                    <li><strong>Otterscan</strong> if your chain data must stay on your machine and your node is Erigon or Anvil. It has the fewest moving parts of the four: the node and one app.</li>
                    <li><strong>Blockscout</strong> if you want a full-featured explorer for your contracts and you are comfortable running Docker Compose with a Postgres database.</li>
                    <li><strong>The ethui explorer</strong> if you want nothing to install, nothing leaving the browser, and the ability to simulate calls or send them through a connected wallet.</li>
                    <li><strong>Ethernal</strong> if you want decoded transactions and contract interaction with a history that outlives your terminal session, without running Docker or a database, and you accept that synced blocks and transactions are stored on Ethernal's servers (or you self-host Ethernal). It does not record call traces for Anvil transactions today.</li>
                </ul>
            </section>

            <!-- Table -->
            <section class="my-12" aria-labelledby="table-heading">
                <h2 id="table-heading" class="section-title">Side by side</h2>
                <p class="section-intro">Checked on 2026-12-11 against each project's own documentation. Sources are listed below the table.</p>
                <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="table-caption">
                    <table class="compare-table">
                        <caption id="table-caption">Local block explorers for Anvil compared on where they run, what you set up, where your chain data lives, Anvil support and price</caption>
                        <thead>
                            <tr>
                                <th scope="col">Explorer</th>
                                <th scope="col">Where it runs</th>
                                <th scope="col">What you set up</th>
                                <th scope="col">Where your chain data lives</th>
                                <th scope="col">Anvil support</th>
                                <th scope="col">Price</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="row in rows" :key="row.name">
                                <th scope="row">{{ row.name }}</th>
                                <td data-label="Where it runs">{{ row.runs }}</td>
                                <td data-label="What you set up">{{ row.setup }}</td>
                                <td data-label="Where your chain data lives">{{ row.data }}</td>
                                <td data-label="Anvil support">{{ row.anvil }}</td>
                                <td data-label="Price">{{ row.price }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                <p class="sources">
                    Sources:
                    <a href="https://raw.githubusercontent.com/otterscan/otterscan/develop/README.md" target="_blank" rel="noopener noreferrer">Otterscan README</a>,
                    <a href="https://docs.otterscan.io/contract-verification/self-hosted-sourcify/setup" target="_blank" rel="noopener noreferrer">Otterscan Book</a>,
                    <a href="https://docs.blockscout.com/setup/deployment/docker-compose-deployment" target="_blank" rel="noopener noreferrer">Blockscout Docker Compose docs</a>,
                    <a href="https://github.com/ethui/explorer" target="_blank" rel="noopener noreferrer">ethui explorer README</a>,
                    <a href="https://doc.tryethernal.com" target="_blank" rel="noopener noreferrer">Ethernal docs</a>.
                    Tools change. If a cell is out of date, tell us and we will fix it.
                </p>
            </section>

            <!-- Setup -->
            <section class="my-12" aria-labelledby="setup-heading">
                <h2 id="setup-heading" class="section-title">Set up Ethernal with Anvil in three steps</h2>
                <ol class="steps">
                    <li>
                        <strong>Start your node.</strong> Run <code class="code-inline">anvil</code>. It listens on <code class="code-inline">127.0.0.1:8545</code> by default.
                    </li>
                    <li>
                        <strong>Create a private workspace.</strong> <a :href="setupCtaUrl" @click="trackSetupCta">Sign up for the free private plan</a>, then paste <code class="code-inline">http://127.0.0.1:8545</code> as the RPC URL.
                        Use Chrome, Firefox or Edge: Safari blocks the browser's requests to localhost. Recent Chrome versions ask once whether the site may connect to your device; allow it, or the connection fails.
                    </li>
                    <li>
                        <strong>Send a transaction.</strong> Deploy a contract or run <code class="code-inline">cast send</code>. The block and transaction appear in your workspace. Calls and events are decoded once the contract's ABI is in the workspace.
                    </li>
                </ol>
                <p class="section-intro">
                    Browser sync only runs while the Ethernal tab is open. To keep syncing with the tab closed, install the CLI with <code class="code-inline">npm install ethernal -g</code> and run <code class="code-inline">ethernal listen</code>.
                    Run it from your Foundry project folder and it also uploads the ABIs of contracts you deploy with <code class="code-inline">forge script --broadcast</code>.
                    The app shows the exact command, with your API token, for your workspace.
                </p>
            </section>

            <!-- Limits -->
            <section class="my-12" aria-labelledby="limits-heading">
                <h2 id="limits-heading" class="section-title">Limits to know before you start</h2>
                <ul class="who-list">
                    <li><strong>Free plan limits.</strong> 1 workspace, 10 synced contracts and 7 days of data retention. The paid private plan costs $20 per month and lifts all three.</li>
                    <li><strong>No call traces for Anvil yet.</strong> Ethernal does not record call traces for Anvil transactions today. Otterscan can show traces through the Otterscan API that Anvil implements, and <code class="code-inline">cast run</code> prints a trace in your terminal.</li>
                    <li><strong>Your data is hosted.</strong> Blocks and transactions you sync are stored on Ethernal's servers, in a workspace only your account can open. If that is a problem, use Otterscan or the ethui explorer, or <router-link to="/guides/self-host-block-explorer">self-host Ethernal</router-link>.</li>
                    <li><strong>Browser sync is not a background service.</strong> It stops when you close the tab. The CLI does not have that limit.</li>
                    <li><strong>Hardhat plugin.</strong> The <code class="code-inline">hardhat-ethernal</code> plugin lists Hardhat <code class="code-inline">^2.17.1</code> as its peer dependency. Its setup is on the <router-link to="/hardhat-block-explorer">Hardhat page</router-link>.</li>
                    <li><strong>Other explorers can be the better fit.</strong> If you only want to look at your own Anvil chain and keep everything local, Otterscan and the ethui explorer do that without an account.</li>
                </ul>
            </section>

            <!-- FAQ -->
            <section class="my-12" aria-labelledby="faq-heading">
                <h2 id="faq-heading" class="section-title">Frequently asked questions</h2>
                <div class="faq-list">
                    <div v-for="item in faqs" :key="item.q" class="faq-item">
                        <h3 class="faq-q">{{ item.q }}</h3>
                        <p class="faq-a">{{ item.a }}</p>
                    </div>
                </div>
            </section>

            <!-- Related -->
            <section class="my-12" aria-labelledby="related-heading">
                <h2 id="related-heading" class="section-title">Related</h2>
                <div class="related-links">
                    <router-link to="/anvil-block-explorer" class="related-link">
                        <span class="related-title">Anvil block explorer</span>
                        <span class="related-desc">What Ethernal shows for an Anvil chain, with fork mode</span>
                    </router-link>
                    <router-link to="/hardhat-block-explorer" class="related-link">
                        <span class="related-title">Hardhat block explorer</span>
                        <span class="related-desc">Plugin setup and automatic contract sync</span>
                    </router-link>
                    <router-link to="/transaction-tracing" class="related-link">
                        <span class="related-title">Transaction tracing</span>
                        <span class="related-desc">Call trees, state diffs and gas profiling</span>
                    </router-link>
                    <router-link to="/tools/calldata-decoder" class="related-link">
                        <span class="related-title">Calldata decoder</span>
                        <span class="related-desc">Free tool, runs in your browser</span>
                    </router-link>
                    <router-link to="/blockscout-alternative" class="related-link">
                        <span class="related-title">Ethernal vs Blockscout</span>
                        <span class="related-desc">For public chains and rollups rather than local development</span>
                    </router-link>
                    <router-link to="/pricing" class="related-link">
                        <span class="related-title">Pricing</span>
                        <span class="related-desc">Private explorer plans and public explorer plans</span>
                    </router-link>
                </div>
            </section>
        </v-container>

        <LandingCTA
            flow="private"
            campaign="local_explorer_page"
            title="Try Ethernal on your local chain"
            subtitle="Create a free private workspace, paste your RPC URL, and see your transactions decoded. No credit card required."
            primary-label="Create a free private explorer"
        />
    </LandingLayout>
</template>

<script setup>
import { useHead } from '@unhead/vue';
import LandingLayout from '@/components/LandingLayout.vue';
import LandingCTA from '@/components/LandingCTA.vue';

const heroCtaUrl = `${__APP_URL__}/auth?flow=private&utm_source=landing&utm_medium=hero_cta&utm_campaign=local_explorer_page`;
const setupCtaUrl = `${__APP_URL__}/auth?flow=private&utm_source=landing&utm_medium=inline_cta&utm_campaign=local_explorer_page`;

/**
 * Comparison rows. Each cell is traceable to a source listed under the table
 * (checked 2026-12-11) or, for Ethernal, to the product code and pricing page.
 */
const rows = [
    {
        name: 'Otterscan',
        runs: 'On your machine, next to your node',
        setup: 'The Otterscan app and a compatible node: Erigon, or Anvil per the Otterscan docs',
        data: 'On your machine. You query your own node',
        anvil: 'Listed as compatible. Anvil does not support the ots2 methods, so keep experimental features off',
        price: 'App is MIT licensed. The Otterscan API inside Erigon is LGPL-3.0'
    },
    {
        name: 'Blockscout',
        runs: 'On your machine, in Docker',
        setup: 'Docker 20.10+ and Docker Compose. Runs Postgres, Redis, the backend, a proxy and several microservices',
        data: 'On your machine, in the Postgres container',
        anvil: 'Ships an anvil.yml compose config. On Linux, run the node on 0.0.0.0 instead of 127.0.0.1',
        price: 'Self-host from the open source repo. Hosted options are separate'
    },
    {
        name: 'ethui explorer',
        runs: 'In your browser',
        setup: 'Open the app and enter your RPC URL. The README example is http://localhost:8545',
        data: 'In your browser. The README says no remote indexing and no data sharing',
        anvil: 'Built for Anvil and other local networks, per the README',
        price: 'Not stated in the README'
    },
    {
        name: 'Ethernal',
        runs: 'Hosted by Ethernal at app.tryethernal.com. Self-hostable',
        setup: 'Create a private workspace and paste your RPC URL. Browser sync, or the CLI for background sync',
        data: "On Ethernal's servers, in your private workspace. 7 days on the free plan",
        anvil: 'Connects to any JSON-RPC node, including Anvil. No call traces for Anvil transactions yet',
        price: 'Free: 1 workspace, 10 synced contracts. Paid private plan: $20 per month'
    }
];

const faqs = [
    {
        q: 'Which local block explorer works with Anvil?',
        a: 'Otterscan, Blockscout (through its anvil.yml Docker Compose config), the ethui explorer and Ethernal all connect to the JSON-RPC endpoint Anvil exposes. They differ in what you have to run and where your chain data is stored, which the table above compares.'
    },
    {
        q: 'Do I need Docker to run a local block explorer?',
        a: "Blockscout's local setup uses Docker Compose, with Docker 20.10 or newer. Ethernal's hosted private workspace needs only your node and a browser. The Ethernal CLI is optional and installs with npm."
    },
    {
        q: 'Does Ethernal send my local chain data to a server?',
        a: "Yes. The blocks and transactions you sync are stored on Ethernal's servers, in a private workspace tied to your account. If your chain data must not leave your machine, use Otterscan or the ethui explorer, or self-host Ethernal."
    },
    {
        q: 'Is Ethernal free for local development?',
        a: 'Yes. The free private plan includes 1 workspace, 10 synced contracts and 7 days of data retention, with no credit card required. The paid private plan costs $20 per month and removes those limits.'
    }
];

/**
 * Records the hero CTA click in PostHog (same event name and shape as the navbar and footer CTAs).
 */
function trackHeroCta() {
    if (window.posthog) window.posthog.capture('landing:cta_click', {
        cta_type: 'get_started',
        cta_position: 'hero',
        flow: 'private'
    });
}

/**
 * Records the inline setup-step CTA click in PostHog.
 */
function trackSetupCta() {
    if (window.posthog) window.posthog.capture('landing:cta_click', {
        cta_type: 'get_started',
        cta_position: 'inline_setup',
        flow: 'private'
    });
}

const pageTitle = 'Local Block Explorer for Anvil and Dev Chains: 4 Options Compared';
const pageDescription = 'Compare local block explorers for Anvil and other dev chains: Otterscan, Blockscout, ethui explorer and Ethernal. Setup, data location and price.';

useHead({
    title: pageTitle,
    meta: [
        { name: 'description', content: pageDescription },
        { property: 'og:type', content: 'website' },
        { property: 'og:title', content: pageTitle },
        { property: 'og:description', content: pageDescription },
        { property: 'og:url', content: 'https://tryethernal.com/local-block-explorer' },
        { property: 'og:image', content: 'https://tryethernal.com/images/og-image.png' },
        { name: 'twitter:card', content: 'summary_large_image' },
        { name: 'twitter:title', content: pageTitle },
        { name: 'twitter:description', content: pageDescription }
    ],
    link: [
        { rel: 'canonical', href: 'https://tryethernal.com/local-block-explorer' }
    ],
    script: [
        {
            type: 'application/ld+json',
            innerHTML: JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'BreadcrumbList',
                itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://tryethernal.com/' },
                    { '@type': 'ListItem', position: 2, name: 'Local Block Explorer', item: 'https://tryethernal.com/local-block-explorer' }
                ]
            })
        },
        {
            type: 'application/ld+json',
            innerHTML: JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'FAQPage',
                mainEntity: faqs.map(item => ({
                    '@type': 'Question',
                    name: item.q,
                    acceptedAnswer: { '@type': 'Answer', text: item.a }
                }))
            })
        }
    ]
});
</script>

<style scoped>
.page-title-bar { padding-bottom: 24px; margin-bottom: 8px; border-bottom: 1px solid var(--drawer-divider); }
.lede { color: var(--text-secondary); max-width: 720px; line-height: 1.7; font-size: 0.95rem; margin: 0; }
.hero-cta { margin-top: 20px; }
.hero-cta-btn { padding-inline: 28px !important; height: auto !important; min-height: 48px !important; }
.hero-cta-note { margin: 12px 0 0; color: var(--text-muted); font-size: 0.85rem; line-height: 1.5; max-width: 560px; }

.breadcrumb { font-size: 12px; color: var(--text-muted); display: flex; align-items: center; gap: 6px; }
.breadcrumb a { color: #5DAAE0; text-decoration: none; }
.breadcrumb a:hover { text-decoration: underline; }
.breadcrumb .sep { color: var(--text-muted); }
.breadcrumb .current { color: var(--text-secondary); }

.section-title { font-family: inherit; font-weight: 700; font-size: clamp(1.3rem, 2.5vw, 1.8rem); letter-spacing: -0.02em; color: #fff; margin-bottom: 16px; }
.section-intro { color: var(--text-secondary); font-size: 0.95rem; line-height: 1.7; max-width: 720px; margin: 0 0 16px; }

.code-inline { background: var(--glass-bg-strong); padding: 2px 6px; border-radius: 4px; font-family: 'JetBrains Mono', monospace; font-size: 0.85em; color: #A5D6FF; }

.who-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 12px; }
.who-list li { padding: 14px 20px; background: var(--glass-bg); border: 1px solid var(--drawer-divider); border-radius: 10px; color: var(--text-secondary); font-size: 0.93rem; line-height: 1.6; }
.who-list li strong { color: var(--text-primary); }
.who-list li a { color: #5DAAE0; }

.steps { padding-left: 24px; margin: 0 0 16px; display: flex; flex-direction: column; gap: 12px; color: var(--text-secondary); font-size: 0.95rem; line-height: 1.7; max-width: 720px; }
.steps strong { color: var(--text-primary); }
.steps a { color: #5DAAE0; }

/* Comparison table: semantic table that turns into stacked cards when its container is narrow */
.table-wrapper { overflow-x: auto; max-inline-size: 100%; container-type: inline-size; border: 1px solid var(--drawer-divider); border-radius: 12px; }
.table-wrapper:focus-visible { outline: 2px solid #5DAAE0; outline-offset: 2px; }
.compare-table { border-collapse: separate; border-spacing: 0; inline-size: 100%; min-inline-size: 860px; font-size: 13px; }
.compare-table caption { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.compare-table th, .compare-table td { text-align: start; vertical-align: top; padding: 12px 16px; border-bottom: 1px solid var(--drawer-divider); line-height: 1.5; color: var(--text-secondary); }
.compare-table thead th { background: var(--bg-surface); color: var(--text-muted); font-weight: 600; text-transform: uppercase; font-size: 11px; letter-spacing: 0.04em; }
.compare-table tbody th { position: sticky; inset-inline-start: 0; background: var(--bg-surface); color: var(--text-primary); font-weight: 600; white-space: nowrap; }
.compare-table tbody tr:last-child th, .compare-table tbody tr:last-child td { border-bottom: none; }

@container (width < 860px) {
    .compare-table { min-inline-size: 0; }
    .compare-table, .compare-table thead, .compare-table tbody, .compare-table tr, .compare-table th, .compare-table td { display: block; }
    .compare-table thead { display: none; }
    .compare-table tbody tr { border-bottom: 1px solid var(--drawer-divider); padding-block-end: 8px; }
    .compare-table tbody tr:last-child { border-bottom: none; }
    .compare-table tbody th { position: static; border-bottom: none; padding-block-end: 4px; }
    .compare-table td { border-bottom: none; padding-block: 4px; }
    .compare-table td::before { content: attr(data-label) ": "; color: var(--text-muted); font-weight: 600; }
}

.sources { color: var(--text-muted); font-size: 0.8rem; line-height: 1.7; max-width: 880px; margin: 12px 0 0; }
.sources a { color: #5DAAE0; }

.faq-list { display: flex; flex-direction: column; gap: 16px; }
.faq-item { padding: 20px; background: var(--glass-bg); border: 1px solid var(--drawer-divider); border-radius: 12px; }
.faq-q { color: var(--text-primary); font-weight: 600; font-size: 0.95rem; margin-bottom: 8px; }
.faq-a { color: var(--text-secondary); font-size: 0.9rem; line-height: 1.7; margin: 0; }

.related-links { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 8px; }
.related-link { display: flex; flex-direction: column; gap: 2px; padding: 16px; background: var(--glass-bg); border: 1px solid var(--drawer-divider); border-radius: 10px; text-decoration: none; transition: border-color 0.2s; }
.related-link:hover, .related-link:focus-visible { border-color: var(--border-glow); }
.related-title { color: var(--text-primary); font-weight: 600; font-size: 0.9rem; }
.related-desc { color: var(--text-muted); font-size: 0.8rem; }
</style>
