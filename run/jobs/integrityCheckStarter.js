/**
 * @fileoverview Integrity check starter job.
 * Enqueues integrity checks for all active explorers with enabled checks,
 * and restarts the block backfills that are due.
 * @module jobs/integrityCheckStarter
 */

const Sequelize = require('sequelize');
const models = require('../models');
const { enqueue } = require('../lib/queue');
const { enqueueDueBackfills } = require('../lib/backfill');

/**
 * Enqueues an integrity check for every explorer that has them enabled.
 *
 * @returns {Promise<void>}
 */
const enqueueIntegrityChecks = async () => {
    const explorers = await models.Explorer.findAll({
        where: {
            shouldSync: true,
            '$stripeSubscription.status$': 'active',
            '$stripeSubscription.stripePlan.slug$': { [Sequelize.Op.not]: 'demo' },
            '$workspace.integrityCheckStartBlockNumber$': { [Sequelize.Op.not]: null },
            '$workspace.skipIntegrityCheck$': false
        },
        include: [
            { model: models.StripeSubscription, as: 'stripeSubscription', include: { model: models.StripePlan, as: 'stripePlan' } },
            { model: models.Workspace, as: 'workspace', include: 'rpcHealthCheck' }
        ]
    });

    for (const explorer of explorers)
        await enqueue('integrityCheck', `integrityCheck-${explorer.workspaceId}`, { workspaceId: explorer.workspaceId });
};

module.exports = async () => {
    // Each runs even if the other fails, and either failure fails the job
    const results = await Promise.allSettled([enqueueIntegrityChecks(), enqueueDueBackfills()]);
    const failed = results.find(result => result.status === 'rejected');
    if (failed)
        throw failed.reason;

    return true;
};
