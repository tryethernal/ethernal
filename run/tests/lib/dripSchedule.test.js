/**
 * @fileoverview Tests for the drip schedule helpers in lib/firebase: creating the four rows (steps 1, 4, 5, 6),
 * claiming a row before sending, handing it back after a failed send, skipping one row, and loading
 * pending rows with their plan. The DemoDripSchedule model is mocked.
 * @module tests/lib/dripSchedule
 */

jest.mock('sequelize', () => ({
    literal: jest.fn(),
    json: jest.fn(),
    Op: {
        or: 'or',
        lte: 'lte'
    }
}));
require('../mocks/lib/env');
require('../mocks/lib/queue');
jest.mock('../../lib/redis', () => ({
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK')
}));
const { DemoDripSchedule } = require('../mocks/models');
const db = require('../../lib/firebase');

beforeEach(() => jest.clearAllMocks());

describe('createDripSchedule', () => {
    afterEach(() => jest.useRealTimers());

    it('Should schedule only steps 1, 4, 5 and 6, at +0h, +72h, +120h and +168h', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-11T10:00:00.000Z') });
        DemoDripSchedule.bulkCreate.mockImplementationOnce(async rows => rows);

        const rows = await db.createDripSchedule(42, 'dev@example.com');

        expect(DemoDripSchedule.bulkCreate).toHaveBeenCalledTimes(1);
        expect(rows).toEqual([
            { explorerId: 42, email: 'dev@example.com', step: 1, sendAt: new Date('2026-12-11T10:00:00.000Z'), skipped: false },
            { explorerId: 42, email: 'dev@example.com', step: 4, sendAt: new Date('2026-12-14T10:00:00.000Z'), skipped: false },
            { explorerId: 42, email: 'dev@example.com', step: 5, sendAt: new Date('2026-12-16T10:00:00.000Z'), skipped: false },
            { explorerId: 42, email: 'dev@example.com', step: 6, sendAt: new Date('2026-12-18T10:00:00.000Z'), skipped: false }
        ]);
    });
});

describe('claimDripEmail', () => {
    it('Should return true when this caller got the row (it was still unsent and not skipped)', async () => {
        DemoDripSchedule.update.mockResolvedValueOnce([1]);

        await expect(db.claimDripEmail(7)).resolves.toBe(true);

        expect(DemoDripSchedule.update).toHaveBeenCalledWith(
            { sentAt: expect.any(Date) },
            { where: { id: 7, sentAt: null, skipped: false } }
        );
    });

    it('Should return false when another caller already got the row', async () => {
        DemoDripSchedule.update.mockResolvedValueOnce([0]);

        await expect(db.claimDripEmail(7)).resolves.toBe(false);
    });
});

describe('releaseDripEmail', () => {
    it('Should make a claimed row pending again', async () => {
        DemoDripSchedule.update.mockResolvedValueOnce([1]);

        await db.releaseDripEmail(7);

        expect(DemoDripSchedule.update).toHaveBeenCalledWith({ sentAt: null }, { where: { id: 7 } });
    });
});

describe('skipDripEmail', () => {
    it('Should skip one pending row, leaving the explorer\'s other rows alone', async () => {
        DemoDripSchedule.update.mockResolvedValueOnce([1]);

        await expect(db.skipDripEmail(7)).resolves.toBe(1);

        expect(DemoDripSchedule.update).toHaveBeenCalledWith(
            { skipped: true },
            { where: { id: 7, sentAt: null, skipped: false } }
        );
    });
});

describe('getPendingDripEmails', () => {
    it('Should load each explorer with its plan, to tell expiring demos from permanent ones', async () => {
        DemoDripSchedule.findAll.mockResolvedValueOnce([]);

        await db.getPendingDripEmails();

        const { include } = DemoDripSchedule.findAll.mock.calls[0][0];
        expect(include[0].include).toEqual(expect.arrayContaining([
            expect.objectContaining({
                as: 'stripeSubscription',
                include: [expect.objectContaining({ as: 'stripePlan' })]
            })
        ]));
    });
});
