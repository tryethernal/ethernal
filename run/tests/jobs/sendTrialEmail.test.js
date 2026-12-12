/**
 * @fileoverview Tests for the account emails around the end of a trial.
 */

require('../mocks/lib/env');
require('../mocks/lib/flags');
require('../mocks/lib/mailjet');
require('../mocks/models');

const Mailjet = require('node-mailjet');
const flags = require('../../lib/flags');
const env = require('../../lib/env');
const { Explorer } = require('../mocks/models');
const sendTrialEmail = require('../../jobs/sendTrialEmail');

const CYCLE_END = new Date('2026-12-18T10:00:00.000Z');

/**
 * @param {Object} [overrides] - Fields replacing the defaults
 * @returns {Object} Explorer as the job loads it, with its owner and subscription
 */
const explorerWith = (overrides = {}) => ({
    id: 4242,
    domain: 'kestrel.ethernal.com',
    admin: { id: 1, email: 'owner@example.com' },
    stripeSubscription: { status: 'trial', cycleEndsAt: CYCLE_END, stripePlan: { name: 'Team', price: 150 } },
    syncStoppedAt: null,
    syncStoppedReason: null,
    ...overrides
});

/** @returns {Object} The Mailjet message that was sent */
const sentMessage = () => Mailjet.apiConnect().post.mock.results[0].value.request.mock.calls[0][0].Messages[0];

beforeEach(() => {
    jest.clearAllMocks();
    flags.isMailjetEnabled.mockReturnValue(true);
    env.getDemoExplorerSender.mockReturnValue('antoine@tryethernal.com');
});

describe('sendTrialEmail trial_ending', () => {
    it('Should email the owner the price and the date of the first charge', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith());

        await sendTrialEmail({ data: { type: 'trial_ending', explorerId: 4242 } });

        const message = sentMessage();
        expect(message.To).toEqual([{ Email: 'owner@example.com' }]);
        expect(message.From).toEqual({ Email: 'antoine@tryethernal.com', Name: 'Ethernal' });
        expect(message.Subject).toEqual('Your Team trial ends on Dec 18');
        expect(message.TextPart).toContain('Team is $150 a month, charged from Dec 18, 2026.');
        expect(message.TextPart).toContain('https://app.ethernal.com/explorers/4242?utm_source=trial&utm_medium=email&utm_campaign=trial_ending&utm_content=cta');
        expect(message.HTMLPart).toContain('Add payment method');
    });

    it('Should carry no unsubscribe link or header: it is an account email', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith());

        await sendTrialEmail({ data: { type: 'trial_ending', explorerId: 4242 } });

        const message = sentMessage();
        expect(message.HTMLPart).not.toMatch(/unsubscribe/i);
        expect(message.TextPart).not.toMatch(/unsubscribe/i);
        expect(message.Headers).toBeUndefined();
    });

    it('Should skip the email when the trial now has a payment method', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ stripeSubscription: { status: 'trial_with_card', cycleEndsAt: CYCLE_END, stripePlan: { name: 'Team', price: 150 } } }));

        const res = await sendTrialEmail({ data: { type: 'trial_ending', explorerId: 4242 } });

        expect(res).toMatch(/^Skipped/);
        expect(Mailjet.apiConnect().post).not.toHaveBeenCalled();
    });

    it('Should skip the email when the explorer has no subscription anymore', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ stripeSubscription: null }));

        const res = await sendTrialEmail({ data: { type: 'trial_ending', explorerId: 4242 } });

        expect(res).toMatch(/^Skipped/);
        expect(Mailjet.apiConnect().post).not.toHaveBeenCalled();
    });
});

describe('sendTrialEmail sync_stopped', () => {
    it('Should tell the owner that the trial ended and syncing stopped', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ stripeSubscription: null, syncStoppedAt: new Date('2026-12-18T10:00:00.000Z'), syncStoppedReason: 'trial_ended' }));

        await sendTrialEmail({ data: { type: 'sync_stopped', explorerId: 4242, planName: 'Team' } });

        const message = sentMessage();
        expect(message.Subject).toEqual('Your explorer is still online, but stopped syncing');
        expect(message.TextPart).toContain('Your Team trial ended on Dec 18, 2026, so your explorer (kestrel.ethernal.com) stopped syncing new blocks.');
        expect(message.TextPart).toContain('utm_campaign=sync_stopped');
        expect(message.Headers).toBeUndefined();
    });

    it('Should say the plan ended when a paid plan was cancelled', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ stripeSubscription: null, syncStoppedAt: new Date('2027-01-03T10:00:00.000Z'), syncStoppedReason: 'plan_ended' }));

        await sendTrialEmail({ data: { type: 'sync_stopped', explorerId: 4242, planName: 'Team' } });

        expect(sentMessage().TextPart).toContain('Your Team plan ended on Jan 3, 2027, so your explorer');
    });

    it('Should skip the email when syncing has already resumed', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith({ syncStoppedAt: null }));

        const res = await sendTrialEmail({ data: { type: 'sync_stopped', explorerId: 4242, planName: 'Team' } });

        expect(res).toMatch(/^Skipped/);
        expect(Mailjet.apiConnect().post).not.toHaveBeenCalled();
    });
});

describe('sendTrialEmail errors', () => {
    it('Should throw on an unknown type', async () => {
        await expect(sendTrialEmail({ data: { type: 'nope', explorerId: 1 } })).rejects.toThrow('Missing or invalid parameter.');
    });

    it('Should throw when Mailjet is not configured', async () => {
        flags.isMailjetEnabled.mockReturnValue(false);

        await expect(sendTrialEmail({ data: { type: 'trial_ending', explorerId: 1 } })).rejects.toThrow('Mailjet has not been enabled.');
    });

    it('Should fail the job when Mailjet fails, so that it is retried', async () => {
        Explorer.findByPk.mockResolvedValueOnce(explorerWith());
        Mailjet.apiConnect().post.mockReturnValueOnce({ request: jest.fn().mockRejectedValue(new Error('Mailjet down')) });

        await expect(sendTrialEmail({ data: { type: 'trial_ending', explorerId: 4242 } })).rejects.toThrow('Mailjet down');
    });
});
