require('../mocks/lib/rateLimiter');
require('../mocks/lib/rpc');
require('../mocks/lib/queue');
require('../mocks/lib/firebase');
require('../mocks/lib/transactions');
require('../mocks/lib/logger');
const { Transaction, Explorer } = require('../mocks/models');
const redis = require('../../lib/redis');

const db = require('../../lib/firebase');
const { ProviderConnector } = require('../../lib/rpc');
const { enqueue } = require('../../lib/queue');

const receiptSync = require('../../jobs/receiptSync');

beforeEach(() => jest.resetAllMocks());

/** Redis answering that the workspace is limited to one call and another one holds the slot */
const slotTaken = () => {
    redis.zmscore.mockResolvedValueOnce(['1', '1']);
    const multi = { zremrangebyscore: () => multi, zadd: () => multi, zcard: () => multi, expire: () => multi,
        exec: async () => [[null, 0], [null, 1], [null, 2], [null, 1]] };
    redis.multi.mockReturnValueOnce(multi);
    jest.spyOn(Math, 'random').mockReturnValueOnce(0.5);
};

describe('receiptSync', () => {
    it('Should return if receipt is not available', (done) => {
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            workspace: {
                id: 1,
                public: true,
                rpcServer: 'rpc',
                explorer: {
                    shouldSync: true,
                    stripeSubscription: { status: 'active' }
                }
            }
        });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchTransactionReceipt: jest.fn().mockResolvedValueOnce(null)
        }));

        receiptSync({ data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1 }})
            .then(res => {
                expect(res).toEqual('Receipt not available');
                done();
            });
    });

    it('Should return if already a receipt', (done) => {
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            workspace: {
                rpcServer: 'rpc',
                public: true,
                explorer: {
                    stripeSubscription: { status: 'active' }
                }
            },
            receipt: {}
        });

        receiptSync({ data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1 }})
            .then(res => {
                expect(res).toEqual('Receipt has already been synced');
                done();
            });
    });

    it('Should re-enqueue if timed out', (done) => {
        jest.spyOn(Date, 'now').mockImplementation(() => 1609459200000);
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            id: 1,
            hash: '0x123',
            workspace: {
                id: 1,
                public: true,
                rpcServer: 'rpc',
                explorer: {
                    stripeSubscription: { status: 'active' },
                    shouldSync: true
                }
            },
        });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchTransactionReceipt: jest.fn().mockRejectedValueOnce({ message: 'Timed out after 10000ms' })
        }));

        receiptSync({ opts: { priority: 1 }, data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1, source: 'cli-light' }})
            .then(res => {
                expect(enqueue).toHaveBeenCalledWith('receiptSync', 'receiptSync-1-0x123-1609459200000', {
                    transactionHash: '0x123',
                    transactionId: 1,
                    workspaceId: 1,
                    source: 'cli-light',
                    rateLimited: false
                }, 1, null, 5000, false);
                done();
            });
    });

    it('Should re-enqueue on TRANSIENT_RPC_ERROR (Infura failed response, etc) instead of throwing to Sentry', (done) => {
        jest.spyOn(Date, 'now').mockImplementation(() => 1609459200000);
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            id: 1,
            hash: '0x123',
            workspace: {
                id: 1,
                public: true,
                rpcServer: 'rpc',
                explorer: {
                    stripeSubscription: { status: 'active' },
                    shouldSync: true
                }
            },
        });
        const transientError = Object.assign(new Error('Transient RPC error fetching receipt: SERVER_ERROR'), {
            code: 'TRANSIENT_RPC_ERROR',
            sentryIgnore: true
        });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchTransactionReceipt: jest.fn().mockRejectedValueOnce(transientError)
        }));

        receiptSync({ opts: { priority: 1 }, data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1, source: 'cli-light' }})
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('receiptSync', 'receiptSync-1-0x123-1609459200000', {
                    transactionHash: '0x123',
                    transactionId: 1,
                    workspaceId: 1,
                    source: 'cli-light',
                    rateLimited: false
                }, 1, null, 5000, false);
                done();
            });
    });

    it('Should re-enqueue if rate limited', (done) => {
        jest.spyOn(Date, 'now').mockImplementation(() => 1609459200000);
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            id: 1,
            hash: '0x123',
            workspace: {
                id: 1,
                public: true,
                rpcServer: 'rpc',
                rateLimitInterval: 5000,
                explorer: {
                    stripeSubscription: { status: 'active' },
                    shouldSync: true
                }
            },
        });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchTransactionReceipt: jest.fn().mockRejectedValueOnce({ message: 'Rate limited' })
        }));

        receiptSync({ opts: { priority: 1 }, data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1, source: 'cli-light', rateLimited: true }})
            .then(res => {
                expect(enqueue).toHaveBeenCalledWith('receiptSync', 'receiptSync-1-0x123-1609459200000', {
                    transactionHash: '0x123',
                    transactionId: 1,
                    workspaceId: 1,
                    source: 'cli-light',
                    rateLimited: true
                }, 1, null, 5000, true);
                done();
            });
    });

    it('Should return if RPC is unreachable', (done) => {
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            workspace: {
                rpcServer: 'rpc',
                public: true,
                rpcHealthCheckEnabled: true,
                rpcHealthCheck: {
                    isReachable: false
                },
                explorer: {
                    shouldSync: true,
                    stripeSubscription: { status: 'active' }
                }
            },
        });

        receiptSync({ data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1 }})
            .then(res => {
                expect(res).toEqual('RPC is unreachable');
                done();
            });
    });

    it('Should return if no transaction', (done) => {
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce(null);

        receiptSync({ data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1 }})
            .then(res => {
                expect(res).toEqual('Missing transaction');
                done();
            });
    });

    it('Should return if no subscription', (done) => {
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            workspace: {
                rpcServer: 'rpc',
                public: true,
                explorer: {
                    shouldSync: true
                }
            }
        });

        receiptSync({ data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1 }})
            .then(res => {
                expect(res).toEqual('No active subscription');
                done();
            });
    });

    it('Should return if private workspace', (done) => {
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            workspace: {
                public: false,
                rpcServer: 'rpc',
                explorer: {
                    shouldSync: true
                }
            }
        });

        receiptSync({ data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1 }})
            .then(res => {
                expect(res).toEqual('Cannot sync on private workspace');
                done();
            });
    });

    it('Should return if disabled sync', (done) => {
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            workspace: {
                public: true,
                rpcServer: 'rpc',
                explorer: {
                    shouldSync: false
                }
            }
        });

        receiptSync({ data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1 }})
            .then(res => {
                expect(res).toEqual('Disabled sync');
                done();
            });
    });

    it('Should store the receipt', (done) => {
        const safeCreateReceipt = jest.fn().mockResolvedValueOnce();
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            id: 1,
            workspace: {
                rpcServer: 'rpc',
                public: true,
                explorer: {
                    shouldSync: true,
                    stripeSubscription: { status: 'active' }
                }
            },
            safeCreateReceipt
        });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchTransactionReceipt: jest.fn().mockResolvedValueOnce({ blockNumber: 1, transactionHash: '0x123' })
        }));

        receiptSync({ data : { transactionId: 1, transactionHash: '0x123', workspaceId: 1 }})
            .then(() => {
                expect(safeCreateReceipt).toHaveBeenCalledWith({
                    blockNumber: 1,
                    raw: { transactionHash: '0x123' },
                    workspace: {
                        explorer: {
                            shouldSync: true,
                            stripeSubscription: { status: 'active' }
                        },
                        public: true,
                        rpcServer: 'rpc',
                        orbitConfig: null,
                        orbitChildConfigs: [],
                        opConfig: null,
                        opChildConfigs: []
                    }
                }, { skipExistenceCheck: true });
                done();
            });
    });

    it('Should use cached workspace data when available', (done) => {
        const safeCreateReceipt = jest.fn().mockResolvedValueOnce();
        // With cachedWorkspace, the query should NOT include workspace
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            id: 1,
            // No workspace included in response - simulating lighter query
            safeCreateReceipt
        });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchTransactionReceipt: jest.fn().mockResolvedValueOnce({ blockNumber: 1, transactionHash: '0x123' })
        }));

        receiptSync({ data: {
            transactionId: 1,
            transactionHash: '0x123',
            workspaceId: 1,
            cachedWorkspace: {
                rpcServer: 'http://cached-rpc',
                rateLimitInterval: 1000,
                rateLimitMaxInInterval: 10,
                public: true
            }
        }})
            .then(() => {
                expect(safeCreateReceipt).toHaveBeenCalledWith({
                    blockNumber: 1,
                    raw: { transactionHash: '0x123' },
                    workspace: { id: 1, orbitConfig: null, orbitChildConfigs: [], opConfig: null, opChildConfigs: [] }
                }, { skipExistenceCheck: true });
                done();
            });
    });

    it('Should return error for private workspace with cached data', (done) => {
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            id: 1
            // No receipt - so it won't return early
        });

        receiptSync({ data: {
            transactionId: 1,
            transactionHash: '0x123',
            workspaceId: 1,
            cachedWorkspace: {
                rpcServer: 'http://cached-rpc',
                public: false
            }
        }})
            .then(res => {
                expect(res).toEqual('Cannot sync on private workspace');
                done();
            });
    });

    it('Should preserve cached workspace in re-enqueue on timeout', (done) => {
        jest.spyOn(Date, 'now').mockImplementation(() => 1609459200000);
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce({
            id: 1,
            hash: '0x123'
        });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchTransactionReceipt: jest.fn().mockRejectedValueOnce({ message: 'Timed out after 10000ms' })
        }));

        const cachedWorkspace = {
            rpcServer: 'http://cached-rpc',
            rateLimitInterval: 1000,
            rateLimitMaxInInterval: 10,
            public: true
        };

        receiptSync({ opts: { priority: 1 }, data: {
            transactionId: 1,
            transactionHash: '0x123',
            workspaceId: 1,
            source: 'api',
            cachedWorkspace
        }})
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('receiptSync', 'receiptSync-1-0x123-1609459200000', {
                    transactionHash: '0x123',
                    transactionId: 1,
                    workspaceId: 1,
                    source: 'api',
                    rateLimited: false,
                    cachedWorkspace
                }, 1, null, 1000, false);
                done();
            });
    });

    const transactionWith = explorer => ({
        id: 1,
        hash: '0x123',
        workspace: { id: 1, public: true, rpcServer: 'rpc', explorer: { stripeSubscription: {}, shouldSync: true, ...explorer } },
        safeCreateReceipt: jest.fn()
    });
    const job = { opts: { priority: 1 }, data: { transactionId: 1, transactionHash: '0x123', workspaceId: 1 }};

    it('Should re-enqueue after 5s without counting a failure on an ethers timeout', async () => {
        const incrementSyncFailures = jest.fn();
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce(transactionWith({ incrementSyncFailures }));
        ProviderConnector.mockImplementationOnce(() => ({
            fetchTransactionReceipt: jest.fn().mockRejectedValueOnce({ message: 'timeout', code: 'TIMEOUT' })
        }));

        await receiptSync(job);

        expect(enqueue).toHaveBeenCalledWith('receiptSync', expect.anything(), expect.anything(), 1, null, 5000, false);
        expect(incrementSyncFailures).not.toHaveBeenCalled();
    });

    it('Should reset the failure count after a successful fetch', async () => {
        Explorer.update = jest.fn();
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce(transactionWith({ id: 9, syncFailedAttempts: 1 }));
        ProviderConnector.mockImplementationOnce(() => ({
            fetchTransactionReceipt: jest.fn().mockResolvedValueOnce(null)
        }));

        await receiptSync(job);

        expect(Explorer.update).toHaveBeenCalledWith({ syncFailedAttempts: 0 }, { where: expect.objectContaining({ id: 9 }) });
    });

    it('Should not call an RPC that another job is trying, and queue the receipt again', async () => {
        jest.spyOn(Transaction, 'findOne').mockResolvedValueOnce(transactionWith({}));
        slotTaken();
        const fetchTransactionReceipt = jest.fn();
        ProviderConnector.mockImplementationOnce(() => ({ fetchTransactionReceipt }));

        await receiptSync(job);

        expect(fetchTransactionReceipt).not.toHaveBeenCalled();
        expect(enqueue).toHaveBeenCalledWith('receiptSync', expect.anything(), expect.anything(), 1, null, 8000, false);
    });
});
