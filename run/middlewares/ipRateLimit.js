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
const { withTimeout } = require('../lib/utils');
const { getClientIp, getRateLimitKey, isOwnProxyAddress } = require('../lib/clientIp');

/** How long to wait for Redis before giving up and letting the request through. */
const REDIS_TIMEOUT_MS = 1000;

/**
 * Builds a middleware allowing `max` requests per `windowMs` for each client IP.
 * Over the limit it answers 429 with a Retry-After header.
 * If Redis cannot be reached, or does not answer within a second, the request is let through and the error
 * is logged: this limit exists to stop bulk abuse, and must not turn a Redis hiccup into an outage of the
 * signup flow. The timeout matters because the shared Redis client retries forever (BullMQ needs
 * `maxRetriesPerRequest: null`), so during an outage a command waits instead of failing.
 * If the client address is one of our own proxies (Fly's proxy, 6PN), the real address was lost on the way:
 * counting it would put every visitor in one bucket, so the request is let through and a warning is logged.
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
        const ip = req.ip || getClientIp(req);
        if (isOwnProxyAddress(ip)) {
            logger.warn(`Rate limit "${name}" skipped: the client address ${ip} is one of our own proxies, so the real client address was lost (proxy misconfiguration?)`, {
                location: 'middlewares.ipRateLimit', name, ip
            });
            return next();
        }

        let info;
        try {
            info = await withTimeout(limiter.limitWithInfo(getRateLimitKey(req)), REDIS_TIMEOUT_MS);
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
