/**
 * @fileoverview Data retention enforcement job.
 * Enqueues workspace resets for workspaces with data retention limits.
 * @module jobs/enforceDataRetentionForWorkspace
 */

const { Op } = require('sequelize');
const { enqueue } = require('../lib/queue');
const { getFreeTierDefaultRetentionDays } = require('../lib/env');
const { Workspace, Explorer, StripeSubscription } = require('../models');

module.exports = async () => {
    const retentionDays = getFreeTierDefaultRetentionDays();

    // Private workspaces are selected whatever limit they were saved with (0 = never cleaned, left over from before
    // the limit followed the plan). Other workspaces only when they carry a limit.
    const workspaces = await Workspace.findAll({
        where: {
            [Op.or]: [
                { dataRetentionLimit: { [Op.gt]: 0 } },
                { public: false }
            ],
            '$explorer$': null
        },
        include: ['explorer', { association: 'user', attributes: ['id', 'plan'], required: true }],
        attributes: ['id', 'dataRetentionLimit', 'public']
    });
    // Premium is unlimited: never delete for a premium owner, even if the workspace still carries a stale limit.
    // A free owner's private workspace keeps at least the free-tier retention: a saved 0 or a shorter limit is
    // raised to it, a longer saved limit is honoured.
    const limitedWorkspaces = workspaces
        .filter(w => !w.user.isPremium)
        .map(w => ({
            id: w.id,
            dataRetentionLimit: w.public ? w.dataRetentionLimit : Math.max(w.dataRetentionLimit, retentionDays)
        }));

    const stripeSubscriptions = await StripeSubscription.findAll({
        where: {
            status: ['active', 'trial']
        },
        include: [
            {
                model: Explorer,
                as: 'explorer',
                include: 'workspace'
            },
            'stripePlan'
        ]
    });

    const allWorkspaces = stripeSubscriptions
        .filter(ss => ss.stripePlan.capabilities.dataRetention > 0 && ss.explorer && ss.explorer.workspace)
        .map(ss => ({ id: ss.explorer.workspace.id, dataRetentionLimit: ss.stripePlan.capabilities.dataRetention }))
        .concat(limitedWorkspaces)
        .filter(w => !!w);

    for (let i = 0; i < allWorkspaces.length; i++) {
        const workspace = allWorkspaces[i];
        await enqueue('workspaceReset', `workspaceReset-${workspace.id}`, {
            workspaceId: workspace.id,
            from: new Date(0),
            to: new Date(new Date() - 60 * 60 * 24 * workspace.dataRetentionLimit * 1000)
        });
    }

    const freeTierWorkspaces = stripeSubscriptions
        .filter(ss => ['free', 'demo'].includes(ss.stripePlan.slug))
        .map(ss => ss.explorer && ss.explorer.workspace && ss.explorer.workspace.id)
        .filter(id => !!id);

    for (let i = 0; i < freeTierWorkspaces.length; i++) {
        const workspaceId = freeTierWorkspaces[i];
        await enqueue('workspaceReset', `workspaceReset-${workspaceId}`, {
            workspaceId,
            from: new Date(0),
            to: new Date(new Date() - 60 * 60 * 24 * retentionDays * 1000)
        });
    }

    console.log(`[retention] enqueued free/demo cap for ${freeTierWorkspaces.length} explorer workspaces at retention=${retentionDays}d`);

    return;
};
