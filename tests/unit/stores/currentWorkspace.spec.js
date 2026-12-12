import { setActivePinia, createPinia } from 'pinia';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { useUserStore } from '@/stores/user';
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

    it('Should restart a running browser sync with the new tracing value', () => {
        const store = useCurrentWorkspaceStore();
        store.$patch({ name: 'anvil', rpcServer: 'http://localhost:8545', tracing: 'hardhat' });
        store.startBrowserSync();

        store.updateCurrentWorkspace({ tracing: 'disabled' });
        store.restartBrowserSync();

        expect(workers).toHaveLength(2);
        expect(workers[0].terminate).toHaveBeenCalled();
        expect(workers[1].postMessage).toHaveBeenCalledWith(expect.objectContaining({ tracing: 'disabled' }));
        expect(store.browserSyncEnabled).toBe(true);
    });

    it('Should not start browser sync on restart if it was not running', () => {
        const store = useCurrentWorkspaceStore();

        store.restartBrowserSync();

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
