/**
 * @fileoverview Tests for the $server plugin: the credentials it sends from a public explorer page, and its RPC check.
 *
 * Credentials: a visitor with a saved token must still get the anonymous form of public reads, while the owner's
 * pages and the account requests of the demo migration modal keep their Bearer token.
 *
 * RPC check: web3, which reads the chain id, talks to a real local HTTP node that answers like Ganache (net_version
 * 5777, eth_chainId 0x539). The ethers provider, which only reads the latest block, is replaced: it never answers
 * under jsdom.
 */
import http from 'http';
import { createRequire } from 'node:module';
import { createPinia, setActivePinia } from 'pinia';

import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { useExplorerStore } from '@/stores/explorer';
import { useUserStore } from '@/stores/user';
import serverPlugin from '@/plugins/server';

const nodeRequire = createRequire(import.meta.url);
const axios = nodeRequire('axios');

vi.mock('ethers', async (importOriginal) => {
    const actual = await importOriginal();
    class FakeJsonRpcProvider {
        getBlockNumber() { return Promise.resolve(1); }
        getBlock() { return Promise.resolve({ gasLimit: { toString: () => '30000000' }}); }
    }
    return { ...actual, ethers: { ...actual.ethers, providers: { ...actual.ethers.providers, JsonRpcProvider: FakeJsonRpcProvider }}};
});

// The plugin registers its interceptor on the shared axios instance: it is removed after each test so tests don't see each other's
let handlersBefore;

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

afterEach(() => {
    axios.interceptors.request.handlers.slice(handlersBefore).forEach((_, i) => axios.interceptors.request.eject(handlersBefore + i));
});

describe('server plugin credentials', () => {
    let $server, adapter;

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

    afterEach(() => localStorage.clear());

    describe('on a public explorer page', () => {
        beforeEach(() => {
            const explorerStore = useExplorerStore();
            explorerStore.updateExplorer({ id: 3, workspace: { id: 42, public: true } });
            explorerStore.markPublicPage();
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

        it('Should send withCount with the transactions of an address', async () => {
            await $server.getAddressTransactions('0xabc', { page: 1 }, false);

            expect(sent().params.withCount).toEqual(false);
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
            useExplorerStore().updateExplorer({ id: 3 });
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

        it('Should keep them after the explorer store is filled with the explorer of a public workspace', async () => {
            // The faucet settings screen copies the response of getExplorerById, which includes the (public) workspace
            useExplorerStore().updateExplorer({ id: 3, workspace: { id: 42, name: 'My Workspace', public: true } });

            await $server.getFaucetBalance(5);

            const config = sent();
            expect(config.headers['Authorization']).toEqual('Bearer saved-token');
            expect(config.params.firebaseUserId).toEqual('user-uid');
            expect(config.params.workspace).toEqual('My Workspace');
        });
    });
});

/**
 * Starts a JSON-RPC node that answers the calls of the RPC check.
 * @param {{ netVersion: string, chainId: number }} node - Values the node reports
 * @returns {Promise<{ url: string, close: function }>} The node's url and a way to stop it
 */
const startNode = ({ netVersion, chainId }) => new Promise(resolve => {
    const results = {
        net_version: netVersion,
        eth_chainId: '0x' + chainId.toString(16)
    };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            const { id, method } = JSON.parse(body);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(method in results ?
                { jsonrpc: '2.0', id, result: results[method] } :
                { jsonrpc: '2.0', id, error: { code: -32601, message: `Method ${method} not found` }}
            ));
        });
    });
    server.listen(0, '127.0.0.1', () => resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => server.close()
    }));
});

describe('$server.initRpcServer', () => {
    let $server;
    let node;

    beforeEach(() => {
        setActivePinia(createPinia());
        $server = install();
    });

    afterEach(() => node && node.close());

    it('Should return the chain id (1337) of a Ganache node, not its net_version (5777)', async () => {
        node = await startNode({ netVersion: '5777', chainId: 1337 });

        const workspace = await $server.initRpcServer(node.url);

        expect(workspace.networkId).toBe(1337);
        expect(workspace.rpcServer).toBe(node.url);
        expect(workspace.settings.gasLimit).toBe('30000000');
    });

    it('Should return the chain id of an Anvil node (31337)', async () => {
        node = await startNode({ netVersion: '31337', chainId: 31337 });

        const workspace = await $server.initRpcServer(node.url);

        expect(workspace.networkId).toBe(31337);
    });
});
