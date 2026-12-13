/**
 * @fileoverview Plans a signed-in explorer owner may pick on their own.
 * Partner and custom plans (QuickNode, Magma, UZH, demo, ...) are assigned by us, through
 * paths we control (QuickNode webhook, demo routes, direct changes), never chosen by an owner.
 * Every API route where an owner names a plan checks it against this list.
 * @module lib/selfServePlans
 */

/** Plans an owner can subscribe to, switch to, check out or create an explorer on: Starter, Team, App Chain. */
const SELF_SERVE_PLAN_SLUGS = ['free', 'explorer-150', 'explorer-500'];

/** Plans an owner can start a trial on: Team and App Chain (Starter has no trial). */
const SELF_SERVE_TRIAL_PLAN_SLUGS = ['explorer-150', 'explorer-500'];

/** Message sent with the 403 when an owner names a plan that is not self-serve. */
const SELF_SERVE_REFUSAL_MESSAGE = `This plan isn't available for self-serve. Reach out to contact@tryethernal.com to get it set up.`;

/**
 * Tells whether an owner may pick a plan on their own.
 * The match is exact: no case folding, no trimming.
 * @param {*} slug - Plan slug as sent by the client
 * @param {string[]} [allowedSlugs=SELF_SERVE_PLAN_SLUGS] - Slugs allowed for the route
 * @returns {boolean} True if the slug is one of the allowed self-serve plans
 */
const isSelfServePlan = (slug, allowedSlugs = SELF_SERVE_PLAN_SLUGS) =>
    typeof slug === 'string' && allowedSlugs.includes(slug);

module.exports = {
    SELF_SERVE_PLAN_SLUGS,
    SELF_SERVE_TRIAL_PLAN_SLUGS,
    SELF_SERVE_REFUSAL_MESSAGE,
    isSelfServePlan
};
