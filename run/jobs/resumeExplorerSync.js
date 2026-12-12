/**
 * @fileoverview Catch-up job for an explorer whose syncing was resumed.
 * An explorer that stopped syncing (unpaid trial ended, or paid plan cancelled) stays online with the blocks
 * it already has. When a plan is chosen again, this job syncs the blocks missed in between, once:
 * from the block after the last one stored before it stopped up to the chain's current block, going back at most
 * `RESUME_CATCHUP_MAX_BLOCKS` blocks (default 50000) from the current block. The blocks are queued with the
 * `resume` source, which blockSync does not count against the plan's monthly transaction allowance.
 * When the range is capped, the workspace's integrity check start block moves up to the first block caught up, so the
 * integrity check does not queue the skipped blocks again as ordinary (counted) gaps. While the catch-up runs, the
 * integrity check leaves the catch-up range alone (see lib/resumeCatchup), for the same reason.
 * @module jobs/resumeExplorerSync
 */

const { Op } = require('sequelize');
const { Explorer, Workspace, User } = require('../models');
const { enqueue } = require('../lib/queue');
const { markCatchupInFlight } = require('../lib/resumeCatchup');
const { withTimeout } = require('../lib/utils');
const { getResumeCatchupMaxBlocks } = require('../lib/env');
const logger = require('../lib/logger');
const Analytics = require('../lib/analytics');

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * @param {Object} job - BullMQ job
 * @param {number} job.data.explorerId - Explorer that resumed syncing
 * @param {string} job.data.stoppedAt - ISO date at which it stopped syncing
 * @param {string} [job.data.stoppedReason] - `trial_ended` or `plan_ended`
 * @param {string} [job.data.planSlug] - Slug of the plan that resumed it
 * @returns {Promise<string>} What was queued
 * @throws {Error} If a parameter is missing, the explorer cannot be found, or the chain's RPC cannot be reached
 */
module.exports = async job => {
    const { explorerId, stoppedAt, planSlug } = job.data;

    if (!explorerId || !stoppedAt)
        throw new Error('Missing parameter.');

    const explorer = await Explorer.findByPk(explorerId, {
        include: [
            { model: Workspace, as: 'workspace' },
            { model: User, as: 'admin', attributes: ['id', 'firebaseUserId'] }
        ]
    });

    if (!explorer || !explorer.workspace || !explorer.admin)
        throw new Error(`Cannot find explorer ${explorerId} to resume syncing.`);

    const workspace = explorer.workspace;

    // The last block stored before syncing stopped. Blocks stored since (live sync resumes as soon as the plan is
    // chosen, and earlier attempts of this job) are not looked at, so the missed range is the same on every retry.
    const [lastStoredBlock] = await workspace.getBlocks({
        where: { createdAt: { [Op.lte]: new Date(stoppedAt) } },
        attributes: ['number'],
        order: [['number', 'DESC']],
        limit: 1
    });

    let from = null;
    let to = null;
    if (lastStoredBlock) {
        // An unreachable RPC throws here, so the job is retried instead of silently skipping the catch-up
        const latestBlock = await withTimeout(workspace.getProvider().fetchLatestBlock());
        from = lastStoredBlock.number + 1;
        to = latestBlock.number;

        // A long outage could leave millions of blocks to fetch, none counted against the plan's allowance:
        // only the most recent ones are caught up
        const maxBlocks = getResumeCatchupMaxBlocks();
        if (to - from + 1 > maxBlocks) {
            const cappedFrom = to - maxBlocks + 1;
            logger.info({
                message: 'Catch-up after resumed sync capped',
                explorerId: explorer.id,
                workspaceId: workspace.id,
                missedBlocks: to - from + 1,
                maxBlocks,
                from,
                cappedFrom,
                to
            });
            from = cappedFrom;

            // The integrity check treats every block missing since its start block as a gap to repair (with an
            // ordinary source, so it would bypass the cap and count against the allowance): the skipped
            // range must not be seen as one
            const integrityCheckStart = workspace.integrityCheckStartBlockNumber;
            if (integrityCheckStart !== null && integrityCheckStart !== undefined && integrityCheckStart < cappedFrom)
                await workspace.update({ integrityCheckStartBlockNumber: cappedFrom });
        }
    }

    const missedBlocks = from !== null && from <= to ? to - from + 1 : 0;

    if (missedBlocks > 0) {
        // Set before queueing: the integrity check must not see the not-yet-stored range as gaps to repair
        await markCatchupInFlight(workspace.id, from, to);
        await enqueue('batchBlockSync', `batchBlockSync-${workspace.id}-${from}-${to}`, {
            userId: explorer.admin.firebaseUserId,
            workspace: workspace.name,
            workspaceId: workspace.id,
            from,
            to,
            source: 'resume'
        });
    }

    const analytics = new Analytics();
    analytics.track(explorer.userId, 'explorer:sync_resumed', {
        explorer_id: explorer.id,
        plan_slug: planSlug,
        days_unsynced: Math.floor((Date.now() - new Date(stoppedAt).getTime()) / DAY_MS),
        missed_blocks: missedBlocks
    });
    analytics.shutdown();

    return missedBlocks > 0 ? `Catching up ${missedBlocks} blocks (${from}-${to}).` : 'No missed blocks.';
};
