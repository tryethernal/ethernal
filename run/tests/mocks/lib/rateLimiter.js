require('./rpc');
jest.mock('ioredis');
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
    }
});

