/**
 * @fileoverview Block range backfills: windows, sweeps, stalls and restarts, with an in-memory row, blocks table and queues.
 */
require('../mocks/lib/queue');
require('../mocks/lib/logger');
require('../mocks/lib/queueCaps');
const { BlockBackfill, Block, Workspace, Explorer, OrbitChainConfig, OpChainConfig } = require('../mocks/models');
const { sequelize } = require('../../models');

const { enqueue, bulkEnqueue } = require('../../lib/queue');
const queueCaps = require('../../lib/queueCaps');
const batchBlockSync = require('../../jobs/batchBlockSync');
const integrityCheckStarter = require('../../jobs/integrityCheckStarter');

const SECOND = 1000;
const MINUTE = 60 * SECOND;

// In-memory stand-ins for the backfill row, the blocks table and the two queues.
let row, stored, blockJobs, driverJobs, explorer, workspace;

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const queuedNumbers = () => blockJobs.map(job => job.data.blockNumber);
const store = numbers => numbers.forEach(n => stored.set(n, new Date()));

/** Lets time pass, then lets the 5-minute starter pick up whatever is due and runs every driver job. */
const tick = async (elapsed = 15 * SECOND) => {
    jest.advanceTimersByTime(elapsed);
    if (!driverJobs.length)
        await integrityCheckStarter({});
    const jobs = driverJobs.splice(0);
    for (const data of jobs)
        await batchBlockSync({ data });
};

const createRow = (from, to) => {
    row = {
        id: 1, workspaceId: 1, fromBlock: from, toBlock: to, nextBlock: from, windowEnd: null, firstQueuedBlock: null,
        windowPass: null, windowQueuedAt: null, missingBlocks: 0, queuedBlocks: 0, queuedThrough: null, sweeps: 0, stalls: 0, pass: 0, status: 'pending', nextRunAt: new Date(), lastProgressAt: new Date()
    };
    driverJobs.push({ userId: '123', workspace: 'ws', workspaceId: 1, from, to, backfillId: 1, pass: 0 });
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') });
    stored = new Map();
    blockJobs = [];
    driverJobs = [];
    explorer = { id: 1, shouldSync: true, stripeSubscription: { id: 1 }, hasReachedTransactionQuota: jest.fn().mockResolvedValue(false) };
    workspace = { id: 1, rpcServer: 'http://rpc', public: true, explorer };

    Workspace.findByPk = jest.fn(async () => workspace);
    Explorer.findByPk = jest.fn(async () => explorer);
    Explorer.findAll = jest.fn().mockResolvedValue([]);
    OrbitChainConfig.findOne = jest.fn().mockResolvedValue(null);
    OpChainConfig.findOne = jest.fn().mockResolvedValue(null);
    Block.findAll.mockImplementation(async ({ where }) => {
        const [from, to] = Object.getOwnPropertySymbols(where.number).map(s => where.number[s])[0];
        return [...stored].filter(([n]) => n >= from && n <= to).map(([number, createdAt]) => ({ number, createdAt }));
    });
    BlockBackfill.findOne.mockImplementation(async () => row && { ...row });
    BlockBackfill.update.mockImplementation(async (values, { where }) => {
        if (where.pass !== row.pass || row.status !== 'pending')
            return [0];
        Object.assign(row, values);
        return [1];
    });
    sequelize.query.mockImplementation(async (_, { replacements }) =>
        row && row.status === 'pending' && row.nextRunAt < replacements.dueBefore && explorer.shouldSync
            ? [{ id: row.id, workspaceId: row.workspaceId, pass: row.pass }]
            : []);
    enqueue.mockImplementation(async (queue, _, data) => {
        if (queue === 'batchBlockSync') driverJobs.push(data);
    });
    bulkEnqueue.mockImplementation(async (_, jobs) => {
        blockJobs.push(...jobs);
        return { attempted: jobs.length, accepted: jobs.length, dropped: 0 };
    });
});

afterEach(() => jest.useRealTimers());

describe('backfill', () => {
    it('Should store every block of a range whose jobs are lost while the explorer is disabled', async () => {
        createRow(1, 10);
        await tick();
        expect(queuedNumbers()).toEqual(range(1, 10));

        // The RPC fails after two blocks: the explorer is disabled and every queued job is lost
        store([1, 2]);
        explorer.shouldSync = false;
        blockJobs = [];
        await tick();
        await tick(30 * MINUTE);
        expect(blockJobs).toEqual([]);
        expect(row.status).toEqual('pending');

        // The RPC is back
        explorer.shouldSync = true;
        await tick(5 * MINUTE);
        expect(queuedNumbers()).toEqual(range(3, 10));
        store(queuedNumbers());
        await tick();
        await tick(75 * MINUTE);

        expect(row.status).toEqual('completed');
        expect(row.missingBlocks).toEqual(0);
    });

    it('Should also resume when the queue is emptied without any pass seeing the outage', async () => {
        createRow(1, 10);
        await tick();
        store([1, 2]);
        blockJobs = [];
        driverJobs = [];

        await tick(60 * MINUTE);

        expect(queuedNumbers()).toEqual(range(3, 10));
    });

    it('Should name and delay block jobs per backfill and pass, spread at the rate limit', async () => {
        workspace.rateLimitInterval = 1000;
        workspace.rateLimitMaxInInterval = 2;
        createRow(1, 200);

        await tick();

        // One minute's allowance at 2 requests per second
        expect(queuedNumbers()).toEqual(range(1, 120));
        expect(blockJobs[0]).toEqual(expect.objectContaining({ name: 'blockSync-1-1-b1-0', delay: 0 }));
        expect(blockJobs[3]).toEqual(expect.objectContaining({ name: 'blockSync-1-4-b1-0', delay: 1500 }));
        expect(blockJobs[0].data).toEqual(expect.objectContaining({ workspaceId: 1, rateLimited: true, source: 'batchSync' }));
    });

    it('Should only queue what the low tier cap leaves room for, and go on until the range is stored', async () => {
        queueCaps.isLowTierWorkspace.mockResolvedValue(true);
        queueCaps.getCap.mockReturnValue(200);
        queueCaps.countWaitingForWorkspace.mockResolvedValueOnce(150).mockResolvedValueOnce(200).mockResolvedValue(0);
        createRow(1, 450);

        await tick();
        expect(queuedNumbers()).toEqual(range(1, 50));

        store(queuedNumbers());
        blockJobs = [];
        await tick(); // no room left
        expect(blockJobs).toEqual([]);

        for (let i = 0; i < 3; i++) {
            await tick();
            store(queuedNumbers());
            blockJobs = [];
        }
        await tick();
        await tick(75 * MINUTE);

        expect(stored.size).toEqual(450);
        expect(row.status).toEqual('completed');
    });

    it('Should skip through stored blocks, at most 10 scans of 5000 numbers per pass', async () => {
        store(range(1, 60000));
        jest.advanceTimersByTime(75 * MINUTE);
        createRow(1, 60000);

        await tick();
        expect(row.nextBlock).toEqual(50001);
        expect(Block.findAll).toHaveBeenCalledTimes(10);
        expect(Block.findAll.mock.calls[0][0].where.workspaceId).toEqual(1);

        await tick();
        expect(row.status).toEqual('completed');
    });

    it('Should refetch a block deleted after its window', async () => {
        createRow(1, 10);
        await tick();
        store(range(1, 10));
        await tick();
        blockJobs = [];
        stored.delete(4);

        await tick(75 * MINUTE);

        expect(queuedNumbers()).toEqual([4]);
    });

    it.each([
        ['nothing was missing', []],
        ['a later block was missing', [8]]
    ])('Should refetch a block that was already stored but deleted later, when %s', async (_label, missing) => {
        store(range(1, 10).filter(n => !missing.includes(n)));
        createRow(1, 10);
        await tick();
        store(missing);
        await tick();
        expect(row.status).toEqual('pending');
        blockJobs = [];
        stored.delete(4); // its receipts never came

        await tick(75 * MINUTE);

        expect(queuedNumbers()).toEqual([4]);
    });

    /** Runs passes, jumping over long waits, until the range is settled; `answer` stores what was queued */
    const settle = async answer => {
        for (let i = 0; i < 1000 && row.status === 'pending'; i++) {
            await tick(Math.max(MINUTE, row.nextRunAt - Date.now() + 3 * MINUTE));
            answer();
            blockJobs = [];
        }
    };

    it('Should end incomplete with 1 missing block when one block is never returned', async () => {
        createRow(1, 10);

        await settle(() => store(queuedNumbers().filter(n => n !== 5)));

        expect(row.status).toEqual('incomplete');
        expect(row.missingBlocks).toEqual(1);
        expect(stored.size).toEqual(9);
    });

    it('Should report the blocks it kept losing when the last sweep ends incomplete', async () => {
        createRow(1, 10);

        // Blocks 4 and 5 are stored, then deleted again for missing receipts
        await settle(() => {
            store(queuedNumbers());
            if (row.windowEnd === null && row.firstQueuedBlock === null) {
                stored.delete(4);
                stored.delete(5);
            }
        });

        expect(row.sweeps).toEqual(5);
        expect(row.status).toEqual('incomplete');
        expect(row.missingBlocks).toEqual(2);
    });

    it('Should not count a block twice when its window is queued again', async () => {
        createRow(1, 10);
        await tick();
        await tick(60 * MINUTE); // the driver job was lost: the same window is queued again

        expect(row.queuedBlocks).toEqual(10);
    });

    it('Should not take blocks stored before the window was queued for progress', async () => {
        store([1]);
        jest.advanceTimersByTime(SECOND);
        createRow(1, 10);
        await tick();

        while (row.stalls === 0 && row.windowEnd !== null)
            await tick(MINUTE);

        expect(row.stalls).toEqual(1);
        expect(row.nextBlock).toEqual(1);
        expect((row.nextRunAt - Date.now()) / MINUTE).toEqual(5);
    });

    it('Should not let a repeated request cut the delay before the next sweep short', async () => {
        createRow(1, 10);
        const [request] = driverJobs;
        await tick();
        store(range(1, 10));
        await tick();
        expect(row.sweeps).toEqual(1);

        // The same range is asked for again: the pending row is reused, with its current pass
        await batchBlockSync({ data: { ...request, pass: row.pass } });
        expect(row.status).toEqual('pending');

        stored.delete(4);
        blockJobs = [];
        await tick(75 * MINUTE);
        expect(queuedNumbers()).toEqual([4]);
    });

    it('Should back off when nothing gets stored, and give up after 10 stalls', async () => {
        createRow(1, 10);
        await tick();
        const waits = [];
        for (let stall = 1; stall <= 9; stall++) {
            while (row.stalls < stall)
                await tick(MINUTE);
            waits.push((row.nextRunAt - Date.now()) / MINUTE);
            const passesSoFar = row.pass;
            await tick();
            expect(row.pass).toEqual(passesSoFar); // nothing runs while waiting
            await tick(waits[stall - 1] * MINUTE + 3 * MINUTE);
        }
        while (row.status === 'pending')
            await tick(MINUTE);

        expect(waits).toEqual([5, 15, 60, 360, 1440, 1440, 1440, 1440, 1440]);
        expect(row.stalls).toEqual(10);
        expect(row.status).toEqual('incomplete');
        expect(row.missingBlocks).toEqual(10);
    });

    it('Should ignore a job from an earlier pass and keep a single chain when two drivers run', async () => {
        createRow(1, 10);
        const [first] = driverJobs;

        driverJobs = [];
        await Promise.all([batchBlockSync({ data: first }), batchBlockSync({ data: first })]);
        expect(driverJobs).toEqual([expect.objectContaining({ backfillId: 1, pass: 1 })]);
        expect(new Set(blockJobs.map(job => job.name)).size).toEqual(10);

        blockJobs = [];
        await batchBlockSync({ data: first });
        expect(blockJobs).toEqual([]);
    });

    it('Should queue nothing for a job from an earlier pass', async () => {
        createRow(1, 10);
        const [first] = driverJobs;
        await tick();
        explorer.shouldSync = false;
        await tick(); // the window is dropped
        explorer.shouldSync = true;
        blockJobs = [];

        await batchBlockSync({ data: first });

        expect(blockJobs).toEqual([]);
    });

    it.each([
        ['the RPC is unreachable', () => { workspace.rpcHealthCheckEnabled = true; workspace.rpcHealthCheck = { isReachable: false }; }],
        ['there is no subscription', () => { explorer.stripeSubscription = null; }],
        ['the transaction quota is reached', () => { explorer.hasReachedTransactionQuota.mockResolvedValue(true); }]
    ])('Should queue nothing and stay pending while %s', async (_, block) => {
        block();
        createRow(1, 10);

        await tick();

        expect(blockJobs).toEqual([]);
        expect(driverJobs).toEqual([]);
        expect(row).toEqual(expect.objectContaining({ status: 'pending', windowEnd: null, pass: 0 }));
    });

    it('Should throw on an invalid pass payload', async () => {
        await expect(batchBlockSync({ data: { backfillId: 1, workspaceId: 1 } })).rejects.toThrow('Missing parameter.');
        await expect(batchBlockSync({ data: { backfillId: 1, pass: 0 } })).rejects.toThrow('Missing workspaceId.');
    });
});
