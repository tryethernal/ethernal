/**
 * @fileoverview Expired explorer cleanup job.
 * Deletes explorers that have exceeded their plan's expiration period.
 * Implements a 48h grace period: first pass sets deleteAfter, second pass (48h later) deletes.
 * The candidates are loaded once, so each one is re-read just before it is hidden or deleted: a demo the
 * user kept in the meantime (moved to their account, plan without expiry) is left alone.
 * @module jobs/removeExpiredExplorers
 */

const { Op } = require('sequelize');
const { Explorer, StripeSubscription, StripePlan, Workspace, User } = require('../models');
const { enqueue } = require('../lib/queue');
const Analytics = require('../lib/analytics');
const db = require('../lib/firebase');
const logger = require('../lib/logger');
const { GRACE_PERIOD_HOURS } = require('../lib/demoLifecycle');

/**
 * Whether the explorer has outlived its plan's lifetime.
 * @param {Object} explorer - Explorer with a createdAt date
 * @param {number} expiresAfterDays - Lifetime from the plan's expiresAfter capability
 * @returns {boolean} True if the lifetime is over
 */
function hasExpired(explorer, expiresAfterDays) {
    const expirationDate = new Date(explorer.createdAt);
    expirationDate.setDate(expirationDate.getDate() + expiresAfterDays);
    return expirationDate - new Date() <= 0;
}

/**
 * Re-reads an explorer from the database right before it is hidden or deleted and checks that it
 * still qualifies. It doesn't if, since the job loaded it, it was moved to another owner, is no
 * longer a demo, or its plan no longer expires (e.g. "keep my demo on Starter" or a paid migration).
 * @param {Object} loaded - Explorer as loaded at the start of the job
 * @returns {Promise<{ explorer: Object, expiresAfterDays: number }|null>} The fresh explorer and its
 *   plan lifetime, or null if it must be left alone
 */
async function reloadIfStillExpiring(loaded) {
    const explorer = await Explorer.findByPk(loaded.id, {
        include: [
            { model: StripeSubscription, as: 'stripeSubscription', include: { model: StripePlan, as: 'stripePlan' } },
            { model: Workspace, as: 'workspace', include: [{ model: User, as: 'user', attributes: ['id', 'email'] }] }
        ]
    });

    const expiresAfterDays = explorer?.stripeSubscription?.stripePlan?.capabilities?.expiresAfter;
    const stillExpires = expiresAfterDays !== undefined && expiresAfterDays !== null;
    const sameOwner = explorer && explorer.workspace && explorer.workspace.userId === loaded.workspace.userId;

    if (!explorer || !stillExpires || !sameOwner || (loaded.isDemo && !explorer.isDemo)) {
        logger.info('Expired explorer skipped: it changed since the job loaded it', { explorerId: loaded.id });
        return null;
    }

    return { explorer, expiresAfterDays };
}

module.exports = async () => {
    const explorers = (await Explorer.findAll({
        include: [
            {
                model: StripeSubscription,
                as: 'stripeSubscription',
                include: {
                    model: StripePlan,
                    as: 'stripePlan',
                    where: {
                        capabilities: {
                            expiresAfter: {
                                [Op.not]: null
                            }
                        }
                    }
                }
            },
            {
                model: Workspace,
                as: 'workspace',
                include: [{ model: User, as: 'user', attributes: ['id', 'email'] }]
            }
        ]
    })).filter(e => !!e.stripeSubscription);

    const analytics = new Analytics();
    const deleted = [];
    try {
        for (let i = 0; i < explorers.length; i++) {
            let explorer = explorers[i];
            let expiresAfterDays = explorer.stripeSubscription.stripePlan.capabilities.expiresAfter;

            if (hasExpired(explorer, expiresAfterDays)) {
                // Decide from the current state, not from what was loaded at the start of the job
                const current = await reloadIfStillExpiring(explorer);
                if (!current)
                    continue;
                ({ explorer, expiresAfterDays } = current);
                if (!hasExpired(explorer, expiresAfterDays))
                    continue;

                // Check if already in grace period
                if (explorer.workspace.deleteAfter) {
                    // Grace period set — check if it has elapsed
                    if (new Date() >= explorer.workspace.deleteAfter) {
                        // Snapshot demo profile before deletion
                        if (explorer.workspace.user?.email) {
                            try {
                                await enqueue('snapshotDemoProfile', `snapshotDemoProfile-${explorer.id}`, {
                                    email: explorer.workspace.user.email,
                                    workspaceId: explorer.workspaceId,
                                    enrichment: explorer.enrichment || null
                                });
                            } catch (error) {
                                // Non-blocking: snapshot failure should not break cleanup
                            }
                        }
                        await db.skipDripEmailsForExplorer(explorer.id);
                        await explorer.safeDelete({ deleteSubscription: true });
                        await enqueue('workspaceReset', `workspaceReset-${explorer.workspaceId}`, {
                            workspaceId: explorer.workspaceId,
                            from: new Date(0),
                            to: new Date()
                        });
                        await enqueue('deleteWorkspace', `deleteWorkspace-${explorer.workspaceId}`, { workspaceId: explorer.workspaceId });
                        analytics.track(
                            explorer.workspace.userId ? String(explorer.workspace.userId) : 'system',
                            'explorer:demo_expired',
                            {
                                slug: explorer.slug,
                                workspaceId: explorer.workspaceId,
                                expiresAfterDays,
                                lifetimeDays: Math.round((new Date() - new Date(explorer.createdAt)) / (1000 * 60 * 60 * 24))
                            }
                        );
                        deleted.push(explorer.slug);
                    }
                    // else: still in grace period, skip
                } else {
                    // First expiration: set grace period, hide explorer, don't delete yet
                    const deleteAfter = new Date(Date.now() + GRACE_PERIOD_HOURS * 60 * 60 * 1000);
                    await explorer.workspace.update({
                        pendingDeletion: true,
                        public: false,
                        deleteAfter
                    });
                }
            }
        }
    } finally {
        analytics.shutdown();
    }
    return deleted;
};
