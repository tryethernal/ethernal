/**
 * @fileoverview Tests for the catch-up after a resumed sync: the blocks missed while the explorer was not
 * syncing are queued once, from the block after the last one stored up to the chain's current block.
 */

require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/utils');
require('../mocks/lib/analytics');

const { Explorer } = require('../mocks/models');
const { enqueue } = require('../../lib/queue');
const Analytics = require('../../lib/analytics');
const resumeExplorerSync = require('../../jobs/resumeExplorerSync');

const STOPPED_AT = '2026-12-01T10:00:00.000Z';

/**
 * Builds the explorer the job loads.
 * @param {Object} options
 * @param {number|null} options.lastStoredBlock - Number of the last stored block, null for no block
 * @param {number|Error} options.latestBlock - Number of the chain's current block, or an error for an unreachable RPC
 * @returns {Object} Explorer
 */
const explorerWith = ({ lastStoredBlock, latestBlock }) => ({
    id: 5,
    userId: 11,
    admin: { firebaseUserId: 'fb-user' },
    workspace: {
        id: 8,
        name: 'kestrel',
        getBlocks: jest.fn().mockResolvedValue(lastStoredBlock === null ? [] : [{ number: lastStoredBlock }]),
        getProvider: jest.fn(() => ({
            fetchLatestBlock: latestBlock instanceof Error ? jest.fn().mockRejectedValue(latestBlock) : jest.fn().mockResolvedValue({ number: latestBlock })
        }))
    }
});

const job = (data = {}) => ({ data: { explorerId: 5, stoppedAt: STOPPED_AT, stoppedReason: 'trial_ended', planSlug: 'explorer-150', ...data } });
const lastAnalytics = () => Analytics.mock.results[Analytics.mock.results.length - 1].value;

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date('2026-12-11T10:00:00.000Z'));
});

afterEach(() => jest.useRealTimers());

describe('resumeExplorerSync', () => {
    it('Should queue every block missed between the last stored block and the current block, once', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: 100, latestBlock: 250 }));

        await resumeExplorerSync(job());

        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith('batchBlockSync', 'batchBlockSync-8-101-250', {
            userId: 'fb-user',
            workspace: 'kestrel',
            workspaceId: 8,
            from: 101,
            to: 250,
            source: 'resume'
        });
    });

    it('Should queue nothing when no block was missed', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: 250, latestBlock: 250 }));

        await resumeExplorerSync(job());

        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should queue nothing when the explorer never stored a block', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: null, latestBlock: 250 }));

        await resumeExplorerSync(job());

        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should send the sync_resumed event with the days unsynced and the missed blocks', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: 100, latestBlock: 250 }));

        await resumeExplorerSync(job());

        expect(lastAnalytics().track).toHaveBeenCalledWith(11, 'explorer:sync_resumed', {
            explorer_id: 5,
            plan_slug: 'explorer-150',
            days_unsynced: 10,
            missed_blocks: 150
        });
    });

    it('Should fail, so that it is retried, when the chain RPC cannot be reached', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: 100, latestBlock: new Error('RPC down') }));

        await expect(resumeExplorerSync(job())).rejects.toThrow('RPC down');
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should throw when the explorer cannot be found', async () => {
        Explorer.findByPk.mockResolvedValueOnce(null);

        await expect(resumeExplorerSync(job())).rejects.toThrow('Cannot find explorer 5');
    });

    it('Should throw on missing parameters', async () => {
        await expect(resumeExplorerSync({ data: { explorerId: 5 } })).rejects.toThrow('Missing parameter.');
    });
});
