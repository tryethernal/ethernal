/**
 * @fileoverview Batch block sync job.
 * Enqueues blockSync jobs for a range of blocks in manageable chunks.
 * Pre-filters already-synced blocks and validates workspace once per chunk
 * to reduce DB load compared to per-job validation in blockSync.
 * Jobs carrying a `backfillId` are passes of a requested range, see lib/backfill.
 * @module jobs/batchBlockSync
 */

const { enqueue, bulkEnqueue } = require('../lib/queue');
const { Block } = require('../models');
const { loadWorkspace, getSkipReason, buildCachedWorkspace, runBackfillPass } = require('../lib/backfill');
const { Op } = require('sequelize');
const logger = require('../lib/logger');

const CHUNK_SIZE = 5000;
const RECHUNK_DELAY = 15000;

module.exports = async job => {
    const data = job.data;

    // A range requested through the API, followed until its blocks are stored
    if (data.backfillId)
        return runBackfillPass(data);

    if (!data.userId || !data.workspace || data.from === null || data.from === undefined || data.to === null || data.to === undefined)
        throw new Error('Missing parameter.');

    if (!data.workspaceId)
        throw new Error('Missing workspaceId.');

    const from = parseInt(data.from);
    const to = parseInt(data.to);

    if (from > to)
        return 'Invalid range.';

    const end = Math.min(from + CHUNK_SIZE - 1, to);

    const workspaceId = data.workspaceId;
    const workspace = await loadWorkspace(workspaceId);

    if (!workspace)
        return 'Invalid workspace.';

    const skipReason = getSkipReason(workspace);
    if (skipReason)
        return skipReason;

    // Pre-filter: find blocks that already exist in this range
    const existingBlocks = await Block.findAll({
        where: {
            workspaceId,
            number: { [Op.between]: [from, end] }
        },
        attributes: ['number'],
        raw: true
    });

    const existingSet = new Set(existingBlocks.map(b => Number(b.number)));

    const cachedWorkspace = await buildCachedWorkspace(workspace);

    const jobs = [];
    for (let i = from; i <= end; i++) {
        if (existingSet.has(i)) continue;
        jobs.push({
            name: `blockSync-batch-${data.userId}-${data.workspace}-${i}`,
            data: {
                userId: data.userId,
                workspace: data.workspace,
                workspaceId,
                blockNumber: i,
                source: data.source || 'batchSync',
                rateLimited: true,
                cachedWorkspace
            }
        });
    }

    const result = jobs.length > 0 ? await bulkEnqueue('blockSync', jobs) : null;

    // bulkEnqueue reports { attempted, accepted, dropped }. Fall back to assuming
    // everything landed if it returns anything else, so a stale or mocked
    // implementation degrades to the previous logging rather than throwing.
    const reportsCounts = !!result && Number.isFinite(result.accepted) && Number.isFinite(result.dropped);
    const accepted = reportsCounts ? result.accepted : jobs.length;
    const dropped = reportsCounts ? result.dropped : 0;

    logger.info(`batchBlockSync: enqueued ${accepted}/${jobs.length} blocks (${existingBlocks.length} already synced, ${dropped} dropped by queue cap) for workspace ${workspaceId}, range ${from}-${end}`);

    // Warn when queue cap discards jobs (silent discard hides production incidents)
    if (dropped > 0) {
        logger.warn('batchBlockSync: jobs dropped by queue cap', {
            workspaceId,
            attempted: jobs.length,
            accepted,
            dropped,
            from,
            to: end,
            location: 'jobs.batchBlockSync'
        });
    }

    // Self-re-enqueue for remaining blocks with delay for backpressure
    const nextStart = end + 1;
    if (nextStart <= to) {
        await enqueue('batchBlockSync', `batchBlockSync-${data.userId}-${data.workspace}-${nextStart}-${to}`, {
            userId: data.userId,
            workspace: data.workspace,
            workspaceId,
            from: nextStart,
            to,
            source: data.source || 'batchSync'
        }, null, null, RECHUNK_DELAY);
    }
};
