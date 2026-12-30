require('../mocks/lib/env');
require('../mocks/lib/flags');
require('../mocks/lib/mailjet');
require('../mocks/models');

jest.mock('../../lib/firebase', () => ({
    getDripScheduleById: jest.fn(),
    claimDripEmail: jest.fn(),
    skipDripEmail: jest.fn(),
    releaseDripEmail: jest.fn()
}));

jest.mock('../../lib/analytics', () => {
    return jest.fn().mockImplementation(() => ({
        track: jest.fn(),
        shutdown: jest.fn()
    }));
});

const flags = require('../../lib/flags');
const Mailjet = require('node-mailjet');
const db = require('../../lib/firebase');
const Analytics = require('../../lib/analytics');
const { Explorer } = require('../mocks/models');

const sendDripEmail = require('../../jobs/sendDripEmail');

const job = (data = {}) => ({ data: { email: 'dev@example.com', explorerSlug: 'my-chain', step: 4, scheduleId: 1, ...data } });
const sentMessage = () => {
    const request = Mailjet.apiConnect().post.mock.results[0].value.request;
    return request.mock.calls[0][0].Messages[0];
};

beforeEach(() => {
    jest.clearAllMocks();
    db.getDripScheduleById.mockResolvedValue({ id: 1, explorerId: 10, skipped: false, sentAt: null });
    db.claimDripEmail.mockResolvedValue(true);
    db.releaseDripEmail.mockResolvedValue();
    db.skipDripEmail.mockResolvedValue(1);
});

describe('sendDripEmail', () => {
    it('Should send a drip email for step 4', async () => {
        await sendDripEmail(job());

        const mailjetInstance = Mailjet.apiConnect();
        expect(mailjetInstance.post).toHaveBeenCalledWith('send', { version: 'v3.1' });
        expect(db.claimDripEmail).toHaveBeenCalledWith(1);

        const analyticsInstance = Analytics.mock.results[0].value;
        expect(analyticsInstance.track).toHaveBeenCalledWith(
            'explorer:my-chain',
            'email:drip_sent',
            { step: 4, explorerSlug: 'my-chain' }
        );
        expect(analyticsInstance.shutdown).toHaveBeenCalled();
    });

    it('Should skip sending if schedule was already sent (retry idempotency)', async () => {
        db.getDripScheduleById.mockResolvedValue({ id: 1, skipped: false, sentAt: new Date() });

        await sendDripEmail(job());

        expect(Mailjet.apiConnect().post).not.toHaveBeenCalled();
        expect(db.claimDripEmail).not.toHaveBeenCalled();
    });

    it('Should skip sending if schedule was marked as skipped (late unsubscribe)', async () => {
        db.getDripScheduleById.mockResolvedValue({ id: 1, skipped: true, sentAt: null });

        await sendDripEmail(job());

        expect(Mailjet.apiConnect().post).not.toHaveBeenCalled();
        expect(db.claimDripEmail).not.toHaveBeenCalled();
    });

    it('Should not send when another job got the schedule row first (same email enqueued twice)', async () => {
        db.claimDripEmail.mockResolvedValue(false);

        await sendDripEmail(job());

        expect(Mailjet.apiConnect().post).not.toHaveBeenCalled();
    });

    it('Should hand the row back, and fail the job, when Mailjet rejects the email', async () => {
        Mailjet.apiConnect().post.mockReturnValueOnce({ request: jest.fn().mockRejectedValue(new Error('Mailjet 500')) });

        await expect(sendDripEmail(job())).rejects.toThrow('Mailjet 500');

        expect(db.releaseDripEmail).toHaveBeenCalledWith(1);
    });

    it('Should not read AI personalisation (enrichment) for the email', async () => {
        Explorer.findByPk.mockResolvedValue({ enrichment: { companyContext: 'Acme builds chains' } });

        await sendDripEmail(job());

        expect(Explorer.findByPk).not.toHaveBeenCalled();
        expect(sentMessage().TextPart).not.toContain('Acme builds chains');
    });

    it('Should send List-Unsubscribe headers, with one-click POST, pointing at the unsubscribe link in the footer', async () => {
        await sendDripEmail(job());

        const { Headers, TextPart } = sentMessage();
        const footerUrl = TextPart.match(/Unsubscribe: (\S+)/)[1];
        expect(footerUrl).toMatch(/^https:\/\/ethernal\.com\/api\/demo\/unsubscribe\?token=/);
        expect(Headers).toEqual({
            'List-Unsubscribe': `<${footerUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
        });
    });

    it('Should say how long the demo runs in step 1 when the job carries the plan lifetime', async () => {
        await sendDripEmail(job({ step: 1, expiresAfterDays: 7 }));

        expect(sentMessage().TextPart).toContain('It runs for 7 days.');
    });

    it('Should not promise a deadline in step 1 when the job has no plan lifetime (permanent demo)', async () => {
        await sendDripEmail(job({ step: 1, expiresAfterDays: null }));

        expect(sentMessage().TextPart).not.toMatch(/\d+ days/);
    });

    it.each([1, 4, 5, 6])('links email %i to the claim page for this explorer', async step => {
        await sendDripEmail(job({ step }));

        expect(sentMessage().TextPart).toMatch(/Keep my explorer: https:\/\/app\.ethernal\.com\/\?explorerToken=\S+&utm_source=drip/);
        const token = sentMessage().TextPart.match(/explorerToken=([^&]+)/)[1];
        expect(require('../../lib/crypto').decode(token)).toMatchObject({ explorerId: 10, purpose: 'demo-claim' });
        expect(sentMessage().HTMLPart).toContain(token);
        expect(sentMessage().To[0].Email).toBe('dev@example.com');
    });

    it('Should fail the job, not send a button that goes nowhere, when a migration email has no explorer to link to', async () => {
        db.getDripScheduleById.mockResolvedValue({ id: 1, skipped: false, sentAt: null });

        await expect(sendDripEmail(job({ step: 5 }))).rejects.toThrow('no explorer');

        expect(Mailjet.apiConnect().post).not.toHaveBeenCalled();
        expect(db.claimDripEmail).not.toHaveBeenCalled();
    });

    it.each([2, 3])('Should skip a job queued for the removed step %i instead of failing', async (step) => {
        await expect(sendDripEmail(job({ step }))).resolves.toBeUndefined();

        expect(db.skipDripEmail).toHaveBeenCalledWith(1);
        expect(Mailjet.apiConnect().post).not.toHaveBeenCalled();
    });

    it('Should throw if drip emails are not enabled', async () => {
        jest.spyOn(flags, 'isDripEmailEnabled').mockReturnValueOnce(false);
        await expect(sendDripEmail(job({ step: 1, scheduleId: undefined }))).rejects.toThrow('Drip emails have not been enabled');
    });
});
