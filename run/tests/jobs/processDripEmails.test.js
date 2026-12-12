require('../mocks/lib/env');
require('../mocks/lib/flags');
require('../mocks/lib/queue');

jest.mock('../../lib/firebase', () => ({
    getPendingDripEmails: jest.fn(),
    skipDripEmailsForExplorer: jest.fn(),
    skipDripEmail: jest.fn()
}));

const db = require('../../lib/firebase');
const { enqueue } = require('../../lib/queue');

const processDripEmails = require('../../jobs/processDripEmails');

const demoPlan = { stripePlan: { slug: 'demo', capabilities: { expiresAfter: 7 } } };
const permanentPlan = { stripePlan: { slug: 'demo-permanent', capabilities: {} } };

const pending = (id, step, { isDemo = true, stripeSubscription = demoPlan } = {}) => ({
    id,
    explorerId: 10,
    email: 'dev@example.com',
    step,
    explorer: { id: 10, slug: 'my-chain', isDemo, stripeSubscription, workspace: { id: 5 } }
});

beforeEach(() => jest.clearAllMocks());

describe('processDripEmails', () => {
    it('Should skip emails for explorers that migrated (isDemo=false)', async () => {
        db.getPendingDripEmails.mockResolvedValue([pending(1, 4, { isDemo: false })]);
        db.skipDripEmailsForExplorer.mockResolvedValue(3);

        await processDripEmails();

        expect(db.skipDripEmailsForExplorer).toHaveBeenCalledWith(10);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should enqueue sendDripEmail for pending emails', async () => {
        db.getPendingDripEmails.mockResolvedValue([pending(1, 4)]);

        await processDripEmails();

        expect(enqueue).toHaveBeenCalledWith(
            'sendDripEmail',
            'sendDripEmail-1',
            expect.objectContaining({ scheduleId: 1, email: 'dev@example.com', step: 4, explorerSlug: 'my-chain', expiresAfterDays: 7 }),
            1
        );
    });

    it('Should do nothing when no pending emails', async () => {
        db.getPendingDripEmails.mockResolvedValue([]);
        await processDripEmails();
        expect(enqueue).not.toHaveBeenCalled();
    });

    it.each([2, 3])('Should skip a pending row for the removed step %i instead of failing', async (step) => {
        db.getPendingDripEmails.mockResolvedValue([pending(1, step)]);

        await expect(processDripEmails()).resolves.toBeUndefined();

        expect(db.skipDripEmail).toHaveBeenCalledWith(1);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should send step 1 but skip the plans and expiry emails (steps 4, 5, 6) for a permanent demo', async () => {
        db.getPendingDripEmails.mockResolvedValue([
            pending(1, 1, { stripeSubscription: permanentPlan }),
            pending(2, 4, { stripeSubscription: permanentPlan }),
            pending(3, 5, { stripeSubscription: permanentPlan }),
            pending(4, 6, { stripeSubscription: permanentPlan })
        ]);

        await processDripEmails();

        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith('sendDripEmail', 'sendDripEmail-1', expect.objectContaining({ step: 1, expiresAfterDays: null }), 1);
        expect(db.skipDripEmail.mock.calls.map(c => c[0])).toEqual([2, 3, 4]);
    });

    it('Should treat a demo without any subscription as permanent, since nothing ever expires it', async () => {
        db.getPendingDripEmails.mockResolvedValue([pending(2, 5, { stripeSubscription: null })]);

        await processDripEmails();

        expect(db.skipDripEmail).toHaveBeenCalledWith(2);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should enqueue the plans and expiry emails for a demo on an expiring plan', async () => {
        db.getPendingDripEmails.mockResolvedValue([pending(2, 4), pending(3, 5), pending(4, 6)]);

        await processDripEmails();

        expect(enqueue.mock.calls.map(c => c[2].step)).toEqual([4, 5, 6]);
        expect(db.skipDripEmail).not.toHaveBeenCalled();
    });

    it('Should keep processing the other emails, then fail the job, when one row fails', async () => {
        db.getPendingDripEmails.mockResolvedValue([pending(1, 4), pending(2, 5)]);
        enqueue.mockRejectedValueOnce(new Error('redis down'));

        await expect(processDripEmails()).rejects.toThrow('1 of 2 drip emails could not be processed');

        expect(enqueue).toHaveBeenCalledTimes(2);
        expect(enqueue).toHaveBeenLastCalledWith('sendDripEmail', 'sendDripEmail-2', expect.objectContaining({ step: 5 }), 1);
    });
});
