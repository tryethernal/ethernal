/**
 * @fileoverview Demo explorer lifecycle constants shared by the expiry job, the demo banner and the demo claim.
 * The lifetime itself is not here: it comes from the `expiresAfter` capability of the demo plan.
 * @module lib/demoLifecycle
 */

/** Hours an expired demo stays hidden before removeExpiredExplorers deletes it. */
const GRACE_PERIOD_HOURS = 48;

/** `error.code` of the error thrown when a demo explorer was claimed by someone else first. */
const DEMO_ALREADY_CLAIMED = 'DEMO_ALREADY_CLAIMED';

module.exports = { GRACE_PERIOD_HOURS, DEMO_ALREADY_CLAIMED };
