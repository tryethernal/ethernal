/**
 * @fileoverview At most one pending retry per workspace and missing block, whichever source asked for it.
 */
require('../mocks/lib/rateLimiter');
require('../mocks/lib/rpc');
require('../mocks/lib/queue');
require('../mocks/lib/logger');
const { Workspace, BlockBackfill, RpcHealthCheck } = require('../mocks/models');
jest.mock('../../queues', () => ({ blockSync: { getJobState: jest.fn(), remove: jest.fn() } }));

const { blockSync: queue } = require('../../queues');
const { enqueue } = require('../../lib/queue');
const { ProviderConnector } = require('../../lib/rpc');
const redis = require('../../lib/redis');
const blockSync = require('../../jobs/blockSync');

/** Jobs added and not yet run or removed: id -> data */
let pending;
let store;

beforeEach(() => {
    jest.clearAllMocks();
    pending = new Map();
    store = new Map();
    redis.get.mockImplementation(async key => store.get(key) || null);
    redis.set.mockImplementation(async (key, value, ex, ttl, nx) => {
        if (nx && store.has(key)) return null;
        store.set(key, value);
        return 'OK';
    });
    enqueue.mockImplementation(async (name, id, data) => { pending.set(id, data); return { id }; });
    queue.getJobState.mockImplementation(async id => pending.has(id) ? 'delayed' : 'unknown');
    queue.remove.mockImplementation(async id => { pending.delete(id); });
    ProviderConnector.mockImplementation(() => ({
        fetchRawBlockWithTransactions: jest.fn().mockRejectedValue(new Error('Rate limited'))
    }));
    Workspace.findByPk.mockResolvedValue({
        id: 1, public: false, isCustomL1Parent: true, rpcServer: 'http://localhost:8545'
    });
    RpcHealthCheck.findOne.mockResolvedValue(null);
    BlockBackfill.findOne.mockResolvedValue({ status: 'pending', pass: 4, windowPass: 3, windowEnd: 10 });
});

let now = 1000;
beforeAll(() => jest.spyOn(Date, 'now').mockImplementation(() => ++now));

let copies = 0;
/** A new request for block 5, as one of the sources queues it */
const request = (data = {}, id = `copy-${++copies}`) => blockSync({ id, opts: { priority: 1 }, data: { workspaceId: 1, blockNumber: 5, ...data } });

/** Runs a pending retry the way a worker would */
const runPending = async id => {
    const data = pending.get(id);
    pending.delete(id);
    return request(data, id);
};

const sources = [
    { source: 'cli-light' },
    { source: 'integrityCheck' },
    { source: 'resume', rateLimited: true }
];

describe('one pending retry per missing block', () => {
    it('Should keep one retry when every source asks for the same block', async () => {
        for (const data of sources)
            await request(data);

        expect(pending.size).toEqual(1);
    });

    it('Should keep one retry when the copies fail at the same time', async () => {
        await Promise.all(sources.map(data => request(data)));

        expect(pending.size).toEqual(1);
    });

    it('Should keep retrying through the pending retry itself', async () => {
        await request();
        for (let i = 0; i < 3; i++)
            await runPending([...pending.keys()][0]);

        expect(pending.size).toEqual(1);
    });

    it('Should keep retrying when a copy fails while the pending retry is running', async () => {
        await request();
        const [[id, data]] = pending;
        pending.delete(id);
        queue.getJobState.mockImplementation(async other => other === id ? 'active' : pending.has(other) ? 'delayed' : 'unknown');

        await request();
        expect(pending.size).toEqual(0);

        await request(data, id);
        expect(pending.size).toEqual(1);
    });

    it.each([
        ['the backfill copy first', [{ backfill: { id: 7, windowPass: 3 } }, { source: 'cli-light' }]],
        ['the live copy first', [{ source: 'cli-light' }, { backfill: { id: 7, windowPass: 3 } }]]
    ])('Should keep the live retry when both copies fail in the same millisecond, %s', async (_label, requests) => {
        const sameTime = jest.spyOn(Date, 'now').mockImplementation(() => 1000);

        await Promise.all(requests.map(data => request(data)));
        sameTime.mockImplementation(() => ++now);

        expect([...pending.values()].map(data => data.source)).toEqual(['cli-light']);
    });

    it('Should retry again once the earlier retry is gone', async () => {
        await request();
        pending.clear(); // removed from the queue without the block being stored

        await request();

        expect(pending.size).toEqual(1);
    });

    it('Should keep other blocks apart', async () => {
        await request({ blockNumber: 5 });
        await request({ blockNumber: 6 });

        expect(pending.size).toEqual(2);
    });

    it('Should not let a backfill retry, which may be given up, stand in for a live block', async () => {
        await request({ backfill: { id: 7, windowPass: 3 } });
        await request({ source: 'cli-light' });

        expect([...pending.values()].map(data => data.backfill)).toEqual([undefined]);
    });

    it('Should let a live retry stand in for a backfill job', async () => {
        await request({ source: 'cli-light' });
        await request({ backfill: { id: 7, windowPass: 3 } });

        expect([...pending.values()].map(data => data.source)).toEqual(['cli-light']);
    });
});
