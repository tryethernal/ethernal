/**
 * @fileoverview A struggling RPC gets one request at a time, then more as requests succeed.
 */
const redis = require('../../lib/redis');
const { callSlowAware, heldBackDelay } = require('../../lib/slowRpc');

/** A Redis with just the commands used here. Expiry follows the (faked) clock */
const store = new Map();
const entry = key => {
    const found = store.get(key);
    if (found && found.expiresAt <= Date.now())
        store.delete(key);
    return store.get(key);
};
const members = key => {
    if (!entry(key))
        store.set(key, { value: new Map(), expiresAt: Infinity });
    return entry(key).value;
};
const score = (key, member) => entry(key) && entry(key).value.has(member) ? String(entry(key).value.get(member)) : null;
const commands = {
    zscore: async (key, member) => score(key, member),
    zmscore: async (key, ...wanted) => wanted.map(member => score(key, member)),
    zadd: async (key, ...args) => {
        const flags = [];
        while (['NX', 'XX', 'INCR'].includes(args[0]))
            flags.push(args.shift());
        const [score, member] = args;
        const exists = !!entry(key) && entry(key).value.has(member);
        if ((flags.includes('NX') && exists) || (flags.includes('XX') && !exists))
            return flags.includes('INCR') ? null : 0;
        const value = flags.includes('INCR') && exists ? members(key).get(member) + Number(score) : Number(score);
        members(key).set(member, value);
        return flags.includes('INCR') ? String(value) : exists ? 0 : 1;
    },
    zrem: async (key, member) => entry(key) && entry(key).value.delete(member) ? 1 : 0,
    zcard: async key => entry(key) ? entry(key).value.size : 0,
    zremrangebyscore: async (key, min, max) => {
        for (const [member, score] of entry(key) ? entry(key).value : [])
            if (score <= max)
                entry(key).value.delete(member);
    },
    expire: async (key, seconds) => { if (entry(key)) entry(key).expiresAt = Date.now() + seconds * 1000; },
    set: async (key, value, ex, ttl, nx) => {
        if (nx === 'NX' && entry(key))
            return null;
        store.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
        return 'OK';
    }
};
/** Like MULTI: the queued commands run with nothing in between */
const multi = () => {
    const queued = [];
    const chain = { exec: () => Promise.all(queued.map(run => run().then(result => [null, result]))) };
    for (const name of Object.keys(commands))
        chain[name] = (...args) => { queued.push(() => commands[name](...args)); return chain; };
    return chain;
};

beforeEach(() => {
    store.clear();
    jest.clearAllMocks();
    jest.useFakeTimers();
    for (const [name, command] of Object.entries(commands))
        redis[name].mockImplementation(command);
    redis.multi.mockImplementation(multi);
});
afterEach(() => jest.useRealTimers());

const gatewayError = () => Object.assign(new Error('bad response (status=503)'), { status: 503 });
const timeout = () => new Error('Timed out after 30000 ms.');
const heldBack = expect.objectContaining({ message: 'Rate limited', heldBack: true });
const minutes = n => jest.advanceTimersByTime(n * 60000);
const seconds = n => jest.advanceTimersByTime(n * 1000);

const fail = (error = gatewayError(), ws = 1) => expect(callSlowAware(ws, 'block', () => Promise.reject(error))).rejects.toBe(error);
const succeed = async (times = 1) => {
    for (let i = 0; i < times; i++)
        await callSlowAware(1, 'block', async () => 'block');
};

/** How many of 20 calls made at the same time reach the RPC. They end rate limited, which changes nothing */
async function allowed(ws = 1, kind = 'block') {
    const ends = [];
    const calls = Array.from({ length: 20 }, () => callSlowAware(ws, kind, () => new Promise((_, reject) => ends.push(reject))));
    const settled = Promise.allSettled(calls);
    for (let i = 0; i < 100; i++)
        await null;
    const reached = ends.length;
    ends.forEach(reject => reject(new Error('Rate limited')));
    await settled;
    return reached;
}

describe('callSlowAware', () => {
    it.each([
        ['a timeout', timeout()],
        ['a gateway 503', gatewayError()]
    ])('Should let one request at a time through after %s', async (_, error) => {
        expect(await allowed()).toEqual(20);

        await fail(error);

        expect(await allowed()).toEqual(1);
    });

    it('Should hold back without calling the RPC, and free the slot when the call ends', async () => {
        await fail();
        let end;
        const first = callSlowAware(1, 'block', () => new Promise(resolve => end = resolve));
        for (let i = 0; i < 20; i++)
            await null;
        const call = jest.fn();

        await expect(callSlowAware(1, 'block', call)).rejects.toEqual(heldBack);
        expect(call).not.toHaveBeenCalled();

        end('block');
        expect(await first).toEqual('block');
        await succeed();
    });

    it('Should allow more requests as they succeed, 1/limit at a time', async () => {
        await fail();

        await succeed(); // limit 2
        expect(await allowed()).toEqual(2);
        await succeed(3); // 2.5, 2.9, 3.24
        expect(await allowed()).toEqual(3);
        await succeed(3); // 3.55, 3.83, 4.09
        expect(await allowed()).toEqual(4);
    });

    it('Should halve the limit on a failure, never below 1', async () => {
        await fail();
        await succeed(7); // limit 4.09

        await fail(); // 2.05
        expect(await allowed()).toEqual(2);
        await fail(); // 1.02
        expect(await allowed()).toEqual(1);
        await fail();
        expect(await allowed()).toEqual(1);
    });

    it('Should halve once for requests that were in flight together', async () => {
        await fail();
        await succeed(7); // limit 4.09
        const ends = [];
        const burst = Array.from({ length: 4 }, () => callSlowAware(1, 'block', () => new Promise((_, reject) => ends.push(reject))));
        const settled = Promise.allSettled(burst);
        for (let i = 0; i < 100; i++)
            await null;

        // One after the other: failures handled at the very same time would read the same limit anyway
        for (const reject of ends) {
            reject(gatewayError());
            for (let i = 0; i < 100; i++)
                await null;
        }
        await settled;

        expect(ends).toHaveLength(4);
        expect(await allowed()).toEqual(2);
    });

    it('Should count requests sent before the limit as one burst', async () => {
        const ends = [];
        const burst = Array.from({ length: 2 }, () => callSlowAware(1, 'block', () => new Promise((_, reject) => ends.push(reject))));
        const settled = Promise.allSettled(burst);
        for (let i = 0; i < 100; i++)
            await null;

        ends[0](gatewayError());
        for (let i = 0; i < 100; i++)
            await null;
        await succeed(4); // limit 3.24
        ends[1](gatewayError());
        await settled;

        expect(await allowed()).toEqual(3);
    });

    it('Should drop the limit 10 minutes after the last failure, successes or not', async () => {
        await fail();
        minutes(9);
        await fail();
        minutes(9);
        await succeed();
        expect(await allowed()).toEqual(2);

        minutes(1.1);
        expect(await allowed()).toEqual(20);
    });

    it('Should free the slot of a killed worker after 35 s', async () => {
        await fail();
        callSlowAware(1, 'block', () => new Promise(() => {}));
        for (let i = 0; i < 20; i++)
            await null;

        seconds(34);
        expect(await allowed()).toEqual(0);
        seconds(2);
        expect(await allowed()).toEqual(1);
    });

    it('Should not limit other workspaces or other kinds of calls', async () => {
        await fail();

        expect(await allowed(2)).toEqual(20);
        expect(await allowed(1, 'receipt')).toEqual(20);
    });

    it.each([
        ['being rate limited', new Error('Rate limited')],
        ['a failure', Object.assign(new Error('bad response (status=401)'), { status: 401 })]
    ])('Should not limit a workspace after %s', async (_, error) => {
        await fail(error);

        expect(await allowed()).toEqual(20);
    });

    it('Should cost a healthy RPC one Redis read', async () => {
        await succeed();

        const used = Object.keys(commands).concat('multi').flatMap(name => redis[name].mock.calls.map(() => name));
        expect(used).toEqual(['zmscore']);
    });

    it('Should fail, without calling the RPC, when Redis cannot take a slot', async () => {
        await fail();
        const chain = multi();
        chain.exec = async () => [[null, 0], [new Error('OOM'), null], [null, 0], [null, 1]];
        redis.multi.mockReturnValueOnce(chain);
        const call = jest.fn();

        await expect(callSlowAware(1, 'block', call)).rejects.toThrow('OOM');
        expect(call).not.toHaveBeenCalled();
    });
});

describe('heldBackDelay', () => {
    it.each([[0, 1000], [0.5, 8000], [0.999999, 15000]])('Should spread held back jobs between 1 and 15 s (%d)', (random, delay) => {
        jest.spyOn(Math, 'random').mockReturnValueOnce(random);

        expect(heldBackDelay()).toEqual(delay);
    });
});
