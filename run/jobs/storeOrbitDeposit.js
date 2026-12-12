/**
 * @fileoverview Orbit deposit storage job.
 * Stores L1→L2 deposit records from bridge events.
 * Nothing is stored while the explorer is not syncing (trial ended unpaid, or plan cancelled).
 * @module jobs/storeOrbitDeposit
 */

const { OrbitDeposit } = require('../models');
const { isWorkspaceSyncing } = require('../lib/syncState');

/**
 * @param {Object} job - BullMQ job
 * @param {number} job.data.workspaceId - Workspace of the child (L2) explorer
 * @returns {Promise<OrbitDeposit|string>} The stored deposit, or why nothing was stored
 * @throws {Error} If the workspace id is missing
 */
module.exports = async (job) => {
    const {
        workspaceId,
        l1Block,
        l1TransactionHash,
        messageIndex,
        sender,
        timestamp
    } = job.data;

    if (!workspaceId)
        throw new Error('Missing workspaceId');

    if (!await isWorkspaceSyncing(workspaceId))
        return 'Explorer is not syncing';

    return OrbitDeposit.create({
        workspaceId,
        l1Block,
        l1TransactionHash,
        messageIndex,
        sender,
        timestamp
    });
}
