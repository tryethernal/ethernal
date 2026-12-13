/**
 * @fileoverview Tests for the credentials the $server plugin sends from a public explorer page.
 * A visitor with a saved token must still get the anonymous form of public reads, while the owner's
 * pages and the account requests of the demo migration modal keep their Bearer token.
 */
import { createRequire } from 'node:module';
import { createPinia, setActivePinia } from 'pinia';

import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { useExplorerStore } from '@/stores/explorer';
import { useUserStore } from '@/stores/user';
import serverPlugin from '@/plugins/server';

const nodeRequire = createRequire(import.meta.url);
const axios = nodeRequire('axios');

describe('server plugin credentials', () => {
    let $server, adapter, handlersBefore;

    /**
     * Installs the plugin on a fake app.
     * @returns {object} The $server client
     */
    const install = () => {
        handlersBefore = axios.interceptors.request.handlers.length;
        const app = { config: { globalProperties: {} }, provide: vi.fn() };
        serverPlugin.install(app);
        return app.config.globalProperties.$server;
    };

    /**
     * @returns {object} The config of the last request that reached the (fake) network
     */
    const sent = () => adapter.mock.calls[adapter.mock.calls.length - 1][0];

    beforeEach(() => {
        setActivePinia(createPinia());
        localStorage.clear();
        localStorage.setItem('apiToken', 'saved-token');
        adapter = vi.fn(config => Promise.resolve({ data: {}, status: 200, statusText: 'OK', headers: {}, config }));
        axios.defaults.adapter = adapter;
        useUserStore().$patch({ firebaseUserId: 'user-uid' });
        $server = null;
    });

    afterEach(() => {
        // The plugin registers its interceptor on the shared axios instance: remove it so tests don't see each other's
        axios.interceptors.request.handlers.slice(handlersBefore).forEach((_, i) => axios.interceptors.request.eject(handlersBefore + i));
        localStorage.clear();
    });

    describe('on a public explorer page', () => {
        beforeEach(() => {
            useExplorerStore().$patch({ id: 3, workspace: { id: 42, public: true } });
            $server = install();
        });

        it('Should read public data without Bearer token, user id nor workspace name', async () => {
            await $server.getTransactions({ page: 1 });

            const config = sent();
            expect(config.headers['Authorization']).toBeUndefined();
            expect(config.params).not.toHaveProperty('firebaseUserId');
            expect(config.params).not.toHaveProperty('workspace');
            expect(config.params.page).toEqual(1);
        });

        it('Should claim a faucet without Bearer token, user id nor workspace name', async () => {
            await $server.requestFaucetToken(5, '0xabc');

            const config = sent();
            expect(config.headers['Authorization']).toBeUndefined();
            expect(JSON.parse(config.data).data).toEqual({ address: '0xabc' });
        });

        it('Should keep the Bearer token for account requests (demo explorer migration)', async () => {
            await $server.migrateDemoExplorer('demo-token', 'explorer-150');

            expect(sent().headers['Authorization']).toEqual('Bearer saved-token');
        });
    });

    describe('on the owner pages', () => {
        beforeEach(() => {
            useExplorerStore().$patch({ id: 3 });
            useCurrentWorkspaceStore().$patch({ name: 'My Workspace' });
            $server = install();
        });

        it('Should send the Bearer token, the user id and the workspace name', async () => {
            await $server.getTransactions({ page: 1 });

            const config = sent();
            expect(config.headers['Authorization']).toEqual('Bearer saved-token');
            expect(config.params.firebaseUserId).toEqual('user-uid');
            expect(config.params.workspace).toEqual('My Workspace');
        });
    });
});
