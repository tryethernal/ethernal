/**
 * @fileoverview Marker for the catch-up that follows a resumed sync.
 * While a workspace catches up the blocks it missed (see jobs/resumeExplorerSync), those blocks are not stored yet.
 * The integrity check would see them as gaps and queue them with a counted source, which bills them against the plan.
 * The catch-up job sets this marker and the integrity check does no gap repair while it is set. The marker expires
 * by itself, so a catch-up that failed or never finished cannot stop the integrity check for longer than
 * `CATCHUP_TTL_SECONDS`.
 * @module lib/resumeCatchup
 */

const redis = require('./redis');

/** How long (seconds) a catch-up may keep the integrity check from repairing gaps. */
const CATCHUP_TTL_SECONDS = 6 * 60 * 60;

/**
 * @param {number} workspaceId - Workspace
 * @returns {string} Redis key of the workspace's marker
 */
const getKey = workspaceId => `resumeCatchup:${workspaceId}`;

/**
 * Marks the workspace's catch-up as in flight, for at most CATCHUP_TTL_SECONDS.
 * @param {number} workspaceId - Workspace that is catching up
 * @param {number} to - Last block of the catch-up (informative only)
 * @returns {Promise<void>}
 * @throws {Error} If Redis cannot be written
 */
const markCatchupInFlight = async (workspaceId, to) => {
    await redis.set(getKey(workspaceId), String(to), 'EX', CATCHUP_TTL_SECONDS);
};

/**
 * @param {number} workspaceId - Workspace
 * @returns {Promise<boolean>} True while the workspace's catch-up marker is set and has not expired
 * @throws {Error} If Redis cannot be read
 */
const isCatchupInFlight = async workspaceId => (await redis.exists(getKey(workspaceId))) === 1;

module.exports = { CATCHUP_TTL_SECONDS, markCatchupInFlight, isCatchupInFlight };
