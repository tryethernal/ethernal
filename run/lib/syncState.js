/**
 * @fileoverview Tells whether an explorer is syncing.
 * Same rule as the block sync jobs (blockSync, batchBlockSync): sync switched on and an active subscription.
 * An explorer whose trial ended unpaid, or whose paid plan was cancelled, has neither: it stays online with its
 * data (see lib/syncStopped) and everything that would add data to it, like L2 deposits, is frozen until a plan
 * is chosen again.
 * @module lib/syncState
 */

const { Explorer, StripeSubscription } = require('../models');

/**
 * @param {Object|null} explorer - Explorer loaded with its `stripeSubscription`
 * @returns {boolean} True if the explorer is syncing. An explorer still carrying the "not syncing" marker is not.
 */
const isExplorerSyncing = explorer =>
    !!explorer && !!explorer.shouldSync && !!explorer.stripeSubscription && !explorer.syncStoppedAt;

/**
 * @param {number[]} workspaceIds - Workspaces to check
 * @returns {Promise<Set<number>>} Numeric ids of the workspaces whose explorer is syncing
 */
const getSyncingWorkspaceIds = async workspaceIds => {
    if (!workspaceIds.length)
        return new Set();

    const explorers = await Explorer.findAll({
        where: { workspaceId: workspaceIds },
        attributes: ['id', 'workspaceId', 'shouldSync', 'syncStoppedAt'],
        include: { model: StripeSubscription, as: 'stripeSubscription', attributes: ['id'] }
    });

    return new Set(explorers.filter(isExplorerSyncing).map(explorer => Number(explorer.workspaceId)));
};

/**
 * @param {number} workspaceId - Workspace to check
 * @returns {Promise<boolean>} True if the workspace's explorer is syncing
 */
const isWorkspaceSyncing = async workspaceId => (await getSyncingWorkspaceIds([workspaceId])).has(Number(workspaceId));

module.exports = { isExplorerSyncing, getSyncingWorkspaceIds, isWorkspaceSyncing };
