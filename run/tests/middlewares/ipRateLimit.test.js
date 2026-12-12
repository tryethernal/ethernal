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

    it('Should let the request through when Redis hangs instead of failing (the shared client retries forever), after 1 second', async () => {
        jest.useFakeTimers();
        try {
            mockLimitWithInfo.mockReturnValueOnce(new Promise(() => {}));

            const pending = run(ipRateLimit(options), { ip: '8.8.4.4' });
            await jest.advanceTimersByTimeAsync(999);
            const early = await Promise.race([pending, Promise.resolve('still waiting')]);
            expect(early).toEqual('still waiting');

            await jest.advanceTimersByTimeAsync(1);
            const { res, next } = await pending;

            expect(next).toHaveBeenCalledWith();
            expect(res.status).not.toHaveBeenCalled();
            expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Timed out'), expect.objectContaining({ location: 'middlewares.ipRateLimit', name: 'test' }));
        } finally {
            jest.useRealTimers();
        }
    });

    describe.each([
        ['Fly proxy', '172.16.20.98'],
        ['Fly proxy outside 172.16.0.0/16', '172.19.3.7'],
        ['Caddy over 6PN', 'fdaa:0:1234:a7b:1c3:abcd:1234:2']
    ])('when the client address is our own proxy (%s)', (_label, ip) => {
        it('Should skip the limit, let the request through and log a warning, so a misconfigured proxy never throttles real users', async () => {
            mockLimitWithInfo.mockResolvedValue({ blocked: true, millisecondsUntilAllowed: 1000 });

            const { res, next } = await run(ipRateLimit(options), { ip });

            expect(mockLimitWithInfo).not.toHaveBeenCalled();
            expect(next).toHaveBeenCalledWith();
            expect(res.status).not.toHaveBeenCalled();
            expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('proxy'), expect.objectContaining({ location: 'middlewares.ipRateLimit', name: 'test', ip }));
        });
    });
});
