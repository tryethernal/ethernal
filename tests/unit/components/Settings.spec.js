import flushPromises from 'flush-promises';

import Settings from '@/components/Settings.vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';

describe('Settings.vue', () => {
    beforeEach(async () => {
        window.Stripe = vi.fn();
    });

    it('Should not display the Billing tab if self-hosted', async () => {
        vi.spyOn(server, 'getWorkspaces')
            .mockResolvedValueOnce({ data: [{ id: 'Hardhat', name: 'Hardhat', rpcServer: 'http://localhost:1234' }]})
        vi.spyOn(server, 'getImportedAccounts')
            .mockResolvedValueOnce({ data: [{ address: '0x123', balance: 100, share: 0.1, transaction_count: 10 }]});

        const wrapper = mount(Settings, {
            global: {
                stubs: ['Workspace-List', 'Billing', 'Account'],
                plugins: [createTestingPinia({
                    initialState: {
                        env: { isSelfHosted: true }
                    }
                })]
            }
        });
        await new Promise(process.nextTick);
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should load the settings page', async () => {
        vi.spyOn(server, 'getWorkspaces')
            .mockResolvedValueOnce({ data: [{ id: 'Hardhat', name: 'Hardhat', rpcServer: 'http://localhost:1234' }]})
        vi.spyOn(server, 'getImportedAccounts')
            .mockResolvedValueOnce({ data: [{ address: '0x123', balance: 100, share: 0.1, transaction_count: 10 }]});

        const wrapper = mount(Settings, {
            global: {
                stubs: ['Workspace-List', 'Billing', 'Account']
            },
            plugins: [createTestingPinia({
                initialState: {
                    env: { isSelfHosted: false }
                }
            })]
        });
        await new Promise(process.nextTick);
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should let the user update general options', async () => {
        const updateWorkspaceSettingsMock = vi.spyOn(server, 'updateWorkspaceSettings');
        vi.spyOn(server, 'initRpcServer').mockResolvedValueOnce({ rpcServer: 'http://localhost:1234', networkId: 31337, settings: {} });
        vi.spyOn(server, 'getImportedAccounts')
            .mockResolvedValueOnce({ data: [{ address: '0x123', balance: 100, share: 0.1, transaction_count: 10 }]});

        const wrapper = mount(Settings, {
            global: {
                stubs: ['Workspace-List', 'Billing', 'Account'],
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: { id: 1, name: 'Hardhat', rpcServer: 'http://localhost:8545', defaultAccount: '0x123' },
                    }
                })],
                mocks: {
                    $route: { query: { tab: 'workspace' }}
                }
            }
        });
        await flushPromises();

        await wrapper.find('#rpcServer').setValue('http://localhost:1234');
        await wrapper.find('#chain').setValue('ethereum');
        await wrapper.find('#updateOptions').trigger('click');
        await flushPromises();

        expect(updateWorkspaceSettingsMock).toHaveBeenCalledWith({ name: 'Hardhat', networkId: 31337, chain: 'ethereum', rpcServer: 'http://localhost:1234', settings: { defaultAccount: '0x123', gasLimit: null, gasPrice: null }});
    });

    it('Should keep the chain id read from the node when saving the workspace (Ganache: 1337, not net_version 5777)', async () => {
        const updateWorkspaceSettingsMock = vi.spyOn(server, 'updateWorkspaceSettings');
        vi.spyOn(server, 'initRpcServer').mockResolvedValueOnce({ rpcServer: 'http://localhost:7545', networkId: 1337, settings: {} });
        vi.spyOn(server, 'getImportedAccounts')
            .mockResolvedValueOnce({ data: [{ address: '0x123', balance: 100, share: 0.1, transaction_count: 10 }]});

        const wrapper = mount(Settings, {
            global: {
                stubs: ['Workspace-List', 'Billing', 'Account'],
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: { id: 1, name: 'Ganache', rpcServer: 'http://localhost:7545', networkId: 5777, defaultAccount: '0x123' },
                    }
                })],
                mocks: {
                    $route: { query: { tab: 'workspace' }}
                }
            }
        });
        await flushPromises();

        await wrapper.find('#chain').setValue('ethereum');
        await wrapper.find('#updateOptions').trigger('click');
        await flushPromises();

        expect(updateWorkspaceSettingsMock).toHaveBeenCalledWith(expect.objectContaining({ name: 'Ganache', networkId: 1337 }));
        expect(useCurrentWorkspaceStore().updateCurrentWorkspace).toHaveBeenCalledWith(expect.objectContaining({ networkId: 1337 }));
    });

    it('Should let the user update call options', async () => {
        const updateWorkspaceSettingsMock = vi.spyOn(server, 'updateWorkspaceSettings');
        vi.spyOn(server, 'initRpcServer').mockResolvedValueOnce({ rpcServer: 'http://localhost:8545', networkId: 31337, settings: {} });
        vi.spyOn(server, 'getImportedAccounts')
            .mockResolvedValueOnce({ data: [{ address: '0x123', balance: 100, share: 0.1, transaction_count: 10 }]});

        const wrapper = mount(Settings, {
            global: {
                stubs: ['Workspace-List', 'Billing', 'Account'],
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: { id: 1, name: 'Hardhat', chain: 'ethereum', rpcServer: 'http://localhost:8545', defaultAccount: '0x123' }
                    }
                })],
                mocks: {
                    $route: { query: { tab: 'workspace' }}
                }
            }
        });

        await flushPromises();

        await wrapper.find('#defaultAccount').setValue('0x123');
        await wrapper.find('#gasPrice').setValue('1234');
        await wrapper.find('#gasLimit').setValue('12345');
        await wrapper.find('#updateCallOptions').trigger('click');
        await flushPromises();

        expect(updateWorkspaceSettingsMock).toHaveBeenCalledWith({ name: 'Hardhat', networkId: 31337, chain: 'ethereum', rpcServer: 'http://localhost:8545', settings: { defaultAccount: '0x123', gasPrice: '1234', gasLimit: '12345' }});
    });

    it('Should let the user reset the workspace', async () => {
        const resetWorkspaceMock = vi.spyOn(server, 'resetWorkspace')
            .mockResolvedValueOnce({ data: { needsBatchReset: false }});
        vi.spyOn(server, 'getImportedAccounts')
            .mockResolvedValueOnce({ data: [{ address: '0x123', balance: 100, share: 0.1, transaction_count: 10 }]});
        const wrapper = mount(Settings, {
            global: {
                stubs: ['Workspace-List', 'Billing', 'Account'],
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: { id: 1, name: 'Hardhat', rpcServer: 'http://localhost:8545', defaultAccount: '0x123' }
                    }
                })],
                mocks: {
                    $route: { query: { tab: 'workspace' }}
                }
            }
        });
        await flushPromises();

        const confirmMock = vi.spyOn(window, 'confirm');
        confirmMock.mockReturnValue(true);

        vi.spyOn(window, 'alert').mockReturnValue(true);

        await wrapper.find('#resetWorkspace').trigger('click');
        await flushPromises();

        expect(confirmMock).toHaveBeenCalled();
        expect(resetWorkspaceMock).toHaveBeenCalled();
    });

    describe('Transactions Tracing', () => {
        const mountSettings = () => mount(Settings, {
            global: {
                stubs: ['Workspace-List', 'Billing', 'Account'],
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: { id: 1, name: 'Hardhat', rpcServer: 'http://localhost:8545', tracing: 'hardhat' }
                    }
                })],
                mocks: {
                    $route: { query: { tab: 'workspace' }}
                }
            }
        });

        const clickAdvancedUpdate = async wrapper => {
            const button = wrapper.findAll('button').find(b => b.text() == 'Update' && !b.attributes('id'));
            await button.trigger('click');
            await flushPromises();
        };

        beforeEach(() => {
            vi.spyOn(server, 'getImportedAccounts').mockResolvedValueOnce({ data: [] });
        });

        it('Should label the options by where traces come from, without naming a single tool', async () => {
            const wrapper = mountSettings();
            await flushPromises();

            expect(wrapper.vm.advancedOptionsDesc[0].choices).toEqual([
                { label: 'Disabled', slug: 'disabled' },
                { label: 'Sent from my machine (browser sync, CLI, Hardhat plugin)', slug: 'hardhat' },
                { label: 'Fetched by Ethernal from the RPC (public explorers)', slug: 'other' }
            ]);
        });

        it('Should apply the tracing value to browser sync once it is saved', async () => {
            const updateWorkspaceSettingsMock = vi.spyOn(server, 'updateWorkspaceSettings').mockResolvedValueOnce({});
            const wrapper = mountSettings();
            await flushPromises();
            const currentWorkspaceStore = useCurrentWorkspaceStore();

            wrapper.vm.settings.tracing = 'disabled';
            await clickAdvancedUpdate(wrapper);

            expect(updateWorkspaceSettingsMock).toHaveBeenCalledWith({ advancedOptions: { tracing: 'disabled' }});
            expect(currentWorkspaceStore.updateCurrentWorkspace).toHaveBeenCalledWith(expect.objectContaining({ tracing: 'disabled' }));
            expect(currentWorkspaceStore.applyTracingToBrowserSync).toHaveBeenCalledTimes(1);
        });

        it('Should not apply the tracing value to browser sync if saving the tracing value failed', async () => {
            vi.spyOn(server, 'updateWorkspaceSettings').mockRejectedValueOnce(new Error('nope'));
            const wrapper = mountSettings();
            await flushPromises();
            const currentWorkspaceStore = useCurrentWorkspaceStore();

            await clickAdvancedUpdate(wrapper);

            expect(currentWorkspaceStore.applyTracingToBrowserSync).not.toHaveBeenCalled();
        });
    });
});
