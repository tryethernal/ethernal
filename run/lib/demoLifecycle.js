/**
 * @fileoverview Demo explorer lifecycle constants shared by the expiry job, the demo banner and the demo claim.
 * The lifetime itself is not here: it comes from the `expiresAfter` capability of the demo plan.
 * @module lib/demoLifecycle
 */

/** Hours an expired demo stays hidden before removeExpiredExplorers deletes it. */
const GRACE_PERIOD_HOURS = 48;

/** `error.code` of the error thrown when a demo explorer was claimed by someone else first. */
const DEMO_ALREADY_CLAIMED = 'DEMO_ALREADY_CLAIMED';

/**
 * @param {number} days - Plan lifetime, if the demo expires
 * @returns {string} Public notice for a demo explorer
 */
const demoBanner = days => {
    const lifetime = days ?
        ` that will expire after ${days} ${days == 1 ? 'day' : 'days'} (deleted ${GRACE_PERIOD_HOURS} hours later)` :
        '';
    return `This is a demo explorer${lifetime} and is limited to 5,000 txs. We emailed the link to keep this explorer to the address used to create it.`;
};

module.exports = { GRACE_PERIOD_HOURS, DEMO_ALREADY_CLAIMED, demoBanner };
