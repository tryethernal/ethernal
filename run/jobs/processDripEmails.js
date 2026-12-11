/**
 * @fileoverview Recurring job that processes pending drip emails.
 * Runs every 15 minutes via BullMQ scheduler.
 * @module jobs/processDripEmails
 */

const db = require('../lib/firebase');
const { enqueue } = require('../lib/queue');
const { isDripEmailEnabled } = require('../lib/flags');
const logger = require('../lib/logger');
const { STEPS } = require('../emails/drip-content');

/** Steps that tell the reader the demo has a deadline or ask them to pick a plan to keep it. */
const EXPIRY_STEPS = [4, 5, 6];

/**
 * Whether the explorer's plan ever expires it (same rule as removeExpiredExplorers:
 * the plan has an `expiresAfter` capability). A demo switched to a plan without one
 * (e.g. demo-permanent), or without any plan, is never deleted.
 * @param {Object} explorer - Explorer with its stripeSubscription and stripePlan loaded
 * @returns {boolean} True if the explorer will expire
 */
function expires(explorer) {
    return expiresAfterDays(explorer) !== null;
}

/**
 * Lifetime of the explorer's plan in days, or null when the plan never expires it.
 * @param {Object} explorer - Explorer with its stripeSubscription and stripePlan loaded
 * @returns {number|null} Days, or null
 */
function expiresAfterDays(explorer) {
    const expiresAfter = explorer.stripeSubscription?.stripePlan?.capabilities?.expiresAfter;
    return expiresAfter === undefined ? null : expiresAfter;
}

/**
 * Fetches all pending drip email schedules and enqueues a sendDripEmail job for each.
 * Skips explorers that have migrated away from demo (isDemo=false), rows whose step no longer
 * exists (2 and 3), and the plans and expiry emails (steps 4-6) of permanent demos.
 * One failing row doesn't stop the others; the job fails at the end if any row failed.
 * @returns {Promise<void>}
 * @throws {Error} If at least one schedule row could not be processed
 */
module.exports = async () => {
    if (!isDripEmailEnabled())
        return;

    const pendingEmails = await db.getPendingDripEmails();

    if (!pendingEmails.length)
        return;

    let failed = 0;
    for (const schedule of pendingEmails) {
        try {
            if (!schedule.explorer || !schedule.explorer.isDemo) {
                await db.skipDripEmailsForExplorer(schedule.explorerId);
                continue;
            }

            if (!STEPS.includes(schedule.step)) {
                await db.skipDripEmail(schedule.id);
                logger.info('Drip email skipped: step no longer exists', { scheduleId: schedule.id, step: schedule.step });
                continue;
            }

            if (EXPIRY_STEPS.includes(schedule.step) && !expires(schedule.explorer)) {
                await db.skipDripEmail(schedule.id);
                logger.info('Drip email skipped: permanent demo', { scheduleId: schedule.id, step: schedule.step });
                continue;
            }

            await enqueue(
                'sendDripEmail',
                `sendDripEmail-${schedule.id}`,
                {
                    scheduleId: schedule.id,
                    email: schedule.email,
                    explorerSlug: schedule.explorer.slug,
                    step: schedule.step,
                    expiresAfterDays: expiresAfterDays(schedule.explorer)
                },
                1
            );
        } catch (error) {
            failed++;
            logger.error(error.message, {
                location: 'jobs.processDripEmails',
                scheduleId: schedule.id,
                step: schedule.step,
                error
            });
        }
    }

    if (failed)
        throw new Error(`${failed} of ${pendingEmails.length} drip emails could not be processed. See the logged errors.`);
};
