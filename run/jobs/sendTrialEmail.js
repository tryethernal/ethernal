/**
 * @fileoverview Sends one of the two account emails around the end of an explorer trial, to the explorer's owner:
 * `trial_ending` (3 days before a card-less trial ends) or `sync_stopped` (the explorer stopped syncing).
 * These are account emails: no unsubscribe link. The state is re-checked at send time, so an email that became
 * untrue while the job waited (a card was added, a plan was chosen) is skipped.
 * @module jobs/sendTrialEmail
 */

const Mailjet = require('node-mailjet');
const logger = require('../lib/logger');
const { Explorer, User, StripeSubscription, StripePlan } = require('../models');
const { getAppDomain, getMailjetPublicKey, getMailjetPrivateKey, getDemoExplorerSender, getNodeEnv } = require('../lib/env');
const { isMailjetEnabled } = require('../lib/flags');
const { getTrialEmailContent, TYPES } = require('../emails/trial-content');

/**
 * @param {Object} job - BullMQ job
 * @param {string} job.data.type - `trial_ending` or `sync_stopped`
 * @param {number} job.data.explorerId - Explorer the email is about
 * @param {string} [job.data.planName] - Name of the plan that ended (sync_stopped; the subscription is gone by then)
 * @returns {Promise<string>} What happened
 * @throws {Error} If the job data is invalid, Mailjet is not configured, or the send fails
 */
module.exports = async (job) => {
    const { type, explorerId, planName } = job.data;

    if (TYPES.indexOf(type) === -1 || !explorerId)
        throw new Error('Missing or invalid parameter.');

    if (!isMailjetEnabled() || !getDemoExplorerSender())
        throw new Error('Mailjet has not been enabled.');

    const explorer = await Explorer.findByPk(explorerId, {
        include: [
            { model: User, as: 'admin', attributes: ['id', 'email'] },
            {
                model: StripeSubscription,
                as: 'stripeSubscription',
                include: { model: StripePlan, as: 'stripePlan', attributes: ['name', 'price'] }
            }
        ]
    });

    if (!explorer || !explorer.admin || !explorer.admin.email)
        return `Skipped: no explorer or owner email for explorer ${explorerId}.`;

    const data = {
        appDomain: getAppDomain(),
        explorerId: explorer.id,
        explorerUrl: `https://${explorer.domain}`
    };

    if (type === 'trial_ending') {
        const subscription = explorer.stripeSubscription;
        if (!subscription || subscription.status !== 'trial')
            return 'Skipped: the explorer is no longer on a trial without a payment method.';

        data.planName = subscription.stripePlan.name;
        data.planPrice = subscription.stripePlan.price;
        data.endsAt = subscription.cycleEndsAt;
    }
    else {
        if (!explorer.syncStoppedAt)
            return 'Skipped: syncing has resumed.';
        if (!planName)
            throw new Error('Missing planName.');

        data.planName = planName;
        data.stoppedAt = explorer.syncStoppedAt;
        data.reason = explorer.syncStoppedReason;
    }

    const content = getTrialEmailContent(type, data);

    const senderRaw = getDemoExplorerSender();
    const senderMatch = senderRaw.match(/^(.+?)\s*<(.+)>$/);
    const isProd = getNodeEnv() === 'production';

    try {
        const mailjet = Mailjet.apiConnect(getMailjetPublicKey(), getMailjetPrivateKey());
        await mailjet.post('send', { version: 'v3.1' }).request({
            Messages: [{
                From: {
                    Email: senderMatch ? senderMatch[2] : senderRaw,
                    Name: senderMatch ? senderMatch[1].trim() : 'Ethernal'
                },
                To: [{ Email: explorer.admin.email }],
                Subject: content.subject,
                TextPart: content.textPart,
                HTMLPart: content.htmlPart,
                CustomID: `trial-${type}-explorer-${explorer.id}`,
                TrackOpens: isProd ? 'enabled' : 'disabled',
                TrackClicks: isProd ? 'enabled' : 'disabled'
            }]
        });
    } catch (error) {
        logger.error(error.message, { location: 'jobs.sendTrialEmail.send', type, explorerId, error });
        throw error;
    }

    return `Sent ${type} email.`;
};
