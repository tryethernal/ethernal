/**
 * @fileoverview Normalises the `from` / `to` query parameters of date-based read routes.
 * Only for routes where those parameters are dates: elsewhere they are block numbers or addresses.
 * @module lib/dateRange
 */

const { managedError } = require('./errors');

// Ethereum's launch: an earlier `from` means "all time", which the queries map to the first block
const EARLIEST_DATE = Date.parse('2015-07-30T00:00:00.000Z');
const ALL_TIME = new Date(0).toISOString();

/**
 * Parses a date query parameter.
 * @param {*} value - Raw query value
 * @returns {number} Milliseconds since epoch, NaN if it is not a date
 */
const parseDate = (value) => typeof value === 'string' ? new Date(value).getTime() : NaN;

/**
 * Express middleware: answers 400 to an invalid date, caps `to` at the end of today (UTC) and turns a
 * `from` older than Ethereum into "all time". Absent or empty parameters are left to the route.
 * @param {Object} req - Express request
 * @param {Object} res - Express response
 * @param {Function} next - Express next callback
 * @returns {*} Result of `next`, or the 400 response
 */
const dateRange = (req, res, next) => {
    const startOfToday = new Date().setUTCHours(0, 0, 0, 0);
    const endOfToday = new Date().setUTCHours(23, 59, 59, 999);
    const normalised = {};

    for (const key of ['from', 'to']) {
        const value = req.query[key];
        if (value === undefined || value === '')
            continue;

        let time = parseDate(value);
        if (Number.isNaN(time))
            return managedError(new Error('Invalid date.'), req, res);

        if (key === 'to')
            time = Math.min(time, endOfToday);
        else if (time > endOfToday)
            time = startOfToday;

        normalised[key] = key === 'from' && time < EARLIEST_DATE ? ALL_TIME : new Date(time).toISOString();
    }

    Object.assign(req.query, normalised);
    return next();
};

module.exports = { dateRange };
