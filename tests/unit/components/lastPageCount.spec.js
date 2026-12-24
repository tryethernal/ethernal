import AccountList from '@/components/AccountList.vue';
import AddressTokenTransfers from '@/components/AddressTokenTransfers.vue';
import AddressTraceSteps from '@/components/AddressTraceSteps.vue';
import BlockList from '@/components/BlockList.vue';
import ContractLogs from '@/components/ContractLogs.vue';
import Contracts from '@/components/Contracts.vue';
import ERC721Collections from '@/components/ERC721Collections.vue';
import InternalTransactions from '@/components/InternalTransactions.vue';
import Tokens from '@/components/Tokens.vue';
import TopERC20Tokens from '@/components/TopERC20Tokens.vue';
import TopNFT from '@/components/TopNFT.vue';
import TransactionsList from '@/components/TransactionsList.vue';
import VerifiedContracts from '@/components/VerifiedContracts.vue';
import WorkspaceNFTTransfer from '@/components/WorkspaceNFTTransfer.vue';
import WorkspaceTokenTransfer from '@/components/WorkspaceTokenTransfer.vue';

/**
 * A table stand-in exposing the pagination props of the list under test.
 * @param {string} name - Name of the replaced component
 * @param {string} prop - Prop receiving the row count
 * @returns {Object} The stub
 */
const tableStub = (name, prop) => ({ name, props: [prop], emits: ['update:options'], template: '<div />' });

/**
 * A row with what the tables need to render it.
 * @param {number} id - Row number
 * @returns {Object} The row
 */
const row = id => ({ number: String(id), hash: `0x${id}`, address: `0x${id}`, balance: '0', gasUsed: '1', gas: 0, gasPrice: 0, data: '0x', value: '0', blockNumber: 1, timestamp: '2022-05-06T17:11:26.000Z', from: '0x0', to: '0x1', receipt: { gasUsed: 0, status: 1 }, contract: { patterns: [] }, transaction: { hash: '0x1', blockNumber: 1, timestamp: '2022-05-06T17:11:26.000Z' } });

const dataTable = ['VDataTableServer', 'itemsLength'];
const traceTable = ['TraceStepsTable', 'totalItems'];
const transferTable = ['TokenTransfers', 'count'];

const lists = [
    ['AccountList', AccountList, 'getWorkspaceFilteredNativeAccounts', dataTable],
    ['AddressTraceSteps', AddressTraceSteps, 'getAddressInternalTransactions', traceTable, { address: '0x123' }],
    ['BlockList', BlockList, 'getBlocks', dataTable],
    ['ContractLogs', ContractLogs, 'getContractLogs', dataTable, { address: '0x123' }],
    ['Contracts', Contracts, 'getContracts', dataTable],
    ['ERC721Collections', ERC721Collections, 'getContracts', dataTable],
    ['InternalTransactions', InternalTransactions, 'getWorkspaceTransactionTraceSteps', traceTable],
    ['Tokens', Tokens, 'getContracts', dataTable],
    ['TopERC20Tokens', TopERC20Tokens, 'getTopTokensByHolders', dataTable],
    ['TopNFT', TopNFT, 'getTopTokensByHolders', dataTable],
    ['VerifiedContracts', VerifiedContracts, 'getWorkspaceVerifiedContracts', dataTable],
    ['WorkspaceNFTTransfer', WorkspaceNFTTransfer, 'getWorkspaceTokenTransfers', transferTable],
    ['WorkspaceTokenTransfer', WorkspaceTokenTransfer, 'getWorkspaceTokenTransfers', transferTable]
];

describe.each(lists)('%s row count without a total', (_, component, method, [table, prop], props = {}) => {
    it.each([
        ['counts the earlier pages on a last page that is not full', 3, 10, 3, 23],
        ['allows a next page after a full one', 3, 10, 10, 31],
        ['uses the chosen page size to tell a full page', 2, 25, 25, 51]
    ])('%s', async (__, page, itemsPerPage, rows, count) => {
        vi.spyOn(server, method).mockReset().mockResolvedValue({ data: { items: Array.from({ length: rows }, () => ({})) } });
        vi.spyOn(server, 'getWorkspaceContractStats').mockResolvedValue({ data: { stats: {} } });
        const wrapper = mount(component, {
            props,
            global: { stubs: { [table]: tableStub(table, prop), 'Import-Contract-Modal': true, 'Remove-Contract-Confirmation-Modal': true } }
        });
        const list = wrapper.findComponent({ name: table });

        list.vm.$emit('update:options', { page, itemsPerPage, sortBy: [{ key: 'timestamp', order: 'desc' }] });
        await flushPromises();

        expect(list.props(prop)).toEqual(count);
    });
});

// Pages asked for when going next twice then previous once. The first two lists are sent back by the table
// itself; the other two ignore that while they are still loading, so the visitor uses the previous button.
const pastTheEnd = [
    ['AccountList', AccountList, 'getWorkspaceFilteredNativeAccounts', [1, 2, 3, 2, 1]],
    ['BlockList', BlockList, 'getBlocks', [1, 2, 3, 2, 1]],
    ['AddressTokenTransfers', AddressTokenTransfers, 'getAddressTokenTransfers', [1, 2, 3, 1], { address: '0x123' }],
    ['TransactionsList', TransactionsList, 'getTransactions', [1, 2, 3, 1]]
];

describe.each(pastTheEnd)('%s on an empty page past the end', (_, component, method, pages, props = {}) => {
    it('lets the visitor go back', async () => {
        const fetchRows = vi.spyOn(server, method).mockReset().mockImplementation((...args) => {
            const { page, itemsPerPage } = args.find(arg => arg?.page);
            // Exactly two full pages
            const items = page < 3 ? Array.from({ length: itemsPerPage }, (_, i) => row(page * 100 + i)) : [];
            return Promise.resolve({ data: { items } });
        });
        const wrapper = mount(component, { props, global: { stubs: ['Hash-Link', 'Method-Details-Chip', 'BaseChipGroup'] } });
        const click = async label => {
            await wrapper.find(`[aria-label="${label}"]`).trigger('click');
            await flushPromises();
        };
        await flushPromises();

        await click('Next page');
        await click('Next page');
        await click('Previous page');

        expect(fetchRows.mock.calls.map(call => call.find(arg => arg?.page).page)).toEqual(pages);
        expect(wrapper.findAll('tbody tr')).toHaveLength(10);
    });
});
