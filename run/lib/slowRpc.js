/**
 * @fileoverview Keeps an RPC that stopped answering from holding every worker slot. Workers are shared by
 * all workspaces and a request that never returns holds its slot until it times out, so after a timeout a
 * workspace gets one request at a time until one succeeds.
 * @module lib/slowRpc
 */

const redis = require('./redis');
const { classifyRpcError } = require('./syncHelpers');

/** Seconds a workspace stays limited after its last timeout */
const SLOW_TTL = 10 * 60;
/** Seconds between two attempts while limited: longer than the longest RPC timeout */
const PROBE_TTL = 35;
/** How long a job held back waits before it is queued again */
const HELD_BACK_DELAY = 15000;

/**
 * Runs an RPC call, unless the workspace's RPC is slow and another call is already trying it.
 *
 * @param {number} workspaceId
 * @param {string} kind - Calls that are limited together ('block' or 'receipt')
 * @param {Function} call - Performs the RPC call
 * @returns {Promise<*>} Result of the call
 * @throws {Error} What the call threw; or, without calling, a 'Rate limited' error with `heldBack` set,
 * which sync jobs already treat as "queue it again, the RPC did not fail"
 */
async function callSlowAware(workspaceId, kind, call) {
    const slowKey = `slowRpc:${kind}:${workspaceId}`;
    const probeKey = `${slowKey}:probe`;

    const slow = await redis.get(slowKey);
    if (slow && !await redis.set(probeKey, 1, 'EX', PROBE_TTL, 'NX'))
        throw Object.assign(new Error('Rate limited'), { heldBack: true });

    try {
        const result = await call();
        if (slow)
            await redis.del(slowKey, probeKey);
        return result;
    } catch(error) {
        if (classifyRpcError(error) === 'timeout')
            await redis.set(slowKey, 1, 'EX', SLOW_TTL);
        throw error;
    }
}

module.exports = { callSlowAware, HELD_BACK_DELAY };
