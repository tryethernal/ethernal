import flushPromises from 'flush-promises';
import TransactionsList from '@/components/TransactionsList.vue';

describe('TransactionsList.vue', () => {
    it('Should display the list', async () => {
        const transaction1 = {
            hash: '0x060034486a819816df57d01eefccbe161d7019f9f3c235e18af07468fb194ef0',
            timestamp: '2022-05-06T17:11:26.000Z',
            from: '0x0',
            to: 'Ox1',
            gas: 0,
            gasPrice: 0,
            data: '0x123456',
            blockNumber: 1,
            receipt: {
                gasUsed: 0,
                status: 1
            },
            value: '0',
            data: '0xa9059cbb000000000000000000000000c00e94cb662c3520282e6f5717214004a7f268880000000000000000000000000000000000000000000000000000000000000001'
        };

        const transaction2 = {
            hash: '0x1234',
            timestamp: '2022-05-06T17:11:26.000Z',
            from: '0x0',
            to: 'Ox1',
            gas: 0,
            gasPrice: 0,
            data: '0x123456',
            blockNumber: 1,
            value: '0',
            state: 'syncing'
        };

        vi.spyOn(server, 'getTransactions')
            .mockResolvedValue({
                data: {
                    items: [transaction1, transaction2],
                    total: 2
                }
            }); 

        const wrapper = mount(TransactionsList, {
            props: {
                transactions: [transaction1, transaction2],
                currentAddress: '0x123',
                loading: false,
                withCount: true
            },
            global: {
                stubs: ['Hash-Link', 'Method-Details-Chip'],
                provide: {
                    $server: server,
                    $pusher: pusher
                }
            }
        });
        await new Promise(process.nextTick);

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display a message if no transactions', async () => {
        vi.spyOn(server, 'getTransactions')
            .mockResolvedValue({
                data: {
                    items: [],
                    total: 0
                }
            });

        const wrapper = mount(TransactionsList, {
            props: {
                withCount: true
            },
            global: {
                stubs: ['Hash-Link', 'Method-Details-Chip'],
                provide: {
                    $server: server,
                    $pusher: pusher
                }
            }
        });
        await new Promise(process.nextTick);

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should not offer to sort by value', async () => {
        vi.spyOn(server, 'getTransactions').mockResolvedValue({ data: { items: [] } });
        const wrapper = mount(TransactionsList, {
            global: {
                stubs: ['Hash-Link', 'Method-Details-Chip'],
                provide: { $server: server, $pusher: pusher }
            }
        });
        await flushPromises();

        const headers = wrapper.findComponent({ name: 'VDataTableServer' }).props('headers');

        expect(headers.find(header => header.key === 'value').sortable).toEqual(false);
    });

    it.each([
        ['allows a next page after a full one', 1, 10, 11],
        ['stops on a page that is not full', 1, 3, 3],
        ['counts the earlier pages', 3, 10, 31],
        ['counts the earlier pages on a last page that is not full', 3, 3, 23]
    ])('Should have an address list without a total that %s', async (_, page, rows, count) => {
        const items = Array.from({ length: rows }, (_, id) => ({ hash: `0x${id}`, timestamp: '2022-05-06T17:11:26.000Z', from: '0x0', to: '0x1', gas: 0, gasPrice: 0, data: '0x', blockNumber: 1, value: '0', receipt: { gasUsed: 0, status: 1 } }));
        vi.spyOn(server, 'getAddressTransactions').mockReset().mockResolvedValue({ data: { items } });
        const wrapper = mount(TransactionsList, {
            props: { address: '0x123' },
            global: {
                stubs: ['Hash-Link', 'Method-Details-Chip'],
                provide: { $server: server, $pusher: pusher }
            }
        });
        await flushPromises();

        const table = wrapper.findComponent({ name: 'VDataTableServer' });
        table.vm.$emit('update:options', { page, itemsPerPage: 10, sortBy: [{ key: 'timestamp', order: 'desc' }] });
        await flushPromises();

        expect(table.props('itemsLength')).toEqual(count);
    });
});
