import MainNavBar from '@/components/MainNavBar.vue';
import { createVuetify } from 'vuetify';
import { createRouter, createWebHistory } from 'vue-router';
import { VApp, VLayout } from 'vuetify/components';
import { defineComponent, h } from 'vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';

describe('MainNavBar.vue', () => {
    const stubs = ['WalletConnector'];
    const vuetify = createVuetify();
    const router = createRouter({
        history: createWebHistory(),
        routes: []
    });

    beforeEach(() => {
        vi.spyOn(server, 'getWorkspaces').mockResolvedValueOnce({ data: [] });
    });

    it('Should show mobile navigation drawer when mobile prop is true', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            tracing: true,
                            orbitConfig: {
                                parentChainExplorer: 'https://etherscan.io'
                            }
                        }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: true,
                        drawer: true
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should show desktop navigation bar when mobile prop is false', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia()]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should show logo when provided', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia()]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false,
                        logo: 'test-logo.png'
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should show admin menu items when user is admin', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        env: {
                            isAdmin: true
                        }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should show faucet and dex when explorer is demo', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        explorer: {
                            isDemo: true
                        }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it.each([
        [31337, true],
        [null, false]
    ])('Should show the wallet connector only once the workspace has a network id (network id: %s)', async (networkId, shown) => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        currentWorkspace: { id: 1, name: 'anvil', networkId }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.findComponent({ name: 'WalletConnector' }).exists()).toBe(shown);
    });

    it('Should mount the wallet connector again when the browser corrects the workspace network id', async () => {
        // The connector builds its chain list and wagmi config when it mounts, so a corrected id needs a new mount
        const mounted = [];
        const WalletConnectorSpy = defineComponent({
            name: 'WalletConnector',
            setup() {
                mounted.push(useCurrentWorkspaceStore().networkId);
                return () => h('div');
            }
        });
        const pinia = createTestingPinia({
            initialState: {
                currentWorkspace: { id: 1, name: 'anvil', networkId: 1 }
            }
        });
        const wrapper = mount(VApp, {
            global: {
                stubs: { WalletConnector: WalletConnectorSpy },
                plugins: [vuetify, router, pinia]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        useCurrentWorkspaceStore(pinia).networkId = 31337;
        await flushPromises();

        expect(mounted).toEqual([1, 31337]);
        wrapper.unmount();
    });

    it('Should emit drawer update event when drawer model value changes', async () => {
        const wrapper = mount(VApp, {
            global: {
                plugins: [
                    createVuetify(),
                    router,
                    createTestingPinia()
                ]
            },
            slots: {
                default: {
                    render: () => h(VLayout, {}, {
                        default: () => h(MainNavBar, {
                            mobile: true,
                            drawer: true,
                            'onUpdate:drawer': (value) => wrapper.vm.$emit('drawer-update', value)
                        })
                    })
                }
            }
        });

        await flushPromises();
        expect(wrapper.emitted('drawer-update')).toBeFalsy();

        const navDrawer = wrapper.findComponent({ name: 'VNavigationDrawer' });
        await navDrawer.vm.$emit('update:modelValue', false);
        
        expect(wrapper.emitted('drawer-update')).toBeTruthy();
        expect(wrapper.emitted('drawer-update')[0]).toEqual([false]);
    });

    it('Should show workspace name when no logo is provided', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            name: 'Test Workspace'
                        }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should show the explorer name when the workspace has no name', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        currentWorkspace: { name: null },
                        explorer: { name: 'My Explorer' }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        const title = wrapper.find('a.text-h6');
        expect(title.text()).toEqual('My Explorer');
    });

    it('Should show bridge when explorer is demo', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        explorer: {
                            isDemo: true
                        }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should show bridge when user is admin and workspace is public', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        env: {
                            isAdmin: true
                        },
                        currentWorkspace: {
                            public: true
                        }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should highlight blockchain menu when on blockchain related routes', async () => {
        const router = createRouter({
            history: createWebHistory(),
            routes: [{ path: '/transactions', component: { template: '<div></div>' } }]
        });
        await router.push('/transactions');

        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia()]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should highlight tokens menu when on tokens related routes', async () => {
        const router = createRouter({
            history: createWebHistory(),
            routes: [{ path: '/tokens', component: { template: '<div></div>' } }]
        });
        await router.push('/tokens');

        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia()]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should show orbit features when orbitConfig is present', async () => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            orbitConfig: {
                                parentChainExplorer: 'https://etherscan.io'
                            }
                        }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should highlight batches menu when on batches route', async () => {
        const router = createRouter({
            history: createWebHistory(),
            routes: [{ path: '/batches', component: { template: '<div></div>' } }]
        });
        await router.push('/batches');

        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            orbitConfig: {
                                parentChainExplorer: 'https://etherscan.io'
                            }
                        }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should highlight more menu when on messagerelayer route', async () => {
        const router = createRouter({
            history: createWebHistory(),
            routes: [{ path: '/messagerelayer', component: { template: '<div></div>' } }]
        });
        await router.push('/messagerelayer');

        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            orbitConfig: {
                                parentChainExplorer: 'https://etherscan.io'
                            }
                        }
                    }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, {
                        mobile: false
                    })
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it.each([
        ['disabled', false],
        [null, false],
        ['hardhat', true],
        ['other', true]
    ])('Should show the Internal Transactions entry only when tracing is on (tracing: %p)', async (tracing, expected) => {
        const wrapper = mount(VApp, {
            global: {
                stubs,
                plugins: [vuetify, router, createTestingPinia({
                    initialState: { currentWorkspace: { tracing } }
                })]
            },
            slots: {
                default: {
                    render: () => h(MainNavBar, { mobile: true, drawer: true })
                }
            }
        });
        await flushPromises();

        expect(wrapper.text().includes('Internal Transactions')).toBe(expected);
    });
});
