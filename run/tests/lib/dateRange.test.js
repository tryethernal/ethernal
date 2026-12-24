/**
 * @fileoverview Tests for the date range normalisation applied to date-based read routes.
 */

require('../mocks/lib/logger');

const { dateRange } = require('../../lib/dateRange');

const ALL_TIME = '1970-01-01T00:00:00.000Z';

/**
 * Runs the middleware on a query.
 * @param {Object} query - Request query
 * @returns {{query: Object, next: Function, status: Function, send: Function}} What happened
 */
const run = (query) => {
    const send = jest.fn();
    const status = jest.fn(() => ({ send }));
    const next = jest.fn();
    dateRange({ query, params: {} }, { status }, next);
    return { query, next, status, send };
};

describe('dateRange', () => {
    beforeAll(() => jest.useFakeTimers().setSystemTime(new Date('2026-03-10T12:00:00.000Z')));
    afterAll(() => jest.useRealTimers());

    it.each([
        [{ from: '2024-01-05', to: '2024-02-01' }, '2024-01-05T00:00:00.000Z', '2024-02-01T00:00:00.000Z'],
        [{ from: '2015-07-30', to: '2026-03-10' }, '2015-07-30T00:00:00.000Z', '2026-03-10T00:00:00.000Z'],
        [{ from: '0001-01-01', to: '9999-12-31' }, ALL_TIME, '2026-03-10T23:59:59.999Z'],
        [{ from: '1969-12-31', to: '2026-03-11' }, ALL_TIME, '2026-03-10T23:59:59.999Z'],
        [{ from: '2015-07-29', to: '2024-01-01' }, ALL_TIME, '2024-01-01T00:00:00.000Z'],
        [{ from: '2026-03-11', to: '2026-03-11' }, '2026-03-10T00:00:00.000Z', '2026-03-10T23:59:59.999Z']
    ])('normalises %p', (query, from, to) => {
        const result = run({ ...query });

        expect(result.next).toHaveBeenCalled();
        expect(result.query).toEqual({ from, to });
    });

    it.each([
        { from: 'yesterday', to: '2024-01-01' },
        { from: '2024-01-01', to: '2024-13-45' },
        { from: ['2024-01-01'], to: '2024-01-01' },
        { from: '2024-01-01', to: { a: 'b' } }
    ])('answers 400 for %p', (query) => {
        const result = run({ ...query });

        expect(result.status).toHaveBeenCalledWith(400);
        expect(result.send).toHaveBeenCalledWith('Invalid date.');
        expect(result.next).not.toHaveBeenCalled();
    });

    it('leaves absent and empty dates for the route to handle', () => {
        const result = run({ from: '' });

        expect(result.next).toHaveBeenCalled();
        expect(result.query).toEqual({ from: '' });
    });
});
