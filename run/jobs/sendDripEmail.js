/**
 * @fileoverview Sends a single drip email for a demo explorer via Mailjet.
 * Called by processDripEmails for each due email.
 * @module jobs/sendDripEmail
 */

const Mailjet = require('node-mailjet');
const logger = require('../lib/logger');
const db = require('../lib/firebase');
const Analytics = require('../lib/analytics');
const { getAppDomain, getMailjetPublicKey, getMailjetPrivateKey, getDemoExplorerSender, getDripUnsubscribeSecret, getNodeEnv } = require('../lib/env');
const { isDripEmailEnabled } = require('../lib/flags');
const { getEmailContent, STEPS } = require('../emails/drip-content');
const { encode } = require('../lib/crypto');
const crypto = require('crypto');

/**
 * Generates encrypted unsubscribe token for an email address.
 * Uses AES-256-CBC with a random IV prepended to the ciphertext.
 * @param {string} email - Email to encode
 * @returns {string} URL-safe base64 token (IV + ciphertext)
 */
let _unsubscribeKey;
function getUnsubscribeKey() {
    if (!_unsubscribeKey)
        _unsubscribeKey = crypto.scryptSync(getDripUnsubscribeSecret(), 'ethernal-drip', 32);
    return _unsubscribeKey;
}

function generateUnsubscribeToken(email) {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', getUnsubscribeKey(), iv);
    let encrypted = cipher.update(email, 'utf8', 'base64url');
    encrypted += cipher.final('base64url');
    return iv.toString('base64url') + '.' + encrypted;
}

/**
 * Sends a drip email for a given step.
 * The schedule row is claimed (marked as sent) before the email goes out, so two jobs for the
 * same row can't both send it. If Mailjet fails, the row is handed back and the job fails;
 * processDripEmails picks the row up again on its next run.
 * @param {Object} job - BullMQ job object
 * @param {Object} job.data - Job payload
 * @param {string} job.data.email - Recipient email address
 * @param {string} job.data.explorerSlug - Demo explorer slug
 * @param {number} job.data.step - Drip email step number (1, 4, 5 or 6)
 * @param {number} [job.data.scheduleId] - DemoDripSchedule row ID to claim
 * @param {number|null} [job.data.expiresAfterDays] - Lifetime of the demo's plan in days; null or missing when it never expires
 * @returns {Promise<void>}
 * @throws {Error} If drip emails are disabled, a migration email has no
 *   explorer to link to, or the Mailjet send fails
 */
module.exports = async (job) => {
    const { email, explorerSlug, step, scheduleId, expiresAfterDays } = job.data;

    if (!isDripEmailEnabled())
        throw new Error('Drip emails have not been enabled.');

    // Fetch schedule once — used for skip check and migration URL
    let schedule;
    if (scheduleId)
        schedule = await db.getDripScheduleById(scheduleId);

    // Re-check schedule state before sending — user may have unsubscribed since enqueue
    if (scheduleId) {
        if (!schedule || schedule.skipped || schedule.sentAt) {
            logger.info('Drip email skipped (unsubscribed, cancelled, or already sent)', { scheduleId, step });
            return;
        }
    }

    // A job queued before steps 2 and 3 were removed: skip its row rather than fail until the retries run out
    if (!STEPS.includes(step)) {
        if (scheduleId)
            await db.skipDripEmail(scheduleId);
        logger.info('Drip email skipped (step no longer exists)', { scheduleId, step });
        return;
    }

    const appDomain = getAppDomain();
    const utm = `utm_source=drip&utm_medium=email&utm_campaign=demo_drip_step_${step}`;
    const explorerLink = `https://${explorerSlug}.${appDomain}?${utm}`;
    const unsubscribeToken = generateUnsubscribeToken(email);
    const unsubscribeUrl = `https://${appDomain}/api/demo/unsubscribe?token=${unsubscribeToken}`;

    // Step 1 links to the explorer; steps 4-6 ("Keep my explorer") link to the migration flow
    let migrateUrl = `https://app.${appDomain}?${utm}`;
    if (step >= 4) {
        if (!schedule || !schedule.explorerId)
            throw new Error(`Cannot build the migration link for drip step ${step} (${explorerSlug}): no explorer on the schedule row.`);
        const explorerToken = encode({ explorerId: schedule.explorerId });
        migrateUrl = `https://app.${appDomain}/?explorerToken=${explorerToken}&${utm}`;
    }

    const content = getEmailContent(step, {
        explorerSlug,
        explorerLink,
        migrateUrl,
        email,
        unsubscribeUrl,
        appDomain,
        expiresAfterDays
    });

    const senderRaw = getDemoExplorerSender();
    const senderMatch = senderRaw.match(/^(.+?)\s*<(.+)>$/);
    const senderName = senderMatch ? senderMatch[1].trim() : 'Ethernal';
    const senderEmail = senderMatch ? senderMatch[2] : senderRaw;

    const isProd = getNodeEnv() === 'production';
    const message = {
        From: {
            Email: senderEmail,
            Name: senderName
        },
        To: [{ Email: email }],
        Subject: content.subject,
        TextPart: content.textPart,
        // One-click unsubscribe (RFC 8058). Mailjet only adds its own List-Unsubscribe when the message has none.
        Headers: {
            'List-Unsubscribe': `<${unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
        },
        CustomID: `drip-step-${step}-explorer-${explorerSlug}`,
        TrackOpens: isProd ? 'enabled' : 'disabled',
        TrackClicks: isProd ? 'enabled' : 'disabled'
    };

    if (content.htmlPart)
        message.HTMLPart = content.htmlPart;

    // Claim the row before sending. A second job for the same row (the step 1 job from demo creation
    // and processDripEmails both enqueue it, and processDripEmails enqueues again every 15 minutes
    // while a job waits) gets false here and does not send.
    if (scheduleId && !(await db.claimDripEmail(scheduleId))) {
        logger.info('Drip email skipped (claimed by another job)', { scheduleId, step });
        return;
    }

    try {
        const mailjet = Mailjet.apiConnect(getMailjetPublicKey(), getMailjetPrivateKey());
        await mailjet.post('send', { version: 'v3.1' }).request({ Messages: [message] });
    } catch (error) {
        logger.error(error.message, { location: 'jobs.sendDripEmail.send', scheduleId, step, error });
        if (scheduleId) {
            // If handing the row back fails too, the Mailjet error below is still the one that fails the job
            await db.releaseDripEmail(scheduleId).catch(releaseError =>
                logger.error(releaseError.message, { location: 'jobs.sendDripEmail.release', scheduleId, step, error: releaseError }));
        }
        throw error;
    }

    // The email is out. A tracking failure must not fail the job: nothing is left to retry.
    try {
        const analytics = new Analytics();
        analytics.track(
            `explorer:${explorerSlug}`,
            'email:drip_sent',
            { step, explorerSlug }
        );
        analytics.shutdown();
    } catch (err) {
        logger.error(err.message, { location: 'jobs.sendDripEmail.track', scheduleId, step });
    }
};
