/**
 * @fileoverview OpsGenie alerting integration.
 * Creates incidents for critical errors and system events.
 * @module lib/opsgenie
 */

const { getNodeEnv, getOpsgenieApiKey } = require('./env');
const logger = require('./logger');
const redis = require('./redis');
const { withTimeout } = require('./utils');
const axios = require('axios');

const REQUEST_TIMEOUT_MS = 10 * 1000;
const REDIS_TIMEOUT_MS = 1000;
const CLOSED_TTL_SECONDS = 60 * 60;

/**
 * Redis key remembering that OpsGenie accepted a close for this alias.
 * @param {string} alias - Dedup alias of the alert
 * @returns {string} Redis key
 */
const closedKey = alias => `opsgenie:closed:${alias}`;

/**
 * Runs a Redis command without ever blocking or failing alerting: the shared
 * client waits forever when Redis is down, which is itself something we page for.
 * @param {Function} command - Function returning the Redis promise
 * @returns {Promise<*>} Command result, or undefined if it failed or timed out
 */
const tryRedis = async command => {
    try {
        return await withTimeout(command(), REDIS_TIMEOUT_MS);
    } catch (error) {
        logger.warn('OpsGenie alert state unavailable in Redis', { error: error.message });
        return undefined;
    }
};

/**
 * Extracts OpsGenie's rate limit headers from a failed request, for logging.
 * @param {Error} error - Axios error
 * @returns {Object} Rate limit state, reason and period
 */
const rateLimitInfo = error => {
    const headers = error.response?.headers || {};
    return {
        rateLimitState: headers['x-ratelimit-state'],
        rateLimitReason: headers['x-ratelimit-reason'],
        rateLimitPeriod: headers['x-ratelimit-period-in-sec']
    };
};

/**
 * Creates an alert/incident in OpsGenie.
 * In development mode or without API key, logs the incident instead.
 * @param {string} message - Short alert message/title
 * @param {string} description - Detailed description of the incident
 * @param {string} [priority='P1'] - Priority level (P1-P5, P1 being highest)
 * @param {Object} [options] - Additional options
 * @param {string} [options.alias] - Deduplication key. If set, OpsGenie will count subsequent alerts
 *   with the same alias as the same incident instead of creating new ones.
 * @returns {Promise<Object>|undefined} Axios response or undefined in dev mode
 */
const createIncident = async (message, description, priority = 'P1', options = {}) => {
    if (getNodeEnv() === 'development' || !getOpsgenieApiKey()) {
        logger.info('Development environment (no OpsGenie API key) - skipping OpsGenie incident creation');
        return logger.info({ message, description, priority });
    }

    const data = {
        message,
        description,
        priority,
        tags: ['api']
    };

    if (options.alias)
        data.alias = options.alias;

    try {
        return await axios({
            method: 'POST',
            url: 'https://api.opsgenie.com/v2/alerts',
            headers: {
                'Authorization': `GenieKey ${getOpsgenieApiKey()}`,
            },
            data,
            timeout: REQUEST_TIMEOUT_MS
        });
    } catch (error) {
        logger.error('Failed to create OpsGenie incident', {
            error: error.message,
            status: error.response?.status,
            statusText: error.response?.statusText,
            message,
            description,
            priority,
            alias: options.alias,
            ...rateLimitInfo(error)
        });
        // Return undefined to indicate failure, but don't throw to prevent job failure
        return undefined;
    } finally {
        // After the page, so paging never waits on Redis. Also when the page failed:
        // OpsGenie may have processed it anyway, and the next close must go out.
        if (options.alias)
            await tryRedis(() => redis.del(closedKey(options.alias)));
    }
};

/**
 * Closes an OpsGenie alert by alias. OpsGenie returns 202 ("Request will be
 * processed") for open, already-closed and non-existent aliases alike, but every
 * close counts towards the rate limit shared with alert creation. An accepted
 * close is therefore remembered in Redis and not sent again for an hour, unless
 * createIncident is called for the same alias in between. If Redis is
 * unavailable the close is sent. Logs in dev mode instead of calling the API.
 * @param {string} alias - Dedup alias of the alert to close
 * @param {Object} [options]
 * @param {string} [options.note] - Optional note to attach on close
 * @returns {Promise<Object>|undefined} Axios response, or undefined in dev/error mode or when already closed
 */
const closeIncident = async (alias, options = {}) => {
    if (getNodeEnv() === 'development' || !getOpsgenieApiKey()) {
        logger.info('Development environment (no OpsGenie API key) - skipping OpsGenie close', { alias });
        return;
    }

    if (await tryRedis(() => redis.get(closedKey(alias))))
        return;

    try {
        const response = await axios({
            method: 'POST',
            url: `https://api.opsgenie.com/v2/alerts/${encodeURIComponent(alias)}/close?identifierType=alias`,
            headers: {
                'Authorization': `GenieKey ${getOpsgenieApiKey()}`,
            },
            data: options.note ? { note: options.note, source: 'queueMonitoring' } : { source: 'queueMonitoring' },
            timeout: REQUEST_TIMEOUT_MS
        });
        await tryRedis(() => redis.set(closedKey(alias), '1', 'EX', CLOSED_TTL_SECONDS));
        return response;
    } catch (error) {
        logger.error('Failed to close OpsGenie incident', {
            error: error.message,
            status: error.response?.status,
            statusText: error.response?.statusText,
            alias,
            ...rateLimitInfo(error)
        });
        return undefined;
    }
};

module.exports = {
    createIncident,
    closeIncident
};
