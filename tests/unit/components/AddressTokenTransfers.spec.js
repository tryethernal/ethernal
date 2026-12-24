import flushPromises from 'flush-promises'

import AddressTokenTransfers from '@/components/AddressTokenTransfers.vue';

const stubs = ['TokenTransfers', 'BaseChipGroup'];

describe('AddressTokenTransfers.vue', () => {
    it('Should load address token transfers', async () => {
        vi.spyOn(server, 'getAddressTokenTransfers').mockResolvedValueOnce({
            data: {
                items: [
                    {
                        tokenType: 'erc20',
                        transactionHash: '0x1234567890123456789012345678901234567890',
                        methodDetails: 'Transfer',
                        blockNumber: 1,
                        timestamp: '2021-01-01',
                        src: '0x1234567890123456789012345678901234567890',
                        dst: '0x1234567890123456789012345678901234567890',
                    }
                ],
                total: 1
            }
        });

        const wrapper = mount(AddressTokenTransfers, {
            props: {
                address: '0x1234567890123456789012345678901234567890',
                erc20Count: 1,
                erc721Count: 1,
                erc1155Count: 1
            },
            global: {
                stubs
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    const TokenTransfers = {
        name: 'TokenTransfers',
        props: ['count', 'withCount'],
        emits: ['update:options'],
        template: '<div />'
    };

    /**
     * Mounts the list with a table stub that exposes its pagination props.
     * @returns {Object} The wrapper
     */
    const mountList = () => mount(AddressTokenTransfers, {
        props: { address: '0x1234567890123456789012345678901234567890' },
        global: { stubs: { TokenTransfers, 'Token-Transfers': TokenTransfers, BaseChipGroup: true } }
    });

    /**
     * An API answer without a total.
     * @param {number} rows - Number of rows on the page
     * @returns {Object} The response
     */
    const page = rows => ({ data: { items: Array.from({ length: rows }, (_, id) => ({ id })) } });

    it('Should not ask for a total nor display one', async () => {
        const read = vi.spyOn(server, 'getAddressTokenTransfers').mockReset().mockResolvedValue(page(1));

        const wrapper = mountList();
        await flushPromises();

        expect(read.mock.calls[0][1].withCount).toEqual(false);
        expect(wrapper.findComponent(TokenTransfers).props('withCount')).toEqual(false);
    });

    it.each([
        ['allows a next page after a full one', 1, 10, 11],
        ['stops on a page that is not full', 1, 3, 3],
        ['counts the earlier pages', 3, 10, 31],
        ['counts the earlier pages on a last page that is not full', 3, 3, 23]
    ])('Should %s', async (_, pageNumber, rows, count) => {
        vi.spyOn(server, 'getAddressTokenTransfers').mockReset().mockResolvedValue(page(rows));
        const wrapper = mountList();
        await flushPromises();

        wrapper.findComponent(TokenTransfers).vm.$emit('update:options', { page: pageNumber, itemsPerPage: 10, sortBy: [{ key: 'blockNumber', order: 'desc' }] });
        await flushPromises();

        expect(wrapper.findComponent(TokenTransfers).props('count')).toEqual(count);
    });
});
