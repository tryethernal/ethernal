/**
 * @fileoverview Rules for the "not syncing" state of a hosted explorer.
 * When an unpaid trial ends or a paid plan is cancelled, the explorer stays online and public
 * but stops syncing. The explorer is marked with the date and the reason (see the explorers
 * `syncStoppedAt` / `syncStoppedReason` columns) so the dashboard, the public notice and the
 * emails can tell which of the two happened.
 * @module lib/syncStopped
 */

/** The explorer stopped syncing because its trial ended without a paid plan. */
const TRIAL_ENDED = 'trial_ended';

/** The explorer stopped syncing because its paid plan was cancelled. */
const PLAN_ENDED = 'plan_ended';

/**
 * Slug of the free Starter plan. Its limits (ads, no custom domain, no branding) are read from the
 * stored plan and applied to a "not syncing" explorer on the public side.
 */
const STARTER_PLAN_SLUG = 'free';

/**
 * Stripe's cancellation on a missing payment method lands right at the end of the trial. Allow this
 * much drift (seconds) between `trial_end` and `ended_at` before calling the subscription a paid one.
 */
const TRIAL_END_TOLERANCE_SECONDS = 3600;

/**
 * Tells why a subscription that just ended stopped.
 * It is a trial that ended when our record says trial / trial with card, or when Stripe reports
 * that the subscription ended during or at the end of its trial. Anything else is a paid plan.
 * @param {Object} subscriptionRecord - Our subscription record (reads `status`)
 * @param {Object} stripeSubscription - Stripe subscription object (reads `trial_end`, `ended_at`, `canceled_at`)
 * @returns {string} TRIAL_ENDED or PLAN_ENDED
 */
const getEndReason = (subscriptionRecord, stripeSubscription) => {
    if (['trial', 'trial_with_card'].indexOf(subscriptionRecord.status) > -1)
        return TRIAL_ENDED;

    const endedAt = stripeSubscription.ended_at || stripeSubscription.canceled_at;
    if (stripeSubscription.trial_end && endedAt && endedAt <= stripeSubscription.trial_end + TRIAL_END_TOLERANCE_SECONDS)
        return TRIAL_ENDED;

    return PLAN_ENDED;
};

module.exports = { TRIAL_ENDED, PLAN_ENDED, STARTER_PLAN_SLUG, getEndReason };
