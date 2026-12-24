require('../mocks/lib/queue');
require('../mocks/lib/firebase');
const { Explorer } = require('../mocks/models');

const redis = require('../../lib/redis');
const { classifyRpcError, reportRpcFailure, resetRpcFailures, SYNC_FAILURE_THRESHOLD } = require('../../lib/syncHelpers');

describe('syncHelpers', () => {
    describe('SYNC_FAILURE_THRESHOLD', () => {
        it('Should export the sync failure threshold constant', () => {
            expect(SYNC_FAILURE_THRESHOLD).toBe(3);
        });
    });

    describe('reportRpcFailure', () => {
        /** Keys set with NX stay until their time to live is over */
        const keys = new Map();
        beforeEach(() => {
            keys.clear();
            jest.useFakeTimers();
            redis.set.mockImplementation(async (key, value, ex, ttl, nx) => {
                if (nx === 'NX' && keys.get(key) > Date.now()) return null;
                keys.set(key, Date.now() + ttl * 1000);
                return 'OK';
            });
        });
        afterEach(() => jest.useRealTimers());

        const refused = () => new Error('Connection refused');
        const running = id => ({ id, shouldSync: true, incrementSyncFailures: jest.fn().mockResolvedValue({ disabled: false, attempts: 1 }) });

        it('Should count 50 failures of requests in flight together once', async () => {
            const explorer = running(1);

            const results = await Promise.all(Array.from({ length: 50 }, () => reportRpcFailure(refused(), explorer, 'blockSync', 123)));

            expect(explorer.incrementSyncFailures).toHaveBeenCalledTimes(1);
            expect(results.every(result => !result.shouldStop)).toBe(true);
        });

        it('Should count again a minute later, not before', async () => {
            const explorer = running(1);
            await reportRpcFailure(refused(), explorer, 'blockSync', 123);

            jest.advanceTimersByTime(59000);
            await reportRpcFailure(refused(), explorer, 'receiptSync', 123);
            expect(explorer.incrementSyncFailures).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(2000);
            await reportRpcFailure(refused(), explorer, 'blockSync', 123);
            expect(explorer.incrementSyncFailures).toHaveBeenCalledTimes(2);
        });

        it('Should count each explorer on its own', async () => {
            const [first, second] = [running(1), running(2)];

            await reportRpcFailure(refused(), first, 'blockSync', 123);
            await reportRpcFailure(refused(), second, 'blockSync', 456);

            expect(second.incrementSyncFailures).toHaveBeenCalledTimes(1);
        });

        it('Should not count rate-limited errors as failures', async () => {
            const error = new Error('Rate limited');
            const explorer = {
                id: 1,
                shouldSync: true,
                incrementSyncFailures: jest.fn()
            };

            const result = await reportRpcFailure(error, explorer, 'blockSync', 123);

            expect(result.shouldStop).toBe(false);
            expect(result.message).toBeNull();
            expect(explorer.incrementSyncFailures).not.toHaveBeenCalled();
        });

        it('Should not count timeout errors as failures', async () => {
            const error = new Error('Timed out after 30000ms');
            const explorer = {
                id: 1,
                shouldSync: true,
                incrementSyncFailures: jest.fn()
            };

            const result = await reportRpcFailure(error, explorer, 'blockSync', 123);

            expect(result.shouldStop).toBe(false);
            expect(result.message).toBeNull();
            expect(explorer.incrementSyncFailures).not.toHaveBeenCalled();
        });

        it('Should count other RPC errors as failures', async () => {
            const error = new Error('Connection refused');
            const explorer = {
                id: 1,
                shouldSync: true,
                incrementSyncFailures: jest.fn().mockResolvedValue({ disabled: false, attempts: 1 })
            };

            const result = await reportRpcFailure(error, explorer, 'blockSync', 123);

            expect(result.shouldStop).toBe(false);
            expect(result.message).toBeNull();
            expect(explorer.incrementSyncFailures).toHaveBeenCalledWith('rpc_error');
        });

        it('Should return shouldStop=true when explorer is auto-disabled', async () => {
            const error = new Error('Connection refused');
            const explorer = {
                id: 1,
                shouldSync: true,
                incrementSyncFailures: jest.fn().mockResolvedValue({ disabled: true, attempts: 3 })
            };

            const result = await reportRpcFailure(error, explorer, 'blockSync', 123);

            expect(result.shouldStop).toBe(true);
            expect(result.message).toBe('Sync disabled due to repeated RPC failures');
        });

        it('Should not report if explorer is null', async () => {
            const error = new Error('Connection refused');

            const result = await reportRpcFailure(error, null, 'blockSync', 123);

            expect(result.shouldStop).toBe(false);
            expect(result.message).toBeNull();
        });

        it('Should not report if explorer.shouldSync is false', async () => {
            const error = new Error('Connection refused');
            const explorer = {
                id: 1,
                shouldSync: false,
                incrementSyncFailures: jest.fn()
            };

            const result = await reportRpcFailure(error, explorer, 'blockSync', 123);

            expect(result.shouldStop).toBe(false);
            expect(result.message).toBeNull();
            expect(explorer.incrementSyncFailures).not.toHaveBeenCalled();
        });

        it('Should handle incrementSyncFailures errors gracefully', async () => {
            const error = new Error('Connection refused');
            const explorer = {
                id: 1,
                shouldSync: true,
                incrementSyncFailures: jest.fn().mockRejectedValue(new Error('DB error'))
            };

            // Should not throw
            const result = await reportRpcFailure(error, explorer, 'blockSync', 123);

            expect(result.shouldStop).toBe(false);
            expect(result.message).toBeNull();
        });
    });

    describe('classifyRpcError', () => {
        const jsonError = (code, message) => Object.assign(new Error('processing response error'), { error: { code, message } });

        it.each([
            ['an HTTP 429, as ethers reports it', Object.assign(new Error('failed response (requestBody="{}", code=SERVER_ERROR)'), { code: 'SERVER_ERROR' })],
            ['JSON code -32005', jsonError(-32005, 'limit exceeded')],
            ['JSON code -32029', jsonError(-32029, 'slow down')],
            ['a rate limit message under another code', jsonError(-32000, 'Your app has exceeded its compute units per second capacity')],
            ['a too many requests message', jsonError(-32603, 'Too Many Requests')]
        ])('Should see %s as rate limiting', (_, error) => {
            expect(classifyRpcError(error)).toEqual('rateLimited');
        });

        it.each([502, 503, 504, 520, 521, 522, 523, 524])('Should see a gateway HTTP %i as a timeout', status => {
            expect(classifyRpcError(Object.assign(new Error(`bad response (status=${status})`), { code: 'SERVER_ERROR', status }))).toEqual('timeout');
        });

        it('Should see the captured gateway 503 as a timeout', () => {
            const body = '{"ok":false,"error":"upstream_unavailable"}';
            const error = Object.assign(new Error(`bad response (status=503, body=${JSON.stringify(body)}, code=SERVER_ERROR)`), { code: 'SERVER_ERROR', status: 503, body });

            expect(classifyRpcError(error)).toEqual('timeout');
        });

        it('Should see an ethers timeout as a timeout', () => {
            expect(classifyRpcError(Object.assign(new Error('timeout (code=TIMEOUT)'), { code: 'TIMEOUT' }))).toEqual('timeout');
        });

        it('Should see a call on a dropped WebSocket connection as a timeout', () => {
            expect(classifyRpcError(Object.assign(new Error('WebSocket connection closed'), { code: 'TRANSIENT_RPC_ERROR' }))).toEqual('timeout');
        });

        it.each([
            ['HTTP 401', Object.assign(new Error('bad response (status=401)'), { code: 'SERVER_ERROR', status: 401 })],
            ['HTTP 403', Object.assign(new Error('bad response (status=403)'), { code: 'SERVER_ERROR', status: 403 })],
            ['HTTP 404', Object.assign(new Error('bad response (status=404)'), { code: 'SERVER_ERROR', status: 404 })],
            ['HTTP 500', Object.assign(new Error('bad response (status=500)'), { code: 'SERVER_ERROR', status: 500 })],
            ['HTTP 530', Object.assign(new Error('bad response (status=530)'), { code: 'SERVER_ERROR', status: 530 })],
            ['a refused connection', Object.assign(new Error('missing response (serverError={"code":"ECONNREFUSED"})'), { code: 'SERVER_ERROR' })],
            ['a block size limit', jsonError(-32603, 'block size limit exceeded')]
        ])('Should see %s as a failure', (_, error) => {
            expect(classifyRpcError(error)).toEqual('failure');
        });
    });

    describe('resetRpcFailures', () => {
        beforeEach(() => { Explorer.update = jest.fn(); });

        it('Should reset a non zero failure count without loading the model', async () => {
            await resetRpcFailures({ id: 1, syncFailedAttempts: 2 });

            expect(Explorer.update).toHaveBeenCalledWith({ syncFailedAttempts: 0 }, { where: expect.objectContaining({ id: 1 }) });
        });

        it('Should not write when there is nothing to reset', async () => {
            await resetRpcFailures({ id: 1, syncFailedAttempts: 0 });
            await resetRpcFailures(null);

            expect(Explorer.update).not.toHaveBeenCalled();
        });
    });
});
