/**
 * @fileoverview Keeps a struggling RPC from being flooded, and from holding every worker slot. Workers are
 * shared by all workspaces and a request that never returns holds its slot until it times out. After a
 * timeout or a gateway error a workspace gets one request at a time, then more as requests succeed.
 * @module lib/slowRpc
 */

const { randomUUID } = require('crypto');
const redis = require('./redis');
const { classifyRpcError } = require('./syncHelpers');

/** Seconds a workspace stays limited after its last failure */
const SLOW_TTL = 10 * 60;
/** Seconds a request holds its slot at most, so that a killed worker frees it: longer than any RPC timeout */
const LEASE_TTL = 35;
/** Bounds of the wait before a held back job is queued again, in milliseconds */
const MIN_HELD_BACK_DELAY = 1000;
const MAX_HELD_BACK_DELAY = 15000;
/** The limit is the score of this member: ZADD XX changes it without creating it or touching its expiry */
const LIMIT = 'limit';
/** Score of this member, in the same set: how many times the limit was lowered */
const EPOCH = 'epoch';

/**
 * Random, so that held back jobs don't all come back at once and leave slots unused in between.
 *
 * @returns {number} How long a held back job waits, in milliseconds
 */
const heldBackDelay = () => MIN_HELD_BACK_DELAY
    + Math.round(Math.random() * (MAX_HELD_BACK_DELAY - MIN_HELD_BACK_DELAY));

/**
 * Takes one of the slots of a limited workspace. The lease is added and counted in one transaction, so
 * concurrent requests can't go over the limit.
 *
 * @param {string} leasesKey - Sorted set of the requests in flight, by start time
 * @param {number} limit - Requests allowed in flight
 * @returns {Promise<string>} Lease to release once the request is over
 * @throws {Error} A 'Rate limited' error with `heldBack` set if every slot is taken, or the Redis error
 */
async function takeSlot(leasesKey, limit) {
    const lease = randomUUID();
    const now = Date.now();
    const replies = await redis.multi()
        .zremrangebyscore(leasesKey, '-inf', now - LEASE_TTL * 1000)
        .zadd(leasesKey, now, lease)
        .zcard(leasesKey)
        .expire(leasesKey, LEASE_TTL)
        .exec();

    // A transaction reports the errors of its commands instead of rejecting
    const failed = replies.find(([error]) => error);
    if (failed)
        throw failed[0];

    if (replies[2][1] > Math.floor(limit)) {
        await redis.zrem(leasesKey, lease);
        throw Object.assign(new Error('Rate limited'), { heldBack: true });
    }
    return lease;
}

/**
 * Limits a workspace to one request at a time, or halves its limit if it already has one. The requests of
 * one burst fail together, so they lower it once: only the first failure among the requests sent since the
 * limit was last lowered does.
 *
 * @param {string} key - Prefix of the keys of the workspace and kind of calls
 * @param {number} epoch - How many times the limit had been lowered when the failed request was sent
 * @returns {Promise<void>}
 */
async function slowDown(key, epoch) {
    const limitKey = `${key}:limit`;
    const added = await redis.zadd(limitKey, 'NX', 1, LIMIT);
    await redis.expire(limitKey, SLOW_TTL);

    if (!await redis.set(`${key}:lowered:${epoch}`, 1, 'EX', SLOW_TTL, 'NX'))
        return;

    await redis.zadd(limitKey, 'INCR', 1, EPOCH);
    if (!added) {
        const limit = Number(await redis.zscore(limitKey, LIMIT));
        await redis.zadd(limitKey, 'XX', Math.max(1, limit / 2), LIMIT);
    }
}

/**
 * Runs an RPC call, unless the workspace's RPC is struggling and enough calls are already trying it.
 * A healthy RPC costs one Redis read.
 *
 * @param {number} workspaceId
 * @param {string} kind - Calls that are limited together ('block' or 'receipt')
 * @param {Function} call - Performs the RPC call
 * @returns {Promise<*>} Result of the call
 * @throws {Error} What the call threw; or, without calling, a 'Rate limited' error with `heldBack` set,
 * which sync jobs already treat as "queue it again, the RPC did not fail"
 */
async function callSlowAware(workspaceId, kind, call) {
    const key = `slowRpc:${kind}:${workspaceId}`;
    const leasesKey = `${key}:leases`;

    const [limit, epoch] = (await redis.zmscore(`${key}:limit`, LIMIT, EPOCH) || []).map(Number);
    const lease = limit ? await takeSlot(leasesKey, limit) : null;

    try {
        const result = await call();
        if (limit)
            await redis.zadd(`${key}:limit`, 'XX', 'INCR', 1 / limit, LIMIT);
        return result;
    } catch(error) {
        if (classifyRpcError(error) === 'timeout')
            await slowDown(key, epoch || 0);
        throw error;
    } finally {
        if (lease)
            await redis.zrem(leasesKey, lease);
    }
}

module.exports = { callSlowAware, heldBackDelay };
