const { getEmailContent, STEPS, SEND_OFFSET_HOURS, PLANS } = require('../../emails/drip-content');

describe('drip-content', () => {
    const utm = (step) => `utm_source=drip&utm_medium=email&utm_campaign=demo_drip_step_${step}`;
    const dataFor = (step) => ({
        explorerSlug: 'my-chain',
        explorerLink: `https://my-chain.tryethernal.com?${utm(step)}`,
        migrateUrl: `https://app.tryethernal.com/?explorerToken=xyz&${utm(step)}`,
        email: 'dev@example.com',
        unsubscribeUrl: 'https://tryethernal.com/api/demo/unsubscribe?token=abc&src=drip',
        appDomain: 'tryethernal.com'
    });

    it('Should have exactly the four kept steps', () => {
        expect(STEPS).toEqual([1, 4, 5, 6]);
    });

    it('Should send them at +0h, +72h, +120h and +168h', () => {
        expect(SEND_OFFSET_HOURS).toEqual({ 1: 0, 4: 72, 5: 120, 6: 168 });
    });

    it('Should throw for removed and unknown steps', () => {
        expect(() => getEmailContent(2, dataFor(2))).toThrow('Invalid drip step');
        expect(() => getEmailContent(3, dataFor(3))).toThrow('Invalid drip step');
        expect(() => getEmailContent(7, dataFor(7))).toThrow('Invalid drip step');
    });

    it('Should link step 1 to the explorer', () => {
        const content = getEmailContent(1, dataFor(1));
        expect(content.subject).toEqual('Your Ethernal demo is live');
        expect(content.htmlPart).toContain('Open explorer');
        expect(content.htmlPart).toContain('my-chain.tryethernal.com');
        expect(content.textPart).toContain(`https://my-chain.tryethernal.com?${utm(1)}&utm_content=cta`);
        expect(content.htmlPart).toContain('Antoine');
    });

    it('Should tell step 1 readers how long the demo runs, using the plan lifetime it is given', () => {
        const content = getEmailContent(1, { ...dataFor(1), expiresAfterDays: 14 });
        expect(content.htmlPart).toContain('14 days left');
        expect(content.textPart).toContain('It runs for 14 days.');
        expect(content.htmlPart).not.toContain('7 days');
        expect(content.textPart).not.toContain('7 days');
    });

    it.each([null, undefined])('Should not promise a deadline in step 1 when the plan has no expiry (%s)', (expiresAfterDays) => {
        const content = getEmailContent(1, { ...dataFor(1), expiresAfterDays });
        for (const text of [content.htmlPart, content.textPart]) {
            expect(text).not.toMatch(/\d+ days/);
            expect(text).not.toContain('days left');
            expect(text).not.toContain('It runs for');
        }
        expect(content.htmlPart).toContain('Open explorer');
        expect(content.textPart).toContain(`https://my-chain.tryethernal.com?${utm(1)}&utm_content=cta`);
    });

    it('Should show the verified plan prices and the trial in step 4', () => {
        const content = getEmailContent(4, dataFor(4));
        expect(content.subject).toEqual('Keeping your demo: plans and prices');
        for (const text of [content.htmlPart, content.textPart]) {
            expect(text).toContain('Starter');
            expect(text).toContain('Free');
            expect(text).toContain('$150 / month');
            expect(text).toContain('$500 / month');
            expect(text).toContain('Start with a 7-day free trial of Team or App Chain. No card needed.');
            expect(text).toContain("If you don't choose a plan before the trial ends, your explorer stays online with its data but stops syncing new blocks. Choose a plan any time to resume.");
            expect(text).toContain('Keep my explorer');
        }
        expect(content.htmlPart).toContain('https://tryethernal.com/pricing?utm_source=drip');
        expect(PLANS.map(p => p.name)).toEqual(['Starter', 'Team', 'App Chain']);
    });

    it('Should state the real deadlines in steps 5 and 6', () => {
        const five = getEmailContent(5, dataFor(5));
        expect(five.subject).toEqual('Your demo goes offline in 2 days');
        expect(five.textPart).toContain('48 hours later, the explorer and its data are deleted');

        const six = getEmailContent(6, dataFor(6));
        expect(six.subject).toEqual('Your demo is offline and will be deleted in 48 hours');
        expect(six.textPart).toContain('This is the last email about this demo');
    });

    it('Should link steps 4-6 to the migration flow', () => {
        for (const step of [4, 5, 6]) {
            const content = getEmailContent(step, dataFor(step));
            expect(content.htmlPart).toContain('explorerToken=xyz');
            expect(content.textPart).toContain('explorerToken=xyz');
        }
    });

    it('Should carry utm_source=drip and the step campaign on every link', () => {
        for (const step of STEPS) {
            const content = getEmailContent(step, dataFor(step));
            const hrefs = [...content.htmlPart.matchAll(/href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'));
            expect(hrefs.length).toBeGreaterThan(2);
            for (const href of hrefs) {
                if (href.includes('/api/demo/unsubscribe')) continue;
                expect(href).toContain('utm_source=drip');
                expect(href).toContain(`utm_campaign=demo_drip_step_${step}`);
            }
        }
    });

    it('Should fully substitute template placeholders and keep a plain-text unsubscribe', () => {
        for (const step of STEPS) {
            const content = getEmailContent(step, dataFor(step));
            expect(content.htmlPart).toContain('api/demo/unsubscribe?token=abc&amp;src=drip');
            expect(content.htmlPart).not.toContain('{{');
            expect(content.textPart).toContain('Unsubscribe: https://tryethernal.com/api/demo/unsubscribe?token=abc&src=drip');
        }
    });

    it('Should ignore AI enrichment fields', () => {
        const enriched = {
            teamContext: 'As a team building Acme',
            tailoredBenefits: 'Months of history',
            expirationWarning: 'You will lose months of testing history',
            recoveryHook: 'Your 1,200 tx are still here'
        };
        for (const step of STEPS) {
            const content = getEmailContent(step, { ...dataFor(step), ...enriched });
            const haystack = `${content.subject}\n${content.textPart}\n${content.htmlPart}`;
            for (const value of Object.values(enriched))
                expect(haystack).not.toContain(value);
        }
    });

    it('Should HTML-escape the slug-derived host', () => {
        const content = getEmailContent(5, { ...dataFor(5), explorerLink: 'not a url <b>x</b>' });
        expect(content.htmlPart).not.toContain('<b>x</b>');
    });

    it('Should not contain em dashes or AI-tell phrases', () => {
        const forbidden = ['\u2014', '&mdash;', 'gives you a taste', 'feel free to', 'journey', 'unlock', 'pivotal', 'testament'];
        for (const step of STEPS) {
            const content = getEmailContent(step, dataFor(step));
            const haystack = `${content.subject}\n${content.textPart}\n${content.htmlPart}`.toLowerCase();
            for (const phrase of forbidden)
                expect(haystack).not.toContain(phrase.toLowerCase());
        }
    });
});
