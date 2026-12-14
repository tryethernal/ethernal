/**
 * @fileoverview Tests for the dashboard notice shown when browser sync can't reach the local node because of the
 * Local Network Access permission: when it shows, what it says, and when it goes away.
 */
import flushPromises from 'flush-promises';
import { createTestingPinia } from '@pinia/testing';

import LocalNetworkAccessNotice from '@/components/LocalNetworkAccessNotice.vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';

const originalLocation = window.location;
const originalFetch = globalThis.fetch;

/**
 * Replaces navigator.permissions with a fake whose status can be changed and observed like a PermissionStatus.
 * @param {'granted'|'prompt'|'denied'} state - Initial permission state
 * @returns {{ query: function, status: object, set: function }} The fake and a way to change the permission
 */
const stubPermission = (state) => {
    const listeners = new Set();
    const status = {
        state,
        addEventListener: vi.fn((type, listener) => listeners.add(listener)),
        removeEventListener: vi.fn((type, listener) => listeners.delete(listener))
    };
    const query = vi.fn().mockResolvedValue(status);
    Object.defineProperty(navigator, 'permissions', { value: { query }, configurable: true });
    return {
        query,
        status,
        listeners,
        set: (newState) => {
            status.state = newState;
            listeners.forEach(listener => listener());
        }
    };
};

/**
 * Mounts the notice with a workspace store state.
 * @param {object} workspace - Overrides for the currentWorkspace store
 * @returns {Wrapper} The mounted component
 */
const mountNotice = (workspace = {}) => mount(LocalNetworkAccessNotice, {
    global: {
        plugins: [createTestingPinia({
            initialState: {
                currentWorkspace: {
                    public: false,
                    browserSyncEnabled: true,
                    rpcServer: 'http://localhost:8545',
                    ...workspace
                }
            }
        })]
    }
});

describe('LocalNetworkAccessNotice.vue', () => {
    beforeEach(() => {
        vi.stubGlobal('location', { href: 'https://app.tryethernal.com/overview' });
    });

    afterEach(() => {
        delete navigator.permissions;
        vi.stubGlobal('location', originalLocation);
    });

    it('Should explain how to allow access when the permission is denied', async () => {
        const { query } = stubPermission('denied');
        const wrapper = mountNotice();
        await flushPromises();

        const notice = wrapper.find('#lna-sync-notice');
        expect(notice.exists()).toBe(true);
        expect(notice.attributes('role')).toBe('status');
        expect(notice.text()).toContain('Your browser is blocking Ethernal from reaching your local network');
        expect(notice.text()).toContain('Site settings');
        expect(notice.text()).toContain('icon at the left of the address bar');
        expect(notice.text()).not.toMatch(/padlock|lock icon/);
        expect(notice.text()).toContain('Local network and Loopback network to Allow');
        expect(query).toHaveBeenCalledWith({ name: 'loopback-network' });
    });

    it('Should ask the user to answer the prompt when the permission has not been granted yet', async () => {
        stubPermission('prompt');
        const wrapper = mountNotice();
        await flushPromises();

        const notice = wrapper.find('#lna-sync-notice');
        expect(notice.exists()).toBe(true);
        expect(notice.text()).toContain('hasn\'t allowed Ethernal to connect to nodes on your computer yet');
        expect(notice.text()).toContain('Choose Allow in the prompt');
        expect(notice.text()).toContain('icon at the left of the address bar');
        expect(notice.text()).not.toMatch(/padlock|lock icon/);
        expect(notice.text()).toContain('Local network and Loopback network to Allow');
    });

    it('Should read as reason, then steps, then "Syncing resumes on its own." when the permission is denied', async () => {
        stubPermission('denied');
        const wrapper = mountNotice();
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').text()).toContain(
            'Your browser is blocking Ethernal from reaching your local network, so blocks from your node can\'t be synced and this dashboard stays empty. ' +
            'Open Site settings for this page (click the icon at the left of the address bar) and set Local network and Loopback network to Allow. ' +
            'Syncing resumes on its own.'
        );
        expect(wrapper.find('#lna-sync-notice').text()).not.toMatch(/reload|try again/i);
    });

    it('Should read as reason, then steps, then "Syncing resumes on its own." when the permission has not been granted yet', async () => {
        stubPermission('prompt');
        const wrapper = mountNotice();
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').text()).toContain(
            'Your browser hasn\'t allowed Ethernal to connect to nodes on your computer yet, so blocks can\'t be synced and this dashboard stays empty. ' +
            'Choose Allow in the prompt near the address bar. If there is no prompt, open Site settings for this page (click the icon at the left of the address bar) and set Local network and Loopback network to Allow. ' +
            'Syncing resumes on its own.'
        );
        expect(wrapper.find('#lna-sync-notice').text()).not.toMatch(/reload|try again/i);
    });

    describe('Syncing resumes on its own', () => {
        it('Should restart browser sync, once, when the permission is allowed in Site settings', async () => {
            const permission = stubPermission('denied');
            mountNotice();
            await flushPromises();
            const store = useCurrentWorkspaceStore();

            permission.set('granted');
            await flushPromises();

            expect(store.stopBrowserSync).toHaveBeenCalledTimes(1);
            expect(store.startBrowserSync).toHaveBeenCalledTimes(1);
        });

        it('Should not restart browser sync when the permission was already granted', async () => {
            stubPermission('granted');
            mountNotice();
            await flushPromises();
            const store = useCurrentWorkspaceStore();

            expect(store.stopBrowserSync).not.toHaveBeenCalled();
            expect(store.startBrowserSync).not.toHaveBeenCalled();
        });

        it('Should not restart browser sync when access is blocked', async () => {
            const permission = stubPermission('prompt');
            mountNotice();
            await flushPromises();
            const store = useCurrentWorkspaceStore();

            permission.set('denied');
            await flushPromises();

            expect(store.startBrowserSync).not.toHaveBeenCalled();
        });
    });

    describe('Connect to local node button', () => {
        // Not vi.unstubAllGlobals(): it would also remove the globals installed by tests/setup.js (mount, flushPromises...)
        afterEach(() => vi.stubGlobal('fetch', originalFetch));

        it('Should show only when the permission has not been granted yet', async () => {
            stubPermission('prompt');
            const wrapper = mountNotice();
            await flushPromises();

            const button = wrapper.find('#lna-connect-button');
            expect(button.exists()).toBe(true);
            expect(button.text()).toBe('Connect to local node');
        });

        it('Should not show when the permission is denied: a button cannot ask again', async () => {
            stubPermission('denied');
            const wrapper = mountNotice();
            await flushPromises();

            expect(wrapper.find('#lna-sync-notice').exists()).toBe(true);
            expect(wrapper.find('#lna-connect-button').exists()).toBe(false);
        });

        it.each([
            ['granted', {}],
            ['prompt', { public: true }],
            ['prompt', { browserSyncEnabled: false }],
            ['prompt', { rpcServer: 'https://rpc.example.com' }]
        ])('Should not show anything with permission %s and workspace %j', async (state, workspace) => {
            stubPermission(state);
            const wrapper = mountNotice(workspace);
            await flushPromises();

            expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
            expect(wrapper.find('#lna-connect-button').exists()).toBe(false);
        });

        it('Should not show in a browser without the permission', async () => {
            Object.defineProperty(navigator, 'permissions', {
                value: { query: vi.fn().mockRejectedValue(new TypeError('not a valid PermissionName')) },
                configurable: true
            });
            const wrapper = mountNotice();
            await flushPromises();

            expect(wrapper.find('#lna-connect-button').exists()).toBe(false);
        });

        it('Should request the local RPC when clicked', async () => {
            const permission = stubPermission('prompt');
            const fetchMock = vi.fn().mockImplementation(async () => permission.set('granted'));
            vi.stubGlobal('fetch', fetchMock);
            const wrapper = mountNotice();
            await flushPromises();

            await wrapper.find('#lna-connect-button').trigger('click');
            await flushPromises();

            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(fetchMock).toHaveBeenCalledWith('http://localhost:8545/', { mode: 'no-cors', targetAddressSpace: 'loopback', signal: expect.any(AbortSignal) });
        });

        it('Should hide the notice and restart browser sync once the permission is granted', async () => {
            const permission = stubPermission('prompt');
            vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => permission.set('granted')));
            const wrapper = mountNotice();
            await flushPromises();
            const store = useCurrentWorkspaceStore();

            await wrapper.find('#lna-connect-button').trigger('click');
            await flushPromises();

            expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
            expect(store.stopBrowserSync).toHaveBeenCalledTimes(1);
            expect(store.startBrowserSync).toHaveBeenCalledTimes(1);
        });

        it('Should correct the workspace\'s network id from the node once the permission is granted', async () => {
            const permission = stubPermission('prompt');
            vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => permission.set('granted')));
            const wrapper = mountNotice();
            await flushPromises();
            const store = useCurrentWorkspaceStore();

            await wrapper.find('#lna-connect-button').trigger('click');
            await flushPromises();

            expect(store.refreshNetworkId).toHaveBeenCalledTimes(1);
            expect(store.refreshNetworkId).toHaveBeenCalledWith(server);
        });

        it('Should keep the notice with the button, and not restart sync, when the prompt is dismissed', async () => {
            stubPermission('prompt');
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
            const wrapper = mountNotice();
            await flushPromises();
            const store = useCurrentWorkspaceStore();

            await wrapper.find('#lna-connect-button').trigger('click');
            await flushPromises();

            expect(wrapper.find('#lna-connect-button').exists()).toBe(true);
            expect(wrapper.find('#lna-connect-button').attributes('disabled')).toBeUndefined();
            expect(store.startBrowserSync).not.toHaveBeenCalled();
        });

        it('Should switch to the Site settings instructions, without the button, when the user blocks access', async () => {
            const permission = stubPermission('prompt');
            vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
                permission.set('denied');
                throw new TypeError('Failed to fetch');
            }));
            const wrapper = mountNotice();
            await flushPromises();
            const store = useCurrentWorkspaceStore();

            await wrapper.find('#lna-connect-button').trigger('click');
            await flushPromises();

            expect(wrapper.find('#lna-sync-notice').text()).toContain('Your browser is blocking Ethernal');
            expect(wrapper.find('#lna-connect-button').exists()).toBe(false);
            expect(store.startBrowserSync).not.toHaveBeenCalled();
        });
    });

    it('Should read the local-network permission for a node on the LAN', async () => {
        const { query } = stubPermission('denied');
        const wrapper = mountNotice({ rpcServer: 'http://192.168.1.20:8545' });
        await flushPromises();

        expect(query).toHaveBeenCalledWith({ name: 'local-network' });
        expect(wrapper.find('#lna-sync-notice').exists()).toBe(true);
    });

    it('Should not show when the permission is granted', async () => {
        stubPermission('granted');
        const wrapper = mountNotice();
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
    });

    it('Should not show in a browser without the permission', async () => {
        Object.defineProperty(navigator, 'permissions', {
            value: { query: vi.fn().mockRejectedValue(new TypeError('not a valid PermissionName')) },
            configurable: true
        });
        const wrapper = mountNotice();
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
    });

    it('Should not show in a browser without the Permissions API', async () => {
        delete navigator.permissions;
        const wrapper = mountNotice();
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
    });

    it('Should not show on a public explorer, nor even read the permission', async () => {
        const { query } = stubPermission('denied');
        const wrapper = mountNotice({ public: true });
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
        expect(query).not.toHaveBeenCalled();
    });

    it('Should not show when browser sync is off', async () => {
        const { query } = stubPermission('denied');
        const wrapper = mountNotice({ browserSyncEnabled: false });
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
        expect(query).not.toHaveBeenCalled();
    });

    it('Should not show when the node is not on the local network', async () => {
        const { query } = stubPermission('denied');
        const wrapper = mountNotice({ rpcServer: 'https://rpc.example.com' });
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
        expect(query).not.toHaveBeenCalled();
    });

    it('Should not show when Ethernal itself is served from a local address (self-hosted, dev)', async () => {
        vi.stubGlobal('location', { href: 'http://localhost:8080/overview' });
        stubPermission('denied');
        const wrapper = mountNotice();
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
    });

    it('Should disappear once the user allows access, and come back if it is blocked again', async () => {
        const permission = stubPermission('prompt');
        const wrapper = mountNotice();
        await flushPromises();
        expect(wrapper.find('#lna-sync-notice').exists()).toBe(true);

        permission.set('granted');
        await flushPromises();
        expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);

        permission.set('denied');
        await flushPromises();
        expect(wrapper.find('#lna-sync-notice').exists()).toBe(true);
    });

    it('Should hide when browser sync gets turned off', async () => {
        const permission = stubPermission('denied');
        const wrapper = mountNotice();
        await flushPromises();
        expect(wrapper.find('#lna-sync-notice').exists()).toBe(true);

        useCurrentWorkspaceStore().browserSyncEnabled = false;
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').exists()).toBe(false);
        expect(permission.listeners.size).toBe(0);
    });

    it('Should stop listening to the permission when it is removed from the page', async () => {
        const permission = stubPermission('denied');
        const wrapper = mountNotice();
        await flushPromises();
        expect(permission.listeners.size).toBe(1);

        wrapper.unmount();

        expect(permission.listeners.size).toBe(0);
    });
});
