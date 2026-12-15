import { h, defineComponent } from 'vue';
import { VApp } from 'vuetify/components';
import flushPromises from 'flush-promises';

vi.mock('@/plugins/firebase', () => ({
    default: vi.fn(),
    auth: vi.fn()
}));
vi.mock('vue-router', () => ({
    useRoute: vi.fn(() => ({ path: '/transactions' }))
}))

import { auth } from '@/plugins/firebase';

import RpcConnector from '@/components/RpcConnector.vue';
import LocalNetworkAccessNotice from '@/components/LocalNetworkAccessNotice.vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';

const stubs = ['WalletConnector', 'SearchBar', 'ThemeToggle'];

describe('RpcConnector.vue', () => {
    beforeEach(() => {
        vi.spyOn(server, 'processFailedTransactions').mockResolvedValue();
        vi.spyOn(server, 'getFailedProcessableTransactions').mockResolvedValue({ data: [] });
        vi.spyOn(server, 'getProcessableTransactions').mockResolvedValue({ data: [] });
    });

    it('Should display gas info when gas analytics is enabled', async () => {
        vi.spyOn(server, 'getBlocks').mockResolvedValue({ data: { items: [] }});
        vi.spyOn(pusher, 'onNewBlockEvent').mockImplementation((callback) => {
            callback({ gasPrice: 1000000000n }); // 1 gwei
        });
        const wrapper = mount(VApp, {
            slots: {
                default: h(RpcConnector)
            },
            global: {
                stubs,
                mocks: {
                    $route: {
                        path: '/transactions'
                    }
                },
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            name: 'Hardhat',
                            rpcServer: 'http://localhost:8545',
                            currentBlock: { number: 1 },
                            public: false
                        },
                        explorer: { id: 1, gasAnalyticsEnabled: true },
                        env: { isAdmin: true }
                    }
                })]
            }
        });

        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display the correct info', async () => {
        auth.mockReturnValue({ currentUser: { id: '1' }});
        vi.spyOn(server, 'getBlocks').mockResolvedValue({ data: { items: [] }});
        vi.spyOn(server, 'getRpcAccounts').mockResolvedValue(['0x123']);
        const getImportedAccountsMock = vi.spyOn(server, 'getImportedAccounts').mockResolvedValue({ data: { items: [{ address: '0x123' }, { address: '0x456' }]}});
        vi.spyOn(server, 'getAccountBalance').mockResolvedValue('1000000000000000000000');

        const onNewContractMock = vi.spyOn(pusher, 'onNewContract');
        const processContractMock = vi.spyOn(server, 'processContracts').mockResolvedValue();
        const wrapper = mount(VApp, {
            slots: {
                default: h(RpcConnector)
            },
            global: {
                stubs,
                mocks: {
                    $route: {
                        path: '/transactions'
                    }
                },
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            name: 'Hardhat',
                            rpcServer: 'http://localhost:8545',
                            currentBlock: { number: 1 },
                            public: false
                        },
                        user: { isAdmin: true },
                        env: { isAdmin: true }
                    }
                })]
            }
        });
        await flushPromises();

        expect(onNewContractMock).toHaveBeenCalled();
        expect(getImportedAccountsMock).toHaveBeenCalled();
        expect(processContractMock).toHaveBeenCalled();
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should not do private operations when in public explorer mode', async () => {
        auth.mockReturnValue({ currentUser: { id: '1' }});
        vi.spyOn(server, 'getBlocks').mockResolvedValue({ data: { items: [] }});

        const onNewContractMock = vi.spyOn(pusher, 'onNewContract');
        const processContractsMock = vi.spyOn(server, 'processContracts').mockResolvedValue();
        const wrapper = mount(VApp, {
            slots: {
                default: h(RpcConnector)
            },
            attachTo: document.body,
            global: {
                stubs,
                mocks: {
                    $route: {
                        path: '/transactions'
                    }
                },
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            name: 'Hardhat',
                            rpcServer: 'http://localhost:8545',
                            public: true,
                            currentBlock: { number: 1 }
                        },
                        explorer: { id: 1, gasAnalyticsEnabled: true }
                    }
                })]
            }
        });

        await flushPromises();

        expect(onNewContractMock).not.toHaveBeenCalled();
        expect(processContractsMock).not.toHaveBeenCalled();
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should emit toggleMenu event when nav icon is clicked on mobile', async () => {
        vi.spyOn(server, 'getBlocks').mockResolvedValue({ data: { items: [] }});
        const wrapper = mount(VApp, {
            slots: {
                default: h(RpcConnector)
            },
            global: {
                stubs,
                mocks: {
                    $route: {
                        path: '/transactions'
                    },
                    $vuetify: {
                        display: {
                            mobile: true
                        }
                    }
                },
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            name: 'Hardhat',
                            rpcServer: 'http://localhost:8545',
                            currentBlock: { number: 1 },
                            public: false
                        }
                    }
                })]
            }
        });

        await flushPromises();
        
        const navIcon = wrapper.find('.v-app-bar-nav-icon');
        await navIcon.trigger('click');

        const emitted = wrapper.findComponent(RpcConnector).emitted();
        expect(emitted.toggleMenu).toBeTruthy();
        expect(wrapper.html()).toMatchSnapshot();
    });
    it.each([
        [false, 1],
        [true, 0]
    ])('Should read the node\'s network id on load only for a private workspace (public: %s)', async (isPublic, expectedCalls) => {
        vi.spyOn(server, 'getBlocks').mockResolvedValue({ data: { items: [] }});
        const pinia = createTestingPinia({
            initialState: {
                currentWorkspace: {
                    name: 'Hardhat',
                    rpcServer: 'http://localhost:8545',
                    currentBlock: { number: 1 },
                    public: isPublic
                },
                env: { isAdmin: true }
            }
        });

        mount(VApp, {
            slots: { default: h(RpcConnector) },
            global: { stubs, mocks: { $route: { path: '/transactions' }}, plugins: [pinia] }
        });
        await flushPromises();

        const store = useCurrentWorkspaceStore(pinia);
        expect(store.refreshNetworkId).toHaveBeenCalledTimes(expectedCalls);
        if (expectedCalls)
            expect(store.refreshNetworkId).toHaveBeenCalledWith(server);
    });
    describe('Local network access permission', () => {
        const originalLocation = window.location;

        /**
         * Replaces navigator.permissions with a fake whose status can be changed like a PermissionStatus.
         * @param {'granted'|'prompt'|'denied'} state - Initial permission state
         * @returns {{ status: object, listeners: Set, set: function }} The fake and a way to change the permission
         */
        const stubPermission = (state) => {
            const listeners = new Set();
            const status = {
                state,
                addEventListener: vi.fn((type, listener) => listeners.add(listener)),
                removeEventListener: vi.fn((type, listener) => listeners.delete(listener))
            };
            Object.defineProperty(navigator, 'permissions', { value: { query: vi.fn().mockResolvedValue(status) }, configurable: true });
            return {
                status,
                listeners,
                set: (newState) => {
                    status.state = newState;
                    listeners.forEach(listener => listener());
                }
            };
        };

        /**
         * Mounts the app bar next to a page that can be navigated away from, like App.vue does.
         * @param {object} pinia - Testing pinia
         * @param {boolean} showNotice - Whether the dashboard notice is on the page
         * @returns {Wrapper} The mounted app
         */
        const mountApp = (pinia, showNotice = false) => mount(defineComponent({
            props: { onDashboard: { type: Boolean, default: false } },
            render() {
                return h(VApp, null, { default: () => [h(RpcConnector), this.onDashboard ? h(LocalNetworkAccessNotice) : null] });
            }
        }), {
            props: { onDashboard: showNotice },
            global: { stubs, mocks: { $route: { path: '/transactions' }}, plugins: [pinia] }
        });

        const privateWorkspace = (overrides = {}) => createTestingPinia({
            initialState: {
                currentWorkspace: {
                    name: 'Hardhat',
                    rpcServer: 'http://localhost:8545',
                    currentBlock: { number: 1 },
                    public: false,
                    browserSyncEnabled: true,
                    ...overrides
                },
                env: { isAdmin: true }
            }
        });

        beforeEach(() => {
            vi.stubGlobal('location', { href: 'https://app.tryethernal.com/transactions' });
            vi.spyOn(server, 'getBlocks').mockResolvedValue({ data: { items: [] }});
        });

        afterEach(() => {
            delete navigator.permissions;
            vi.stubGlobal('location', originalLocation);
        });

        it('Should restart browser sync, once, and correct the network id when access is allowed', async () => {
            const permission = stubPermission('denied');
            const pinia = privateWorkspace();
            mountApp(pinia);
            await flushPromises();
            const store = useCurrentWorkspaceStore(pinia);
            store.stopBrowserSync.mockClear();
            store.startBrowserSync.mockClear();
            store.refreshNetworkId.mockClear();

            permission.set('granted');
            await flushPromises();

            expect(store.stopBrowserSync).toHaveBeenCalledTimes(1);
            expect(store.startBrowserSync).toHaveBeenCalledTimes(1);
            expect(store.refreshNetworkId).toHaveBeenCalledTimes(1);
            expect(store.refreshNetworkId).toHaveBeenCalledWith(server);
        });

        it('Should restart browser sync when access is allowed while the dashboard notice is not on the page', async () => {
            const permission = stubPermission('prompt');
            const pinia = privateWorkspace();
            const wrapper = mountApp(pinia, true);
            await flushPromises();
            const store = useCurrentWorkspaceStore(pinia);

            // Navigate from the dashboard to another page: the notice unmounts, the app bar stays
            await wrapper.setProps({ onDashboard: false });
            store.stopBrowserSync.mockClear();
            store.startBrowserSync.mockClear();
            permission.set('granted');
            await flushPromises();

            expect(store.stopBrowserSync).toHaveBeenCalledTimes(1);
            expect(store.startBrowserSync).toHaveBeenCalledTimes(1);
        });

        it('Should restart browser sync only once when the dashboard notice is on the page too', async () => {
            const permission = stubPermission('denied');
            const pinia = privateWorkspace();
            mountApp(pinia, true);
            await flushPromises();
            const store = useCurrentWorkspaceStore(pinia);
            store.stopBrowserSync.mockClear();
            store.startBrowserSync.mockClear();

            permission.set('granted');
            await flushPromises();

            expect(store.stopBrowserSync).toHaveBeenCalledTimes(1);
            expect(store.startBrowserSync).toHaveBeenCalledTimes(1);
        });

        it('Should not restart browser sync when access was already granted', async () => {
            stubPermission('granted');
            const pinia = privateWorkspace();
            mountApp(pinia);
            await flushPromises();

            const store = useCurrentWorkspaceStore(pinia);
            expect(store.stopBrowserSync).not.toHaveBeenCalled();
            expect(store.startBrowserSync).toHaveBeenCalledTimes(1);
        });

        it('Should not restart browser sync when access is blocked', async () => {
            const permission = stubPermission('prompt');
            const pinia = privateWorkspace();
            mountApp(pinia);
            await flushPromises();
            const store = useCurrentWorkspaceStore(pinia);
            store.startBrowserSync.mockClear();

            permission.set('denied');
            await flushPromises();

            expect(store.startBrowserSync).not.toHaveBeenCalled();
        });

        it.each([
            [{ public: true }],
            [{ browserSyncEnabled: false }],
            [{ rpcServer: 'https://rpc.example.com' }]
        ])('Should not watch the permission for workspace %j', async (workspace) => {
            const permission = stubPermission('denied');
            const pinia = privateWorkspace(workspace);
            mountApp(pinia);
            await flushPromises();
            const store = useCurrentWorkspaceStore(pinia);
            store.stopBrowserSync.mockClear();

            permission.set('granted');
            await flushPromises();

            expect(permission.listeners.size).toBe(0);
            expect(store.stopBrowserSync).not.toHaveBeenCalled();
        });

        it('Should stop listening to the permission when it is removed from the page', async () => {
            const permission = stubPermission('denied');
            const wrapper = mountApp(privateWorkspace());
            await flushPromises();
            expect(permission.listeners.size).toBe(1);

            wrapper.unmount();

            expect(permission.listeners.size).toBe(0);
        });
    });
});
