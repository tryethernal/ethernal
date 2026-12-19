<template>
    <LandingLayout>
        <v-container style="max-width: 1200px; padding-top: 100px; padding-bottom: 60px;">
            <div class="page-title-bar">
                <div class="text-overline mb-1" style="letter-spacing: 0.1em; color: #5DAAE0; font-size: 11px;">INTEGRATION</div>
                <h1 class="font-heading text-white mb-2" style="font-weight: 700; font-size: clamp(1.5rem, 3vw, 2.2rem); letter-spacing: -0.02em;">Anvil Block Explorer</h1>
                <p style="color: var(--text-secondary); max-width: 600px; line-height: 1.6; font-size: 0.95rem;">
                    Ethernal is a free private block explorer for Foundry's Anvil. Point it at http://127.0.0.1:8545 and it lists the blocks, transactions and contracts your local node produces, with decoded function calls and events, and the internal calls each transaction makes, in a web UI.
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
                    <p class="hero-cta-note">
                        Comparing options?
                        <router-link to="/local-block-explorer">See how Ethernal compares with Otterscan, Blockscout and the ethui explorer.</router-link>
                    </p>
                </div>
            </div>

            <FeatureSection inline-icon compact icon="mdi-flash" title="Connect from your browser" description="Start Anvil, create a free private workspace and paste http://127.0.0.1:8545 as the RPC URL. Your browser reads your node and syncs each new block while the Ethernal tab is open. Chrome asks once whether app.tryethernal.com may connect to your device: allow it, or the connection fails. Safari blocks these requests, so use Chrome, Firefox or Edge.">
                <template #visual>
                    <div class="browser-preview">
                        <div class="preview-header"><div class="d-flex align-center ga-2"><span class="dot red"></span><span class="dot yellow"></span><span class="dot green"></span></div><div class="preview-url-bar"><v-icon size="12" style="color: var(--text-muted);">mdi-lock</v-icon>terminal</div><div style="width: 42px;"></div></div>
                        <div class="preview-body terminal-mock">
                            <div><span class="t-prompt">$ </span><span class="t-cmd">anvil</span></div>
                            <div><span class="t-comment"># Listening on 127.0.0.1:8545</span></div>
                            <div class="mt-3"><span class="t-comment"># Paste http://127.0.0.1:8545 into your Ethernal workspace</span></div>
                            <div><span class="t-success">&#10003; New blocks sync while the tab is open</span></div>
                        </div>
                    </div>
                </template>
            </FeatureSection>

            <FeatureSection inline-icon compact icon="mdi-console" title="Keep syncing with the CLI" description="Browser sync stops when you close the tab, and it only picks up blocks mined while it runs. For a setup that keeps going, install the Ethernal CLI and run ethernal listen next to Anvil. Run it from your Foundry project folder and it also uploads the ABIs of contracts you deploy with forge script --broadcast, so their calls and events are decoded. The app shows the exact command, with your API token, for your workspace." :reverse="true">
                <template #visual>
                    <div class="browser-preview">
                        <div class="preview-header"><div class="d-flex align-center ga-2"><span class="dot red"></span><span class="dot yellow"></span><span class="dot green"></span></div><div class="preview-url-bar"><v-icon size="12" style="color: var(--text-muted);">mdi-lock</v-icon>terminal</div><div style="width: 42px;"></div></div>
                        <div class="preview-body terminal-mock">
                            <div><span class="t-prompt">$ </span><span class="t-cmd">npm install -g ethernal</span></div>
                            <div><span class="t-prompt">$ </span><span class="t-cmd">ETHERNAL_API_TOKEN=&lt;your token&gt; ethernal listen -w "My Anvil"</span></div>
                            <div><span class="t-comment"># Detected Foundry project</span></div>
                            <div class="mt-3"><span class="t-prompt">$ </span><span class="t-cmd">forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast</span></div>
                            <div><span class="t-success">&#10003; Blocks, transactions and contract ABIs synced</span></div>
                        </div>
                    </div>
                </template>
            </FeatureSection>

            <FeatureSection inline-icon compact icon="mdi-code-braces" title="Contract Interaction" description="Once a contract has its ABI (uploaded by the CLI or imported by hand), read and write any of its functions from the explorer. Calls go from your browser straight to your Anvil node, using the accounts it exposes.">
                <template #visual>
                    <div class="browser-preview">
                        <div class="preview-header"><div class="d-flex align-center ga-2"><span class="dot red"></span><span class="dot yellow"></span><span class="dot green"></span></div><div class="preview-url-bar"><v-icon size="12" style="color: var(--text-muted);">mdi-lock</v-icon>app.tryethernal.com/address/0x7a25…</div><div style="width: 42px;"></div></div>
                        <div class="preview-body">
                            <div class="mock-interact">
                                <div class="mock-interact-tabs"><span class="mock-tab">Read</span><span class="mock-tab active">Write</span></div>
                                <div class="mock-fn">
                                    <div class="mock-fn-header"><span class="mock-fn-idx">1.</span><span class="mock-fn-name">transfer</span><span class="mock-fn-sig">(address, uint256)</span></div>
                                    <div class="mock-fn-fields">
                                        <div class="mock-fn-field"><div class="mock-fn-label">recipient (address)</div><div class="mock-fn-input">0xdac1…1ec7</div></div>
                                        <div class="mock-fn-field"><div class="mock-fn-label">amount (uint256)</div><div class="mock-fn-input">1000000000000000000</div></div>
                                    </div>
                                    <div class="mock-fn-btn">Write</div>
                                </div>
                                <div class="mock-fn collapsed"><div class="mock-fn-header"><span class="mock-fn-idx">2.</span><span class="mock-fn-name">approve</span><span class="mock-fn-sig">(address, uint256)</span></div></div>
                            </div>
                        </div>
                    </div>
                </template>
            </FeatureSection>

            <FeatureSection inline-icon compact icon="mdi-source-fork" title="Works with anvil --fork-url" description="Point Ethernal at a forked Anvil node like any other. It syncs the blocks your fork mines after you connect; it does not copy the forked chain's history. Read calls from the contract tab go to your node, so they return the forked state." :reverse="true">
                <template #visual>
                    <div class="browser-preview">
                        <div class="preview-header"><div class="d-flex align-center ga-2"><span class="dot red"></span><span class="dot yellow"></span><span class="dot green"></span></div><div class="preview-url-bar"><v-icon size="12" style="color: var(--text-muted);">mdi-lock</v-icon>terminal</div><div style="width: 42px;"></div></div>
                        <div class="preview-body terminal-mock">
                            <div><span class="t-prompt">$ </span><span class="t-cmd">anvil --fork-url $MAINNET_RPC_URL</span></div>
                            <div><span class="t-comment"># Listening on 127.0.0.1:8545</span></div>
                            <div class="mt-3"><span class="t-success">&#10003; Blocks mined on your fork appear in Ethernal</span></div>
                        </div>
                    </div>
                </template>
            </FeatureSection>

            <section class="good-to-know" aria-labelledby="good-to-know-heading">
                <h2 id="good-to-know-heading" class="good-to-know-title">Good to know before you start</h2>
                <ul class="good-to-know-list">
                    <li><strong>Restarting Anvil.</strong> A restarted Anvil node starts a new chain from block 0, while your workspace still holds the blocks of the previous run. Reset the workspace from its settings page, or with <code>ethernal reset</code>, to start clean.</li>
                    <li><strong>Internal calls.</strong> New private workspaces record them by default, for both browser sync and the CLI, and list them under Internal Transactions on the transaction page. A workspace created earlier may have tracing switched off: check Transactions Tracing in its settings.</li>
                    <li><strong>Your data is hosted.</strong> Synced blocks and transactions are stored on Ethernal's servers. If they must stay on your machine, Otterscan or the ethui explorer are a better fit, or you can run Ethernal yourself: it is <a href="https://github.com/tryethernal/ethernal" target="_blank" rel="noopener noreferrer">open source</a>.</li>
                </ul>
            </section>
        </v-container>

        <LandingCTA
            flow="private"
            campaign="anvil_page"
            title="See your Anvil transactions in a block explorer"
            subtitle="Create a free private workspace, paste your Anvil RPC URL, and your local chain shows up with decoded transactions and events. No credit card required."
            primary-label="Create a free private explorer"
        />
    </LandingLayout>
</template>

<script setup>
import { useHead } from '@unhead/vue';
import LandingLayout from '@/components/LandingLayout.vue';
import FeatureSection from '@/components/FeatureSection.vue';
import LandingCTA from '@/components/LandingCTA.vue';

const heroCtaUrl = `${__APP_URL__}/auth?flow=private&utm_source=landing&utm_medium=hero_cta&utm_campaign=anvil_page`;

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

useHead({
    title: 'Anvil Block Explorer for Foundry | Ethernal',
    meta: [
        { name: 'description', content: 'Free private block explorer for Foundry Anvil. Paste your RPC URL to see decoded transactions, events, internal calls and contracts from your local chain. CLI for continuous sync.' },
        { property: 'og:type', content: 'website' },
        { property: 'og:title', content: 'Anvil Block Explorer for Foundry | Ethernal' },
        { property: 'og:description', content: 'Free private block explorer for Foundry Anvil. Paste your RPC URL to see decoded transactions, events, internal calls and contracts from your local chain. CLI for continuous sync.' },
        { property: 'og:url', content: 'https://tryethernal.com/anvil-block-explorer' },
        { property: 'og:image', content: 'https://tryethernal.com/images/og-image.png' },
        { name: 'twitter:card', content: 'summary_large_image' },
    ],
    link: [
        { rel: 'canonical', href: 'https://tryethernal.com/anvil-block-explorer' }
    ],
    script: [
        {
            type: 'application/ld+json',
            innerHTML: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "HowTo",
                "name": "Set up an Anvil block explorer with Ethernal",
                "description": "Connect a free private Ethernal workspace to a local Anvil node to see its blocks, transactions and contracts.",
                "step": [
                    { "@type": "HowToStep", "name": "Start Anvil", "text": "Run anvil to start your local Foundry node." },
                    { "@type": "HowToStep", "name": "Connect to Ethernal", "text": "Create a free private workspace in Ethernal and paste your Anvil RPC URL (http://127.0.0.1:8545)." },
                    { "@type": "HowToStep", "name": "Keep it syncing", "text": "Browser sync runs while the Ethernal tab is open. For continuous sync, install the CLI with npm install -g ethernal and run ethernal listen with your API token." }
                ]
            })
        },
        {
            type: 'application/ld+json',
            innerHTML: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://tryethernal.com/" },
                    { "@type": "ListItem", "position": 2, "name": "Anvil Block Explorer", "item": "https://tryethernal.com/anvil-block-explorer" }
                ]
            })
        }
    ]
});
</script>

<style scoped>
.page-title-bar { padding-bottom: 24px; margin-bottom: 8px; border-bottom: 1px solid var(--drawer-divider); }
.hero-cta { margin-top: 20px; }
.hero-cta-btn { padding-inline: 28px !important; height: auto !important; min-height: 48px !important; }
.hero-cta-note { margin: 12px 0 0; color: var(--text-muted); font-size: 0.85rem; line-height: 1.5; max-width: 560px; }
.hero-cta-note a { color: #5DAAE0; text-decoration: underline; text-underline-offset: 2px; }
.good-to-know { margin-top: 48px; padding: 24px; border: 1px solid var(--border-subtle); border-radius: 16px; background: var(--glass-bg); }
.good-to-know-title { color: var(--text-primary); font-size: 1.1rem; font-weight: 600; margin-bottom: 12px; }
.good-to-know-list { margin: 0; padding-inline-start: 20px; color: var(--text-secondary); line-height: 1.7; font-size: 0.95rem; }
.good-to-know-list li + li { margin-top: 8px; }
.good-to-know-list code { font-family: 'JetBrains Mono', monospace; font-size: 0.85em; color: #CBD5E1; }
.good-to-know-list a { color: #5DAAE0; text-decoration: underline; text-underline-offset: 2px; }
.browser-preview { background: var(--glass-bg); backdrop-filter: blur(16px); border: 1px solid var(--border-subtle); border-radius: 16px; overflow: hidden; box-shadow: var(--shadow-card); }
.preview-header { background: var(--bg-surface); padding: 12px 16px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--border-subtle); }
.preview-url-bar { display: flex; align-items: center; gap: 6px; background: var(--glass-bg-strong); border-radius: 6px; padding: 4px 12px; color: var(--text-muted); font-size: 11px; font-family: 'JetBrains Mono', monospace; }
.dot { width: 10px; height: 10px; border-radius: 50%; } .dot.red { background: #ff5f56; } .dot.yellow { background: #febc2e; } .dot.green { background: #28c840; }
.preview-body { padding: 20px; font-family: 'JetBrains Mono', 'Roboto', sans-serif; font-size: 12px; }
.terminal-mock { font-family: 'JetBrains Mono', monospace; font-size: 12px; line-height: 1.8; }
.t-prompt { color: #58A6FF; } .t-cmd { color: #E6EDF3; } .t-comment { color: #484F58; } .t-success { color: #22C55E; font-size: 11px; }
.mock-interact-tabs { display: flex; gap: 0; margin-bottom: 16px; border-bottom: 1px solid var(--drawer-divider); }
.mock-tab { padding: 8px 16px; color: var(--text-muted); font-size: 12px; font-weight: 500; border-bottom: 2px solid transparent; } .mock-tab.active { color: #3D95CE; border-bottom-color: #3D95CE; }
.mock-fn { background: var(--glass-bg); border: 1px solid var(--drawer-divider); border-radius: 10px; padding: 14px; margin-bottom: 8px; }
.mock-fn.collapsed { padding: 10px 14px; }
.mock-fn-header { display: flex; align-items: center; gap: 6px; }
.mock-fn-idx { color: var(--text-muted); font-size: 11px; font-weight: 600; } .mock-fn-name { color: #5DAAE0; font-size: 12px; font-weight: 600; } .mock-fn-sig { color: var(--text-muted); font-size: 11px; }
.mock-fn-fields { margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
.mock-fn-field { display: flex; flex-direction: column; gap: 4px; }
.mock-fn-label { color: var(--text-muted); font-size: 10px; }
.mock-fn-input { padding: 8px 12px; border-radius: 6px; background: var(--glass-bg); border: 1px solid var(--border-subtle); color: #CBD5E1; font-size: 11px; font-family: 'JetBrains Mono', monospace; }
.mock-fn-btn { margin-top: 12px; display: inline-flex; padding: 6px 20px; border-radius: 6px; background: linear-gradient(90deg, #3D95CE, #5DAAE0); color: #FFF; font-size: 11px; font-weight: 600; }
</style>
