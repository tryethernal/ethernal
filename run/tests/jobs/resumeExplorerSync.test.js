/**
 * @fileoverview Tests for the catch-up after a resumed sync: the blocks missed while the explorer was not
 * syncing are queued once, from the block after the last one stored up to the chain's current block.
 */

require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/utils');
require('../mocks/lib/analytics');
require('../mocks/lib/logger');

const logger = require('../../lib/logger');
const { Op } = require('sequelize');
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

/**
 * @param {Object} [data] - Fields replacing the defaults
 * @returns {Object} The BullMQ job for explorer 5
 */
const job = (data = {}) => ({ data: { explorerId: 5, stoppedAt: STOPPED_AT, stoppedReason: 'trial_ended', planSlug: 'explorer-150', ...data } });
/** @returns {Object} The last Analytics instance the job created */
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

    describe('bounded catch-up', () => {
        afterEach(() => {
            delete process.env.RESUME_CATCHUP_MAX_BLOCKS;
        });

        it('Should queue the whole gap when it is exactly the default cap of 50000 blocks', async () => {
            Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: 100, latestBlock: 50100 }));

            await resumeExplorerSync(job());

            expect(enqueue).toHaveBeenCalledWith('batchBlockSync', 'batchBlockSync-8-101-50100', expect.objectContaining({ from: 101, to: 50100 }));
            expect(logger.info).not.toHaveBeenCalled();
        });

        it('Should queue only the last 50000 blocks, and log it, when the gap is larger than the default cap', async () => {
            Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: 100, latestBlock: 1000000 }));

            const res = await resumeExplorerSync(job());

            expect(enqueue).toHaveBeenCalledTimes(1);
            expect(enqueue).toHaveBeenCalledWith('batchBlockSync', 'batchBlockSync-8-950001-1000000', expect.objectContaining({ from: 950001, to: 1000000, source: 'resume' }));
            expect(res).toEqual('Catching up 50000 blocks (950001-1000000).');
            expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({
                message: expect.stringContaining('capped'),
                explorerId: 5,
                workspaceId: 8
            }));
        });

        it('Should report the capped number of blocks in the sync_resumed event', async () => {
            Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: 100, latestBlock: 1000000 }));

            await resumeExplorerSync(job());

            expect(lastAnalytics().track).toHaveBeenCalledWith(11, 'explorer:sync_resumed', expect.objectContaining({ missed_blocks: 50000 }));
        });

        it('Should take the cap from RESUME_CATCHUP_MAX_BLOCKS', async () => {
            process.env.RESUME_CATCHUP_MAX_BLOCKS = '1000';
            Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: 100, latestBlock: 5000 }));

            await resumeExplorerSync(job());

            expect(enqueue).toHaveBeenCalledWith('batchBlockSync', 'batchBlockSync-8-4001-5000', expect.objectContaining({ from: 4001, to: 5000 }));
        });

        it('Should not cap a gap smaller than RESUME_CATCHUP_MAX_BLOCKS', async () => {
            process.env.RESUME_CATCHUP_MAX_BLOCKS = '1000';
            Explorer.findByPk.mockResolvedValueOnce(explorerWith({ lastStoredBlock: 100, latestBlock: 600 }));

            await resumeExplorerSync(job());

            expect(enqueue).toHaveBeenCalledWith('batchBlockSync', 'batchBlockSync-8-101-600', expect.objectContaining({ from: 101, to: 600 }));
            expect(logger.info).not.toHaveBeenCalled();
        });
    });

    it('Should start from the last block stored before syncing stopped, not from blocks stored since', async () => {
        const explorer = explorerWith({ lastStoredBlock: 100, latestBlock: 250 });
        Explorer.findByPk.mockResolvedValueOnce(explorer);

        await resumeExplorerSync(job());

        const { where } = explorer.workspace.getBlocks.mock.calls[0][0];
        expect(where.createdAt[Op.lte]).toEqual(new Date(STOPPED_AT));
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
