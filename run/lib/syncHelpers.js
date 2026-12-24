/**
 * @fileoverview Shared helper functions for sync jobs.
 * @module lib/syncHelpers
 */

const logger = require('./logger');
const redis = require('./redis');
const { Op } = require('sequelize');

// Re-export the threshold constant for use in API responses
const SYNC_FAILURE_THRESHOLD = 3;

/** Seconds during which further failures of an explorer are part of the one already counted */
const FAILURE_WINDOW = 60;

/** HTTP statuses of a gateway that can't get an answer from the node behind it: overloaded, not broken */
const GATEWAY_STATUSES = [502, 503, 504, 520, 521, 522, 523, 524];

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

    // TRANSIENT_RPC_ERROR is what a dropped, or silent, WebSocket connection fails its calls with
    if (error.code === 'TIMEOUT' || error.code === 'TRANSIENT_RPC_ERROR' || message.startsWith('Timed out after')
        || GATEWAY_STATUSES.includes(error.status))
        return 'timeout';

    return 'failure';
}

/**
 * Tells an RPC that is limiting or unreachable from a call that will fail every time, like a revert.
 * ethers v5 reports any failed eth_call as a revert, with what really happened in `error.error`.
 *
 * @param {Error} error - Error thrown by an RPC call
 * @returns {boolean} True if the same call can succeed later
 */
function isTemporaryRpcError(error) {
    const cause = error.code === 'CALL_EXCEPTION' ? error.error : error;
    if (!cause || /revert/i.test((cause.error && cause.error.message) || ''))
        return false;

    return classifyRpcError(cause) !== 'failure' || cause.code === 'NETWORK_ERROR' || cause.reason === 'missing response'
        || (cause.message || '').startsWith('missing response');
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
 * Counts at most one failure per explorer per minute: what matters is how long the RPC
 * has been failing, not how many requests were in flight when it did.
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
        if (!await redis.set(`rpcFailure:${explorer.id}`, 1, 'EX', FAILURE_WINDOW, 'NX'))
            return { shouldStop: false, message: null };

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
    isTemporaryRpcError,
    reportRpcFailure,
    resetRpcFailures,
    SYNC_FAILURE_THRESHOLD
};
