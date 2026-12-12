/**
 * @fileoverview Tests for the two account emails around the end of a trial: same words in the HTML and plain
 * text parts, no unsubscribe link, built on the demo email template.
 */

const { getTrialEmailContent } = require('../../emails/trial-content');
const { getEmailContent } = require('../../emails/drip-content');

const base = { appDomain: 'tryethernal.com', explorerId: 4242, explorerUrl: 'https://kestrel.tryethernal.com', planName: 'Team' };
/** @returns {Object} Content of the "trial ending" email */
const trialEnding = () => getTrialEmailContent('trial_ending', { ...base, planPrice: 150, endsAt: new Date('2026-12-18T10:00:00.000Z') });
/**
 * @param {string} reason - `trial_ended` or `plan_ended`
 * @returns {Object} Content of the "sync stopped" email
 */
const syncStopped = (reason) => getTrialEmailContent('sync_stopped', { ...base, stoppedAt: new Date('2026-12-18T10:00:00.000Z'), reason });

/**
 * @param {string} html - Email HTML
 * @returns {string} The visible text, whitespace collapsed
 */
const textOf = html => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&middot;/g, '·').replace(/\s+/g, ' ').replace(/\s+([.,])/g, '$1');

describe('trial_ending', () => {
    it('Should name the plan, the price and the date of the first charge', () => {
        const { subject, htmlPart, textPart } = trialEnding();

        expect(subject).toEqual('Your Team trial ends on Dec 18');
        for (const body of [textOf(htmlPart), textPart.replace(/\s+/g, ' ')]) {
            expect(body).toContain('Team is $150 a month, charged from Dec 18, 2026.');
            expect(body).toContain('Otherwise, it stays online but stops syncing.');
        }
    });

    it('Should link the button to the explorer dashboard, tagged as a trial email', () => {
        const { htmlPart } = trialEnding();

        expect(htmlPart).toContain('href="https://app.tryethernal.com/explorers/4242?utm_source=trial&amp;utm_medium=email&amp;utm_campaign=trial_ending&amp;utm_content=cta"');
        expect(htmlPart).toContain('utm_source=trial&amp;utm_medium=email&amp;utm_campaign=trial_ending&amp;utm_content=header');
        expect(htmlPart).not.toContain('utm_source=drip');
    });

    it('Should have no unsubscribe link and say why the owner gets it', () => {
        const { htmlPart, textPart } = trialEnding();

        expect(htmlPart).not.toMatch(/unsubscribe/i);
        expect(textPart).not.toMatch(/unsubscribe/i);
        expect(textOf(htmlPart)).toContain('You get this because you started a trial on Ethernal.');
        expect(textPart).toContain('You get this because you started a trial on Ethernal.');
    });

    it('Should not leave a placeholder in the page', () => {
        expect(trialEnding().htmlPart).not.toMatch(/\{\{/);
    });
});

describe('sync_stopped', () => {
    it('Should say the trial ended when a trial ended', () => {
        const { subject, htmlPart, textPart } = syncStopped('trial_ended');

        expect(subject).toEqual('Your explorer is still online, but stopped syncing');
        expect(textOf(htmlPart)).toContain('Your Team trial ended on Dec 18, 2026, so your explorer stopped syncing new blocks.');
        expect(textPart).toContain('Your Team trial ended on Dec 18, 2026, so your explorer (kestrel.tryethernal.com) stopped syncing new blocks.');
    });

    it('Should say the plan ended when a paid plan was cancelled', () => {
        const { htmlPart, textPart } = syncStopped('plan_ended');

        expect(textOf(htmlPart)).toContain('Your Team plan ended on Dec 18, 2026, so your explorer stopped syncing new blocks.');
        expect(textPart).toContain('Your Team plan ended on Dec 18, 2026');
    });

    it('Should not say the custom domain stops or comes back with a plan', () => {
        const { htmlPart, textPart } = syncStopped('trial_ended');

        for (const body of [textOf(htmlPart), textPart.replace(/\s+/g, ' ')]) {
            expect(body).not.toMatch(/custom domain/i);
            expect(body).not.toContain('Ethernal address');
            expect(body).toContain('It is still online, with all its data.');
            expect(body).toContain('Choose a plan to resume syncing. The blocks you missed are synced too, and your branding comes back on plans that include it.');
        }
    });

    it('Should offer to choose a plan, with no unsubscribe link', () => {
        const { htmlPart, textPart } = syncStopped('trial_ended');

        expect(htmlPart).toContain('Choose a plan');
        expect(htmlPart).toContain('utm_campaign=sync_stopped');
        expect(htmlPart).not.toMatch(/unsubscribe/i);
        expect(textPart).not.toMatch(/unsubscribe/i);
        expect(textPart).toContain('You get this because you have an explorer on Ethernal.');
    });
});

describe('getTrialEmailContent', () => {
    it('Should throw on an unknown type', () => {
        expect(() => getTrialEmailContent('nope', base)).toThrow('Invalid trial email type: nope');
    });
});

describe('demo drip emails share the template', () => {
    it('Should keep the demo footer, UTM source and unsubscribe link', () => {
        const { htmlPart } = getEmailContent(1, {
            explorerSlug: 'my-chain',
            explorerLink: 'https://my-chain.tryethernal.com?utm_source=drip',
            unsubscribeUrl: 'https://tryethernal.com/api/demo/unsubscribe?token=abc',
            appDomain: 'tryethernal.com'
        });

        expect(htmlPart).toContain('You get this because you created a demo explorer on');
        expect(htmlPart).toContain('utm_source=drip&amp;utm_medium=email&amp;utm_campaign=demo_drip_step_1&amp;utm_content=footer');
        expect(htmlPart).toContain('href="https://tryethernal.com/api/demo/unsubscribe?token=abc"');
    });
});
