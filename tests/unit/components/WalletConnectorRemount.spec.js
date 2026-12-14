/**
 * @fileoverview Regression tests for replacing a mounted WalletConnector by a new one (MainNavBar keys it on the
 * workspace network id, so a corrected id unmounts the old instance and mounts a new one).
 * The onboard library is mocked, but the connector, the event bus and the wallet store are the real ones.
 */
import { ref } from 'vue';
import bus from '@/plugins/bus';
import { useWalletStore } from '@/stores/walletStore';

const onboardMock = vi.hoisted(() => ({
    connectWallet: vi.fn(),
    // The library's subscribe() unsubscribe doesn't reliably stop callbacks, so the mock's unsubscribe is a no-op.
    subscribers: [],
    connectedWallet: null
}));

vi.mock('@/stores/currentWorkspace', () => ({
    useCurrentWorkspaceStore: vi.fn().mockReturnValue({
        updateWagmiConfig: vi.fn(),
        networkId: 1,
        viemChainConfig: { id: 1 },
        chain: { name: 'Ethereum', token: 'ETH' }
    })
}));

vi.mock('@web3-onboard/vue', () => ({
    init: vi.fn(() => ({
        state: {
            select: vi.fn(() => ({
                subscribe: vi.fn(cb => {
                    onboardMock.subscribers.push(cb);
                    return { unsubscribe: vi.fn() };
                })
            }))
        }
    })),
    useOnboard: vi.fn(() => ({
        connectWallet: onboardMock.connectWallet,
        disconnectConnectedWallet: vi.fn(),
        connectedWallet: onboardMock.connectedWallet,
        alreadyConnectedWallets: ref([]),
        connectingWallet: ref(false),
        connectedChain: ref({ id: '0x1' })
    }))
}));
vi.mock('@web3-onboard/wagmi', () => ({
    default: {},
    createConfig: vi.fn(),
    switchChain: vi.fn(),
    getBalance: vi.fn()
}));
vi.mock('@web3-onboard/injected-wallets', () => ({ default: vi.fn() }));
vi.mock('@web3-onboard/bitget', () => ({ default: vi.fn() }));
vi.mock('@web3-onboard/coinbase', () => ({ default: vi.fn() }));
vi.mock('@web3-onboard/frame', () => ({ default: vi.fn() }));
vi.mock('@web3-onboard/walletconnect', () => ({ default: vi.fn() }));

import WalletConnector from '@/components/WalletConnector.vue';
import { init } from '@web3-onboard/vue';
import { createConfig } from '@web3-onboard/wagmi';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';

describe('WalletConnector.vue when replaced by a new instance', () => {
    beforeEach(() => {
        onboardMock.connectWallet.mockClear();
        onboardMock.subscribers.length = 0;
        onboardMock.connectedWallet = ref(null);
        bus.events = {};
    });

    const mountConnector = pinia => mount(WalletConnector, { global: { plugins: [pinia] } });

    it('Should connect once, not once per instance ever mounted, when a connect event is emitted', async () => {
        const pinia = createTestingPinia();

        const oldInstance = mountConnector(pinia);
        oldInstance.unmount();
        const newInstance = mountConnector(pinia);

        bus.emit('connect');
        await flushPromises();

        expect(onboardMock.connectWallet).toHaveBeenCalledTimes(1);
        newInstance.unmount();
    });

    it('Should not listen to connect events anymore once unmounted', async () => {
        const wrapper = mountConnector(createTestingPinia());
        wrapper.unmount();

        bus.emit('connect');
        await flushPromises();

        expect(onboardMock.connectWallet).not.toHaveBeenCalled();
    });

    it('Should not update the shared wallet state from the old instance after it is unmounted', async () => {
        const pinia = createTestingPinia();
        const walletStore = useWalletStore(pinia);

        const oldInstance = mountConnector(pinia);
        const oldSubscribers = [...onboardMock.subscribers];
        oldInstance.unmount();
        walletStore.updateIsConnectorLoading.mockClear();

        onboardMock.connectedWallet.value = { wagmiConnector: {}, accounts: [{ address: '0xabc' }] };
        oldSubscribers.forEach(cb => cb([]));

        expect(walletStore.updateConnectedAddress).not.toHaveBeenCalled();
        expect(walletStore.updateIsConnectorLoading).not.toHaveBeenCalled();
    });

    it('Should keep updating the shared wallet state from the new instance', async () => {
        const pinia = createTestingPinia();
        const walletStore = useWalletStore(pinia);

        mountConnector(pinia).unmount();
        onboardMock.subscribers.length = 0;
        const newInstance = mountConnector(pinia);

        onboardMock.connectedWallet.value = { wagmiConnector: {}, accounts: [{ address: '0xabc' }] };
        onboardMock.subscribers.forEach(cb => cb([]));

        expect(walletStore.updateConnectedAddress).toHaveBeenCalledWith('0xabc');
        newInstance.unmount();
    });

    it('Should configure the new instance with the corrected network id', async () => {
        const pinia = createTestingPinia();
        const workspace = useCurrentWorkspaceStore();
        workspace.networkId = 1;
        workspace.viemChainConfig = { id: 1 };

        mountConnector(pinia).unmount();
        workspace.networkId = 31337;
        workspace.viemChainConfig = { id: 31337 };
        init.mockClear();
        createConfig.mockClear();
        const newInstance = mountConnector(pinia);

        expect(init.mock.calls[0][0].chains[0].id).toBe(31337);
        expect(createConfig.mock.calls[0][0].chains[0].id).toBe(31337);
        newInstance.unmount();
    });
});
