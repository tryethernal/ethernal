/**
 * @fileoverview Per-step content for the demo explorer drip email sequence.
 *
 * Four emails, keyed by the step numbers already stored in `demo_drip_schedules`:
 *   1 (+0h)    Your demo is live            → links to the explorer
 *   4 (+72h)   Plans and prices             → links to the migration flow
 *   5 (+120h)  Goes offline in 2 days       → links to the migration flow
 *   6 (+168h)  Offline, deleted in 48 hours → links to the migration flow
 * Steps 2 and 3 were removed (2026-12 rewrite). Copy is fixed text: no AI-generated
 * personalisation is rendered, even if enrichment fields are passed in.
 *
 * Every email has an HTML part (shared template `drip-base.html`, table layout,
 * inline styles, dark mode) and a plain-text part with the same words.
 * @module emails/drip-content
 */

const fs = require('fs');
const path = require('path');

/** Demo lifetime and grace period, as enforced by the demo plan and removeExpiredExplorers. */
const DEMO_DAYS = 7;
const GRACE_HOURS = 48;

/**
 * Plans shown in the plans email. Checked against `stripe_plans` (public = true) on 2026-12-11:
 * free $0, explorer-150 $150, explorer-500 $500, and their capability flags.
 * Update here if the plans change.
 */
const PLANS = [
    {
        name: 'Starter',
        price: 'Free',
        description: 'Unlimited transactions, contract verification, token tracking and a faucet. Shows ads and Ethernal branding.'
    },
    {
        name: 'Team',
        price: '$150 / month',
        description: 'No ads. Your own domain and native token symbol. 100,000 transactions a month included.'
    },
    {
        name: 'App Chain',
        price: '$500 / month',
        description: 'Everything in Team, plus your logo and colors, a status page and total supply. 5,000,000 transactions a month included.'
    }
];

/**
 * Trial wording, in one place so it can change with the trial rework.
 * Today: "Keep my explorer" starts a 7-day, card-less trial of Team or App Chain (the visitor chooses, Team is
 * preselected) for users who can still trial; users who already had one see the plan picker.
 * An unpaid trial ends with the explorer online but not syncing (it is not switched off).
 */
const TRIAL = {
    offer: 'Start with a 7-day free trial of Team or App Chain. No card needed.',
    afterTrial: "If you don't choose a plan before the trial ends, your explorer stays online with its data but stops syncing new blocks. Choose a plan any time to resume.",
    alreadyTrialed: 'Already used a trial? You pick a plan right away.'
};

/** Footer sentence of the demo drip emails. */
const DEMO_FOOTER_REASON = 'You get this because you created a demo explorer on';

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

const COLOR = {
    heading: '#0F172A',
    text: '#334155',
    muted: '#64748B',
    rule: '#E2E8F0',
    link: '#29648E',
    button: '#29648E',
    statusBg: '#F8FAFC',
    noteBg: '#F0F7FC',
    noteBorder: '#CFE3F2',
    live: '#16A34A',
    ending: '#D97706',
    offline: '#94A3B8'
};

/**
 * Escapes HTML special characters.
 * @param {string} str - Raw text to escape
 * @returns {string} HTML-safe string
 */
function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Returns the bare host of a URL (no protocol, path or query), for display.
 * @param {string} url - Full URL
 * @returns {string} Host, or the input if it can't be parsed
 */
function hostOf(url) {
    try {
        return new URL(url).host;
    } catch (_) {
        return url || '';
    }
}

/**
 * Appends utm_content to a URL that already carries the drip UTM parameters.
 * @param {string} url - URL
 * @param {string} content - utm_content value (where in the email the link sits)
 * @returns {string} URL with utm_content
 */
function withContent(url, content) {
    if (!url) return '';
    return `${url}${url.includes('?') ? '&' : '?'}utm_content=${content}`;
}

let baseTemplate;

/**
 * Loads and caches the base HTML template.
 * @returns {string} Template with {{subject}}, {{preheader}}, {{content}}, {{unsubscribeLink}}, {{appDomain}}, {{utmCampaign}}, {{utmSource}} and {{footerReason}} placeholders
 */
function getBaseTemplate() {
    if (!baseTemplate) {
        baseTemplate = fs.readFileSync(path.join(__dirname, 'drip-base.html'), 'utf-8');
    }
    return baseTemplate;
}

/**
 * Wraps content in the branded HTML template. Substitution is single-pass, so
 * placeholders inside substituted values are never expanded.
 * @param {Object} opts
 * @param {string} opts.content - Inner HTML content (already escaped)
 * @param {string} opts.subject - Email subject, for the title tag
 * @param {string} opts.preheader - Inbox preview text
 * @param {string} [opts.unsubscribeUrl] - Unsubscribe link. Omit it for account emails, which carry no unsubscribe link
 * @param {string} opts.appDomain - App domain for header/footer links
 * @param {string} opts.utmCampaign - utm_campaign of this email
 * @param {string} [opts.utmSource='drip'] - utm_source of the header and footer links
 * @param {string} [opts.footerReason] - Footer sentence before the "Ethernal" link (why the reader gets this email)
 * @returns {string} Complete HTML email
 */
function wrapInTemplate({ content, subject, preheader, unsubscribeUrl, appDomain, utmCampaign, utmSource = 'drip', footerReason = DEMO_FOOTER_REASON }) {
    const replacements = {
        content,
        subject: escapeHtml(subject),
        preheader: escapeHtml(preheader),
        unsubscribeLink: unsubscribeUrl
            ? `<br>\n              <a href="${escapeHtml(unsubscribeUrl)}" class="e-link" style="color:#29648E; text-decoration:underline;">Unsubscribe</a>`
            : '',
        appDomain: escapeHtml(appDomain),
        utmCampaign: escapeHtml(utmCampaign),
        utmSource: escapeHtml(utmSource),
        footerReason: escapeHtml(footerReason)
    };
    return getBaseTemplate().replace(/\{\{(\w+)\}\}/g, (_, key) =>
        Object.prototype.hasOwnProperty.call(replacements, key) ? replacements[key] : ''
    );
}

// ---- Building blocks (inline styles; dark-mode classes are defined in drip-base.html) ----

/**
 * @param {string} text - Heading text
 * @returns {string} HTML
 */
function heading(text) {
    return `<h1 class="e-h1" style="margin:0 0 20px 0; font-family:${FONT}; font-size:24px; line-height:30px; font-weight:700; letter-spacing:-0.3px; color:${COLOR.heading};">${escapeHtml(text)}</h1>`;
}

/**
 * @param {string} html - Paragraph content (already escaped)
 * @param {Object} [opts]
 * @param {boolean} [opts.muted] - Smaller, secondary text
 * @param {string} [opts.margin] - CSS margin
 * @returns {string} HTML
 */
function para(html, { muted = false, margin = '0 0 16px 0' } = {}) {
    const style = muted
        ? `font-size:14px; line-height:22px; color:${COLOR.muted};`
        : `font-size:16px; line-height:24px; color:${COLOR.text};`;
    return `<p class="${muted ? 'e-muted' : 'e-text'}" style="margin:${margin}; font-family:${FONT}; ${style}">${html}</p>`;
}

/**
 * The demo's address and state, shown near the top of every email.
 * State is spelled out in words; the dot colour only repeats it.
 * @param {string} host - Explorer host
 * @param {string} state - "Live" or "Offline"
 * @param {string} [detail] - e.g. "7 days left"; left out of the strip when empty
 * @param {'live'|'ending'|'offline'} tone - Dot colour
 * @returns {string} HTML
 */
function statusStrip(host, state, detail, tone) {
    return `<table role="presentation" class="e-status" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; margin:0 0 20px 0; background-color:${COLOR.statusBg}; border:1px solid ${COLOR.rule}; border-radius:8px;">
<tr><td style="padding:12px 16px; font-family:${FONT};">
<span class="e-status-host" style="font-family:${MONO}; font-size:14px; line-height:20px; color:${COLOR.heading}; word-break:break-all;">${escapeHtml(host)}</span><br>
<span class="e-muted" style="font-size:13px; line-height:20px; color:${COLOR.muted};"><span style="display:inline-block; width:8px; height:8px; border-radius:4px; background-color:${COLOR[tone]}; vertical-align:middle; margin-right:6px;"></span><strong class="e-strong" style="font-weight:600; color:${COLOR.heading};">${escapeHtml(state)}</strong>${detail ? ` &middot; ${escapeHtml(detail)}` : ''}</span>
</td></tr></table>`;
}

/**
 * Bulletproof button: a padded link inside a coloured cell (works in Outlook without VML).
 * @param {string} url - Target URL
 * @param {string} label - Button text
 * @returns {string} HTML
 */
function button(url, label) {
    return `<table role="presentation" class="e-btn-wrap" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px 0;">
<tr><td class="e-btn" bgcolor="${COLOR.button}" style="border-radius:8px; background-color:${COLOR.button};">
<a href="${escapeHtml(url)}" style="display:inline-block; padding:13px 24px; font-family:${FONT}; font-size:16px; line-height:20px; font-weight:600; color:#FFFFFF; text-decoration:none; border:1px solid ${COLOR.button}; border-radius:8px; background-color:${COLOR.button};">${escapeHtml(label)}</a>
</td></tr></table>`;
}

/**
 * Inline text link.
 * @param {string} url - Target URL
 * @param {string} text - Link text
 * @returns {string} HTML
 */
function link(url, text) {
    return `<a href="${escapeHtml(url)}" class="e-link" style="color:${COLOR.link}; text-decoration:underline;">${escapeHtml(text)}</a>`;
}

/**
 * Tinted note box (1px border, no side stripe).
 * @param {string} html - Content (already escaped)
 * @returns {string} HTML
 */
function note(html) {
    return `<table role="presentation" class="e-note" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; margin:4px 0 0 0; background-color:${COLOR.noteBg}; border:1px solid ${COLOR.noteBorder}; border-radius:8px;">
<tr><td class="e-text" style="padding:14px 16px; font-family:${FONT}; font-size:15px; line-height:22px; color:${COLOR.text};">${html}</td></tr></table>`;
}

/**
 * Plans list: name and price on the left, what it includes on the right; stacks on mobile.
 * @returns {string} HTML
 */
function plansTable() {
    const rows = PLANS.map(plan => `<tr>
<td class="e-plan-name e-rule" width="32%" valign="top" style="padding:14px 16px 14px 0; border-top:1px solid ${COLOR.rule}; font-family:${FONT};">
<span class="e-strong" style="font-size:16px; line-height:22px; font-weight:600; color:${COLOR.heading};">${escapeHtml(plan.name)}</span><br>
<span class="e-muted" style="font-size:14px; line-height:20px; color:${COLOR.muted};">${escapeHtml(plan.price)}</span>
</td>
<td class="e-plan-desc e-rule e-text" valign="top" style="padding:14px 0; border-top:1px solid ${COLOR.rule}; font-family:${FONT}; font-size:15px; line-height:22px; color:${COLOR.text};">${escapeHtml(plan.description)}</td>
</tr>`).join('\n');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; margin:4px 0 20px 0;">
${rows}
</table>`;
}

/**
 * Plain-text version of the plans list.
 * @returns {string} Text
 */
function plansText() {
    return PLANS.map(plan => `${plan.name}, ${plan.price}\n${plan.description}`).join('\n\n');
}

/**
 * Sign-off shared by all emails.
 * @param {string} [lead] - Optional line before the name
 * @returns {string} HTML
 */
function signoff(lead) {
    const leadHtml = lead ? `${escapeHtml(lead)}<br><br>` : '';
    return para(`${leadHtml}<span class="e-strong" style="font-weight:600; color:${COLOR.heading};">Antoine</span><br>Ethernal`, { margin: '28px 0 0 0' });
}

/**
 * Builds the result object for one step.
 * @param {Object} data - Template data
 * @param {number} step - Step number
 * @param {Object} parts
 * @param {string} parts.subject
 * @param {string} parts.preheader
 * @param {string} parts.html - Inner HTML
 * @param {string} parts.text - Plain-text body (without the unsubscribe footer)
 * @returns {{ subject: string, textPart: string, htmlPart: string }}
 */
function build(data, step, { subject, preheader, html, text }) {
    const utmCampaign = `demo_drip_step_${step}`;
    return {
        subject,
        textPart: `${text}\n\n-- \nYou get this because you created a demo explorer on Ethernal.\nUnsubscribe: ${data.unsubscribeUrl}`,
        htmlPart: wrapInTemplate({
            content: html,
            subject,
            preheader,
            unsubscribeUrl: data.unsubscribeUrl,
            appDomain: data.appDomain,
            utmCampaign
        })
    };
}

const steps = {
    // +0h. Delivers the link. Copy kept from the previous version. The deadline is only stated when the
    // demo's plan expires (data.expiresAfterDays): permanent demos are never taken offline.
    1: (data) => {
        const host = hostOf(data.explorerLink);
        const cta = withContent(data.explorerLink, 'cta');
        const days = data.expiresAfterDays;
        const expires = Number.isFinite(days) && days > 0;
        return build(data, 1, {
            subject: 'Your Ethernal demo is live',
            preheader: expires ? `Open your demo explorer. It runs for ${days} days.` : 'Open your demo explorer.',
            html: [
                heading('Your Ethernal demo is live'),
                statusStrip(host, 'Live', expires ? `${days} days left` : '', 'live'),
                para('Your demo explorer is up and syncing. Deploy a contract or send a transaction and it&#39;ll show up in a few seconds.'),
                button(cta, 'Open explorer'),
                para(link(withContent(data.migrateUrl, 'keep'), 'Keep my explorer')),
                signoff('Reply if something looks off.')
            ].join('\n'),
            text: [
                'Your Ethernal demo is live',
                '',
                `Your demo explorer is up and syncing: ${cta}`,
                ...(expires ? [`It runs for ${days} days.`] : []),
                '',
                'Deploy a contract or send a transaction and it\'ll show up in a few seconds.',
                '',
                `Keep my explorer: ${withContent(data.migrateUrl, 'keep')}`,
                '',
                'Reply if something looks off.',
                '',
                'Antoine',
                'Ethernal'
            ].join('\n')
        });
    },

    // +72h. Replaces the old steps 3 and 4: honest plans and prices, and what the trial is.
    4: (data) => {
        const host = hostOf(data.explorerLink) || data.explorerSlug;
        const cta = withContent(data.migrateUrl, 'cta');
        const pricing = `https://${data.appDomain}/pricing?utm_source=drip&utm_medium=email&utm_campaign=demo_drip_step_4&utm_content=pricing`;
        const daysLeft = DEMO_DAYS - 3;
        return build(data, 4, {
            subject: 'Keeping your demo: plans and prices',
            preheader: 'Starter is free. Team is $150 a month, App Chain $500 a month.',
            html: [
                heading('Plans and prices, if you want to keep it'),
                statusStrip(host, 'Live', `${daysLeft} days left`, 'live'),
                para(`Your demo has the App Chain features switched on so you can try them. To keep the explorer after the ${DEMO_DAYS} days, it needs a plan:`),
                plansTable(),
                note(`<strong class="e-strong" style="font-weight:600; color:${COLOR.heading};">${escapeHtml(TRIAL.offer)}</strong><br>Your demo moves to your account with the same chain connection, so there is nothing to set up again. ${escapeHtml(TRIAL.afterTrial)} ${escapeHtml(TRIAL.alreadyTrialed)}`),
                button(cta, 'Keep my explorer'),
                para(`Full comparison on the ${link(pricing, 'pricing page')}.`, { muted: true }),
                signoff('Not sure which plan fits? Reply and tell me what you are building.')
            ].join('\n'),
            text: [
                'Plans and prices, if you want to keep it',
                '',
                `Your demo (${host}) has ${daysLeft} days left. It has the App Chain features switched on so you can try them. To keep the explorer after the ${DEMO_DAYS} days, it needs a plan:`,
                '',
                plansText(),
                '',
                TRIAL.offer,
                `Your demo moves to your account with the same chain connection, so there is nothing to set up again. ${TRIAL.afterTrial} ${TRIAL.alreadyTrialed}`,
                '',
                `Keep my explorer: ${cta}`,
                `Full comparison: ${pricing}`,
                '',
                'Not sure which plan fits? Reply and tell me what you are building.',
                '',
                'Antoine',
                'Ethernal'
            ].join('\n')
        });
    },

    // +120h. Plain deadline, no invented stakes.
    5: (data) => {
        const host = hostOf(data.explorerLink) || data.explorerSlug;
        const cta = withContent(data.migrateUrl, 'cta');
        return build(data, 5, {
            subject: 'Your demo goes offline in 2 days',
            preheader: 'Keep it, or do nothing and it is deleted on its own.',
            html: [
                heading('Your demo goes offline in 2 days'),
                statusStrip(host, 'Live', '2 days left', 'ending'),
                para(`Your demo reaches the end of its ${DEMO_DAYS} days in 2 days and goes offline. ${GRACE_HOURS}&nbsp;hours later, the explorer and its data are deleted.`),
                para('To keep it, move it to your account. It keeps the same chain connection, so there is nothing to set up again.'),
                note(`<strong class="e-strong" style="font-weight:600; color:${COLOR.heading};">${escapeHtml(TRIAL.offer)}</strong><br>${escapeHtml(TRIAL.afterTrial)} ${escapeHtml(TRIAL.alreadyTrialed)}`),
                button(cta, 'Keep my explorer'),
                para('Don&#39;t need it anymore? Do nothing. It is deleted on its own.', { muted: true }),
                signoff()
            ].join('\n'),
            text: [
                'Your demo goes offline in 2 days',
                '',
                `Your demo (${host}) reaches the end of its ${DEMO_DAYS} days in 2 days and goes offline. ${GRACE_HOURS} hours later, the explorer and its data are deleted.`,
                '',
                'To keep it, move it to your account. It keeps the same chain connection, so there is nothing to set up again.',
                `${TRIAL.offer} ${TRIAL.afterTrial} ${TRIAL.alreadyTrialed}`,
                '',
                `Keep my explorer: ${cta}`,
                '',
                'Don\'t need it anymore? Do nothing. It is deleted on its own.',
                '',
                'Antoine',
                'Ethernal'
            ].join('\n')
        });
    },

    // +168h. The demo is offline; last chance before deletion.
    6: (data) => {
        const host = hostOf(data.explorerLink) || data.explorerSlug;
        const cta = withContent(data.migrateUrl, 'cta');
        return build(data, 6, {
            subject: `Your demo is offline and will be deleted in ${GRACE_HOURS} hours`,
            preheader: 'You can still keep it until then.',
            html: [
                heading('Your demo is offline'),
                statusStrip(host, 'Offline', `deleted in ${GRACE_HOURS} hours`, 'offline'),
                para(`Your demo reached the end of its ${DEMO_DAYS} days. We keep it for ${GRACE_HOURS}&nbsp;more hours, then delete the explorer and its data.`),
                para('You can still keep it: move it to your account before then and it won&#39;t be deleted.'),
                note(`<strong class="e-strong" style="font-weight:600; color:${COLOR.heading};">${escapeHtml(TRIAL.offer)}</strong><br>${escapeHtml(TRIAL.afterTrial)} ${escapeHtml(TRIAL.alreadyTrialed)}`),
                button(cta, 'Keep my explorer'),
                para(`After ${GRACE_HOURS} hours, this can&#39;t be undone. This is the last email about this demo.`, { muted: true }),
                signoff()
            ].join('\n'),
            text: [
                'Your demo is offline',
                '',
                `Your demo (${host}) reached the end of its ${DEMO_DAYS} days. We keep it for ${GRACE_HOURS} more hours, then delete the explorer and its data.`,
                '',
                'You can still keep it: move it to your account before then and it won\'t be deleted.',
                `${TRIAL.offer} ${TRIAL.afterTrial} ${TRIAL.alreadyTrialed}`,
                '',
                `Keep my explorer: ${cta}`,
                '',
                `After ${GRACE_HOURS} hours, this can't be undone. This is the last email about this demo.`,
                '',
                'Antoine',
                'Ethernal'
            ].join('\n')
        });
    }
};

/** Step numbers that have content, in send order. */
const STEPS = Object.keys(steps).map(Number);

/** Hours after demo creation at which each step is sent (used by createDripSchedule). */
const SEND_OFFSET_HOURS = { 1: 0, 4: 72, 5: 120, 6: 168 };

/**
 * Gets email content for a drip step.
 * @param {number} step - Step number (1, 4, 5 or 6)
 * @param {Object} data - Template data
 * @param {string} data.explorerSlug - Explorer slug
 * @param {string} data.explorerLink - Explorer URL, with drip UTM parameters
 * @param {number|null} [data.expiresAfterDays] - Lifetime of the demo's plan in days; null or missing when the plan never expires. Step 1 only states a deadline when this is set.
 * @param {string} data.migrateUrl - Migration URL with explorer token and drip UTM parameters
 * @param {string} data.unsubscribeUrl - Unsubscribe URL
 * @param {string} data.appDomain - App domain for header/footer/pricing links
 * @returns {{ subject: string, textPart: string, htmlPart: string }}
 * @throws {Error} If the step has no content (including removed steps 2 and 3)
 */
function getEmailContent(step, data) {
    const generator = steps[step];
    if (!generator) throw new Error(`Invalid drip step: ${step}`);
    return generator(data);
}

/** Building blocks shared with the account emails (emails/trial-content.js). */
const blocks = { escapeHtml, hostOf, wrapInTemplate, heading, para, statusStrip, button, note, signoff };

module.exports = { getEmailContent, STEPS, SEND_OFFSET_HOURS, PLANS, TRIAL, blocks };
