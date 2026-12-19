/**
 * @fileoverview Pusher WebSocket plugin.
 * Provides $pusher client for real-time updates via Soketi.
 * Handles subscriptions for blocks, transactions, contracts, and sync events.
 * @module plugins/pusher
 */

const Pusher = require('pusher-js');
import { storeToRefs } from 'pinia';
import { useEnvStore } from '../stores/env';
import { useCurrentWorkspaceStore } from '../stores/currentWorkspace';
import { useUserStore } from '../stores/user';
import { useExplorerStore } from '@/stores/explorer';
import { sanitize } from '../lib/utils';
import { isPublicExplorerPage } from '@/lib/publicExplorer';
Pusher.logToConsole = import.meta.env.NODE_ENV == 'development' && true;

export default {
    install(app) {
        let envStore, currentWorkspaceStore, userStore, apiToken, pusher;

        /**
         * Builds the parameters sent with every channel authorization request.
         * A logged-in user (API token present) sends their user id and the workspace name, next to the Bearer token.
         * A visitor without an account sends only the id of the workspace being viewed: the server authorizes it
         * for public workspaces and public-page channels only.
         * @returns {Object} The authorization parameters, without empty values
         */
        const channelAuthorizationParams = () => {
            if (apiToken)
                return sanitize({
                    firebaseUserId: storeToRefs(userStore).firebaseUserId.value,
                    workspace: storeToRefs(currentWorkspaceStore).name.value
                });

            return sanitize({ workspaceId: storeToRefs(currentWorkspaceStore).id.value });
        };

        const $pusher = {
            init() {
                envStore = useEnvStore();
                currentWorkspaceStore = useCurrentWorkspaceStore();
                userStore = useUserStore();
                // A public explorer page is always read anonymously, even if this origin holds a saved token
                apiToken = isPublicExplorerPage(useExplorerStore()) ? null : localStorage.getItem('apiToken');

                // Soketi sits behind the same proxy as the app, so use the page's port unless VITE_SOKETI_PORT is set
                const soketiPort = Number(envStore.soketiPort || window.location.port);

                pusher = envStore.soketiKey ?
                    new Pusher(envStore.soketiKey, {
                        wsHost: window.location.hostname,
                        wsPort: soketiPort || 80,
                        wssPort: soketiPort || 443,
                        forceTLS: window.location.protocol === 'https:',
                        enabledTransports: ['ws', 'wss'],
                        userAuthentication: {
                            headersProvider: () => apiToken ? { 'Authorization': `Bearer ${apiToken}` } : {}
                        },
                        channelAuthorization: {
                            endpoint: `${envStore.apiRoot}/api/pusher/authorization`,
                            headersProvider: () => apiToken ? { 'Authorization': `Bearer ${apiToken}` } : {},
                            params: channelAuthorizationParams()
                        }
                    }) : {
                        subscribe: () => ({ bind: () => {}, unbind: () => {} }),
                        unsubscribe: () => {}
                    };
            },

            onNewContractLog(handler, address, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channelString = `private-contractLog;workspace=${workspaceId};contract=${address}`;
                const channel = pusher.subscribe(channelString);
                channel.bind('new', handler, context);
                return () => pusher.unsubscribe(channelString);
            },

            onUpdatedAccount(handler, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channelString = `private-accounts;workspace=${workspaceId}`;
                const channel = pusher.subscribe(channelString);
                channel.bind('updated', handler, context);
                return () => pusher.unsubscribe(channelString);
            },

            onNewFailedTransactions(handler, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channel = pusher.subscribe(`private-failedTransactions;workspace=${workspaceId}`);
                return channel.bind('new', handler, context);
            },

            onNewProcessableTransactions(handler, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channel = pusher.subscribe(`private-processableTransactions;workspace=${workspaceId}`);
                return channel.bind('new', handler, context);
            },

            onNewBlock(handler, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channelString = `private-blocks;workspace=${workspaceId}`;
                const channel = pusher.subscribe(channelString);
                return channel.bind('new', handler, context);
            },

            onNewContract(handler, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channel = pusher.subscribe(`private-contracts;workspace=${workspaceId}`);
                return channel.bind('new', handler, context);
            },

            onDestroyedContract(handler, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channelString = `private-contracts;workspace=${workspaceId}`;
                const channel = pusher.subscribe(channelString);
                return channel.bind('destroyed', handler, context);
            },

            onNewTransaction(handler, context, address) {
                const workspaceId = currentWorkspaceStore.id;
                const params = [`workspace=${workspaceId}`];
                if (address)
                    params.push(`address=${address}`)
                const channelString = `private-transactions;${params.join(';')}`;
                const channel = pusher.subscribe(channelString);
                channel.bind('new', handler, context);
                return () => pusher.unsubscribe(channelString);
            },

            onNewToken(handler, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channelString = `private-tokens;workspace=${workspaceId}`;
                const channel = pusher.subscribe(channelString);
                channel.bind('new', handler, context);
                return () => pusher.unsubscribe(channelString);
            },

            onNewNft(handler, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channelString = `private-nft;workspace=${workspaceId}`;
                const channel = pusher.subscribe(channelString);
                channel.bind('new', handler, context);
                return () => pusher.unsubscribe(channelString);
            },

            onUserUpdated(handler, context) {
                const userId = userStore.id;
                const channelString = `private-cache-users;id=${userId}`;
                const channel = pusher.subscribe(channelString);
                channel.bind('updated', handler, context);
                return () => pusher.unsubscribe(channelString);
            },

            onNewBlockEvent(handler, context) {
                const workspaceId = currentWorkspaceStore.id;
                const channelString = `private-cache-block-events;workspace=${workspaceId}`;
                const channel = pusher.subscribe(channelString);
                channel.bind('new', handler, context);
                return () => pusher.unsubscribe(channelString);
            },

        }

        app.config.globalProperties.$pusher = $pusher;
        app.provide('$pusher', $pusher);
    }
};
