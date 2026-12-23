/**
 * @fileoverview Shared helper functions for sync jobs.
 * @module lib/syncHelpers
 */

const logger = require('./logger');
const { Op } = require('sequelize');

// Re-export the threshold constant for use in API responses
const SYNC_FAILURE_THRESHOLD = 3;

/** JSON-RPC error codes providers use to say "slow down" */
const RATE_LIMIT_CODES = [-32005, -32016, -32029, -32097, 429];
const RATE_LIMIT_MESSAGE = /rate.?limit|too many requests|request (rate |count )?limit|compute units|capacity limit|throttl/i;

/**
 * Tells an RPC that is slow or limiting us from one that is broken.
 * ethers reports an HTTP 429 as "failed response" (its retries are exhausted), and a
 * JSON-RPC error as "processing response error" with the node's error attached.
 *
 * @param {Error} error - Error thrown by an RPC call
 * @returns {'rateLimited'|'timeout'|'failure'} What happened
 */
function classifyRpcError(error) {
    const message = error.message || '';
    const rpcError = error.error || {};

    if (message === 'Rate limited' || message.startsWith('failed response') || error.status === 429
        || RATE_LIMIT_CODES.includes(rpcError.code) || RATE_LIMIT_MESSAGE.test(rpcError.message || ''))
        return 'rateLimited';

    if (error.code === 'TIMEOUT' || message.startsWith('Timed out after'))
        return 'timeout';

    return 'failure';
}

/** A sync job waiting on a slow or limiting RPC is given up on after this long */
const MAX_RETRY_AGE = 60 * 60 * 1000;

/**
 * Decides whether a sync job that could not get its answer may be queued again. Without this a
 * slow or rate limiting RPC keeps jobs alive forever.
 *
 * @param {Object} job - The BullMQ job about to be queued again
 * @param {number} workspaceId
 * @returns {Promise<{giveUp: string}|{carry: Object}>} Why to stop, or the fields the new job data must carry
 */
async function planRetry(job, workspaceId) {
    // Required here: rpc.js loads this module, and the models load rpc.js
    const { BlockBackfill, RpcHealthCheck, Workspace } = require('../models');
    const { backfill } = job.data;
    const firstQueuedAt = job.data.firstQueuedAt || job.timestamp || Date.now();

    if (Date.now() - firstQueuedAt >= MAX_RETRY_AGE)
        return { giveUp: 'Gave up retrying' };

    // Read live: the health check snapshot of a cached job dates from when it was queued
    const health = await RpcHealthCheck.findOne({
        where: { workspaceId },
        attributes: ['isReachable'],
        include: { model: Workspace, as: 'workspace', attributes: ['rpcHealthCheckEnabled'] }
    });
    if (health && !health.isReachable && health.workspace && health.workspace.rpcHealthCheckEnabled)
        return { giveUp: 'RPC is not reachable' };

    if (backfill) {
        const row = await BlockBackfill.findOne({
            where: { id: backfill.id, workspaceId },
            attributes: ['status', 'pass', 'windowPass', 'windowEnd'],
            raw: true
        });
        // Jobs are queued just before the row records their window: same pass means not recorded yet
        const current = row && row.status === 'pending'
            && (row.pass === backfill.windowPass || (row.windowPass === backfill.windowPass && row.windowEnd !== null));
        if (!current)
            return { giveUp: 'Superseded by the backfill' };
    }

    return { carry: { firstQueuedAt, ...(backfill && { backfill }) } };
}

/**
 * Resets the consecutive failure count after a successful fetch. Updates the row
 * directly, so no model hook runs.
 *
 * @param {Object} [explorer] - Explorer loaded with its syncFailedAttempts
 * @returns {Promise<void>}
 */
async function resetRpcFailures(explorer) {
    if (!explorer || !(explorer.syncFailedAttempts > 0))
        return;

    // Required here: rpc.js loads this module, and the models load rpc.js
    const { Explorer } = require('../models');
    await Explorer.update({ syncFailedAttempts: 0 }, { where: { id: explorer.id, syncFailedAttempts: { [Op.gt]: 0 } } });
}

/**
 * Report an RPC failure to the explorer and handle auto-disable logic.
 * Excludes rate-limited and timeout errors from failure counting since
 * they are expected/transient conditions, not actual RPC failures.
 *
 * @param {Error} error - The error that occurred
 * @param {Object} explorer - The explorer model instance
 * @param {string} jobName - Name of the job reporting the failure (e.g., 'blockSync', 'receiptSync')
 * @param {number} workspaceId - ID of the workspace
 * @returns {Promise<{shouldStop: boolean, message: string|null}>} - Whether the job should stop and optional message
 */
async function reportRpcFailure(error, explorer, jobName, workspaceId) {
    // Don't count rate limiting, timeouts, or transient network errors as failures
    if (classifyRpcError(error) !== 'failure' || error.code === 'TRANSIENT_RPC_ERROR') {
        return { shouldStop: false, message: null };
    }

    // Only report if explorer exists and sync is enabled
    if (!explorer || !explorer.shouldSync) {
        return { shouldStop: false, message: null };
    }

    try {
        const result = await explorer.incrementSyncFailures('rpc_error');
        if (result.disabled) {
            logger.info({
                message: `Explorer auto-disabled due to RPC failures in ${jobName}`,
                explorerId: explorer.id,
                workspaceId: workspaceId,
                attempts: result.attempts
            });
            return {
                shouldStop: true,
                message: 'Sync disabled due to repeated RPC failures'
            };
        }
    } catch (reportError) {
        logger.warn({
            message: 'Failed to report sync failure',
            error: reportError.message,
            workspaceId: workspaceId
        });
    }

    return { shouldStop: false, message: null };
}

module.exports = {
    classifyRpcError,
    planRetry,
    reportRpcFailure,
    resetRpcFailures,
    SYNC_FAILURE_THRESHOLD
};
