/**
 * @fileoverview Stripe billing integration handlers.
 * Processes subscription lifecycle events: creation, updates, cancellation, renewals.
 * @module lib/stripe
 */

const { getStripeSecretKey } = require('./env');
const stripe = require('stripe')(getStripeSecretKey());
const Analytics = require('./analytics');
const db = require('./firebase');
const { enqueue } = require('./queue');
const models = require('../models');
const { TRIAL_ENDED, getEndReason } = require('./syncStopped');
const analytics = new Analytics();

/**
 * Handles subscription cycle renewal from Stripe invoice.
 * Resets explorer transaction quota for the new billing period.
 * @param {Object} stripeInvoice - Stripe invoice object
 * @returns {Promise<string|undefined>} Error message if renewal failed
 * @private
 */
const renewSubscriptionCycle = async (stripeInvoice) => {
    if (stripeInvoice.billing_reason != 'subscription_cycle' && stripeInvoice.billing_reason != 'subscription_create')
        return 'Subscription is not renewing';

    const explorerId = parseInt(stripeInvoice.subscription_details.metadata.explorerId);
    if (!explorerId)
        return 'Invalid explorer id';

    const user = await db.getUserbyStripeCustomerId(stripeInvoice.customer);
    if (!user)
        return 'Cannot find user';

    const explorer = await models.Explorer.findByPk(explorerId, { include: ['stripeSubscription', 'workspace']});
    if (!explorer)
        return 'Cannot find explorer';

    if (!explorer.stripeSubscription)
        return 'No active subscription';

    await db.resetExplorerTransactionQuota(user.id, explorer.id);
};

/**
 * Handles subscription deletion/cancellation.
 * Removes the subscription record (which stops syncing) and marks the explorer as "not syncing",
 * so it stays online and public. A notice for a Stripe subscription that is not the explorer's current
 * one, or for an explorer that was already ended, changes nothing.
 * @param {Object} stripeSubscription - Stripe subscription object
 * @returns {Promise<string|undefined>} Error message if deletion failed
 * @private
 */
const deleteExplorerSubscription = async (stripeSubscription) => {
    if (stripeSubscription.status != 'canceled')
        return 'Subscription is not canceled';

    const explorerId = parseInt(stripeSubscription.metadata.explorerId);
    if (!explorerId)
        return 'Invalid explorer id';

    const user = await db.getUserbyStripeCustomerId(stripeSubscription.customer);
    if (!user)
        return 'Cannot find user';

    const explorer = await db.getExplorerById(user.id, explorerId);

    if (!explorer || !explorer.stripeSubscription || explorer.stripeSubscription.stripeId != stripeSubscription.id)
        return 'Cannot find explorer';

    const reason = getEndReason(explorer.stripeSubscription, stripeSubscription);
    const ended = await db.endExplorerSubscription(user.id, explorerId, reason);
    if (!ended)
        return 'Cannot find explorer';

    if (reason == TRIAL_ENDED)
        analytics.track(user.id, 'explorer:trial_ended_unsynced', {
            explorer_id: explorerId,
            previous_plan_slug: explorer.stripeSubscription.stripePlan.slug,
            had_card: explorer.stripeSubscription.status == 'trial_with_card'
        });

    await enqueue('sendTrialEmail', `sendTrialEmail-sync_stopped-${explorerId}-${stripeSubscription.id}`, {
        type: 'sync_stopped',
        explorerId,
        planName: explorer.stripeSubscription.stripePlan.name
    }, 1, undefined, undefined, true);
}

/**
 * Queues the "your trial ends in 3 days" email, for trials without a payment method only.
 * Stripe sends this notice 3 days before a trial ends. A trial that has a card (on the subscription or as
 * the customer's default) is charged at the end, so the email would tell the owner to add what they added.
 * @param {Object} stripeSubscription - Stripe subscription object
 * @returns {Promise<string|undefined>} Why no email was queued, if none was
 * @private
 */
const sendTrialEndingEmail = async (stripeSubscription) => {
    if (stripeSubscription.status != 'trialing')
        return 'Subscription is not trialing';

    const explorerId = parseInt(stripeSubscription.metadata.explorerId);
    if (!explorerId)
        return 'Invalid explorer id';

    const user = await db.getUserbyStripeCustomerId(stripeSubscription.customer);
    if (!user)
        return 'Cannot find user';

    const explorer = await db.getExplorerById(user.id, explorerId);
    if (!explorer || !explorer.stripeSubscription || explorer.stripeSubscription.stripeId != stripeSubscription.id)
        return 'Cannot find explorer';

    const customer = await stripe.customers.retrieve(stripeSubscription.customer);
    if (stripeSubscription.default_payment_method || customer.default_source || (customer.invoice_settings && customer.invoice_settings.default_payment_method))
        return 'Trial has a payment method';

    await enqueue('sendTrialEmail', `sendTrialEmail-trial_ending-${explorerId}-${stripeSubscription.id}`, {
        type: 'trial_ending',
        explorerId
    }, 1, undefined, undefined, true);
}

/**
 * Updates or creates an explorer subscription.
 * Handles plan changes, demo migrations, and cancellation reversals.
 * @param {Object} stripeSubscription - Stripe subscription object
 * @returns {Promise<string|undefined>} Status message or error
 * @private
 */
const updateExplorerSubscription = async (stripeSubscription) => {
    if (['active', 'trialing'].indexOf(stripeSubscription.status) == -1)
        return 'Inactive subscription';

    const explorerId = parseInt(stripeSubscription.metadata.explorerId);
    if (!explorerId)
        return 'Invalid explorer id';

    const user = await db.getUserbyStripeCustomerId(stripeSubscription.customer);
    if (!user)
        return 'Cannot find user';

    const explorer = await models.Explorer.findByPk(explorerId, { include: ['stripeSubscription', 'workspace', 'v2Dex']});
    if (!explorer)
        return 'Cannot find explorer';

    if (stripeSubscription.cancel_at_period_end == true) {
        await db.cancelExplorerSubscription(user.id, explorerId);
        return 'Subscription canceled';
    }

    const priceId = stripeSubscription.items.data[0].price.id;
    const stripePlan = await models.StripePlan.findOne({ where: { stripePriceId: priceId }});

    if (!stripePlan)
        return 'Cannot find plan';

    const stripeCustomer = await stripe.customers.retrieve(stripeSubscription.customer);
    const wasTrialing = !!explorer.stripeSubscription && ['trial', 'trial_with_card'].indexOf(explorer.stripeSubscription.status) > -1;

    if (explorer.stripeSubscription) {
        if (explorer.isDemo && !explorer.stripeSubscription.stripeId) {
            await db.migrateDemoExplorer(explorer.id, user.id, stripeSubscription);
            await enqueue('updateExplorerSyncingProcess', `updateExplorerSyncingProcess-${explorer.id}`, {
                explorerSlug: explorer.slug, reset: true
            });

            analytics.track(user.id, 'explorer:demo_migrate', {
                is_trial: stripeSubscription.status == 'trialing',
                plan_slug: stripePlan.slug
            });
            if (stripeSubscription.status == 'trialing')
                analytics.track(user.id, 'explorer:trial_start', { explorer_id: explorerId, plan_slug: stripePlan.slug, source: 'demo' });
        }
        if (explorer.stripeSubscription.isPendingCancelation && stripeSubscription.cancel_at_period_end == false)
            await db.revertExplorerSubscriptionCancelation(user.id, explorerId);
        else
            await db.updateExplorerSubscription(user.id, explorerId, stripePlan.id, { ...stripeSubscription, customer: stripeCustomer });

        // A trial subscription that Stripe now reports as active has had its first paid invoice.
        if (wasTrialing && stripeSubscription.status == 'active')
            analytics.track(user.id, 'explorer:trial_converted', { explorer_id: explorerId, plan_slug: stripePlan.slug });
    }
    else {
        await db.createExplorerSubscription(user.id, explorerId, stripePlan.id, { ...stripeSubscription, customer: stripeCustomer });
        if (stripeSubscription.status == 'trialing')
            analytics.track(user.id, 'explorer:trial_start', { explorer_id: explorerId, plan_slug: stripePlan.slug, source: 'dashboard' });
    }

    if (explorer.v2Dex)
        await enqueue('processExplorerV2Dex', `processExplorerV2Dex-${explorer.v2Dex.id}`, { explorerDexId: explorer.v2Dex.id });

    if (stripeSubscription.status == 'trialing')
        await db.disableUserTrial(user.id);
}

/**
 * Subscription statuses that keep the user on the premium plan. A failed renewal (`past_due`) stays here while
 * Stripe retries the payment: downgrading would shrink the user's private workspaces to the free retention
 * limit, and the daily retention job would then delete their history. `incomplete` (first payment not made yet)
 * is deliberately absent: it neither grants nor removes premium.
 */
const PREMIUM_STATUSES = ['active', 'past_due', 'trialing'];

/**
 * Subscription statuses that mean the subscription is really over and the user goes back to the free plan.
 */
const FREE_STATUSES = ['canceled', 'unpaid', 'incomplete_expired'];

/**
 * Updates user's plan based on subscription status.
 * Only a real end of subscription (see FREE_STATUSES) downgrades, and only when the user has no other live
 * (non-explorer) subscription. Statuses we do not know leave the plan unchanged.
 * @param {Object} stripeSubscription - Stripe subscription object
 * @returns {Promise<boolean>} True if the plan was set, false if it was left unchanged
 * @throws {Error} If user not found or plan update fails
 * @private
 */
const updatePlan = async (stripeSubscription) => {
    const user = await db.getUserbyStripeCustomerId(stripeSubscription.customer);

    if (!user)
        throw new Error("Couldn't find user.");

    let plan;

    if (PREMIUM_STATUSES.includes(stripeSubscription.status))
        plan = 'premium';
    else if (FREE_STATUSES.includes(stripeSubscription.status)) {
        // An event for an old subscription must not downgrade a customer who has another live plan subscription.
        const subscriptions = await stripe.subscriptions.list({ customer: stripeSubscription.customer, status: 'all', limit: 100 });
        const hasOtherLivePlan = subscriptions.data.some(subscription =>
            subscription.id != stripeSubscription.id &&
            !(subscription.metadata && subscription.metadata.explorerId) &&
            PREMIUM_STATUSES.includes(subscription.status)
        );

        if (hasOtherLivePlan)
            return false;

        plan = 'free';
    }
    else
        return false;

    await db.updateUserPlan(user.firebaseUserId, plan);
    return true;
}

module.exports = {
    /**
     * Handles Stripe subscription update webhook events.
     * Routes to explorer or user plan update based on metadata.
     * @param {Object} data - Stripe subscription object
     * @returns {Promise<string|boolean|undefined>} Result of the update operation
     */
    handleStripeSubscriptionUpdate: async (data) => {
        if (data.metadata.explorerId)
            return await updateExplorerSubscription(data);
        else
            await updatePlan(data);
    },

    /**
     * Handles Stripe subscription deletion webhook events.
     * Routes to explorer or user plan deletion based on metadata.
     * @param {Object} data - Stripe subscription object
     * @returns {Promise<string|undefined>} Result of the deletion operation
     */
    handleStripeSubscriptionDeletion: async (data) => {
        if (data.metadata.explorerId)
            return await deleteExplorerSubscription(data);
        else
            await updatePlan(data);
    },

    /**
     * Handles the Stripe notice sent 3 days before a trial ends.
     * Queues the reminder email for explorer trials that have no payment method.
     * @param {Object} data - Stripe subscription object
     * @returns {Promise<string|undefined>} Why no email was queued, if none was
     */
    handleStripeTrialWillEnd: async (data) => {
        if (data.metadata.explorerId)
            return await sendTrialEndingEmail(data);
    },

    /**
     * Handles Stripe invoice payment success webhook events.
     * Processes subscription creation and renewal cycles.
     * @param {Object} data - Stripe invoice object
     * @returns {Promise<string|boolean|undefined>} Result of the payment handling
     */
    handleStripePaymentSucceeded: async (data) => {
        if (data.billing_reason == 'subscription_create') {
            const subscriptionId = data.subscription;
            const paymentIntentId = data.payment_intent;
            let subscription;

            if (paymentIntentId) {
                const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

                subscription = await stripe.subscriptions.update(subscriptionId, {
                    default_payment_method: paymentIntent.payment_method
                });
            }
            else {
                subscription = await stripe.subscriptions.retrieve(subscriptionId);
            }

            if (subscription) {
                if (subscription.metadata && subscription.metadata.explorerId)
                    return await renewSubscriptionCycle(data); // This means trial is ending and subscription is starting
                else
                    return await updatePlan(subscription); // Premium plan creation/renewing
            }

            return false;
        }
        else if (data.billing_reason == 'subscription_cycle') {
            return await renewSubscriptionCycle(data);
        }
    }
};
