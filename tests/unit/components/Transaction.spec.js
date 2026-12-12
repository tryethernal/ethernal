import Transaction from '@/components/Transaction.vue';
import USDCTransferTx from '../fixtures/USDCTransferTx.json';
import { createRouter, createWebHistory } from 'vue-router';
import { createTestingPinia } from '@pinia/testing';

const router = createRouter({
    history: createWebHistory(),
    routes: []
});

const stubs = [
    'TransactionOverview',
    'TransactionLogs',
    'TransactionInternalTxns',
    'TransactionState'
];

describe('Transaction.vue', () => {
    it('Should display skeleton loaders', async () => {
        let resolveFn;
        const mockPromise = new Promise(resolve => resolveFn = resolve);
        vi.spyOn(server, 'getTransaction').mockReturnValueOnce(mockPromise);

        const wrapper = mount(Transaction, {
            props: {
                hash: '0x05d709954d59bfaa43bcf629b0a415d30e56ab1400d96dc7bd0ed1664a702759'
            },
            global: {
                stubs,
                plugins: [router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            tracing: true
                        }
                    }
                })]
            }
        });
        expect(wrapper.html()).toMatchSnapshot();
        resolveFn({ data: {}});
        await flushPromises();
    });

    it('Should display waiting message', async () => {
        vi.spyOn(server, 'getTransaction').mockResolvedValueOnce({ data: {}});

        const wrapper = mount(Transaction, {
            props: {
                hash: '0x05d709954d59bfaa43bcf629b0a415d30e56ab1400d96dc7bd0ed1664a702759'
            },
            global: {
                stubs,
                plugins: [router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            tracing: true
                        }
                    }
                })]
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display the transaction page', async () => {
        vi.spyOn(server, 'getTransaction').mockResolvedValueOnce({ data: {
            ...USDCTransferTx,
            internalTransactionCount: 2,
            tokenBalanceChangeCount: 2,
            receipt: {
                ...USDCTransferTx.receipt,
                logCount: 2
            }
        }});

        const wrapper = mount(Transaction, {
            props: {
                hash: '0x05d709954d59bfaa43bcf629b0a415d30e56ab1400d96dc7bd0ed1664a702759'
            },
            global: {
                stubs,
                plugins: [router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            tracing: true
                        }
                    }
                })]
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display the transaction when the receipt is not synced yet', async () => {
        vi.spyOn(server, 'getTransaction')
            .mockResolvedValue({ data: {
                ...USDCTransferTx,
                receipt: null,
                block: { gasLimit: '1000' },
                traceSteps: [],
                formattedBalanceChanges: {},
                tokenTransferCount: 0,
                state: 'syncing'
            }});

        const wrapper = mount(Transaction, {
            props: {
                hash: '0x05d709954d59bfaa43bcf629b0a415d30e56ab1400d96dc7bd0ed1664a702759'
            },
            global: {
                stubs,
                plugins: [router]
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display parsed error messages', async () => {
        vi.spyOn(server, 'getTransaction')
            .mockResolvedValue({ data: {
                ...USDCTransferTx,
                block: { gasLimit: '1000' },
                traceSteps: [],
                receipt: { ...USDCTransferTx.receipt, status: 0 },
                formattedBalanceChanges: {},
                tokenTransferCount: 0,
                parsedError: 'Error',
                rawError: null
            }});

        const wrapper = mount(Transaction, {
            props: {
                hash: '0x05d709954d59bfaa43bcf629b0a415d30e56ab1400d96dc7bd0ed1664a702759'
            },
            global: {
                stubs,
                plugins: [router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            tracing: true
                        }
                    }
                })]
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display raw error messages', async () => {
        vi.spyOn(server, 'getTransaction')
            .mockResolvedValue({ data: {
                ...USDCTransferTx,
                block: { gasLimit: '1000' },
                traceSteps: [],
                formattedBalanceChanges: {},
                tokenTransferCount: 0,
                receipt: { ...USDCTransferTx.receipt, status: 0 },
                parsedError: null,
                rawError: JSON.stringify({ message: 'this is an error'})
            }});

        const wrapper = mount(Transaction, {
            props: {
                hash: '0x05d709954d59bfaa43bcf629b0a415d30e56ab1400d96dc7bd0ed1664a702759'
            },
            global: {
                stubs,
                plugins: [router, createTestingPinia({
                    initialState: {
                        currentWorkspace: {
                            tracing: true
                        }
                    }
                })]
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should not display the menu if public explorer', async () => {
        vi.spyOn(server, 'getTransaction')
            .mockResolvedValue({ data: {
                ...USDCTransferTx,
                block: { gasLimit: '1000' },
                traceSteps: [],
                formattedBalanceChanges: {},
                tokenTransferCount: 2,
                receipt: { ...USDCTransferTx.receipt, status: 1 },
                internalTransactionCount: 2,
            }});

        const wrapper = mount(Transaction, {
            props: {
                hash: '0x05d709954d59bfaa43bcf629b0a415d30e56ab1400d96dc7bd0ed1664a702759'
            },
            global: {
                stubs,
                plugins: [router, createTestingPinia({
                    initialState: {
                        explorer: { id: 1, token: 'ETL' },
                        currentWorkspace: {
                            tracing: true
                        }
                    }
                })]
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should not display the internal transactions menu if tracing is disabled', async () => {
        vi.spyOn(server, 'getTransaction')
            .mockResolvedValue({ data: {
                ...USDCTransferTx,
                block: { gasLimit: '1000' },
                traceSteps: [],
                formattedBalanceChanges: {},
                tokenTransferCount: 2,
                internalTransactionCount: 2,
                receipt: { ...USDCTransferTx.receipt, status: 1 },
            }});

        const wrapper = mount(Transaction, {
            props: {
                hash: '0x05d709954d59bfaa43bcf629b0a415d30e56ab1400d96dc7bd0ed1664a702759'
            },
            global: {
                stubs,
                plugins: [router, createTestingPinia({
                    initialState: {
                        explorer: { id: 1, token: 'ETL' },
                        currentWorkspace: {
                            tracing: false
                        }
                    }
                })]
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it.each([
        ['disabled', false],
        [null, false],
        ['hardhat', true],
        ['other', true]
    ])('Should show the internal transactions tab only when tracing is on (tracing: %p)', async (tracing, expected) => {
        vi.spyOn(server, 'getTransaction')
            .mockResolvedValue({ data: {
                ...USDCTransferTx,
                block: { gasLimit: '1000' },
                traceSteps: [],
                formattedBalanceChanges: {},
                tokenTransferCount: 2,
                internalTransactionCount: 2,
                receipt: { ...USDCTransferTx.receipt, status: 1 },
            }});

        const wrapper = mount(Transaction, {
            props: {
                hash: '0x05d709954d59bfaa43bcf629b0a415d30e56ab1400d96dc7bd0ed1664a702759'
            },
            global: {
                stubs,
                plugins: [router, createTestingPinia({
                    initialState: {
                        explorer: { id: 1, token: 'ETL' },
                        currentWorkspace: { tracing }
                    }
                })]
            }
        });
        await flushPromises();

        expect(wrapper.text().includes('Internal Transactions (2)')).toBe(expected);
    });
});
