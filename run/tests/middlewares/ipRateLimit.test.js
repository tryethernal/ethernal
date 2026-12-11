const mockLimitWithInfo = jest.fn();
const mockRedisRateLimiter = jest.fn().mockImplementation(() => ({ limitWithInfo: mockLimitWithInfo }));
jest.mock('rolling-rate-limiter', () => ({
    RedisRateLimiter: function(...args) { return mockRedisRateLimiter(...args); }
}));
jest.mock('../../lib/redis', () => ({ redis: true }));
jest.mock('../../lib/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const logger = require('../../lib/logger');
const ipRateLimit = require('../../middlewares/ipRateLimit');

const options = { name: 'test', windowMs: 60000, max: 3, message: 'Slow down.' };
const run = async (middleware, req) => {
    const res = { set: jest.fn(), status: jest.fn().mockReturnThis(), send: jest.fn() };
    const next = jest.fn();
    await middleware(req, res, next);
    return { res, next };
};

beforeEach(() => {
    jest.clearAllMocks();
    mockLimitWithInfo.mockResolvedValue({ blocked: false });
});

describe('ipRateLimit', () => {
    it('Should build a Redis limiter with the window, the maximum and a namespace of its own', () => {
        ipRateLimit(options);

        expect(mockRedisRateLimiter).toHaveBeenCalledWith({
            client: { redis: true },
            namespace: 'ip-rate-limit:test',
            interval: 60000,
            maxInInterval: 3
        });
    });

    it('Should let a request through when the client is under the limit', async () => {
        const { res, next } = await run(ipRateLimit(options), { ip: '8.8.4.4' });

        expect(next).toHaveBeenCalledWith();
        expect(res.status).not.toHaveBeenCalled();
        expect(mockLimitWithInfo).toHaveBeenCalledWith('8.8.4.4');
    });

    it('Should answer 429 with Retry-After (rounded up to whole seconds) when over the limit', async () => {
        mockLimitWithInfo.mockResolvedValueOnce({ blocked: true, millisecondsUntilAllowed: 1500 });

        const { res, next } = await run(ipRateLimit(options), { ip: '8.8.4.4' });

        expect(next).not.toHaveBeenCalled();
        expect(res.set).toHaveBeenCalledWith('Retry-After', '2');
        expect(res.status).toHaveBeenCalledWith(429);
        expect(res.send).toHaveBeenCalledWith('Slow down.');
    });

    it('Should count IPv6 clients per /64', async () => {
        await run(ipRateLimit(options), { ip: '2001:db8:aaaa:bbbb:1:2:3:4' });

        expect(mockLimitWithInfo).toHaveBeenCalledWith('2001:db8:aaaa:bbbb::/64');
    });

    it('Should let the request through, and log it as an error, when Redis cannot be reached', async () => {
        mockLimitWithInfo.mockRejectedValueOnce(new Error('ECONNREFUSED'));

        const { res, next } = await run(ipRateLimit(options), { ip: '8.8.4.4' });

        expect(next).toHaveBeenCalledWith();
        expect(res.status).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'), expect.objectContaining({ location: 'middlewares.ipRateLimit', name: 'test' }));
    });
});
