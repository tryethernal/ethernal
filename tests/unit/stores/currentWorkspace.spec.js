import { setActivePinia, createPinia } from 'pinia';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { useUserStore } from '@/stores/user';
import { useExplorerStore } from '@/stores/explorer';
import * as Sentry from '@sentry/vue';

vi.mock('@sentry/vue');

describe('currentWorkspace store browser sync', () => {
    let workers;

    beforeEach(() => {
        vi.clearAllMocks();
        setActivePinia(createPinia());
        workers = [];
        // The real worker is a bundled module: replace it with a recorder
        vi.stubGlobal('Worker', vi.fn().mockImplementation(function() {
            this.postMessage = vi.fn();
            this.terminate = vi.fn();
            workers.push(this);
        }));
        useUserStore().apiToken = 'token';
    });

    afterEach(() => vi.unstubAllGlobals());

    it('Should hand the tracing value to the browser sync worker', () => {
        const store = useCurrentWorkspaceStore();
        store.$patch({ name: 'anvil', rpcServer: 'http://localhost:8545', tracing: 'hardhat' });

        store.startBrowserSync();

        expect(workers[0].postMessage).toHaveBeenCalledWith({
            rpcServer: 'http://localhost:8545',
            apiToken: 'token',
            workspace: 'anvil',
            tracing: 'hardhat'
        });
    });

    it('Should tell the running browser sync worker the new tracing value, without restarting it', () => {
        const store = useCurrentWorkspaceStore();
        store.$patch({ name: 'anvil', rpcServer: 'http://localhost:8545', tracing: 'hardhat' });
        store.startBrowserSync();

        store.updateCurrentWorkspace({ tracing: 'disabled' });
        store.applyTracingToBrowserSync();

        // A restart would abandon the rest of the block being uploaded
        expect(workers).toHaveLength(1);
        expect(workers[0].terminate).not.toHaveBeenCalled();
        expect(workers[0].postMessage).toHaveBeenLastCalledWith({ type: 'setTracing', tracing: 'disabled' });
        expect(store.browserSyncEnabled).toBe(true);
    });

    it('Should do nothing when applying the tracing value if browser sync is not running', () => {
        const store = useCurrentWorkspaceStore();

        store.applyTracingToBrowserSync();

        expect(workers).toHaveLength(0);
        expect(store.browserSyncEnabled).toBeNull();
    });

    it('Should report a trace failure from the worker to Sentry and keep browser sync running', () => {
        const store = useCurrentWorkspaceStore();
        store.startBrowserSync();

        workers[0].onmessage({ data: { type: 'traceError', transactionHash: '0xaa', message: 'callTracer is not supported' }});

        expect(Sentry.captureException).toHaveBeenCalledTimes(1);
        const error = Sentry.captureException.mock.calls[0][0];
        expect(error.message).toBe('Browser sync trace failed: callTracer is not supported');
        expect(Sentry.captureException.mock.calls[0][1]).toEqual({ extra: { transactionHash: '0xaa' }});
        expect(store.browserSyncEnabled).toBe(true);
    });

    it('Should still mark browser sync as stopped on any other worker message', () => {
        const store = useCurrentWorkspaceStore();
        store.startBrowserSync();

        workers[0].onmessage({ data: 'Au revoir!' });

        expect(store.browserSyncEnabled).toBe(false);
        expect(Sentry.captureException).not.toHaveBeenCalled();
    });
});

describe('currentWorkspace store refreshNetworkId', () => {
    let $server;

    /**
     * Replaces the network with a node that answers eth_chainId with the given chain id.
     * @param {number} chainId - Chain id the node reports
     */
    const nodeWithChainId = (chainId) => {
        vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url, { body }) => {
            const { id, method } = JSON.parse(body);
            if (method !== 'eth_chainId')
                throw new Error(`Unexpected rpc method ${method}`);
            return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: '0x' + chainId.toString(16) }), { headers: { 'Content-Type': 'application/json' }});
        }));
    };

    const privateWorkspace = (networkId) => {
        const store = useCurrentWorkspaceStore();
        store.$patch({ name: 'anvil', public: false, rpcServer: 'http://localhost:8545', networkId });
        return store;
    };

    beforeEach(() => {
        vi.clearAllMocks();
        setActivePinia(createPinia());
        $server = { updateWorkspaceSettings: vi.fn().mockResolvedValue({}) };
    });

    afterEach(() => vi.unstubAllGlobals());

    it('Should save the node\'s chain id when the workspace has none (Anvil, signup without a network id)', async () => {
        nodeWithChainId(31337);
        const store = privateWorkspace(null);

        const chainId = await store.refreshNetworkId($server);

        expect(chainId).toBe(31337);
        expect($server.updateWorkspaceSettings).toHaveBeenCalledWith({ networkId: 31337 });
        expect(store.networkId).toBe(31337);
    });

    it('Should drop the answer when the node changed while the request was in flight', async () => {
        const store = privateWorkspace(1337);
        vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url, { body }) => {
            const { id } = JSON.parse(body);
            store.$patch({ rpcServer: 'http://localhost:7545', networkId: 1337 });
            return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: '0x7a69' }), { headers: { 'Content-Type': 'application/json' }});
        }));

        const chainId = await store.refreshNetworkId($server);

        expect(chainId).toBeNull();
        expect($server.updateWorkspaceSettings).not.toHaveBeenCalled();
        expect(store.networkId).toBe(1337);
    });

    it('Should replace mainnet\'s id saved by mistake with the node\'s chain id (Anvil)', async () => {
        nodeWithChainId(31337);
        const store = privateWorkspace(1);

        await store.refreshNetworkId($server);

        expect($server.updateWorkspaceSettings).toHaveBeenCalledWith({ networkId: 31337 });
        expect(store.networkId).toBe(31337);
    });

    it('Should replace Ganache\'s network id (5777) with its chain id (1337)', async () => {
        nodeWithChainId(1337);
        const store = privateWorkspace(5777);

        await store.refreshNetworkId($server);

        expect($server.updateWorkspaceSettings).toHaveBeenCalledWith({ networkId: 1337 });
        expect(store.networkId).toBe(1337);
    });

    it('Should send no request when the saved id is already the node\'s', async () => {
        nodeWithChainId(31337);
        const store = privateWorkspace(31337);

        const chainId = await store.refreshNetworkId($server);

        expect(chainId).toBe(31337);
        expect($server.updateWorkspaceSettings).not.toHaveBeenCalled();
    });

    it('Should change nothing and not throw when the node can\'t be reached', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
        const store = privateWorkspace(null);

        const chainId = await store.refreshNetworkId($server);

        expect(chainId).toBeNull();
        expect($server.updateWorkspaceSettings).not.toHaveBeenCalled();
        expect(store.networkId).toBeNull();
    });

    it('Should never call the node of a public workspace', async () => {
        nodeWithChainId(31337);
        const store = privateWorkspace(1);
        store.public = true;

        await store.refreshNetworkId($server);

        expect(fetch).not.toHaveBeenCalled();
        expect($server.updateWorkspaceSettings).not.toHaveBeenCalled();
        expect(store.networkId).toBe(1);
    });

    it('Should never call the node of an explorer', async () => {
        nodeWithChainId(31337);
        const store = privateWorkspace(1);
        useExplorerStore().id = 12;

        await store.refreshNetworkId($server);

        expect(fetch).not.toHaveBeenCalled();
        expect($server.updateWorkspaceSettings).not.toHaveBeenCalled();
    });

    it('Should report to Sentry, not throw, and keep the node\'s id for the session when saving it fails', async () => {
        nodeWithChainId(31337);
        const store = privateWorkspace(null);
        $server.updateWorkspaceSettings.mockRejectedValue(new Error('Network Error'));

        await expect(store.refreshNetworkId($server)).resolves.toBe(31337);

        expect(Sentry.captureException).toHaveBeenCalledTimes(1);
        expect(store.networkId).toBe(31337);
    });
});
