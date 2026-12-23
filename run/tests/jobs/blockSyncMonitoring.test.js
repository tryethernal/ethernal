require('../mocks/lib/queue');
require('../mocks/lib/rpc');
require('../mocks/lib/utils');
require('../mocks/lib/logger');
require('../mocks/lib/opsgenie');
const { Explorer } = require('../mocks/models');

const { createIncident } = require('../../lib/opsgenie');
const logger = require('../../lib/logger');

const blockSyncMonitoring = require('../../jobs/blockSyncMonitoring');

beforeEach(() => jest.clearAllMocks());

describe('blockSyncMonitoring', () => {
    it('Should skip if rpc healthchecks are failing', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([{
            workspace: {
                rpcHealthCheck: {
                    isReachable: false
                }
            }
        }]);
        await blockSyncMonitoring();
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should skip if transaction quota is reached', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([{
            hasReachedTransactionQuota: jest.fn().mockResolvedValue(true),
            workspace: {}
        }]);
        await blockSyncMonitoring();
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should skip if there is no block', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([{
            hasReachedTransactionQuota: jest.fn().mockResolvedValue(false),
            workspace: {
                getBlocks: jest.fn().mockResolvedValue([])
            }
        }]);
        await blockSyncMonitoring();
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should skip if rpc is not reachable', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([{
            hasReachedTransactionQuota: jest.fn().mockResolvedValue(false),
            workspace: {
                getBlocks: jest.fn().mockResolvedValue([{ number: 1 }]),
                getProvider: () => ({ fetchLatestBlock: jest.fn().mockRejectedValue(new Error('Network error')) })
            }
        }]);
        await blockSyncMonitoring();
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should log a message if block sync is OK', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([{
            id: 1,
            name: 'Explorer',
            hasReachedTransactionQuota: jest.fn().mockResolvedValue(false),
            workspace: {
                getBlocks: jest.fn().mockResolvedValue([{ number: 1 }]),
                getProvider: () => ({ fetchLatestBlock: jest.fn().mockResolvedValue({ number: 2 }) })
            }
        }]);
        await blockSyncMonitoring();
        expect(logger.info).toHaveBeenCalledWith('Block sync is OK', { id: 1, name: 'Explorer', diff: 1 });
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should create an incident if block sync is too much behind', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([{
            id: 1,
            name: 'Explorer',
            hasReachedTransactionQuota: jest.fn().mockResolvedValue(false),
            workspace: {
                getBlocks: jest.fn().mockResolvedValue([{ number: 1 }]),
                getProvider: () => ({ fetchLatestBlock: jest.fn().mockResolvedValue({ number: 100 }) })
            }
        }]);
        await blockSyncMonitoring();
        expect(createIncident).toHaveBeenCalledWith(
            'Block sync is behind',
            'Explorer: Explorer (#1) - Diff: 99 - Remote: 100 - Local: 1',
            'P1',
            { alias: 'block-sync-behind-1' }
        );
    });

    it('Should create a recovery mode incident when explorer is recovering', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([{
            id: 1,
            name: 'Explorer',
            hasReachedTransactionQuota: jest.fn().mockResolvedValue(false),
            workspace: {
                getBlocks: jest.fn().mockResolvedValue([{ number: 1 }]),
                getProvider: () => ({ fetchLatestBlock: jest.fn().mockResolvedValue({ number: 2 }) }),
                integrityCheck: { status: 'recovering' }
            }
        }]);
        await blockSyncMonitoring();
        expect(createIncident).toHaveBeenCalledWith(
            'Explorer in recovery mode',
            'Explorer: Explorer (#1) - Real-time sync (cli-light) has stopped, integrity check is backfilling',
            'P2',
            { alias: 'recovery-mode-1' }
        );
    });

    it('Should not create recovery incident when integrityCheck is null', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([{
            id: 1,
            name: 'Explorer',
            hasReachedTransactionQuota: jest.fn().mockResolvedValue(false),
            workspace: {
                getBlocks: jest.fn().mockResolvedValue([{ number: 1 }]),
                getProvider: () => ({ fetchLatestBlock: jest.fn().mockResolvedValue({ number: 2 }) }),
                integrityCheck: null
            }
        }]);
        await blockSyncMonitoring();
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should keep checking the next explorers when one has an RPC the SSRF guard refuses', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([
            {
                id: 1,
                name: 'Legacy localhost explorer',
                hasReachedTransactionQuota: jest.fn().mockResolvedValue(false),
                workspace: {
                    getBlocks: jest.fn().mockResolvedValue([{ number: 1 }]),
                    getProvider: () => { throw new Error('RPC_URL_BLOCKED: http://localhost:8545 is not a public address'); }
                }
            },
            {
                id: 2,
                name: 'Healthy explorer',
                hasReachedTransactionQuota: jest.fn().mockResolvedValue(false),
                workspace: {
                    getBlocks: jest.fn().mockResolvedValue([{ number: 1 }]),
                    getProvider: () => ({ fetchLatestBlock: jest.fn().mockResolvedValue({ number: 100 }) })
                }
            }
        ]);

        await expect(blockSyncMonitoring()).resolves.toBeUndefined();

        expect(logger.info).toHaveBeenCalledWith(`Couldn't reach network for blockSyncMonitoring`, { id: 1, name: 'Legacy localhost explorer' });
        expect(createIncident).toHaveBeenCalledWith(
            'Block sync is behind',
            'Explorer: Healthy explorer (#2) - Diff: 99 - Remote: 100 - Local: 1',
            'P1',
            { alias: 'block-sync-behind-2' }
        );
    });
});

describe('blockSyncMonitoring - self-hosted', () => {
    afterEach(() => delete process.env.SELF_HOSTED);

    it('Should do nothing on a self-hosted instance', async () => {
        process.env.SELF_HOSTED = 'true';
        const findAll = jest.spyOn(Explorer, 'findAll');

        await blockSyncMonitoring();

        expect(findAll).not.toHaveBeenCalled();
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Hosted: should look for explorers that are behind', async () => {
        const findAll = jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([]);

        await blockSyncMonitoring();

        expect(findAll).toHaveBeenCalled();
    });
});
