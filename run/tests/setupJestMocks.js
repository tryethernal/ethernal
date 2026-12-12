jest.mock('ioredis');
jest.mock('@sentry/node');
// Rate limits are backed by Redis; unless a test says otherwise nobody is ever limited.
jest.mock('rolling-rate-limiter', () => {
    // One shared limitWithInfo so a test can decide who gets limited: require('rolling-rate-limiter').__limitWithInfo
    const limitWithInfo = jest.fn().mockResolvedValue({ blocked: false });
    return {
        __limitWithInfo: limitWithInfo,
        RedisRateLimiter: jest.fn().mockImplementation(() => ({
            limit: jest.fn(),
            wouldLimitWithInfo: jest.fn(),
            limitWithInfo
        }))
    };
});
require('./mocks/lib/queue');
