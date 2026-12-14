/**
 * @fileoverview Current Workspace Pinia store.
 * Manages active workspace state including RPC server, browser sync, and chain config.
 * Provides Viem wallet/public clients and Wagmi configuration.
 * @module stores/currentWorkspace
 */

import * as Sentry from "@sentry/vue";
import { defineStore } from 'pinia';
import { createWalletClient, http, webSocket, defineChain, createPublicClient, custom } from 'viem';
import { useExplorerStore } from './explorer';
import { useUserStore } from './user';
import { useEnvStore } from './env';
import { useCustomisationStore } from './customisation';

const NETWORK_ID_TIMEOUT_MS = 5000;

const usePrivateCurrentWorkspaceStore = defineStore('privateCurrentWorkspace', {
    state: () => ({
        rpcListenerWorker: null
    })
});

export const useCurrentWorkspaceStore = defineStore('currentWorkspace', {
    state: () => ({
        id: null,
        userId: null,
        name: null,
        public: null,
        rpcServer: null,
        accounts: [],
        currentBlock: {
            number: 0
        },
        browserSyncEnabled: null,
        defaultAccount: null,
        gasLimit: null,
        gasPrice: null,
        networkId: null,
        tracing: null,
        chainSlug: null,
        storageEnabled: null,
        wagmiConfig: null,
        orbitConfig: null,
        opConfig: null
    }),

    actions: {
        startBrowserSync() {
            const userStore = useUserStore();
            const privateCurrentWorkspaceStore = usePrivateCurrentWorkspaceStore();

            const rpcListenerWorker = new Worker(new URL('../workers/blockSyncer.worker.js', import.meta.url), { type: 'module' });
            rpcListenerWorker.onmessage = event => {
                // A trace failure doesn't stop browser sync: transactions are still synced, so only report it
                if (event.data && event.data.type == 'traceError')
                    return Sentry.captureException(
                        new Error(`Browser sync trace failed: ${event.data.message}`),
                        { extra: { transactionHash: event.data.transactionHash }}
                    );

                this.updateBrowserSyncStatus(false);
            };
            rpcListenerWorker.postMessage({
                rpcServer: this.rpcServer,
                apiToken: userStore.apiToken,
                workspace: this.name,
                tracing: this.tracing
            });

            privateCurrentWorkspaceStore.rpcListenerWorker = rpcListenerWorker;
            this.browserSyncEnabled = true;
        },

        /**
         * Hands the workspace's current tracing value to the running browser sync worker.
         * The worker reads the value for each transaction, so a changed setting applies without restarting it:
         * a restart would abandon the rest of the block being uploaded. Does nothing when browser sync isn't running.
         */
        applyTracingToBrowserSync() {
            const privateCurrentWorkspaceStore = usePrivateCurrentWorkspaceStore();
            if (!privateCurrentWorkspaceStore.rpcListenerWorker)
                return;

            privateCurrentWorkspaceStore.rpcListenerWorker.postMessage({ type: 'setTracing', tracing: this.tracing });
        },

        stopBrowserSync() {
            const privateCurrentWorkspaceStore = usePrivateCurrentWorkspaceStore();
            privateCurrentWorkspaceStore.rpcListenerWorker.terminate();
            privateCurrentWorkspaceStore.rpcListenerWorker = null;
            this.browserSyncEnabled = false;
        },

        updateBrowserSyncStatus(status) {
            this.browserSyncEnabled = status;
        },

        updateCurrentBlock(block) {
            this.currentBlock = block;
        },

        updateAccounts(accounts) {
            if (accounts.length > 0)
                this.accounts = accounts;
        },

        /**
         * Reads the real chain id (eth_chainId) from the node of a private workspace, from the browser, and saves it
         * when it differs from the stored one. A private workspace can be saved without a network id, or with a wrong
         * one, when the node couldn't be reached at signup, and nothing else ever corrects it.
         * Does nothing for public workspaces and explorers. Never throws: when the node can't be reached nothing is
         * changed (a contract write that needs the id then fails on its own). Failing to save the id is reported to
         * Sentry and the id is kept for this session; it is saved again on the next page load, when the stored id
         * still differs from the node's (a later call in the same session sees the id as already correct).
         *
         * @param {object} $server - The $server plugin, used to save the id with updateWorkspaceSettings
         * @returns {Promise<number|null>} The node's chain id, or null if the node couldn't be reached
         */
        async refreshNetworkId($server) {
            if (this.public || useExplorerStore().id || !this.rpcServer)
                return null;

            // The node can change while the request is in flight (Settings): drop a stale answer
            const rpcServer = this.rpcServer;
            const workspaceId = this.id;

            let chainId;
            try {
                const transport = rpcServer.startsWith('http') ?
                    http(rpcServer, { timeout: NETWORK_ID_TIMEOUT_MS, retryCount: 0 }) :
                    webSocket(rpcServer, { timeout: NETWORK_ID_TIMEOUT_MS, retryCount: 0 });
                chainId = await createPublicClient({ transport }).getChainId();
            } catch {
                return null;
            }

            if (this.rpcServer !== rpcServer || this.id !== workspaceId)
                return null;

            if (chainId === Number(this.networkId))
                return chainId;

            this.networkId = chainId;
            try {
                await $server.updateWorkspaceSettings({ networkId: chainId });
            } catch (error) {
                Sentry.captureException(error, { extra: { context: 'Saving the network id read from the node', chainId } });
            }

            return chainId;
        },

        updateWagmiConfig(_wagmiConfig) {
            this.wagmiConfig = _wagmiConfig;
        },

        updateCurrentWorkspace(workspace) {
            this.$patch(workspace);
            this.chainSlug = workspace.chain;

            if (workspace.networkId)
                this.networkId = parseInt(workspace.networkId);

            if (workspace.explorer)
                useExplorerStore().updateExplorer(workspace.explorer);

            let functions = {};
            let packages = {};

            try {
                if (workspace.packages)
                    workspace.packages.forEach(p => {
                        packages = { ...packages, ...JSON.parse(p.function) };
                    });

                if (workspace.functions)
                    workspace.functions.forEach(f => {
                        functions = { ...functions, ...JSON.parse(f.function) };
                    });
            } catch (error) {
                console.error(error);
                functions = {};
                packages = {};
            }

            const customisations = { functions, packages};

            if (Object.keys(customisations.functions).length || Object.keys(customisations.packages).length) {
                const customisationStore = useCustomisationStore();
                customisationStore.updateCustomisations(customisations);
            }

            const userStore = useUserStore();
            if (this.userId && this.userId === userStore.id)
                userStore.isAdmin = true;
            else
                userStore.isAdmin = false;

            Sentry.setContext('Current Workspace', {
                id: this.id,
                name: this.name,
                explorer: workspace.explorer ? { id: workspace.explorer.id, name: workspace.explorer.name } : null
            });
        }
    },

    getters: {
        displayAds() {
            const explorer = useExplorerStore();

            if (!explorer.id || useEnvStore().isSelfHosted) return true;

            if (!explorer.adsEnabled) return false;

            return true;
        },

        chain(state) {
            const hasExplorer = useExplorerStore().id;
            return hasExplorer ? useExplorerStore() : useEnvStore().chains[state.chainSlug || 'ethereum'];
        },

        viemTransportConfig() {
            if (!this.rpcServer) return http('http://localhost:8545'); // Default fallback for tests

            return this.rpcServer.startsWith('http') ?
                http(this.rpcServer) :
                webSocket(this.rpcServer)
        },

        viemChainConfig() {
            const envStore = useEnvStore();
            const hasExplorer = useExplorerStore().id;
            const rpcServer = hasExplorer ? useExplorerStore().rpcServer : this.rpcServer;

            return defineChain({
                id: this.networkId,
                name: hasExplorer ? useExplorerStore().name : this.name,
                nativeCurrency: {
                    name: hasExplorer ? useExplorerStore().name : this.chain.name,
                    symbol: hasExplorer ? useExplorerStore().token : this.chain.token,
                    decimals: 18
                },
                rpcUrls: {
                    default: {
                        http: rpcServer && rpcServer.startsWith('http') ? [rpcServer] : ['http://localhost:8545'],
                        webSocket: rpcServer && rpcServer.startsWith('ws') ? [rpcServer] : []
                    }
                },
                blockExplorerUrls: {
                    default: {
                        name: hasExplorer ? useExplorerStore().name : 'Ethernal',
                        url: hasExplorer ? useExplorerStore().mainDomain : envStore.mainDomain
                    }
                }
            });
        },

        getViemWalletClient() {
            return createWalletClient({
                chain: this.viemChainConfig,
                transport: this.viemTransportConfig
            })
        },

        getViemBrowserClient() {
            // In test environment, window.ethereum might not be available
            if (typeof window === 'undefined' || !window.ethereum) {
                return null;
            }

            return createWalletClient({
                chain: this.viemChainConfig,
                transport: custom(window.ethereum)
            })
        },

        getViemPublicClient() {
            return createPublicClient({
                chain: this.viemChainConfig,
                transport: this.viemTransportConfig
            })
        }
    }
});
