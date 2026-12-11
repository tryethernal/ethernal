export const routes = [
    { path: '/', name: 'home', component: () => import('./pages/HomePage.vue') },
    { path: '/pricing', name: 'pricing', component: () => import('./pages/PricingPage.vue') },
    { path: '/contact-us', name: 'contact', component: () => import('./pages/ContactPage.vue') },
    { path: '/transaction-tracing', name: 'transaction-tracing', component: () => import('./pages/TransactionTracingPage.vue') },
    { path: '/features', name: 'features', component: () => import('./pages/FeaturesPage.vue') },
    { path: '/developers', name: 'developers', component: () => import('./pages/DevelopersPage.vue') },
    { path: '/teams', name: 'teams', component: () => import('./pages/TeamsPage.vue') },
    { path: '/app-chains', name: 'app-chains', component: () => import('./pages/AppChainsPage.vue') },
    { path: '/hardhat-block-explorer', name: 'hardhat', component: () => import('./pages/HardhatPage.vue') },
    { path: '/anvil-block-explorer', name: 'anvil', component: () => import('./pages/AnvilPage.vue') },
    { path: '/ganache-block-explorer', name: 'ganache', component: () => import('./pages/GanachePage.vue') },
    { path: '/local-block-explorer', name: 'local-block-explorer', component: () => import('./pages/LocalBlockExplorerPage.vue') },
    { path: '/kaleido', name: 'kaleido', component: () => import('./pages/KaleidoPage.vue') },
    { path: '/chainstack', name: 'chainstack', component: () => import('./pages/ChainstackPage.vue') },
    { path: '/github-actions', name: 'github-actions', component: () => import('./pages/GithubActionsPage.vue') },
    { path: '/terms', name: 'terms', component: () => import('./pages/TermsPage.vue') },
    { path: '/privacy', name: 'privacy', component: () => import('./pages/PrivacyPage.vue') },
    { path: '/arbitrum-orbit', name: 'arbitrum-orbit', component: () => import('./pages/OrbitPage.vue') },
    { path: '/op-stack', name: 'op-stack', component: () => import('./pages/OpStackPage.vue') },
    { path: '/launch-block-explorer', name: 'launch-block-explorer', component: () => import('./pages/LaunchBlockExplorerPage.vue') },
    { path: '/docs/api', name: 'docs-api', component: () => import('./pages/ApiDocsPage.vue') },

    // Guides
    { path: '/guides', name: 'guides', component: () => import('./pages/guides/GuidesIndexPage.vue') },
    { path: '/guides/create-block-explorer', name: 'guides-create-block-explorer', component: () => import('./pages/guides/CreateBlockExplorerGuide.vue') },
    { path: '/guides/self-host-block-explorer', name: 'guides-self-host-block-explorer', component: () => import('./pages/guides/SelfHostBlockExplorerGuide.vue') },
    { path: '/guides/op-stack-block-explorer', name: 'guides-op-stack-block-explorer', component: () => import('./pages/guides/OpStackBlockExplorerGuide.vue') },
    { path: '/guides/arbitrum-orbit-block-explorer', name: 'guides-arbitrum-orbit-block-explorer', component: () => import('./pages/guides/ArbitrumOrbitBlockExplorerGuide.vue') },

    // Competitor comparison pages
    { path: '/blockscout-alternative', name: 'blockscout-alternative', component: () => import('./pages/compare/BlockscoutAlternativePage.vue') },
    { path: '/routescan-alternative', name: 'routescan-alternative', component: () => import('./pages/compare/RoutescanAlternativePage.vue') },
    { path: '/etherscan-alternative', name: 'etherscan-alternative', component: () => import('./pages/compare/EtherscanAlternativePage.vue') },
    { path: '/build-vs-buy-block-explorer', name: 'build-vs-buy', component: () => import('./pages/compare/InHouseAlternativePage.vue') },

    // Free developer tools
    { path: '/tools/calldata-decoder', name: 'tools-calldata-decoder', component: () => import('./pages/tools/CallDataDecoderPage.vue') },
    { path: '/tools/4byte-lookup', name: 'tools-4byte-lookup', component: () => import('./pages/tools/FourByteLookupPage.vue') },
    { path: '/tools/unit-converter', name: 'tools-unit-converter', component: () => import('./pages/tools/UnitConverterPage.vue') },
    { path: '/tools/block-date-converter', name: 'tools-block-date-converter', component: () => import('./pages/tools/BlockDateConverterPage.vue') },

    // Chain directory pages
    { path: '/chains/base', name: 'chains-base', component: () => import('./pages/chains/BasePage.vue') },
    { path: '/chains/arbitrum-one', name: 'chains-arbitrum-one', component: () => import('./pages/chains/ArbitrumOnePage.vue') },
    { path: '/chains/sepolia', name: 'chains-sepolia', component: () => import('./pages/chains/SepoliaPage.vue') },
    { path: '/chains/optimism', name: 'chains-optimism', component: () => import('./pages/chains/OptimismPage.vue') },
    { path: '/chains/mode', name: 'chains-mode', component: () => import('./pages/chains/ModePage.vue') },
    { path: '/chains/zora', name: 'chains-zora', component: () => import('./pages/chains/ZoraPage.vue') },
    { path: '/chains/blast', name: 'chains-blast', component: () => import('./pages/chains/BlastPage.vue') },
    { path: '/chains/holesky', name: 'chains-holesky', component: () => import('./pages/chains/HoleskyPage.vue') },
    { path: '/chains/base-sepolia', name: 'chains-base-sepolia', component: () => import('./pages/chains/BaseSepoliaPage.vue') },
    { path: '/chains/arbitrum-sepolia', name: 'chains-arbitrum-sepolia', component: () => import('./pages/chains/ArbitrumSepoliaPage.vue') },
    { path: '/chains/arbitrum-nova', name: 'chains-arbitrum-nova', component: () => import('./pages/chains/ArbitrumNovaPage.vue') },
    { path: '/chains/degen-chain', name: 'chains-degen-chain', component: () => import('./pages/chains/DegenChainPage.vue') },
    { path: '/chains/xai', name: 'chains-xai', component: () => import('./pages/chains/XaiPage.vue') },
    { path: '/chains/proof-of-play-apex', name: 'chains-proof-of-play-apex', component: () => import('./pages/chains/ProofOfPlayApexPage.vue') },
    { path: '/chains/redstone', name: 'chains-redstone', component: () => import('./pages/chains/RedstonePage.vue') },
    { path: '/chains/cyber', name: 'chains-cyber', component: () => import('./pages/chains/CyberPage.vue') },
    { path: '/chains/mint', name: 'chains-mint', component: () => import('./pages/chains/MintPage.vue') },
    { path: '/chains/ethereum', name: 'chains-ethereum', component: () => import('./pages/chains/EthereumPage.vue') },
    { path: '/chains/polygon-pos', name: 'chains-polygon-pos', component: () => import('./pages/chains/PolygonPosPage.vue') },
    { path: '/chains/bnb-chain', name: 'chains-bnb-chain', component: () => import('./pages/chains/BnbChainPage.vue') },

    // Prerendered as the 404 page (served with HTTP 404 by Caddy); excluded from the sitemap
    { path: '/404', name: 'not-found', component: () => import('./pages/NotFoundPage.vue') },
    // Catch-all so the 404 page keeps rendering after hydration on unknown URLs (dynamic, so never prerendered or in the sitemap)
    { path: '/:pathMatch(.*)*', name: 'not-found-catch-all', component: () => import('./pages/NotFoundPage.vue') }
];

export const scrollBehavior = () => ({ top: 0 });
