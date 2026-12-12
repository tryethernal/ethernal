/**
 * @fileoverview Marker for the catch-up that follows a resumed sync.
 * While a workspace catches up the blocks it missed (see jobs/resumeExplorerSync), those blocks are not stored yet.
 * The integrity check would see them as gaps and queue them with a counted source, which bills them against the plan.
 * The catch-up job sets this marker with the range it is catching up, and the integrity check leaves that range alone
 * while the marker is set. Everything outside the range (live-sync gaps) is repaired as usual. Nothing clears the
 * marker when the catch-up finishes: it expires by itself, so a catch-up that failed or never finished cannot keep the
 * integrity check off its range for longer than `CATCHUP_TTL_SECONDS`.
 * @module lib/resumeCatchup
 */

const redis = require('./redis');

/** How long (seconds) a catch-up may keep the integrity check from repairing its range. */
const CATCHUP_TTL_SECONDS = 6 * 60 * 60;

/**
 * @param {number} workspaceId - Workspace
 * @returns {string} Redis key of the workspace's marker
 */
const getKey = workspaceId => `resumeCatchup:${workspaceId}`;

/**
 * Marks the workspace's catch-up range as in flight, for at most CATCHUP_TTL_SECONDS.
 * @param {number} workspaceId - Workspace that is catching up
 * @param {number} from - First block of the catch-up
 * @param {number} to - Last block of the catch-up
 * @returns {Promise<void>}
 * @throws {Error} If Redis cannot be written
 */
const markCatchupInFlight = async (workspaceId, from, to) => {
    await redis.set(getKey(workspaceId), `${from}-${to}`, 'EX', CATCHUP_TTL_SECONDS);
};

/**
 * @param {number} workspaceId - Workspace
 * @returns {Promise<{from: number, to: number}|null>} The range being caught up while the workspace's marker is set
 * and has not expired, null otherwise
 * @throws {Error} If Redis cannot be read, or the marker is not a `from-to` range
 */
const getCatchupRange = async workspaceId => {
    const marker = await redis.get(getKey(workspaceId));
    if (marker === null || marker === undefined)
        return null;

    const match = /^(\d+)-(\d+)$/.exec(marker);
    if (!match)
        throw new Error(`Invalid catch-up marker for workspace ${workspaceId}: ${marker}`);

    return { from: Number(match[1]), to: Number(match[2]) };
};

module.exports = { CATCHUP_TTL_SECONDS, markCatchupInFlight, getCatchupRange };
