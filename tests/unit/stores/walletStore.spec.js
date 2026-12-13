/**
 * @fileoverview Tests the wallet store, including its handling of an empty network id.
 */
import { setActivePinia, createPinia } from 'pinia';
import { getBalance } from '@web3-onboard/wagmi';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { useWalletStore } from '@/stores/walletStore';

vi.mock('@web3-onboard/wagmi', () => ({ getBalance: vi.fn().mockResolvedValue({ formatted: '1', symbol: 'ETH' }) }));

describe('wallet store network check', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        setActivePinia(createPinia());
    });

    it('Should never flag the wallet as being on the wrong network while the workspace has no network id', () => {
        useCurrentWorkspaceStore().networkId = null;
        const walletStore = useWalletStore();

        walletStore.updateConnectedChainId(1);

        expect(walletStore.isChainIdCorrect).toBe(true);
    });

    it('Should flag a wallet that is not on the workspace\'s network', () => {
        useCurrentWorkspaceStore().networkId = 31337;
        const walletStore = useWalletStore();

        walletStore.updateConnectedChainId(1);

        expect(walletStore.isChainIdCorrect).toBe(false);
    });

    it('Should accept a wallet that is on the workspace\'s network', () => {
        useCurrentWorkspaceStore().networkId = 31337;
        const walletStore = useWalletStore();

        walletStore.updateConnectedChainId('31337');

        expect(walletStore.isChainIdCorrect).toBe(true);
    });

    it('Should not read the wallet balance while the workspace has no network id', () => {
        useCurrentWorkspaceStore().networkId = null;
        const walletStore = useWalletStore();

        walletStore.updateConnectedAddress('0x1bF85ED48fcda98e2c7d08E4F2A8083fb18792AA');

        expect(getBalance).not.toHaveBeenCalled();
    });
});
