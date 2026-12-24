/**
 * @fileoverview Lists and charts say that they took too long when the API answers 503, instead of looking
 * empty or loading forever.
 */
import flushPromises from 'flush-promises';

import AddressAnalytics from '@/components/AddressAnalytics.vue';
import AddressERC20TokenTransfer from '@/components/AddressERC20TokenTransfer.vue';
import AddressTokenTransfers from '@/components/AddressTokenTransfers.vue';
import AddressTraceSteps from '@/components/AddressTraceSteps.vue';
import BlockList from '@/components/BlockList.vue';
import CompactTransactionTokenTransfers from '@/components/CompactTransactionTokenTransfers.vue';
import ContractLogs from '@/components/ContractLogs.vue';
import ERC20ContractAnalytics from '@/components/ERC20ContractAnalytics.vue';
import ERC721TokenTransfers from '@/components/ERC721TokenTransfers.vue';
import ExplorerAnalytics from '@/components/ExplorerAnalytics.vue';
import ExplorerFaucetAnalytics from '@/components/ExplorerFaucetAnalytics.vue';
import ExplorerFaucetTransactionHistory from '@/components/ExplorerFaucetTransactionHistory.vue';
import GasConsumers from '@/components/GasConsumers.vue';
import GasSpender from '@/components/GasSpender.vue';
import GasTracker from '@/components/GasTracker.vue';
import InternalTransactions from '@/components/InternalTransactions.vue';
import OverviewCharts from '@/components/OverviewCharts.vue';
import TransactionLogs from '@/components/TransactionLogs.vue';
import TransactionState from '@/components/TransactionState.vue';
import TransactionsList from '@/components/TransactionsList.vue';
import WorkspaceNFTTransfer from '@/components/WorkspaceNFTTransfer.vue';
import WorkspaceTokenTransfer from '@/components/WorkspaceTokenTransfer.vue';
import { useExplorerStore } from '@/stores/explorer';

// jsdom has no canvas for Chart.js to draw on; only the card around the chart matters here
vi.mock('vue-chartjs', () => ({ Line: { render: () => null }, Bar: { render: () => null } }));

const MESSAGE = 'This took too long. Please try again.';
const ADDRESS = '0x1234567890123456789012345678901234567890';

/**
 * An API error as axios reports it.
 * @param {number} status - HTTP status
 * @returns {Error} The error
 */
const apiError = status => Object.assign(new Error('Request failed'), { response: { status } });

/**
 * Counts the timeout messages shown.
 * @param {Object} wrapper - Mounted component
 * @returns {number} How many times the message appears
 */
const messagesIn = wrapper => wrapper.text().split(MESSAGE).length - 1;

/**
 * Mounts a component with the stores and events it needs, and waits for its first load.
 * @param {Object} component - Vue component
 * @param {Object} props - Its props
 * @returns {Promise<Object>} The wrapper
 */
const render = async (component, props) => {
    const pinia = createTestingPinia();
    useExplorerStore(pinia).gasAnalyticsEnabled = true;
    useExplorerStore(pinia).faucet = { id: 1, address: ADDRESS };
    const wrapper = mount(component, {
        props,
        global: {
            plugins: [pinia],
            stubs: ['Hash-Link', 'HashLink', 'Method-Details-Chip', 'Transaction-Event'],
            provide: { $pusher: { ...pusher, onNewContractLog: () => () => {}, onNewTransaction: () => () => {}, onNewBlock: () => ({ unbind: () => {} }) } },
            mocks: { $pusher: { onNewTransaction: () => () => {} } }
        }
    });
    await flushPromises();
    await flushPromises();
    return wrapper;
};

// [name, component, props, server methods that time out, messages expected]
const CASES = [
    ['transactions', TransactionsList, {}, ['getTransactions'], 1],
    ['block transactions', TransactionsList, { blockNumber: '1' }, ['getBlockTransactions'], 1],
    ['address transactions', TransactionsList, { address: ADDRESS }, ['getAddressTransactions'], 1],
    ['address token transfers', AddressTokenTransfers, { address: ADDRESS }, ['getAddressTokenTransfers'], 1],
    ['contract token transfers', AddressERC20TokenTransfer, { address: ADDRESS }, ['getTokenTransfers'], 1],
    ['NFT collection transfers', ERC721TokenTransfers, { address: ADDRESS }, ['getTokenTransfers'], 1],
    ['workspace token transfers', WorkspaceTokenTransfer, {}, ['getWorkspaceTokenTransfers'], 1],
    ['workspace NFT transfers', WorkspaceNFTTransfer, {}, ['getWorkspaceTokenTransfers'], 1],
    ['transaction token transfers', CompactTransactionTokenTransfers, { hash: '0x1', totalTransfers: 1 }, ['getTransactionTokenTransfers'], 1],
    ['blocks', BlockList, {}, ['getBlocks'], 1],
    ['contract events', ContractLogs, { address: ADDRESS }, ['getContractLogs'], 1],
    ['internal transactions', InternalTransactions, {}, ['getWorkspaceTransactionTraceSteps'], 1],
    ['address internal transactions', AddressTraceSteps, { address: ADDRESS }, ['getAddressInternalTransactions'], 1],
    ['faucet history', ExplorerFaucetTransactionHistory, {}, ['getFaucetTransactionHistory'], 1],
    ['transaction events', TransactionLogs, { hash: '0x1' }, ['getTransactionLogs'], 1],
    ['balance changes', TransactionState, { transaction: { hash: '0x1' } }, ['getTransactionTokenBalanceChanges'], 1],
    ['gas consumers', GasConsumers, {}, ['getLatestGasConsumers'], 1],
    ['gas spenders', GasSpender, {}, ['getLatestGasSpenders'], 1],
    ['gas tracker', GasTracker, {}, ['getGasPriceHistory', 'getGasLimitHistory', 'getGasUtilizationRatioHistory'], 1],
    ['overview chart', OverviewCharts, {}, ['getTransactionVolume', 'getUniqueWalletCount'], 1],
    ['token charts', ERC20ContractAnalytics, { address: ADDRESS, tokenSymbol: 'T', tokenType: 'erc20' },
        ['getTokenTransferVolume', 'getTokenCirculatingSupply', 'getTokenHolderHistory'], 3],
    ['address charts', AddressAnalytics, { address: ADDRESS },
        ['getAddressTransactionHistory', 'getAddressSpentTransactionFeeHistory', 'getAddressTokenTransferHistory'], 3],
    ['faucet charts', ExplorerFaucetAnalytics, { id: 1 }, ['getFaucetRequestVolume', 'getFaucetTokenVolume'], 2],
    ['analytics charts', ExplorerAnalytics, {}, [
        'getTransactionVolume', 'getTokenTransferVolume', 'getAverageGasPrice', 'getTransactionFeeHistory',
        'getAverageTransactionFee', 'getUniqueWalletCount', 'getDeployedContractCount',
        'getCumulativeDeployedContractCount', 'getGasPriceHistory', 'getGasLimitHistory',
        'getGasUtilizationRatioHistory', 'getBlockTimeHistory', 'getBlockSizeHistory'
    ], 13]
];

describe('A read that takes too long', () => {
    beforeEach(() => {
        // The gas tracker only shows its charts once it has estimates, and also holds the two gas tables
        vi.spyOn(server, 'getLatestGasStats').mockReset().mockResolvedValue({ data: { baseFeePerGas: '1', priorityFeePerGas: { slow: '1' } } });
        vi.spyOn(server, 'getLatestGasConsumers').mockReset().mockResolvedValue({ data: [] });
        vi.spyOn(server, 'getLatestGasSpenders').mockReset().mockResolvedValue({ data: [] });
    });

    it.each(CASES)('is said so by %s', async (_, component, props, methods, messages) => {
        methods.forEach(method => vi.spyOn(server, method).mockReset().mockRejectedValue(apiError(503)));

        const wrapper = await render(component, props);

        expect(messagesIn(wrapper)).toEqual(messages);
    });

    it('is not claimed for another error', async () => {
        vi.spyOn(server, 'getTransactions').mockReset().mockRejectedValue(apiError(500));

        const wrapper = await render(TransactionsList, {});

        expect(wrapper.text()).not.toContain(MESSAGE);
        expect(wrapper.text()).toContain('No transactions indexed yet');
    });

    it('replaces the rows of the previous read', async () => {
        vi.spyOn(server, 'getBlocks').mockReset()
            .mockResolvedValueOnce({ data: { items: [{ number: 4242, transactionsCount: 0, gasUsed: '0', gasLimit: '1' }] } })
            .mockRejectedValueOnce(apiError(503));
        let newBlock;
        const wrapper = mount(BlockList, {
            global: { stubs: ['Hash-Link'], provide: { $pusher: { onNewBlock: handler => { newBlock = handler; return { unbind: () => {} }; } } } }
        });
        await flushPromises();
        expect(wrapper.text()).toContain('4,242');

        newBlock();
        await flushPromises();

        expect(wrapper.text()).toContain(MESSAGE);
        expect(wrapper.text()).not.toContain('4,242');
    });
});
