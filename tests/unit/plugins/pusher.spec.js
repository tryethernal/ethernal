/**
 * @fileoverview Tests for the Pusher plugin: the parameters the browser sends to authorize a channel.
 * A visitor without an account sends only the workspace id; a logged-in user keeps sending the
 * user id and workspace name with their Bearer token.
 */
import { createRequire } from 'node:module';
import { createPinia, setActivePinia } from 'pinia';

import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { useEnvStore } from '@/stores/env';
import { useExplorerStore } from '@/stores/explorer';
import { useUserStore } from '@/stores/user';

// The plugin loads pusher-js with require(), which vi.mock does not intercept: put a recording
// client in Node's module cache before the plugin is loaded.
const pusherInstances = [];
function FakePusher(key, options) {
    this.key = key;
    this.options = options;
    pusherInstances.push(this);
}
const nodeRequire = createRequire(import.meta.url);
nodeRequire.cache[nodeRequire.resolve('pusher-js')] = { id: 'pusher-js', loaded: true, exports: FakePusher };
const { default: pusherPlugin } = await import('@/plugins/pusher');

/**
 * Installs the plugin on a fake app and initialises it.
 * @returns {object} The channelAuthorization options of the Pusher client the plugin built
 */
const initPlugin = () => {
    const app = { config: { globalProperties: {} }, provide: vi.fn() };
    pusherPlugin.install(app);
    app.config.globalProperties.$pusher.init();
    return pusherInstances[pusherInstances.length - 1].options.channelAuthorization;
};

describe('pusher plugin channel authorization', () => {
    beforeEach(() => {
        pusherInstances.length = 0;
        localStorage.clear();
        setActivePinia(createPinia());
        useCurrentWorkspaceStore().$patch({ id: 42, name: 'My Workspace' });
    });

    afterEach(() => localStorage.clear());

    it('Should send only the workspace id when nobody is logged in', () => {
        useUserStore().$patch({ firebaseUserId: null });

        const channelAuthorization = initPlugin();

        expect(channelAuthorization.params).toEqual({ workspaceId: 42 });
        expect(channelAuthorization.headersProvider()).toEqual({});
    });

    it('Should not send the user id nor the workspace name to anonymous visitors', () => {
        useUserStore().$patch({ firebaseUserId: 'admin-uid' });

        const channelAuthorization = initPlugin();

        expect(channelAuthorization.params).not.toHaveProperty('firebaseUserId');
        expect(channelAuthorization.params).not.toHaveProperty('workspace');
    });

    it('Should keep sending the user id, the workspace name and the Bearer token when logged in', () => {
        localStorage.setItem('apiToken', 'secret-token');
        useUserStore().$patch({ firebaseUserId: 'user-uid' });

        const channelAuthorization = initPlugin();

        expect(channelAuthorization.params).toEqual({ firebaseUserId: 'user-uid', workspace: 'My Workspace' });
        expect(channelAuthorization.headersProvider()).toEqual({ Authorization: 'Bearer secret-token' });
    });

    describe('on a public explorer page with a saved token', () => {
        beforeEach(() => {
            localStorage.setItem('apiToken', 'saved-token');
            useUserStore().$patch({ firebaseUserId: 'user-uid' });
            const explorerStore = useExplorerStore();
            explorerStore.updateExplorer({ id: 3, workspace: { id: 42, public: true } });
            explorerStore.markPublicPage();
        });

        it('Should authorize anonymously, with the workspace id and no Bearer token', () => {
            const channelAuthorization = initPlugin();

            expect(channelAuthorization.params).toEqual({ workspaceId: 42 });
            expect(channelAuthorization.headersProvider()).toEqual({});
        });

        it('Should not send the Bearer token to authenticate the user either', () => {
            initPlugin();

            const { userAuthentication } = pusherInstances[pusherInstances.length - 1].options;
            expect(userAuthentication.headersProvider()).toEqual({});
        });
    });

    it('Should keep the logged-in form on owner pages, even if the explorer store holds an explorer of a public workspace', () => {
        localStorage.setItem('apiToken', 'secret-token');
        useUserStore().$patch({ firebaseUserId: 'user-uid' });
        // The faucet settings screen copies the response of getExplorerById, which includes the workspace
        useExplorerStore().updateExplorer({ id: 3, workspace: { id: 42, public: true } });

        const channelAuthorization = initPlugin();

        expect(channelAuthorization.params).toEqual({ firebaseUserId: 'user-uid', workspace: 'My Workspace' });
        expect(channelAuthorization.headersProvider()).toEqual({ Authorization: 'Bearer secret-token' });
    });
});

describe('pusher plugin websocket port', () => {
    beforeEach(() => {
        pusherInstances.length = 0;
        setActivePinia(createPinia());
    });

    it('Should connect to the port the page was served from', () => {
        // jsdom serves the tests from http://localhost:3000
        initPlugin();

        const { options } = pusherInstances[pusherInstances.length - 1];
        expect(options.wsPort).toBe(3000);
        expect(options.wssPort).toBe(3000);
    });

    it('Should connect to VITE_SOKETI_PORT when it is set', () => {
        useEnvStore().$patch({ soketiPort: '6001' });

        initPlugin();

        const { options } = pusherInstances[pusherInstances.length - 1];
        expect(options.wsPort).toBe(6001);
        expect(options.wssPort).toBe(6001);
    });
});
