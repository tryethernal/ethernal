require('../mocks/lib/env');
require('../mocks/lib/logger');
jest.mock('axios', () => jest.fn());
jest.mock('../../lib/redis', () => ({ get: jest.fn(), set: jest.fn(), del: jest.fn() }));

const axios = require('axios');
const redis = require('../../lib/redis');
const logger = require('../../lib/logger');
const { getNodeEnv, getOpsgenieApiKey } = require('../../lib/env');
const { createIncident, closeIncident } = require('../../lib/opsgenie');

const HOUR = 60 * 60 * 1000;
const refused = () => Object.assign(new Error('Request failed with status code 429'), {
    response: {
        status: 429,
        statusText: 'Too Many Requests',
        headers: {
            'x-ratelimit-state': 'THROTTLED',
            'x-ratelimit-reason': 'ACCOUNT',
            'x-ratelimit-period-in-sec': '60'
        }
    }
});
const page = alias => createIncident('Title', 'Description', 'P1', { alias });

let store;

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    store = new Map();
    getNodeEnv.mockReturnValue('production');
    getOpsgenieApiKey.mockReturnValue('key');
    axios.mockReset().mockResolvedValue({ status: 202 });
    redis.get.mockReset().mockImplementation(async key => {
        const entry = store.get(key);
        return entry && entry.expiresAt > Date.now() ? entry.value : null;
    });
    redis.set.mockReset().mockImplementation(async (key, value, mode, ttl) => {
        expect(mode).toBe('EX');
        store.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
        return 'OK';
    });
    redis.del.mockReset().mockImplementation(async key => Number(store.delete(key)));
});

afterEach(() => jest.useRealTimers());

describe('closeIncident', () => {
    it('Should not close the same alert again until an hour has passed', async () => {
        await closeIncident('a');
        await closeIncident('a');
        expect(axios).toHaveBeenCalledTimes(1);

        jest.setSystemTime(Date.now() + HOUR + 1);
        await closeIncident('a');
        expect(axios).toHaveBeenCalledTimes(2);
    });

    it('Should track each alert separately', async () => {
        await closeIncident('a');
        await closeIncident('b');
        expect(axios).toHaveBeenCalledTimes(2);
    });

    it('Should close again after the alert was raised in between', async () => {
        await page('a');
        await closeIncident('a');
        await page('a');
        await closeIncident('a');

        const urls = axios.mock.calls.map(([request]) => request.url);
        expect(urls.filter(url => url.includes('/a/close'))).toHaveLength(2);
        expect(urls).toHaveLength(4);
    });

    it('Should retry a refused close and log the rate limit details', async () => {
        axios.mockRejectedValueOnce(refused());
        await expect(closeIncident('a')).resolves.toBeUndefined();
        expect(logger.error).toHaveBeenCalledWith('Failed to close OpsGenie incident', expect.objectContaining({
            status: 429,
            rateLimitState: 'THROTTLED',
            rateLimitReason: 'ACCOUNT',
            rateLimitPeriod: '60'
        }));

        await closeIncident('a');
        expect(axios).toHaveBeenCalledTimes(2);
    });
});

describe('createIncident', () => {
    it('Should not throw when refused, and let the next close through', async () => {
        await closeIncident('a');
        axios.mockRejectedValueOnce(refused());
        await expect(page('a')).resolves.toBeUndefined();
        expect(logger.error).toHaveBeenCalledWith('Failed to create OpsGenie incident', expect.objectContaining({
            rateLimitReason: 'ACCOUNT'
        }));

        await closeIncident('a');
        expect(axios).toHaveBeenCalledTimes(3);
    });

    it('Should send the page before touching Redis', async () => {
        await page('a');
        expect(redis.get).not.toHaveBeenCalled();
        expect(redis.set).not.toHaveBeenCalled();
        expect(axios.mock.invocationCallOrder[0]).toBeLessThan(redis.del.mock.invocationCallOrder[0]);
    });
});

describe('when Redis is unavailable', () => {
    it.each([
        ['rejects', () => Promise.reject(new Error('down'))],
        ['never answers', () => new Promise(() => {})]
    ])('Should still page and close when Redis %s', async (_, command) => {
        redis.get.mockImplementation(command);
        redis.set.mockImplementation(command);
        redis.del.mockImplementation(command);

        const paged = page('a');
        await jest.advanceTimersByTimeAsync(1000);
        await expect(paged).resolves.toEqual({ status: 202 });

        const closed = closeIncident('a');
        await jest.advanceTimersByTimeAsync(2000);
        await expect(closed).resolves.toEqual({ status: 202 });

        expect(axios).toHaveBeenCalledTimes(2);
    });
});

describe('when alerting is disabled', () => {
    it.each([
        ['in development', () => getNodeEnv.mockReturnValue('development')],
        ['without an API key', () => getOpsgenieApiKey.mockReturnValue(undefined)]
    ])('Should not call OpsGenie or Redis %s', async (_, disable) => {
        disable();
        await page('a');
        await closeIncident('a');
        expect(axios).not.toHaveBeenCalled();
        expect(redis.get).not.toHaveBeenCalled();
        expect(redis.del).not.toHaveBeenCalled();
    });
});
