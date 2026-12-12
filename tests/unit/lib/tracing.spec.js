import { isTracingEnabled, shouldPushTraces } from '@/lib/tracing.js';

describe('isTracingEnabled', () => {
    it.each(['hardhat', 'other', 'geth', true])('Should be on for %p', value => {
        expect(isTracingEnabled(value)).toBe(true);
    });

    it.each(['disabled', null, undefined, '', false])('Should be off for %p', value => {
        expect(isTracingEnabled(value)).toBe(false);
    });
});

describe('shouldPushTraces', () => {
    it.each(['hardhat', 'other'])('Should push for "%s"', value => {
        expect(shouldPushTraces(value)).toBe(true);
    });

    it.each(['disabled', 'geth', null, undefined, true])('Should not push for %p', value => {
        expect(shouldPushTraces(value)).toBe(false);
    });
});
