import Overview from '@/components/Overview.vue';
import { createTestingPinia } from '@pinia/testing';

const stubs = [
    'TransactionsList',
    'BlockList',
    'OverviewCharts',
    'SearchBar',
    'OverviewStats'
];

describe('Overview.vue', () => {
    const originalLocation = window.location;

    afterEach(() => {
        delete navigator.permissions;
        vi.stubGlobal('location', originalLocation);
    });

    it('Should load the overview page', async () => {
        vi.spyOn(server, 'getActiveWalletCount').mockResolvedValue({ data: { count: 5, }});
        vi.spyOn(server, 'getTxCountTotal').mockResolvedValue({ data: { count: 100, }});
        vi.spyOn(server, 'getTxCount24h').mockResolvedValue({ data: { count: 10, }});
        vi.spyOn(server, 'getTransactions').mockResolvedValue({ data: { items: [{ date: 1, count: 1 }]}});
        vi.spyOn(server, 'getTransactionVolume').mockResolvedValue({ data: [{ date: 1, count: 1 }]});
        vi.spyOn(server, 'getUniqueWalletCount').mockResolvedValue({ data: [{ date: 1, count: 1 }] });

        const wrapper = mount(Overview, {
            global: {
                stubs,
                plugins: [createTestingPinia()]
            }
        });
        await flushPromises();
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should show the local network access notice on a private workspace whose browser sync is blocked', async () => {
        vi.stubGlobal('location', { href: 'https://app.tryethernal.com/overview' });
        Object.defineProperty(navigator, 'permissions', {
            value: { query: vi.fn().mockResolvedValue({ state: 'denied', addEventListener: vi.fn(), removeEventListener: vi.fn() }) },
            configurable: true
        });

        const wrapper = mount(Overview, {
            global: {
                stubs,
                plugins: [createTestingPinia({
                    initialState: {
                        currentWorkspace: { public: false, browserSyncEnabled: true, rpcServer: 'http://localhost:8545' }
                    }
                })]
            }
        });
        await flushPromises();

        expect(wrapper.find('#lna-sync-notice').exists()).toBe(true);
    });
});
