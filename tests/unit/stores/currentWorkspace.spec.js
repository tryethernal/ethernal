import { setActivePinia, createPinia } from 'pinia';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { useUserStore } from '@/stores/user';

describe('currentWorkspace store browser sync', () => {
    let workers;

    beforeEach(() => {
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
});
