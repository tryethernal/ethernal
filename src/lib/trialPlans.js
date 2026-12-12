/**
 * @fileoverview Helpers for showing the plans a demo explorer can start its trial on.
 * Prices and limits always come from the stored plans (`GET /api/explorers/plans`); nothing about a plan is
 * hard-coded here except which slugs can be tried.
 * @module lib/trialPlans
 */

/** Plans a demo explorer can start a trial on. The server refuses any other slug. */
export const TRIAL_PLAN_SLUGS = ['explorer-150', 'explorer-500'];

/** Slug preselected in the activation window. */
export const DEFAULT_TRIAL_PLAN_SLUG = 'explorer-150';

/**
 * Keeps the plans a trial can start on, cheapest first.
 * @param {Array<Object>} plans - Plans as returned by the plans endpoint
 * @returns {Array<Object>} Trial plans sorted by price
 */
export function getTrialPlans(plans) {
    return (plans || [])
        .filter(plan => TRIAL_PLAN_SLUGS.indexOf(plan.slug) > -1)
        .sort((a, b) => a.price - b.price);
}

/**
 * Features shown as short lines, in the order they are listed. A feature is on a plan when its test passes.
 */
const FEATURES = [
    { label: 'Your own domain', has: c => !!c.customDomain },
    { label: 'Your native token symbol', has: c => !!c.nativeToken },
    { label: 'No ads', has: c => c.adsEnabled === false },
    { label: 'Your logo, colors and fonts', has: c => !!c.branding },
    { label: 'Status page and total supply', has: c => !!c.statusPage || !!c.totalSupply }
];

/**
 * Short lines describing what a plan includes, derived from its capabilities.
 * When a cheaper plan is given, what it already includes collapses into "Everything in <name>".
 * @param {Object} plan - Plan with `capabilities`
 * @param {Object} [previousPlan] - The next cheaper plan, if any
 * @returns {Array<string>} Lines, e.g. "100,000 transactions a month", "Your own domain"
 */
export function getPlanLimits(plan, previousPlan) {
    const capabilities = plan.capabilities || {};
    const lines = [capabilities.txLimit > 0 ? `${capabilities.txLimit.toLocaleString('en-US')} transactions a month` : 'Unlimited transactions'];

    const previousCapabilities = previousPlan ? previousPlan.capabilities || {} : null;
    const features = FEATURES.filter(feature => feature.has(capabilities));

    if (previousCapabilities && FEATURES.some(feature => feature.has(previousCapabilities)))
        lines.push(`Everything in ${previousPlan.name}`);

    features
        .filter(feature => !previousCapabilities || !feature.has(previousCapabilities))
        .forEach(feature => lines.push(feature.label));

    return lines;
}

/**
 * Formats a monthly price, e.g. "$150".
 * @param {number} price - Monthly price in dollars
 * @returns {string} Price with its currency sign
 */
export function formatPrice(price) {
    return `$${Number(price).toLocaleString('en-US')}`;
}
