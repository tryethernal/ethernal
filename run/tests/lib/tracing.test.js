/**
 * @fileoverview Tests for the shared "is tracing on" rule.
 */
const { isTracingEnabled, TRACING_ENABLED_SQL } = require('../../lib/tracing');

describe('isTracingEnabled', () => {
    it.each(['hardhat', 'other', 'geth'])('Should be on for "%s"', value => {
        expect(isTracingEnabled(value)).toBe(true);
    });

    it.each(['disabled', null, undefined, ''])('Should be off for %p', value => {
        expect(isTracingEnabled(value)).toBe(false);
    });
});

describe('TRACING_ENABLED_SQL', () => {
    it('Should only be true for the values that mean on', () => {
        expect(TRACING_ENABLED_SQL).toEqual("CASE WHEN tracing IN ('hardhat', 'other', 'geth') THEN true ELSE false END");
    });
});
