/**
 * @fileoverview Tests for lib/syncStopped: why a subscription that just ended stopped.
 */

const { TRIAL_ENDED, PLAN_ENDED, getEndReason } = require('../../lib/syncStopped');

const TRIAL_END = 1_800_000_000;
const MONTH = 30 * 24 * 3600;

describe('getEndReason', () => {
    it('Should say the trial ended when our record is a trial without a card', () => {
        expect(getEndReason({ status: 'trial' }, { trial_end: null, ended_at: TRIAL_END })).toEqual(TRIAL_ENDED);
    });

    it('Should say the trial ended when our record is a trial with a card', () => {
        expect(getEndReason({ status: 'trial_with_card' }, { trial_end: null, ended_at: TRIAL_END })).toEqual(TRIAL_ENDED);
    });

    it('Should say the trial ended when Stripe ended the subscription at the end of its trial', () => {
        expect(getEndReason({ status: 'active' }, { trial_end: TRIAL_END, ended_at: TRIAL_END + 2 })).toEqual(TRIAL_ENDED);
    });

    it('Should say the trial ended when the trial was cancelled before its end (record shows pending cancelation)', () => {
        expect(getEndReason({ status: 'pending_cancelation' }, { trial_end: TRIAL_END, canceled_at: TRIAL_END - 86400, ended_at: TRIAL_END })).toEqual(TRIAL_ENDED);
    });

    it('Should say the plan ended when the subscription ended long after its trial', () => {
        expect(getEndReason({ status: 'pending_cancelation' }, { trial_end: TRIAL_END, ended_at: TRIAL_END + MONTH })).toEqual(PLAN_ENDED);
    });

    it('Should say the plan ended for a subscription that never had a trial', () => {
        expect(getEndReason({ status: 'active' }, { trial_end: null, ended_at: TRIAL_END })).toEqual(PLAN_ENDED);
    });
});
