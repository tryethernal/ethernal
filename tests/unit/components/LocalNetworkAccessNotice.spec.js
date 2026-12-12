/**
 * @fileoverview Tests for the dashboard notice shown when browser sync can't reach the local node because of the
 * Local Network Access permission: when it shows, what it says, and when it goes away.
 */
import flushPromises from 'flush-promises';
import { createTestingPinia } from '@pinia/testing';

import LocalNetworkAccessNotice from '@/components/LocalNetworkAccessNotice.vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';

const originalLocation = window.location;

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
        expect(notice.text()).toContain('Local network and Loopback network to Allow');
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
