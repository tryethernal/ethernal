require('../mocks/lib/rateLimiter');
require('../mocks/lib/rpc');
require('../mocks/lib/queue');
require('../mocks/lib/firebase');
require('../mocks/lib/transactions');
require('../mocks/lib/logger');
require('../mocks/lib/flags');
require('../mocks/lib/env');
const { Workspace, Explorer, StripeSubscription, OrbitChainConfig, OpChainConfig, BlockBackfill, RpcHealthCheck } = require('../mocks/models');

const db = require('../../lib/firebase');
const { enqueue, bulkEnqueue } = require('../../lib/queue');
const { ProviderConnector } = require('../../lib/rpc');
const { isSelfHosted } = require('../../lib/flags');
const { getDefaultPlanSlug } = require('../../lib/env');

const quota = require('../../lib/quota');
const blockSync = require('../../jobs/blockSync');
const redis = require('../../lib/redis');
const hasReachedTransactionQuota = jest.fn().mockResolvedValue(false);

beforeEach(() => {
    jest.clearAllMocks();
    // Mock OrbitChainConfig.findAll for all tests
    jest.spyOn(OrbitChainConfig, 'findAll').mockResolvedValue([]);
    // Mock OpChainConfig.findAll for all tests
    jest.spyOn(OpChainConfig, 'findAll').mockResolvedValue([]);
});

/** Redis answering that the workspace is limited to one call and another one holds the slot */
const slotTaken = () => {
    redis.zmscore.mockResolvedValueOnce(['1', '1']);
    const multi = { zremrangebyscore: () => multi, zadd: () => multi, zcard: () => multi, expire: () => multi,
        exec: async () => [[null, 0], [null, 1], [null, 2], [null, 1]] };
    redis.multi.mockReturnValueOnce(multi);
    jest.spyOn(Math, 'random').mockReturnValueOnce(0.5);
};

describe('blockSync', () => {
    const mockSafeCreatePartialBlock = jest.fn();
    const mockWorkspace = {
        id: 1,
        rpcServer: 'http://localhost:8545',
        public: true,
        rateLimitInterval: 1000,
        rateLimitMaxInInterval: 10,
        rpcHealthCheck: {
            isReachable: true
        },
        explorer: {
            hasReachedTransactionQuota,
            stripeSubscription: {},
            shouldSync: true
        },
        safeCreatePartialBlock: mockSafeCreatePartialBlock
    };

    jest.spyOn(Workspace, 'findByPk').mockResolvedValue(mockWorkspace);

    it('Should fetch receipts inline for small blocks (<=10 transactions)', (done) => {
        const safeCreateReceipt = jest.fn().mockResolvedValue();
        mockSafeCreatePartialBlock.mockResolvedValue({ transactions: [
            { id: 1, hash: '0x123', safeCreateReceipt },
            { id: 2, hash: '0x456', safeCreateReceipt }
        ]});

        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                // Should NOT queue jobs for small blocks
                expect(bulkEnqueue).not.toHaveBeenCalled();
                // Should call safeCreateReceipt inline
                expect(safeCreateReceipt).toHaveBeenCalledTimes(2);
                expect(res).toEqual('Block synced');
                done();
            });
    });

    it('Should queue receipt processing with cached workspace for large blocks (>INLINE_RECEIPT_THRESHOLD transactions)', (done) => {
        // Generate 30 transactions to exceed INLINE_RECEIPT_THRESHOLD (25) and force the queueing path
        const transactions = [];
        for (let i = 0; i < 30; i++) {
            transactions.push({ id: i + 1, hash: `0x${i.toString(16).padStart(3, '0')}` });
        }
        mockSafeCreatePartialBlock.mockResolvedValue({ transactions });

        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            rpcServer: 'http://localhost:8545',
            rateLimitInterval: 1000,
            rateLimitMaxInInterval: 10,
            public: true,
            rpcHealthCheck: {
                isReachable: true
            },
            explorer: {
                hasReachedTransactionQuota,
                stripeSubscription: {},
                shouldSync: true
            },
            safeCreatePartialBlock: mockSafeCreatePartialBlock
        });

        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(bulkEnqueue).toHaveBeenCalledWith('receiptSync', expect.arrayContaining([
                    expect.objectContaining({
                        name: 'receiptSync-1-0x000',
                        data: expect.objectContaining({
                            transactionId: 1,
                            transactionHash: '0x000',
                            workspaceId: 1,
                            cachedWorkspace: {
                                rpcServer: 'http://localhost:8545',
                                rateLimitInterval: 1000,
                                rateLimitMaxInInterval: 10,
                                public: true
                            }
                        })
                    })
                ]), 1);
                expect(res).toEqual('Block synced');
                done();
            });
    });

    it('Should not cache workspace for orbit workspaces', (done) => {
        // Generate 30 transactions to exceed INLINE_RECEIPT_THRESHOLD (25) and force the queueing path
        const transactions = [];
        for (let i = 0; i < 30; i++) {
            transactions.push({ id: i + 1, hash: `0x${i.toString(16).padStart(3, '0')}` });
        }
        mockSafeCreatePartialBlock.mockResolvedValue({ transactions });

        // Mock L2 configs query that includes orbit config
        const mockL2Configs = {
            id: 1,
            orbitConfig: { rollupContract: '0x123' }, // Has orbit config
            orbitChildConfigs: [],
            opChildConfigs: []
        };

        jest.spyOn(Workspace, 'findByPk')
            .mockResolvedValueOnce({
                id: 1,
                rpcServer: 'http://localhost:8545',
                public: true,
                rpcHealthCheck: {
                    isReachable: true
                },
                explorer: {
                    hasReachedTransactionQuota,
                    stripeSubscription: {},
                    shouldSync: true
                },
                safeCreatePartialBlock: mockSafeCreatePartialBlock
            })
            .mockResolvedValueOnce(mockL2Configs);

        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(bulkEnqueue).toHaveBeenCalledWith('receiptSync', expect.arrayContaining([
                    expect.objectContaining({
                        data: expect.not.objectContaining({
                            cachedWorkspace: expect.anything()
                        })
                    })
                ]), 1);
                expect(res).toEqual('Block synced');
                done();
            });
    });

    it('Should re-enqueue if timed out', (done) => {
        jest.spyOn(Date, 'now').mockImplementation(() => 1609459200000);
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            name: 'ws',
            user: { firebaseUserId: 'abc' },
            rpcServer: 'http://localhost:8545',
            rpcHealthCheck: {
                isReachable: true
            },
            explorer: {
                hasReachedTransactionQuota,
                stripeSubscription: {},
                shouldSync: true
            },
        });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchRawBlockWithTransactions: jest.fn().mockRejectedValueOnce({ message: 'Timed out after 10000ms' })
        }));

        blockSync({ opts: { priority: 1 }, data : { source: 'cli-light', workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('blockSync', expect.stringMatching(/^blockSync-1-1-1609459200000-[0-9a-f]{8}$/), {
                    workspaceId: 1,
                    blockNumber: 1,
                    source: 'cli-light',
                    rateLimited: false
                }, 1, null, 5000, true);
                done();
            });
    });

    it('Should re-enqueue if rate limited', (done) => {
        jest.spyOn(Date, 'now').mockImplementation(() => 1609459200000);
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            name: 'ws',
            user: { firebaseUserId: 'abc' },
            rpcServer: 'http://localhost:8545',
            rpcHealthCheck: {
                isReachable: true
            },
            explorer: {
                hasReachedTransactionQuota,
                stripeSubscription: {},
                shouldSync: true
            },
            rateLimitInterval: 5000,
            rateLimitMaxInInterval: 25,
        });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchRawBlockWithTransactions: jest.fn().mockRejectedValueOnce({ message: 'Rate limited' })
        }));

        blockSync({ opts: { priority: 1 }, data : { source: 'cli-light', rateLimited: true, workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('blockSync', expect.stringMatching(/^blockSync-1-1-1609459200000-[0-9a-f]{8}$/), {
                    workspaceId: 1,
                    blockNumber: 1,
                    source: 'cli-light',
                    rateLimited: true
                }, 1, null, 5000, true);
                done();
            });
    });

    it('Should return if transaction quota reached', (done) => {
        const reached = jest.fn().mockResolvedValue(true);
        mockSafeCreatePartialBlock.mockClear();
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            rpcServer: 'http://localhost:8545',
            rpcHealthCheck: {
                isReachable: true
            },
            explorer: {
                hasReachedTransactionQuota: reached,
                stripeSubscription: {},
                shouldSync: true
            },
            safeCreatePartialBlock: mockSafeCreatePartialBlock
        });
        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(res).toEqual('Transaction quota reached');
                expect(reached).toHaveBeenCalledTimes(1);
                expect(ProviderConnector).not.toHaveBeenCalled();
                expect(mockSafeCreatePartialBlock).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should return if no active explorer', (done) => {
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            rpcServer: 'http://localhost:8545',
            rpcHealthCheck: {
                isReachable: true
            },
            explorer: null
        });
        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(res).toEqual('No active explorer for this workspace');
                done();
            });
    });

    it('Should return if sync is disabled', (done) => {
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            rpcServer: 'http://localhost:8545',
            rpcHealthCheck: {
                isReachable: true
            },
            explorer: {
                shouldSync: false
            }
        });
        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(res).toEqual('Sync is disabled');
                done();
            });
    });

    it('Should return if too many failed rpc requests', (done) => {
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            rpcServer: 'http://localhost:8545',
            rpcHealthCheckEnabled: true,
            rpcHealthCheck: {
                isReachable: false
            },
            explorer: {
                hasReachedTransactionQuota,
                shouldSync: true
            }
        });
        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(res).toEqual('RPC is not reachable');
                done();
            });
    });

    it('Should return if no subscription', (done) => {
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            rpcServer: 'http://localhost:8545',
            rpcHealthCheckEnabled: true,
            rpcHealthCheck: {
                isReachable: true
            },
            explorer: {
                hasReachedTransactionQuota,
                shouldSync: true
            }
        });
        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(res).toEqual('No active subscription');
                done();
            });
    });

    it('Should sync partial block', (done) => {
        mockSafeCreatePartialBlock.mockResolvedValue({ transactions: []});
        ProviderConnector.mockImplementationOnce(() => ({
            fetchRawBlockWithTransactions: jest.fn(() => ({
                number: '0x1',
                customField: 1,
                transactions: [
                    { hash: '0x123' },
                    { hash: '0x456' },
                    { hash: '0x789' }
                ]
            })),
        }));

        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(res).toEqual('Block synced');
                expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith({
                    number: 1,
                    raw: {
                        customField: 1
                    },
                    transactions: [
                        { hash: '0x123' },
                        { hash: '0x456' },
                        { hash: '0x789' }
                    ]
                }, { quotaSubscriptionId: null });
                done();
            });
    });

    it('Should filter transactions when orbit config exists', (done) => {
        mockSafeCreatePartialBlock.mockResolvedValue({ transactions: []});

        // Mock L2 configs query that includes orbit config
        const mockL2Configs = {
            id: 1,
            orbitConfig: {
                rollupContract: '0x1234567890123456789012345678901234567890',
                sequencerInboxContract: '0x0987654321098765432109876543210987654321'
            },
            orbitChildConfigs: [],
            opChildConfigs: []
        };

        jest.spyOn(Workspace, 'findByPk')
            .mockResolvedValueOnce({
                id: 1,
                rpcServer: 'http://localhost:8545',
                rpcHealthCheck: {
                    isReachable: true
                },
                explorer: {
                    hasReachedTransactionQuota,
                    stripeSubscription: {},
                    shouldSync: true
                },
                safeCreatePartialBlock: mockSafeCreatePartialBlock
            })
            .mockResolvedValueOnce(mockL2Configs);

        jest.spyOn(OrbitChainConfig, 'findAll').mockResolvedValue([]);

        ProviderConnector.mockImplementationOnce(() => ({
            fetchRawBlockWithTransactions: jest.fn(() => ({
                number: '0x1',
                customField: 1,
                transactions: [
                    { hash: '0x123', to: '0x1234567890123456789012345678901234567890' },
                    { hash: '0x456', to: '0x0987654321098765432109876543210987654321' },
                    { hash: '0x789', to: '0x1111111111111111111111111111111111111111' }
                ]
            })),
        }));

        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(res).toEqual('Block synced');
                expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith({
                    number: 1,
                    raw: {
                        customField: 1
                    },
                    transactions: [
                        { hash: '0x123', to: '0x1234567890123456789012345678901234567890' },
                        { hash: '0x456', to: '0x0987654321098765432109876543210987654321' }
                    ],
                    transactionsCount: 2
                }, { quotaSubscriptionId: null });
                done();
            });
    });

    it('Should filter transactions when orbit child configs exist', (done) => {
        mockSafeCreatePartialBlock.mockResolvedValue({ transactions: []});

        // Mock L2 configs query that includes orbit child configs
        const mockL2Configs = {
            id: 1,
            orbitConfig: null,
            orbitChildConfigs: [
                {
                    rollupContract: '0x1234567890123456789012345678901234567890',
                    bridgeContract: '0x0987654321098765432109876543210987654321'
                }
            ],
            opChildConfigs: []
        };

        jest.spyOn(Workspace, 'findByPk')
            .mockResolvedValueOnce({
                id: 1,
                rpcServer: 'http://localhost:8545',
                rpcHealthCheck: {
                    isReachable: true
                },
                explorer: {
                    hasReachedTransactionQuota,
                    stripeSubscription: {},
                    shouldSync: true
                },
                safeCreatePartialBlock: mockSafeCreatePartialBlock
            })
            .mockResolvedValueOnce(mockL2Configs);

        ProviderConnector.mockImplementationOnce(() => ({
            fetchRawBlockWithTransactions: jest.fn(() => ({
                number: '0x1',
                customField: 1,
                transactions: [
                    { hash: '0x123', to: '0x1234567890123456789012345678901234567890' },
                    { hash: '0x456', to: '0x0987654321098765432109876543210987654321' },
                    { hash: '0x789', to: '0x1111111111111111111111111111111111111111' }
                ]
            })),
        }));

        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(res).toEqual('Block synced');
                expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith({
                    number: 1,
                    raw: {
                        customField: 1
                    },
                    transactions: [
                        { hash: '0x123', to: '0x1234567890123456789012345678901234567890' },
                        { hash: '0x456', to: '0x0987654321098765432109876543210987654321' }
                    ],
                    transactionsCount: 2
                }, { quotaSubscriptionId: null });
                done();
            });
    });

    it('Should disable browser sync', (done) => {
        const mockUpdate = jest.fn().mockResolvedValue();
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            browserSyncEnabled: true,
            rpcServer: 'http://localhost:8545',
            rpcHealthCheck: {
                isReachable: true
            },
            explorer: {
                hasReachedTransactionQuota,
                stripeSubscription: {},
                shouldSync: true
            },
            safeCreatePartialBlock: mockSafeCreatePartialBlock,
            update: mockUpdate
        });
        jest.spyOn(db, 'syncPartialBlock').mockResolvedValue({ transactions: [] });
        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1 }})
            .then(res => {
                expect(res).toEqual('Block synced');
                expect(mockUpdate).toHaveBeenCalledWith({ browserSyncEnabled: false });
                done();
            });
    });

    it('Should set recovery status for integrity check', (done) => {
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            rpcServer: 'http://localhost:8545',
            integrityCheck: { isHealthy: true },
            explorer: {
                hasReachedTransactionQuota,
                stripeSubscription: {},
                shouldSync: true
            },
            safeCreatePartialBlock: mockSafeCreatePartialBlock
        });
        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1, source: 'recovery' }})
            .then(() => {
                expect(db.updateWorkspaceIntegrityCheck).toHaveBeenCalledWith(1, { status: 'recovering' });
                done();
            });
    });

    it('Should set healthy status for integrity check', (done) => {
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            rpcServer: 'http://localhost:8545',
            integrityCheck: { isRecovering: true },
            explorer: {
                hasReachedTransactionQuota,
                stripeSubscription: {},
                shouldSync: true
            },
            safeCreatePartialBlock: mockSafeCreatePartialBlock
        });
        blockSync({ opts: { priority: 1 }, data : { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 1, source: 'api' }})
            .then(() => {
                expect(db.updateWorkspaceIntegrityCheck).toHaveBeenCalledWith(1, { status: 'healthy' });
                done();
            });
    });

    it('Should use optimized query pattern for L2 configs when workspaceId is provided', (done) => {
        mockSafeCreatePartialBlock.mockResolvedValue({ transactions: [
            { id: 1, hash: '0x123' }
        ]});

        // Mock L2 configs query that returns null configs (workspace has no L2 configs)
        const mockL2Configs = {
            id: 1,
            orbitConfig: null,
            orbitChildConfigs: [],
            opChildConfigs: []
        };

        jest.spyOn(Workspace, 'findByPk')
            .mockResolvedValueOnce({
                id: 1,
                rpcServer: 'http://localhost:8545',
                explorer: { hasReachedTransactionQuota, shouldSync: true, stripeSubscription: {} },
                safeCreatePartialBlock: mockSafeCreatePartialBlock
            })
            .mockResolvedValueOnce(mockL2Configs);

        blockSync({ opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1, source: 'batchSync', rateLimited: true }})
            .then(res => {
                // Verify the initial query does NOT include L2 configs
                expect(Workspace.findByPk).toHaveBeenCalledWith(1, expect.objectContaining({
                    attributes: expect.arrayContaining(['id', 'name', 'rpcServer', 'browserSyncEnabled', 'isCustomL1Parent', 'rpcHealthCheckEnabled']),
                    include: expect.arrayContaining([
                        expect.objectContaining({ as: 'explorer' }),
                        expect.objectContaining({ as: 'rpcHealthCheck' }),
                        expect.objectContaining({ as: 'integrityCheck' })
                    ])
                }));

                // Verify L2 configs are NOT included in the initial query
                const firstCall = Workspace.findByPk.mock.calls[0][1];
                expect(firstCall.include).not.toEqual(expect.arrayContaining([
                    expect.objectContaining({ as: 'orbitConfig' }),
                    expect.objectContaining({ as: 'orbitChildConfigs' }),
                    expect.objectContaining({ as: 'opChildConfigs' })
                ]));

                // Verify second query includes L2 configs (no more separate existence checks)
                expect(Workspace.findByPk).toHaveBeenCalledTimes(2);
                const secondCall = Workspace.findByPk.mock.calls[1][1];
                expect(secondCall.include).toEqual(expect.arrayContaining([
                    expect.objectContaining({ as: 'orbitConfig' }),
                    expect.objectContaining({ as: 'orbitChildConfigs' }),
                    expect.objectContaining({ as: 'opChildConfigs' })
                ]));

                expect(res).toEqual('Block synced');
                done();
            });
    });

    it('Should load L2 configurations via optimized single query', (done) => {
        mockSafeCreatePartialBlock.mockResolvedValue({ transactions: [
            { id: 1, hash: '0x123' }
        ]});

        // Mock the initial workspace query (without L2 configs)
        const mockWorkspace = {
            id: 1,
            rpcServer: 'http://localhost:8545',
            explorer: { hasReachedTransactionQuota, shouldSync: true, stripeSubscription: {} },
            safeCreatePartialBlock: mockSafeCreatePartialBlock
        };

        // Mock L2 configs that will be loaded in the second query
        const mockL2Configs = {
            id: 1,
            orbitConfig: { rollupContract: '0xorbit123' },
            orbitChildConfigs: [{ workspaceId: 2, rollupContract: '0xchild456' }],
            opChildConfigs: [{ workspaceId: 3, batchInboxAddress: '0xop789' }]
        };

        jest.spyOn(Workspace, 'findByPk')
            .mockResolvedValueOnce(mockWorkspace)  // First call: lightweight query
            .mockResolvedValueOnce(mockL2Configs); // Second call: L2 configs

        blockSync({ opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1, source: 'batchSync', rateLimited: true }})
            .then(res => {
                // Verify two Workspace.findByPk calls were made
                expect(Workspace.findByPk).toHaveBeenCalledTimes(2);

                // Verify first call was lightweight (no L2 configs)
                const firstCall = Workspace.findByPk.mock.calls[0][1];
                expect(firstCall.include).not.toEqual(expect.arrayContaining([
                    expect.objectContaining({ as: 'orbitConfig' }),
                    expect.objectContaining({ as: 'orbitChildConfigs' }),
                    expect.objectContaining({ as: 'opChildConfigs' })
                ]));

                // Verify second call included L2 configs (no more separate existence checks)
                const secondCall = Workspace.findByPk.mock.calls[1][1];
                expect(secondCall.include).toEqual(expect.arrayContaining([
                    expect.objectContaining({ as: 'orbitConfig' }),
                    expect.objectContaining({ as: 'orbitChildConfigs' }),
                    expect.objectContaining({ as: 'opChildConfigs' })
                ]));

                expect(res).toEqual('Block synced');
                done();
            });
    });

    it('Should throw if workspaceId is missing', async () => {
        await expect(blockSync({ opts: { priority: 1 }, data: { blockNumber: 1 }}))
            .rejects.toThrow('Missing workspaceId');
    });

    it('Should return if no subscription for non-api source', (done) => {
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce({
            id: 1,
            rpcServer: 'http://localhost:8545',
            explorer: { shouldSync: true, stripeSubscription: null }
        });
        blockSync({ opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1, source: 'integrityCheck' }})
            .then(res => {
                expect(res).toEqual('No active subscription');
                done();
            });
    });

    it('Should throw when blockNumber is missing', async () => {
        await expect(blockSync({ opts: { priority: 1 }, data: { workspaceId: 1 }}))
            .rejects.toThrow('Missing blockNumber');
    });

    it('Should fail if block cannot be found', (done) => {
        ProviderConnector.mockImplementationOnce(() => ({
            fetchRawBlockWithTransactions: jest.fn().mockResolvedValue(null)
        }));

        blockSync({
            data : {
                workspaceId: 1,
                userId: '123',
                workspace: 'My Workspace',
                blockNumber: 1
            }
        }).then(res => {
            expect(res).toEqual('Couldn\'t fetch block from provider');
            done();
        });
    });

    describe('when the block cannot be stored', () => {
        /**
         * Builds the database error `safeCreatePartialBlock` would surface.
         * @param {string} code - The SQLSTATE code the driver would report
         * @returns {Error} A Sequelize-shaped database error
         */
        const storageError = code => {
            const error = new Error('integer out of range');
            error.name = 'SequelizeDatabaseError';
            error.parent = { code };
            return error;
        };

        /**
         * Runs the job against a fixed block so each test differs only by the
         * failure the storage layer raises.
         * @returns {Promise} The job's result
         */
        const syncBlock42 = () => blockSync({
            opts: { priority: 1 },
            data: { workspaceId: 1, userId: '123', workspace: 'My Workspace', blockNumber: 42 }
        });

        // Earlier tests leave one-shot resolutions queued on the shared mock;
        // clear them so the rejection below is what the job actually sees.
        beforeEach(() => mockSafeCreatePartialBlock.mockReset());

        it('Should fail permanently when the data cannot be stored, instead of retrying', async () => {
            mockSafeCreatePartialBlock.mockRejectedValue(storageError('22003'));

            const error = await syncBlock42().catch(e => e);

            expect(error.name).toEqual('UnrecoverableError');
        });

        it('Should name the offending block so the failure is actionable', async () => {
            mockSafeCreatePartialBlock.mockRejectedValue(storageError('22003'));

            await expect(syncBlock42())
                .rejects.toThrow('Block 42 contains data that cannot be stored: integer out of range');
        });

        it('Should still retry a transient database failure', async () => {
            mockSafeCreatePartialBlock.mockRejectedValue(storageError('40001'));

            const error = await syncBlock42().catch(e => e);

            expect(error.message).toEqual('integer out of range');
            expect(error.name).not.toEqual('UnrecoverableError');
        });

        it('Should still retry an error with no database code', async () => {
            mockSafeCreatePartialBlock.mockRejectedValue(new Error('Timed out after 10000ms'));

            const error = await syncBlock42().catch(e => e);

            expect(error.message).toEqual('Timed out after 10000ms');
            expect(error.name).not.toEqual('UnrecoverableError');
        });
    });
});

describe('blockSync transaction quota', () => {
    const mockSafeCreatePartialBlock = jest.fn();
    const cachedWorkspace = {
        rpcServer: 'http://localhost:8545',
        public: true,
        hasL2Configs: false,
        explorer: { id: 7, shouldSync: true, stripeSubscription: { id: 42 } },
        rpcHealthCheck: null
    };
    const jobData = { workspaceId: 1, blockNumber: 1, source: 'batchSync', rateLimited: true };

    /**
     * Builds an explorer as the single quota query returns it.
     * @param {Object} options
     * @param {boolean} options.reached - Whether the transaction quota is reached
     * @param {string} [options.planSlug] - Slug of the explorer's plan
     * @param {boolean} [options.shouldSync=true] - Whether sync is still switched on
     * @param {boolean} [options.subscribed=true] - Whether the explorer still has a subscription
     * @returns {Object} Explorer-like object
     */
    const quotaExplorer = ({ reached, planSlug, shouldSync = true, subscribed = true }) => ({
        shouldSync,
        hasReachedTransactionQuota: jest.fn().mockResolvedValue(reached),
        stripeSubscription: subscribed ? { id: 42, stripePlan: { slug: planSlug } } : null
    });

    beforeEach(() => {
        mockSafeCreatePartialBlock.mockReset().mockResolvedValue({ transactions: [] });
        Workspace.build = jest.fn(attributes => ({ ...attributes, safeCreatePartialBlock: mockSafeCreatePartialBlock }));
        Explorer.build = jest.fn(attributes => attributes);
        StripeSubscription.build = jest.fn(attributes => attributes);
        isSelfHosted.mockReturnValue(false);
        getDefaultPlanSlug.mockReturnValue('demo');
        ProviderConnector.mockImplementation(() => ({
            fetchRawBlockWithTransactions: jest.fn(() => ({ number: '0x1', transactions: [{ hash: '0x123' }, { hash: '0x456' }] }))
        }));
    });

    afterAll(() => {
        isSelfHosted.mockReturnValue(true);
        getDefaultPlanSlug.mockReturnValue('selfhosted');
    });

    describe('cached workspace path', () => {
        it('Should refuse to sync with a single live query when the quota is reached', async () => {
            const findOne = jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(quotaExplorer({ reached: true, planSlug: 'demo' }));

            const res = await blockSync({ opts: { priority: 1 }, data: { ...jobData, cachedWorkspace }});

            expect(res).toEqual('Transaction quota reached');
            expect(findOne).toHaveBeenCalledTimes(1);
            expect(findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 1 } }));
            expect(ProviderConnector).not.toHaveBeenCalled();
            expect(mockSafeCreatePartialBlock).not.toHaveBeenCalled();
        });

        // The cached explorer is a snapshot: a plan may have ended since the chunk was queued
        it('Should stop when the live explorer no longer has sync switched on', async () => {
            const findOne = jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(quotaExplorer({ reached: false, planSlug: 'demo', shouldSync: false }));

            const res = await blockSync({ opts: { priority: 1 }, data: { ...jobData, source: 'resume', cachedWorkspace }});

            expect(res).toEqual('Sync is disabled');
            expect(findOne).toHaveBeenCalledWith(expect.objectContaining({ attributes: expect.arrayContaining(['shouldSync']) }));
            expect(ProviderConnector).not.toHaveBeenCalled();
            expect(mockSafeCreatePartialBlock).not.toHaveBeenCalled();
        });

        it('Should stop when the live explorer no longer has a subscription', async () => {
            jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(quotaExplorer({ reached: false, planSlug: 'demo', subscribed: false }));

            const res = await blockSync({ opts: { priority: 1 }, data: { ...jobData, source: 'resume', cachedWorkspace }});

            expect(res).toEqual('No active subscription');
            expect(ProviderConnector).not.toHaveBeenCalled();
            expect(mockSafeCreatePartialBlock).not.toHaveBeenCalled();
        });

        it('Should count the block at storage time for an explorer on the default plan', async () => {
            jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(quotaExplorer({ reached: false, planSlug: 'demo' }));

            const res = await blockSync({ opts: { priority: 1 }, data: { ...jobData, cachedWorkspace }});

            expect(res).toEqual('Block synced');
            expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith(expect.anything(), { quotaSubscriptionId: 42 });
        });

        it('Should take the quota decision from the shared lib/quota helper', async () => {
            const explorer = quotaExplorer({ reached: false, planSlug: 'demo' });
            jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(explorer);
            const helper = jest.spyOn(quota, 'getQuotaSubscriptionId').mockReturnValueOnce(1234);

            await blockSync({ opts: { priority: 1 }, data: { ...jobData, cachedWorkspace }});

            expect(helper).toHaveBeenCalledWith(expect.objectContaining({ public: true }), explorer);
            expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith(expect.anything(), { quotaSubscriptionId: 1234 });
            helper.mockRestore();
        });

        it('Should not count at storage time for a paying plan', async () => {
            jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(quotaExplorer({ reached: false, planSlug: 'explorer-150' }));

            await blockSync({ opts: { priority: 1 }, data: { ...jobData, cachedWorkspace }});

            expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith(expect.anything(), { quotaSubscriptionId: null });
        });

        // The blocks missed while an explorer was not syncing are caught up once, after the owner chose a plan
        it('Should not count the catch-up after a resumed sync against the transaction allowance', async () => {
            jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(quotaExplorer({ reached: false, planSlug: 'demo' }));

            await blockSync({ opts: { priority: 1 }, data: { ...jobData, source: 'resume', cachedWorkspace }});

            expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith(expect.anything(), { quotaSubscriptionId: null, skipBillingQuota: true });
        });

        it('Should not count at storage time when self-hosted', async () => {
            isSelfHosted.mockReturnValue(true);
            jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(quotaExplorer({ reached: false, planSlug: 'demo' }));

            await blockSync({ opts: { priority: 1 }, data: { ...jobData, cachedWorkspace }});

            expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith(expect.anything(), { quotaSubscriptionId: null });
        });

        it('Should not count at storage time for a private workspace', async () => {
            jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(quotaExplorer({ reached: false, planSlug: 'demo' }));

            await blockSync({ opts: { priority: 1 }, data: { ...jobData, cachedWorkspace: { ...cachedWorkspace, public: false }}});

            expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith(expect.anything(), { quotaSubscriptionId: null });
        });
    });

    describe('database path', () => {
        /**
         * Builds the workspace the eager-loaded query returns.
         * @param {Object} explorer - Explorer to attach
         * @param {Object} [overrides] - Workspace attribute overrides
         * @returns {Object} Workspace-like object
         */
        const workspaceWith = (explorer, overrides = {}) => ({
            id: 1,
            rpcServer: 'http://localhost:8545',
            public: true,
            rpcHealthCheck: { isReachable: true },
            explorer: { shouldSync: true, ...explorer },
            safeCreatePartialBlock: mockSafeCreatePartialBlock,
            ...overrides
        });

        it('Should load the quota data with the existing workspace query, without extra queries', async () => {
            const findByPk = jest.spyOn(Workspace, 'findByPk')
                .mockResolvedValueOnce(workspaceWith(quotaExplorer({ reached: true, planSlug: 'demo' })));
            const findOne = jest.spyOn(Explorer, 'findOne');
            findOne.mockClear();

            const res = await blockSync({ opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1 }});

            expect(res).toEqual('Transaction quota reached');
            expect(findByPk).toHaveBeenCalledTimes(1);
            expect(findOne).not.toHaveBeenCalled();
            const explorerInclude = findByPk.mock.calls[findByPk.mock.calls.length - 1][1].include.find(i => i.as === 'explorer');
            expect(explorerInclude.attributes).toContain('shouldEnforceQuota');
            expect(explorerInclude.include.as).toEqual('stripeSubscription');
            expect(explorerInclude.include.attributes).toContain('transactionQuota');
            expect(explorerInclude.include.include.map(i => i.as)).toEqual(['stripePlan', 'stripeQuotaExtension']);
        });

        it('Should count the block at storage time for an explorer on the default plan', async () => {
            jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce(workspaceWith(quotaExplorer({ reached: false, planSlug: 'demo' })));

            const res = await blockSync({ opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1 }});

            expect(res).toEqual('Block synced');
            expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith(expect.anything(), { quotaSubscriptionId: 42 });
        });

        it('Should not count at storage time for a paying plan', async () => {
            jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce(workspaceWith(quotaExplorer({ reached: false, planSlug: 'explorer-500' })));

            await blockSync({ opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1 }});

            expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith(expect.anything(), { quotaSubscriptionId: null });
        });

        it('Should not count at storage time when no default plan slug is configured', async () => {
            getDefaultPlanSlug.mockReturnValue(undefined);
            jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce(workspaceWith(quotaExplorer({ reached: false, planSlug: undefined })));

            await blockSync({ opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1 }});

            expect(mockSafeCreatePartialBlock).toHaveBeenCalledWith(expect.anything(), { quotaSubscriptionId: null });
        });
    });

    const failingWorkspace = explorer => ({
        id: 1,
        rpcServer: 'http://localhost:8545',
        explorer: { hasReachedTransactionQuota, stripeSubscription: {}, shouldSync: true, ...explorer },
        safeCreatePartialBlock: jest.fn().mockResolvedValue({ transactions: [] })
    });

    it.each([
        ['Rate limited', { message: 'Rate limited' }],
        ['on an ethers timeout', { message: 'timeout', code: 'TIMEOUT' }]
    ])('Should re-enqueue after 5s without counting a failure: %s', async (_, error) => {
        jest.spyOn(Date, 'now').mockImplementation(() => 1609459200000);
        const incrementSyncFailures = jest.fn();
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce(failingWorkspace({ incrementSyncFailures }));
        ProviderConnector.mockImplementationOnce(() => ({
            fetchRawBlockWithTransactions: jest.fn().mockRejectedValueOnce(error)
        }));

        await blockSync({ opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1 }});

        expect(enqueue).toHaveBeenCalledWith('blockSync', expect.stringMatching(/^blockSync-1-1-1609459200000-[0-9a-f]{8}$/), expect.anything(), 1, null, 5000, true);
        expect(incrementSyncFailures).not.toHaveBeenCalled();
    });

    it('Should reset the failure count after a successful fetch', async () => {
        Explorer.update = jest.fn();
        jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce(failingWorkspace({ id: 9, syncFailedAttempts: 2 }));

        await blockSync({ opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1 }});

        expect(Explorer.update).toHaveBeenCalledWith({ syncFailedAttempts: 0 }, { where: expect.objectContaining({ id: 9 }) });
    });

    describe('slow or limiting RPC', () => {
        const fetchBlock = jest.fn();
        const run = data => blockSync({ timestamp: 0, opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 1, ...data } });
        const window = { id: 7, windowPass: 3 };
        const open = { status: 'pending', pass: 4, windowPass: 3, windowEnd: 10 };
        const unreachable = { isReachable: false, workspace: { rpcHealthCheckEnabled: true } };

        beforeEach(() => {
            fetchBlock.mockReset().mockRejectedValue({ message: 'Rate limited' });
            ProviderConnector.mockImplementationOnce(() => ({ fetchRawBlockWithTransactions: fetchBlock }));
            jest.spyOn(Workspace, 'findByPk').mockResolvedValueOnce(failingWorkspace({}));
            RpcHealthCheck.findOne.mockReset().mockResolvedValue(null);
            BlockBackfill.findOne.mockReset().mockResolvedValue(open);
        });
        afterEach(() => ProviderConnector.mockReset());

        it('Should not call the RPC for a backfill job while it is marked unreachable', async () => {
            RpcHealthCheck.findOne.mockResolvedValue(unreachable);

            expect(await run({ backfill: window })).toEqual('RPC is not reachable');
            expect(fetchBlock).not.toHaveBeenCalled();
            expect(enqueue).not.toHaveBeenCalled();
        });

        it.each([
            ['the window was dropped', { status: 'pending', pass: 5, windowPass: 3, windowEnd: null }],
            ['a newer window was queued', { status: 'pending', pass: 6, windowPass: 5, windowEnd: 10 }],
            ['the range is settled', { status: 'incomplete', pass: 5, windowPass: 3, windowEnd: null }],
            ['the row is gone', null]
        ])('Should not call the RPC for a backfill job once %s', async (_, row) => {
            BlockBackfill.findOne.mockResolvedValue(row);

            expect(await run({ backfill: window })).toEqual('Superseded by the backfill');
            expect(fetchBlock).not.toHaveBeenCalled();
            expect(enqueue).not.toHaveBeenCalled();
        });

        it.each([
            ['its window is open', open],
            ['the row has not recorded its window yet', { status: 'pending', pass: 3, windowPass: 1, windowEnd: null }]
        ])('Should keep retrying a backfill job while %s', async (_, row) => {
            BlockBackfill.findOne.mockResolvedValue(row);

            await run({ backfill: window });

            expect(enqueue).toHaveBeenCalledWith('blockSync', expect.anything(),
                expect.objectContaining({ backfill: window }), 1, null, 5000, true);
        });

        it.each([
            ['live', { source: 'cli-light' }],
            ['catch-up', { source: 'resume', rateLimited: true }]
        ])('Should keep retrying an old %s job, without reading the health check again', async (_, data) => {
            RpcHealthCheck.findOne.mockResolvedValue(unreachable);

            await run(data);

            expect(fetchBlock).toHaveBeenCalled();
            expect(enqueue).toHaveBeenCalled();
        });

        it('Should not call an RPC that another job is trying, and queue the block again', async () => {
            slotTaken();

            await run();

            expect(fetchBlock).not.toHaveBeenCalled();
            expect(enqueue).toHaveBeenCalledWith('blockSync', expect.anything(), expect.anything(), 1, null, 8000, true);
        });
    });
});
