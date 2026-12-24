/**
 * @fileoverview Tests that the links an install shows to its own explorers use the protocol it is served on:
 * an install without SSL only serves http.
 */
import { createMemoryHistory, createRouter } from 'vue-router';
import SelfHostedSetupDone from '@/components/SelfHostedSetupDone.vue';
import ExplorerGeneral from '@/components/ExplorerGeneral.vue';
import ExplorerDexSettings from '@/components/ExplorerDexSettings.vue';
import ExplorerFaucetSettings from '@/components/ExplorerFaucetSettings.vue';

const DOMAIN = 'my-explorer.scan.example.com';

const originalLocation = window.location;
// Not vi.unstubAllGlobals(): tests/setup.js provides mount, server and the like as stubbed globals.
afterEach(() => vi.stubGlobal('location', originalLocation));

/**
 * Mounts a screen as if the app was served over the given protocol.
 * @param {string} protocol - "http" or "https"
 * @param {Object} component - Screen to mount
 * @param {Object} props - Its props
 * @returns {Promise<object>} The mounted wrapper
 */
const show = async (protocol, component, props) => {
    vi.stubGlobal('location', new URL(`${protocol}://scan.example.com/setup`));
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] });
    router.push('/');
    await router.isReady();
    const wrapper = mount(component, { props, global: { plugins: [router, createTestingPinia()], stubs: [
        'Explorer-Settings', 'Explorer-Billing', 'Explorer-Domains-List', 'Explorer-Branding', 'Explorer-Danger-Zone', 'Explorer-Sync',
        'Create-Explorer-Dex-Modal', 'Explorer-Dex-Settings-Danger-Zone', 'Create-Explorer-Faucet-Modal', 'Explorer-Faucet-Settings-Danger-Zone', 'Hash-Link'
    ] } });
    await flushPromises();
    return wrapper;
};

describe.each(['http', 'https'])('Links to the explorer on an install served over %s', (protocol) => {
    it.each([
        ['its domain', { domain: DOMAIN }, `${protocol}://${DOMAIN}`],
        ['a custom domain', { domains: [{ domain: 'explorer.example.org' }] }, `${protocol}://explorer.example.org`],
        ['its slug only', { slug: 'my-explorer' }, `${protocol}://my-explorer.scan.example.com`]
    ])('Should link the setup "Done" screen to %s', async (_, explorer, expected) => {
        const wrapper = await show(protocol, SelfHostedSetupDone, { explorer: { id: 1, ...explorer } });

        expect(wrapper.find('a').attributes('href')).toEqual(expected);
        expect(wrapper.find('a').text()).toEqual(expected);
    });

    it('Should show the address in Explorer settings', async () => {
        server.getExplorer.mockResolvedValueOnce({ data: { id: 1, slug: 'my-explorer', domains: [{ domain: DOMAIN }], workspace: { name: 'W', rpcServer: 'http://localhost:8545', networkId: 1 }, stripeSubscription: { stripePlan: { capabilities: {} } } } });

        const wrapper = await show(protocol, ExplorerGeneral, { id: 1 });

        expect(wrapper.find(`a[href="//${DOMAIN}"]`).text()).toEqual(`${protocol}://${DOMAIN}`);
    });

    it('Should show the address in DEX settings', async () => {
        server.getExplorer.mockResolvedValueOnce({ data: { domain: DOMAIN, domains: [], stripeSubscription: {}, v2Dex: { active: true, routerAddress: '0x1', factoryAddress: '0x2', wrappedNativeTokenContract: { address: '0x3' } } } });
        server.getV2DexStatus.mockResolvedValueOnce({ data: { pairCount: 1, totalPairs: 1 } });

        const wrapper = await show(protocol, ExplorerDexSettings, { explorerId: 1 });

        expect(wrapper.find(`a[href="//${DOMAIN}/dex"]`).text()).toEqual(`${protocol}://${DOMAIN}/dex`);
    });

    it('Should show the address in faucet settings', async () => {
        server.getExplorer.mockResolvedValueOnce({ data: { domain: DOMAIN, domains: [], faucet: { id: 1, address: '0x1', amount: '100000000000000000', interval: 60, active: true } } });
        server.getFaucetBalance.mockResolvedValueOnce({ data: { balance: '1' } });

        const wrapper = await show(protocol, ExplorerFaucetSettings, { explorerId: 1 });

        expect(wrapper.find(`a[href="//${DOMAIN}/faucet"]`).text()).toEqual(`${protocol}://${DOMAIN}/faucet`);
    });
});
