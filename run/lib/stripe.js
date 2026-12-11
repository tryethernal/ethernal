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
 * Removes subscription record from explorer.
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

    await db.deleteExplorerSubscription(user.id, explorerId);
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
        }
        if (explorer.stripeSubscription.isPendingCancelation && stripeSubscription.cancel_at_period_end == false)
            await db.revertExplorerSubscriptionCancelation(user.id, explorerId);
        else
            await db.updateExplorerSubscription(user.id, explorerId, stripePlan.id, { ...stripeSubscription, customer: stripeCustomer });
    }
    else
        await db.createExplorerSubscription(user.id, explorerId, stripePlan.id, { ...stripeSubscription, customer: stripeCustomer });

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
