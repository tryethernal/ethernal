/**
 * @fileoverview Per-client-IP rate limit, shared by all API machines through Redis.
 * Unlike express-rate-limit's default in-memory store, counts survive deploys (CI cuts a release every
 * hour when develop moves) and are not multiplied by the number of API machines, which matters for hourly
 * and daily windows. Clients are identified by `getRateLimitKey` (IPv6 counted per /64).
 * @module middlewares/ipRateLimit
 */

const { RedisRateLimiter } = require('rolling-rate-limiter');
const redis = require('../lib/redis');
const logger = require('../lib/logger');
const { getRateLimitKey } = require('../lib/clientIp');

/**
 * Builds a middleware allowing `max` requests per `windowMs` for each client IP.
 * Over the limit it answers 429 with a Retry-After header.
 * If Redis cannot be reached the request is let through and the error is logged: this limit exists to
 * stop bulk abuse, and must not turn a Redis hiccup into an outage of the signup flow.
 *
 * @param {Object} options
 * @param {string} options.name - Unique name; part of the Redis key
 * @param {number} options.windowMs - Window length in milliseconds
 * @param {number} options.max - Requests allowed per client in the window
 * @param {string} options.message - Response body when limited
 * @returns {import('express').RequestHandler} Express middleware
 */
module.exports = ({ name, windowMs, max, message }) => {
    const limiter = new RedisRateLimiter({
        client: redis,
        namespace: `ip-rate-limit:${name}`,
        interval: windowMs,
        maxInInterval: max
    });

    return async (req, res, next) => {
        let info;
        try {
            info = await limiter.limitWithInfo(getRateLimitKey(req));
        } catch (error) {
            logger.error(`Rate limit "${name}" could not be checked, letting the request through: ${error.message}`, {
                location: 'middlewares.ipRateLimit', name, error
            });
            return next();
        }

        if (!info.blocked)
            return next();

        res.set('Retry-After', String(Math.max(1, Math.ceil(info.millisecondsUntilAllowed / 1000))));
        return res.status(429).send(message);
    };
};
