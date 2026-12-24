/**
 * @fileoverview One RPC request at a time after a timeout, until one succeeds.
 */
const redis = require('../../lib/redis');
const { callSlowAware } = require('../../lib/slowRpc');

/** A Redis with just the commands used here; expiry is not simulated */
const store = new Map();

beforeEach(() => {
    store.clear();
    redis.get.mockImplementation(async key => store.get(key) || null);
    redis.set.mockImplementation(async (key, value, ex, ttl, nx) => {
        if (nx && store.has(key)) return null;
        store.set(key, value);
        return 'OK';
    });
    redis.del.mockImplementation(async (...keys) => keys.forEach(key => store.delete(key)));
});

const timesOut = () => Promise.reject(new Error('Timed out after 30000 ms.'));
const heldBack = expect.objectContaining({ message: 'Rate limited', heldBack: true });

describe('callSlowAware', () => {
    it('Should let a workspace try one call at a time after a timeout', async () => {
        await expect(callSlowAware(1, 'block', timesOut)).rejects.toThrow('Timed out');

        const probe = jest.fn(timesOut), other = jest.fn(timesOut);
        await expect(callSlowAware(1, 'block', probe)).rejects.toThrow('Timed out');
        await expect(callSlowAware(1, 'block', other)).rejects.toEqual(heldBack);

        expect(probe).toHaveBeenCalled();
        expect(other).not.toHaveBeenCalled();
    });

    it('Should lift the limit once a call succeeds', async () => {
        await expect(callSlowAware(1, 'block', timesOut)).rejects.toThrow('Timed out');
        await callSlowAware(1, 'block', async () => 'block');

        const calls = [jest.fn(async () => 1), jest.fn(async () => 2)];
        await Promise.all(calls.map(call => callSlowAware(1, 'block', call)));

        calls.forEach(call => expect(call).toHaveBeenCalled());
    });

    it('Should not limit other workspaces or other kinds of calls', async () => {
        await expect(callSlowAware(1, 'block', timesOut)).rejects.toThrow('Timed out');
        await expect(callSlowAware(1, 'block', timesOut)).rejects.toThrow('Timed out');

        expect(await callSlowAware(2, 'block', async () => 'a')).toEqual('a');
        expect(await callSlowAware(1, 'receipt', async () => 'b')).toEqual('b');
    });

    it('Should not limit a workspace for errors other than timeouts', async () => {
        await expect(callSlowAware(1, 'block', () => Promise.reject(new Error('Rate limited')))).rejects.toThrow();

        expect(store.size).toEqual(0);
    });
});
