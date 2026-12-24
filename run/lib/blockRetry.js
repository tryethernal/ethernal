/**
 * @fileoverview Keeps at most one pending retry per workspace and missing block. Gap repair and
 * catch-ups ask again for blocks that are still being retried: without this every copy would go on
 * retrying next to the others, until they fill the workers all workspaces share.
 * @module lib/blockRetry
 */

const { randomBytes } = require('crypto');
const redis = require('./redis');
const { enqueue } = require('./queue');
const queues = require('../queues');

/** Seconds a retry stays on record; refreshed by each new retry of the block */
const RECORD_TTL = 60 * 60;
/** A job in any other state is not going to run again */
const PENDING_STATES = ['waiting', 'prioritized', 'delayed', 'active', 'waiting-children'];

/**
 * Tells whether the recorded retry makes another one for the same block unnecessary. A retry queued
 * for a backfill may be given up (see lib/backfill), so it only stands in for other backfill jobs.
 *
 * @param {Object|null} retry - Recorded retry: {id, backfill}
 * @param {string} jobId - Job asking to be retried
 * @param {boolean} isBackfill - Whether that job was queued by a backfill
 * @returns {Promise<boolean>}
 */
async function covers(retry, jobId, isBackfill) {
    if (!retry || retry.id === jobId || (retry.backfill && !isBackfill))
        return false;

    return PENDING_STATES.includes(await queues.blockSync.getJobState(retry.id));
}

/**
 * Queues the retry of a block job, unless another retry of that block is already pending.
 *
 * @param {Object} job - The block job that could not get its block
 * @param {Object} data - Payload of the retry
 * @param {number} priority
 * @param {number} delay - How long to wait before the retry, in milliseconds
 * @returns {Promise<Object|string|null>} The queued job, null if the queue cap refused it, or why nothing was queued
 */
async function enqueueBlockRetry(job, data, priority, delay) {
    const key = `blockRetry:${data.workspaceId}:${data.blockNumber}`;
    const isBackfill = !!data.backfill;
    const alreadyPending = 'Retry already pending';

    const previous = JSON.parse(await redis.get(key) || null);
    if (await covers(previous, job.id, isBackfill))
        return alreadyPending;

    // Copies can fail in the same millisecond: sharing an ID, one would remove the other's retry as well as its own
    const id = `blockSync-${data.workspaceId}-${data.blockNumber}-${Date.now()}-${randomBytes(4).toString('hex')}`;
    const added = await enqueue('blockSync', id, data, priority, null, delay, true);
    if (added === null)
        return added;

    // Recorded once it is in the queue, so that whoever reads the record finds the job
    const record = JSON.stringify({ id, backfill: isBackfill });
    if (previous) {
        await redis.set(key, record, 'EX', RECORD_TTL);
        if (previous.backfill && !isBackfill && previous.id !== job.id)
            await queues.blockSync.remove(previous.id);
    }
    else if (!await redis.set(key, record, 'EX', RECORD_TTL, 'NX')) {
        // Another copy of the block was recorded in the meantime
        const winner = JSON.parse(await redis.get(key) || null);
        if (winner && winner.id !== id && await covers(winner, job.id, isBackfill)) {
            await queues.blockSync.remove(id);
            return alreadyPending;
        }
        await redis.set(key, record, 'EX', RECORD_TTL);
        if (winner && winner.backfill && !isBackfill)
            await queues.blockSync.remove(winner.id);
    }

    return added;
}

module.exports = { enqueueBlockRetry };
