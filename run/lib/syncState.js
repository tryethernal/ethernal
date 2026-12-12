/**
 * @fileoverview Tells whether an explorer is frozen for new L2 deposits.
 * Only an explorer whose plan has ended is: it carries the "not syncing" marker (`syncStoppedAt`, see lib/syncStopped)
 * and has no subscription. It stays online with its data, and everything that would add data to it, like L2 deposits,
 * is frozen until a plan is chosen again. An explorer that has sync switched off for another reason (RPC
 * auto-disable, manual stop) is not frozen: deposit events are not replayed, so dropping them would lose them for good.
 * @module lib/syncState
 */

const { Explorer, StripeSubscription } = require('../models');

/**
 * @param {Object|null} explorer - Explorer loaded with its `stripeSubscription`
 * @returns {boolean} False for a missing explorer and for one whose plan has ended (marker set, no subscription)
 */
const isExplorerSyncing = explorer =>
    !!explorer && !(explorer.syncStoppedAt && !explorer.stripeSubscription);

/**
 * @param {number[]} workspaceIds - Workspaces to check
 * @returns {Promise<Set<number>>} Numeric ids of the workspaces whose explorer is not frozen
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
 * @returns {Promise<boolean>} True if the workspace's explorer is not frozen
 */
const isWorkspaceSyncing = async workspaceId => (await getSyncingWorkspaceIds([workspaceId])).has(Number(workspaceId));

module.exports = { isExplorerSyncing, getSyncingWorkspaceIds, isWorkspaceSyncing };
