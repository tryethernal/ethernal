/**
 * @fileoverview Tests the wallet connector with an empty or corrected workspace network id.
 */
import { createPinia, setActivePinia } from 'pinia';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { useEnvStore } from '@/stores/env';
import { useWalletStore } from '@/stores/walletStore';

vi.mock('@web3-onboard/wagmi', () => ({
    default: {},
    createConfig: vi.fn().mockReturnValue({}),
    switchChain: vi.fn(),
    getBalance: vi.fn().mockResolvedValue(null)
}));

vi.mock('@web3-onboard/vue', () => ({
    init: vi.fn().mockReturnValue({
        state: {
            select: vi.fn().mockReturnValue({ subscribe: vi.fn() }),
            get: vi.fn().mockReturnValue({ wagmiConfig: {} })
        }
    }),
    useOnboard: vi.fn().mockReturnValue({
        alreadyConnectedWallets: [],
        connectedWallet: { value: null }
    })
}));

describe('WalletConnector.vue network warning', () => {
    const mountConnectedWallet = async (networkId) => {
        const pinia = createPinia();
        setActivePinia(pinia);
        useEnvStore().chains = { ethereum: { name: 'Ethereum', token: 'ETH' }};
        useCurrentWorkspaceStore().$patch({ name: 'anvil', public: false, rpcServer: 'http://localhost:8545', networkId });
        const walletStore = useWalletStore();
        walletStore.connectedAddress = '0x1bF85ED48fcda98e2c7d08E4F2A8083fb18792AA';
        walletStore.connectedChainId = 1;

        const { default: WalletConnector } = await import('@/components/WalletConnector.vue');
        return mount(WalletConnector, { global: { plugins: [pinia] }});
    };

    it('Should not offer to switch the wallet to any network while the workspace has no network id', async () => {
        const wrapper = await mountConnectedWallet(null);

        expect(wrapper.find('.mdi-alert').exists()).toBe(false);
        expect(wrapper.text()).toContain('0x1bF8');
    });

    it('Should offer to switch the wallet to the workspace\'s network when it is on another one', async () => {
        const wrapper = await mountConnectedWallet(31337);

        expect(wrapper.find('.mdi-alert').exists()).toBe(true);
    });
});
