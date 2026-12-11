/**
 * @fileoverview Content of the two account emails sent around the end of an explorer trial.
 *
 *   trial_ending  3 days before a card-less trial ends: add a payment method or it stops syncing
 *   sync_stopped  the explorer stopped syncing (trial ended unpaid, or a paid plan was cancelled)
 *
 * They go to the explorer's owner, not to a demo visitor, so they carry no unsubscribe link.
 * Same template and building blocks as the demo drip emails (`drip-base.html`, `drip-content.js`);
 * each has an HTML part and a plain-text part with the same words.
 * @module emails/trial-content
 */

const { blocks } = require('./drip-content');
const { TRIAL_ENDED } = require('../lib/syncStopped');

const { escapeHtml, hostOf, wrapInTemplate, heading, para, statusStrip, button, note, signoff } = blocks;

const TYPES = ['trial_ending', 'sync_stopped'];

const FOOTER_REASON = {
    trial_ending: 'You get this because you started a trial on',
    sync_stopped: 'You get this because you have an explorer on'
};

/**
 * Formats a date as "Dec 18, 2026" (UTC, so the same day is printed whatever the server's time zone).
 * @param {Date|string|number} date - Date to format
 * @returns {string} Date, e.g. "Dec 18, 2026"
 */
function formatDate(date) {
    return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Same date without the year, for subjects and previews ("Dec 18").
 * @param {Date|string|number} date - Date to format
 * @returns {string} Date, e.g. "Dec 18"
 */
function formatShortDate(date) {
    return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * Link to the explorer's dashboard page, tagged for the trial emails.
 * @param {Object} data - Template data
 * @param {string} campaign - utm_campaign
 * @returns {string} URL
 */
function dashboardUrl(data, campaign) {
    return `https://app.${data.appDomain}/explorers/${data.explorerId}?utm_source=trial&utm_medium=email&utm_campaign=${campaign}&utm_content=cta`;
}

/**
 * @param {string} text - Text to put in bold
 * @returns {string} HTML
 */
function strong(text) {
    return `<strong class="e-strong" style="font-weight:600; color:#0F172A;">${escapeHtml(text)}</strong>`;
}

/**
 * Wraps the HTML body and builds the final email object.
 * @param {string} type - Email type
 * @param {Object} data - Template data
 * @param {Object} parts
 * @param {string} parts.subject
 * @param {string} parts.preheader
 * @param {string} parts.html - Inner HTML
 * @param {string[]} parts.text - Plain-text lines (without the footer)
 * @returns {{ subject: string, textPart: string, htmlPart: string }}
 */
function build(type, data, { subject, preheader, html, text }) {
    return {
        subject,
        textPart: `${text.join('\n')}\n\n-- \n${FOOTER_REASON[type]} Ethernal.`,
        htmlPart: wrapInTemplate({
            content: html.join('\n'),
            subject,
            preheader,
            appDomain: data.appDomain,
            utmCampaign: type,
            utmSource: 'trial',
            footerReason: FOOTER_REASON[type]
        })
    };
}

const generators = {
    trial_ending: (data) => {
        const host = hostOf(data.explorerUrl);
        const endDate = formatDate(data.endsAt);
        const shortDate = formatShortDate(data.endsAt);
        const price = `$${data.planPrice}`;
        const cta = dashboardUrl(data, 'trial_ending');

        return build('trial_ending', data, {
            subject: `Your ${data.planName} trial ends on ${shortDate}`,
            preheader: `Add a payment method to keep syncing: ${price} a month from ${shortDate}.`,
            html: [
                heading(`Your ${data.planName} trial ends in 3 days`),
                statusStrip(host, 'Live', `${data.planName} trial ends ${endDate}`, 'ending'),
                para(escapeHtml(`To keep syncing new blocks after ${endDate}, add a payment method before then. ${data.planName} is ${price} a month, charged from ${endDate}.`)),
                note(`${strong('Otherwise, it stays online but stops syncing.')}<br>Your explorer keeps its address and data, but no new blocks are synced. Choose a plan any time to resume.`),
                button(cta, 'Add payment method'),
                para('Want a different plan? Change it from Billing in your dashboard.', { muted: true }),
                signoff('Reply if you have questions.')
            ],
            text: [
                `Your ${data.planName} trial ends in 3 days`,
                '',
                `Your ${data.planName} trial for ${host} ends on ${endDate}.`,
                `To keep syncing new blocks after ${endDate}, add a payment method before then. ${data.planName} is ${price} a month, charged from ${endDate}.`,
                '',
                'Otherwise, it stays online but stops syncing. Your explorer keeps its address and data, but no new blocks are synced. Choose a plan any time to resume.',
                '',
                `Add payment method: ${cta}`,
                '',
                'Want a different plan? Change it from Billing in your dashboard.',
                '',
                'Reply if you have questions.',
                '',
                'Antoine',
                'Ethernal'
            ]
        });
    },

    sync_stopped: (data) => {
        const host = hostOf(data.explorerUrl);
        const stoppedDate = formatDate(data.stoppedAt);
        const cta = dashboardUrl(data, 'sync_stopped');
        const what = data.reason === TRIAL_ENDED ? 'trial' : 'plan';
        const why = `Your ${data.planName} ${what} ended on ${stoppedDate}, so your explorer stopped syncing new blocks.`;

        return build('sync_stopped', data, {
            subject: 'Your explorer is still online, but stopped syncing',
            preheader: 'Choose a plan to resume syncing and catch up on the blocks you missed.',
            html: [
                heading('Your explorer stopped syncing'),
                statusStrip(host, 'Online', 'not syncing new blocks', 'offline'),
                para(`${escapeHtml(why)} It is still online at its Ethernal address, with all its data.`),
                para('Choose a plan to resume syncing. The blocks you missed are synced too, and your custom domain and branding come back on plans that include them.'),
                button(cta, 'Choose a plan'),
                signoff('Reply if you have questions.')
            ],
            text: [
                'Your explorer stopped syncing',
                '',
                `Your ${data.planName} ${what} ended on ${stoppedDate}, so your explorer (${host}) stopped syncing new blocks. It is still online at its Ethernal address, with all its data.`,
                '',
                'Choose a plan to resume syncing. The blocks you missed are synced too, and your custom domain and branding come back on plans that include them.',
                '',
                `Choose a plan: ${cta}`,
                '',
                'Reply if you have questions.',
                '',
                'Antoine',
                'Ethernal'
            ]
        });
    }
};

/**
 * Gets the content of an account email.
 * @param {string} type - `trial_ending` or `sync_stopped`
 * @param {Object} data - Template data
 * @param {string} data.appDomain - App domain, for the links
 * @param {number} data.explorerId - Explorer the email is about
 * @param {string} data.explorerUrl - The explorer's public URL (its host is shown in the email)
 * @param {string} data.planName - Name of the plan that is ending or ended
 * @param {number} [data.planPrice] - Monthly price of the plan (trial_ending)
 * @param {Date|string} [data.endsAt] - End of the trial (trial_ending)
 * @param {Date|string} [data.stoppedAt] - When syncing stopped (sync_stopped)
 * @param {string} [data.reason] - `trial_ended` or `plan_ended` (sync_stopped)
 * @returns {{ subject: string, textPart: string, htmlPart: string }}
 * @throws {Error} If the type is unknown
 */
function getTrialEmailContent(type, data) {
    const generator = generators[type];
    if (!generator) throw new Error(`Invalid trial email type: ${type}`);
    return generator(data);
}

module.exports = { getTrialEmailContent, TYPES };
