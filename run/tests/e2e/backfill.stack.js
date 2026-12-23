/**
 * @fileoverview Acceptance A-D of docs/specs/2026-12-23-fix-design-backfill-loss.md on real Postgres,
 * Redis and BullMQ, through the API. Run from run/ on a throwaway database. Waits are skipped by
 * moving the row's timestamps into the past.
 */
const http = require('http');
const { Worker } = require('bullmq');
const conn = require('../../lib/redis');
const m = require('../../models');
const jobs = require('../../jobs');
const queues = require('../../queues');
const app = require('../../app');
const { encode, encrypt } = require('../../lib/crypto');

const say = (...a) => process.stdout.write('E2E ' + a.join(' ') + '\n');
const sleep = t => new Promise(r => setTimeout(r, t));
const hex = n => '0x' + n.toString(16).padStart(64, '0');
const chains = {};

const rpc = http.createServer((q, s) => {
    let d = '';
    q.on('data', c => d += c);
    q.on('end', () => {
        const chain = chains[q.url.slice(1)];
        const b = JSON.parse(d);
        const send = body => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ jsonrpc: '2.0', id: b.id, ...body })); };
        if (chain.mode === 'dead') { s.statusCode = 401; return s.end('no'); }
        if (b.method === 'eth_chainId') return send({ result: '0x1' });
        if (b.method === 'net_version') return send({ result: '1' });
        if (b.method !== 'eth_getBlockByNumber') return send({ result: null });
        if (chain.failAfter !== undefined && chain.served >= chain.failAfter) { chain.mode = 'dead'; s.statusCode = 401; return s.end('no'); }
        if (chain.mode === '429') { s.statusCode = 429; return s.end('slow down'); }
        if (chain.mode === 'limit') return send({ error: { code: -32029, message: 'rate limit reached' } });
        const n = parseInt(b.params[0]) || 0;
        if (n === chain.nullBlock) return send({ result: null });
        chain.served++;
        send({ result: { number: '0x' + n.toString(16), hash: hex(n + 1), parentHash: hex(n), nonce: '0x0000000000000000', difficulty: '0x0', gasLimit: '0x1', gasUsed: '0x0', miner: '0x' + '0'.repeat(40), extraData: '0x', timestamp: '0x' + (1700000000 + n).toString(16), transactions: [] } });
    });
});

let failures = 0;
const check = (label, ok, detail = '') => { if (!ok) failures++; say(ok ? 'PASS' : 'FAIL', label, detail); };

async function setup(key, planSlug, chain) {
    chains[key] = { mode: 'ok', served: 0, ...chain };
    const rpcServer = `http://127.0.0.1:${rpc.address().port}/${key}`;
    const user = await m.User.create({ firebaseUserId: key, email: `${key}@example.com`, apiKey: encrypt(key), plan: 'free', stripeCustomerId: key, passwordHash: 'x', passwordSalt: 'x' }, { hooks: false });
    const ws = await m.Workspace.create({ userId: user.id, name: key, public: true, networkId: '1', rpcServer, chain: 'ethereum', tracing: 'disabled', rpcHealthCheckEnabled: true, integrityCheckStartBlockNumber: 1000000 }, { hooks: false });
    const explorer = await m.Explorer.create({ userId: user.id, workspaceId: ws.id, chainId: 1, name: key, slug: key, rpcServer, themes: {}, shouldSync: true, syncFailedAttempts: 0 }, { hooks: false });
    const [plan] = await m.StripePlan.findOrCreate({ where: { slug: planSlug }, defaults: { name: planSlug, capabilities: { skipBilling: true, txLimit: 0 }, price: 0, public: false } });
    await m.StripeSubscription.create({ explorerId: explorer.id, stripePlanId: plan.id, status: 'active', cycleEndsAt: new Date(0) }, { hooks: false });

    const base = `http://127.0.0.1:${api.address().port}/api`;
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${encode({ firebaseUserId: key, apiKey: key })}` };
    const ctx = {
        ws, explorer, chain: chains[key],
        syncRange: async (from, to) => (await fetch(`${base}/blocks/syncRange`, { method: 'POST', headers, body: JSON.stringify({ data: { workspace: key, from, to } }) })).status,
        status: async () => (await (await fetch(`${base}/status?workspace=${key}`, { headers })).json()).backfill,
        stored: () => m.Block.count({ where: { workspaceId: ws.id } }),
        row: () => m.BlockBackfill.findOne({ where: { workspaceId: ws.id }, raw: true })
    };
    return ctx;
}

/**
 * Skips whatever wait the row is in (backoff, sweep delay, stall timeout) and lets the starter resume it.
 * nextRunAt stays within 10 minutes: later than that the driver takes its job for lost and starts the window over.
 */
async function skipWait(ctx) {
    const past = new Date(Date.now() - 11 * 60 * 1000);
    await m.sequelize.query('UPDATE blocks SET "createdAt" = :past WHERE "workspaceId" = :id', { replacements: { past, id: ctx.ws.id } });
    await m.BlockBackfill.update({ nextRunAt: new Date(Date.now() - 3 * 60 * 1000), lastProgressAt: past }, { where: { workspaceId: ctx.ws.id, status: 'pending' } });
    await jobs.integrityCheckStarter({ data: {} });
}

async function until(condition, seconds, step) {
    for (let i = 0; i < seconds; i++) {
        if (await condition()) return true;
        if (step) await step(i);
        await sleep(1000);
    }
    return false;
}

/** Fast-forwards waits until the row leaves 'pending'; a window is only skipped once its queue is idle */
const finish = (ctx, seconds) => until(async () => (await ctx.row()).status !== 'pending', seconds, async i => {
    const counts = await queues.blockSync.getJobCounts('wait', 'prioritized', 'active', 'delayed');
    if (i % 3 === 2 && !counts.wait && !counts.prioritized && !counts.active)
        await skipWait(ctx);
});

async function recover(ctx) {
    ctx.chain.mode = 'ok';
    delete ctx.chain.failAfter;
    await m.Explorer.update({ nextRecoveryCheckAt: new Date(0) }, { where: { id: ctx.explorer.id } });
    await jobs.syncRecoveryCheck({});
}

async function outage(key, emptyQueue) {
    const ctx = await setup(key, 'self-hosted-t', { failAfter: 60 });
    check(`${key} API accepts the range`, await ctx.syncRange(1, 1000) === 200);
    await until(async () => !(await ctx.explorer.reload()).shouldSync, 60);
    await sleep(20000);
    check(`${key} explorer disabled mid-range, row pending, status paused`, !ctx.explorer.shouldSync && (await ctx.status()).status === 'paused', `stored=${await ctx.stored()}`);
    if (emptyQueue) {
        for (const name of ['blockSync', 'batchBlockSync'])
            await queues[name].obliterate({ force: true });
        say(key, 'queues emptied during the outage');
    }
    await recover(ctx);
    await finish(ctx, 180);
    check(`${key} every block stored, row completed`, await ctx.stored() === 1000 && (await ctx.row()).status === 'completed', `stored=${await ctx.stored()} status=${JSON.stringify(await ctx.status())}`);
}

async function limited(key, mode) {
    const ctx = await setup(key, 'self-hosted-t', { mode });
    await ctx.syncRange(1, 300);
    await sleep(120000);
    await ctx.explorer.reload();
    check(`B ${key}: 2 min of rate limiting, explorer still enabled`, ctx.explorer.shouldSync && ctx.explorer.syncFailedAttempts === 0, `stored=${await ctx.stored()}`);
    ctx.chain.mode = 'ok';
    await finish(ctx, 180);
    check(`B ${key}: range completes`, await ctx.stored() === 300 && (await ctx.row()).status === 'completed', `stored=${await ctx.stored()}`);
}

async function dead() {
    const ctx = await setup('dead', 'self-hosted-t', { mode: 'dead' });
    await ctx.syncRange(1, 300);
    await until(async () => !(await ctx.explorer.reload()).shouldSync, 60);
    check('B dead RPC (401): explorer disabled', !ctx.explorer.shouldSync, `failures=${ctx.explorer.syncFailedAttempts}`);
    await sleep(20000);
    // Retries of jobs queued before the outage keep their original timestamp
    const newJobs = async () => (await queues.blockSync.getJobs(['wait', 'prioritized', 'delayed', 'active']))
        .filter(j => j.data.workspaceId === ctx.ws.id && j.timestamp > ctx.explorer.syncDisabledAt.getTime()).length;
    await skipWait(ctx);
    await sleep(5000);
    check('B dead RPC: no new block jobs after disabling, even once the starter ran', await newJobs() === 0 && await ctx.stored() === 0, `new=${await newJobs()}`);
}

async function lowTier() {
    const ctx = await setup('low', 'free', {});
    await ctx.syncRange(1, 1000);
    await until(async () => await ctx.stored() === 1000, 240);
    check('C low tier: all 1000 stored', await ctx.stored() === 1000, `stored=${await ctx.stored()}`);
    await until(async () => (await ctx.row()).sweeps === 1, 60);
    const block = await m.Block.findOne({ where: { workspaceId: ctx.ws.id, number: 500 } });
    await m.sequelize.transaction({ deferrable: m.Sequelize.Deferrable.SET_DEFERRED }, t => block.safeDestroy(t));
    check('C block 500 deleted after its window', await ctx.stored() === 999);
    await finish(ctx, 120);
    check('C deleted block refetched, row completed', await ctx.stored() === 1000 && (await ctx.row()).status === 'completed', `stored=${await ctx.stored()}`);
}

async function twoDrivers() {
    const ctx = await setup('two', 'self-hosted-t', {});
    const statuses = await Promise.all([ctx.syncRange(1, 500), ctx.syncRange(1, 500)]);
    await until(async () => await ctx.stored() === 500, 60);
    await sleep(35000);
    const chainsLeft = (await queues.batchBlockSync.getJobs(['wait', 'prioritized', 'delayed', 'active'])).filter(j => j.data.workspaceId === ctx.ws.id);
    const rows = await m.BlockBackfill.count({ where: { workspaceId: ctx.ws.id } });
    check('C two drivers: one row, no duplicate chain', statuses.join() === '200,200' && rows === 1 && chainsLeft.length <= 1, `rows=${rows} driverJobs=${chainsLeft.length}`);
}

async function nullBlock() {
    const ctx = await setup('nul', 'self-hosted-t', { nullBlock: 150 });
    await ctx.syncRange(1, 300);
    await finish(ctx, 240);
    const status = await ctx.status();
    check('D null block: others stored, row incomplete, status shows 1 missing', await ctx.stored() === 299 && status.status === 'incomplete' && status.missingBlocks === 1, JSON.stringify(status));
}

let api;
(async () => {
    await new Promise(r => rpc.listen(0, '127.0.0.1', r));
    await new Promise(r => { api = app.listen(0, '127.0.0.1', r); });
    for (const name of ['batchBlockSync', 'blockSync', 'syncRecoveryCheck'])
        new Worker(name, job => jobs[name](job), { connection: conn, concurrency: 10 });

    // One after the other: the queues are shared and the waits are skipped when they are idle
    await outage('A-outage', false);
    await outage('A-emptied', true);
    await limited('http429', '429');
    await limited('jsonlimit', 'limit');
    await dead();
    await lowTier();
    await twoDrivers();
    await nullBlock();

    say(failures ? `${failures} FAILED` : 'ALL PASSED');
    process.exit(failures ? 1 : 0);
})().catch(error => {
    say('ERR', error.stack);
    process.exit(1);
});
