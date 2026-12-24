/**
 * @fileoverview Acceptance A-D of docs/specs/2026-12-23-fix-design-backfill-loss.md, and of its owner
 * review, on real Postgres, Redis and BullMQ, through the API. Run from run/ on a throwaway database.
 * Waits are skipped by moving timestamps into the past. The process manager and the RPC are fakes, and a
 * "health cycle" runs the health check job then the sync process job of one explorer.
 * Also the acceptance of docs/specs/2026-12-24-fix-design-rpc-failure-burst.md. E2E_ONLY=name,name runs some scenarios.
 */
const http = require('http');
const { Worker } = require('bullmq');
const conn = require('../../lib/redis');
// This one process has the block slots of production's five workers (overload), so it needs more than one pool of connections.
// Set before the models are loaded.
require('../../config/database').development.pool = { max: 60, acquire: 30000 };
const m = require('../../models');
const jobs = require('../../jobs');
const queues = require('../../queues');
const app = require('../../app');
const { encode, encrypt } = require('../../lib/crypto');

const say = (...a) => process.stdout.write('E2E ' + a.join(' ') + '\n');
const sleep = t => new Promise(r => setTimeout(r, t));
const hex = n => '0x' + n.toString(16).padStart(64, '0');
const chains = {};

const processes = new Set();
const pm2 = http.createServer((q, s) => {
    let d = '';
    q.on('data', c => d += c);
    q.on('end', () => {
        const [, , slug, action] = q.url.split('?')[0].split('/');
        if (q.method === 'POST' && !slug) processes.add(JSON.parse(d).slug);
        if (action === 'delete') processes.delete(slug);
        s.setHeader('content-type', 'application/json');
        s.end(JSON.stringify(q.method === 'GET' && processes.has(slug) ? { pm2_env: { status: 'online' } } : null));
    });
});

const rpc = http.createServer((q, s) => {
    let d = '';
    q.on('data', c => d += c);
    q.on('end', () => {
        const chain = chains[q.url.slice(1)];
        const b = JSON.parse(d);
        const send = body => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ jsonrpc: '2.0', id: b.id, ...body })); };
        if (chain.mode === 'dead') { s.statusCode = 401; return s.end('no'); }
        chain.calls++;
        if (chain.mode === 'refused') return q.socket.destroy();
        const gatewayError = () => { s.statusCode = 503; s.end(JSON.stringify({ ok: false, error: 'upstream_unavailable' })); };
        if (chain.mode === '503') return gatewayError();
        // A gateway that takes 8 requests at a time: one more and all those it holds get a 503, 5 s later
        if (chain.mode === 'overload') {
            const request = { doomed: false };
            chain.flight.add(request);
            if (chain.flight.size > 8) chain.flight.forEach(r => r.doomed = true);
            return setTimeout(() => {
                if (!request.doomed) { chain.flight.delete(request); return answer(); }
                setTimeout(() => { chain.flight.delete(request); chain.rejected++; gatewayError(); }, 4500);
            }, 500);
        }
        answer();
        function answer() {
        if (chain.mode === 'hang' || (chain.mode === 'hangold' && b.method === 'eth_getBlockByNumber' && b.params[0] !== 'latest')) return;
        const old = b.method === 'eth_getBlockByNumber' && b.params[0] !== 'latest';
        if (chain.mode === '429' || (chain.mode === 'old429' && old)) { s.statusCode = 429; return s.end('slow down'); }
        if (b.method === 'eth_chainId') return send({ result: '0x1' });
        if (b.method === 'net_version') return send({ result: '1' });
        if (b.method !== 'eth_getBlockByNumber') return send({ result: null });
        if (chain.failAfter !== undefined && chain.served >= chain.failAfter) { chain.mode = 'dead'; s.statusCode = 401; return s.end('no'); }
        if (chain.mode === 'limit') return send({ error: { code: -32029, message: 'rate limit reached' } });
        const n = parseInt(b.params[0]) || 0;
        if (n === chain.nullBlock) return send({ result: null });
        chain.served++;
        send({ result: { number: '0x' + n.toString(16), hash: hex(n + 1), parentHash: hex(n), nonce: '0x0000000000000000', difficulty: '0x0', gasLimit: '0x1', gasUsed: '0x0', miner: '0x' + '0'.repeat(40), extraData: '0x', timestamp: '0x' + (1700000000 + n).toString(16), transactions: [] } });
        }
    });
});

let failures = 0;
const check = (label, ok, detail = '') => { if (!ok) failures++; say(ok ? 'PASS' : 'FAIL', label, detail); };

async function setup(key, planSlug, chain) {
    chains[key] = { mode: 'ok', served: 0, calls: 0, ...chain };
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
 * Skips whatever wait the row is in (backoff, sweep delay, stall timeout) and lets the starter resume it:
 * every timestamp moves back by that wait plus 11 minutes, keeping their order. nextRunAt stays within 10 minutes: later than
 * that the driver takes its job for lost and starts the window over.
 */
async function skipWait(ctx) {
    const wait = Math.max(0, new Date((await ctx.row()).nextRunAt).getTime() - Date.now());
    const replacements = { id: ctx.ws.id, skipped: `${Math.ceil(wait / 1000) + 11 * 60} seconds` };
    await m.sequelize.query('UPDATE blocks SET "createdAt" = "createdAt" - CAST(:skipped AS interval) WHERE "workspaceId" = :id', { replacements });
    await m.sequelize.query(`UPDATE block_backfills SET "nextRunAt" = NOW() - interval '3 minutes',
        "lastProgressAt" = "lastProgressAt" - CAST(:skipped AS interval), "windowQueuedAt" = "windowQueuedAt" - CAST(:skipped AS interval)
        WHERE "workspaceId" = :id AND status = 'pending'`, { replacements });
    await jobs.integrityCheckStarter({ data: {} });
}

/** blockSync and receiptSync jobs of a workspace that still have something to run */
async function jobCount(ctx) {
    let count = 0;
    for (const name of ['blockSync', 'receiptSync'])
        count += (await queues[name].getJobs(['wait', 'prioritized', 'delayed', 'active'])).filter(j => j.data.workspaceId === ctx.ws.id).length;
    return count;
}

async function healthCycle(ctx) {
    await jobs.rpcHealthCheck({ data: { workspaceId: ctx.ws.id } });
    return jobs.updateExplorerSyncingProcess({ data: { explorerSlug: ctx.explorer.slug } });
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
    await until(async () => !(await ctx.explorer.reload()).shouldSync, 240);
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
    const ctx = await setup(key, 'self-hosted-t', {});
    await healthCycle(ctx);
    ctx.chain.mode = mode;
    await ctx.syncRange(1, 300);
    const start = Date.now();
    await sleep(60000);
    const cycle = await healthCycle(ctx);
    await sleep(Math.max(0, 120000 - (Date.now() - start)));
    await ctx.explorer.reload();
    check(`B ${key}: 2 min with one health cycle, explorer still enabled`, ctx.explorer.shouldSync, `failures=${ctx.explorer.syncFailedAttempts} stored=${await ctx.stored()} cycle="${cycle}"`);
    ctx.chain.mode = 'ok';
    await healthCycle(ctx);
    await finish(ctx, 180);
    check(`B ${key}: range completes`, await ctx.stored() === 300 && (await ctx.row()).status === 'completed', `stored=${await ctx.stored()}`);
}

/** Runs a block job as a backfill pass would have queued it, and returns what it did and the RPC calls it made */
async function queuedJob(ctx) {
    const { id, windowPass, pass } = await ctx.row();
    const calls = ctx.chain.calls;
    const result = await jobs.blockSync({ opts: { priority: 10 }, data: { workspaceId: ctx.ws.id, blockNumber: 5, rateLimited: true, backfill: { id, windowPass: windowPass === null ? pass : windowPass } } });
    return { result, calls: ctx.chain.calls - calls };
}

/** A live block queued 61 minutes ago, with cli-light's job options, while its RPC fails block fetches */
async function oldLiveBlock(kind, mode) {
    const key = `live-${kind}-${mode}`;
    const ctx = await setup(key, 'self-hosted-t', { mode });
    if (kind === 'l1') {
        await ctx.ws.update({ isCustomL1Parent: true }, { hooks: false });
        await m.StripeSubscription.destroy({ where: { explorerId: ctx.explorer.id } });
        await m.Explorer.destroy({ where: { id: ctx.explorer.id }, hooks: false });
    }
    if (kind === 'trial')
        await m.StripeSubscription.update({ status: 'trial' }, { where: { explorerId: ctx.explorer.id } });
    if (kind === 'nogap')
        await m.sequelize.query('UPDATE workspaces SET "skipIntegrityCheck" = true WHERE id = :id', { replacements: { id: ctx.ws.id } });

    await queues.blockSync.add(`blockSync-${ctx.ws.id}-42`, { workspaceId: ctx.ws.id, blockNumber: 42, source: 'cli-light' },
        { priority: 1, attempts: 50, backoff: { type: 'exponential', delay: 1000 }, timestamp: Date.now() - 61 * 60000 });
    await sleep(75000);
    const during = await ctx.stored(), calls = ctx.chain.calls;
    ctx.chain.mode = 'ok';
    await until(async () => await ctx.stored() === 1, 240);
    check(`${key}: live block queued 61 min ago is stored after recovery`, during === 0 && await ctx.stored() === 1, `attempts while failing=${calls} stored=${await ctx.stored()}`);
}

async function oldCatchup() {
    const ctx = await setup('catchup', 'self-hosted-t', {});
    await ctx.ws.update({ rateLimitInterval: 5000, rateLimitMaxInInterval: 25 }, { hooks: false });
    await queues.blockSync.addBulk(Array.from({ length: 200 }, (_, i) => ({
        name: `blockSync-catchup-${i + 1}`,
        data: { workspaceId: ctx.ws.id, blockNumber: i + 1, source: 'resume', rateLimited: true },
        opts: { priority: 10, attempts: 15, backoff: { type: 'fixed', delay: 30000 }, timestamp: Date.now() - 61 * 60000 }
    })));
    await until(async () => await ctx.stored() === 200, 240);
    check('200 catch-up blocks queued 61 min ago are all stored', await ctx.stored() === 200, `stored=${await ctx.stored()} rpcCalls=${ctx.chain.calls}`);
}

/** The same missing block asked for by live sync, gap repair and a catch-up, over a rate limiting RPC */
async function oneRetry() {
    const ctx = await setup('oneretry', 'self-hosted-t', { mode: 'old429' });
    const copies = async () => (await queues.blockSync.getJobs(['wait', 'prioritized', 'delayed', 'active'])).filter(j => j.data.workspaceId === ctx.ws.id).length;
    const sources = [{ source: 'cli-light' }, { source: 'integrityCheck' }, { source: 'resume', rateLimited: true }];
    for (let round = 0; round < 3; round++)
        await queues.blockSync.addBulk(sources.map(data => ({ name: `blockSync-${ctx.ws.id}-42-${data.source}-${round}`, data: { workspaceId: ctx.ws.id, blockNumber: 42, ...data }, opts: { priority: 1 } })));
    await sleep(60000);
    const pending = await copies();
    ctx.chain.mode = 'ok';
    await until(async () => await ctx.stored() === 1 && await copies() === 0, 120);
    check('one missing block asked for 9 times has one pending retry, then is stored', pending === 1 && await ctx.stored() === 1, `pending=${pending} stored=${await ctx.stored()}`);
}

async function neverAnswers(key, mode) {
    const ctx = await setup(key, 'self-hosted-t', {});
    await healthCycle(ctx); // process running, RPC fine
    ctx.chain.mode = mode;
    await ctx.syncRange(1, 300);
    await sleep(10000);
    say(key, `jobs before the first health cycle=${await jobCount(ctx)}`);
    let cycles = 0, failedAt, emptyAfter = null, watch;
    while (cycles < 3 && (await ctx.explorer.reload()).shouldSync) {
        const result = await healthCycle(ctx);
        cycles++;
        if (!failedAt) {
            failedAt = Date.now();
            watch = until(async () => await jobCount(ctx) === 0, 90).then(empty => { if (empty) emptyAfter = Math.round((Date.now() - failedAt) / 1000); });
        }
        await sleep(10000);
        say(key, `health cycle ${cycles}: "${result}" jobs=${await jobCount(ctx)}`);
    }
    await ctx.explorer.reload();
    check(`${key}: explorer disabled within 3 health cycles`, !ctx.explorer.shouldSync, `cycles=${cycles}`);
    const { syncDisabledReason: reason, syncFailedAttempts: count } = ctx.explorer;
    check(`${key}: disabled as unreachable, count exactly 3`, reason === 'rpc_unreachable' && count === 3, `reason=${reason} count=${count}`);
    await watch;
    check(`${key}: 0 backfill jobs left within 60 s of the first failed health check`, emptyAfter !== null && emptyAfter <= 60, `after=${emptyAfter}s jobs=${await jobCount(ctx)}`);
    const skipped = await queuedJob(ctx);
    check(`${key}: a queued job for an unreachable RPC ends with 0 RPC calls`, skipped.calls === 0 && skipped.result === 'RPC is not reachable', JSON.stringify(skipped));

    ctx.chain.mode = 'ok';
    await jobs.rpcHealthCheck({ data: { workspaceId: ctx.ws.id } });
    await recover(ctx);
    await healthCycle(ctx);
    await finish(ctx, 180);
    check(`${key}: range resumes and completes after recovery`, await ctx.stored() === 300 && (await ctx.row()).status === 'completed', `stored=${await ctx.stored()} status=${JSON.stringify(await ctx.status())}`);
    const done = await queuedJob(ctx);
    check(`${key}: a queued job for a finished range ends with 0 RPC calls`, done.calls === 0 && done.result === 'Superseded by the backfill', JSON.stringify(done));
}

async function oldBlocksFail() {
    const ctx = await setup('old', 'self-hosted-t', { mode: 'old429' });
    await healthCycle(ctx);
    await ctx.syncRange(1, 100);
    let max = 0, stalls = 0;
    await until(async () => {
        const row = await ctx.row();
        stalls = row.stalls;
        return row.status !== 'pending';
    }, 600, async i => {
        max = Math.max(max, await jobCount(ctx));
        if (i % 10 === 9) {
            const before = (await ctx.row()).stalls;
            await skipWait(ctx);
            await sleep(2000);
            const { stalls: after } = await ctx.row();
            if (after !== before) {
                say('old', `stall ${after}: jobs=${await jobCount(ctx)} max=${max}`);
                await healthCycle(ctx);
            }
        }
    });
    await sleep(10000);
    const row = await ctx.row();
    check('old blocks fail over 10 stalls: jobs never exceed one window (100)', max > 0 && max <= 100 && stalls === 10, `max=${max} stalls=${stalls}`);
    check('old blocks fail: incomplete with 0 jobs left, explorer enabled', row.status === 'incomplete' && await jobCount(ctx) === 0 && (await ctx.explorer.reload()).shouldSync, `status=${row.status} missing=${row.missingBlocks} jobs=${await jobCount(ctx)}`);
}

async function dead() {
    const ctx = await setup('dead', 'self-hosted-t', { mode: 'dead' });
    await ctx.syncRange(1, 300);
    const start = Date.now();
    await until(async () => !(await ctx.explorer.reload()).shouldSync, 240);
    const { shouldSync, syncDisabledReason: reason, syncFailedAttempts: count } = ctx.explorer;
    check('B dead RPC (401): explorer disabled within 4 min, rpc_error, count exactly 3', !shouldSync && reason === 'rpc_error' && count === 3,
        `after=${Math.round((Date.now() - start) / 1000)}s reason=${reason} count=${count}`);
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

/** A blip: 50 block jobs in flight at once are all refused, and the RPC is back within a minute */
async function refusedBlip() {
    const ctx = await setup('refused', 'self-hosted-t', { mode: 'refused' });
    await Promise.allSettled(Array.from({ length: 50 }, (_, i) => jobs.blockSync({ opts: { priority: 1 }, data: { workspaceId: ctx.ws.id, blockNumber: i + 1 } })));
    await ctx.explorer.reload();
    check('refused: 50 parallel failures count once', ctx.explorer.shouldSync && ctx.explorer.syncFailedAttempts === 1, `shouldSync=${ctx.explorer.shouldSync} count=${ctx.explorer.syncFailedAttempts}`);
    await ctx.syncRange(1, 100);
    await sleep(40000);
    ctx.chain.mode = 'ok';
    await finish(ctx, 180);
    await ctx.explorer.reload();
    check('refused: RPC back within 60 s, explorer still on, range completes', ctx.explorer.shouldSync && await ctx.stored() === 100, `shouldSync=${ctx.explorer.shouldSync} stored=${await ctx.stored()}`);
}

async function parallelDisable() {
    const ctx = await setup('parallel', 'self-hosted-t', {});
    await ctx.explorer.update({ syncFailedAttempts: 2 }, { hooks: false });
    const copies = await Promise.all(Array.from({ length: 50 }, () => m.Explorer.findByPk(ctx.explorer.id)));
    const { autoDisableSync } = m.Explorer.prototype;
    let disables = 0;
    m.Explorer.prototype.autoDisableSync = function(...args) { disables++; return autoDisableSync.apply(this, args); };
    const results = await Promise.all(copies.map(copy => copy.incrementSyncFailures('rpc_error')));
    m.Explorer.prototype.autoDisableSync = autoDisableSync;
    await ctx.explorer.reload();
    check('50 parallel failures at count 2: count ends at 3, one disable', ctx.explorer.syncFailedAttempts === 3 && disables === 1 && results.every(r => r.disabled),
        `count=${ctx.explorer.syncFailedAttempts} disables=${disables}`);
}

/** A 1,000 block gap and a live block every 1.5 s on a gateway that fails everything past 8 parallel requests */
async function overload() {
    const ctx = await setup('overload', 'self-hosted-t', { mode: 'overload', flight: new Set(), rejected: 0 });
    // With the 10 of the main worker, as many block slots as production
    const extra = new Worker('blockSync', job => jobs.blockSync(job), { connection: conn, concurrency: 40 });
    const inRange = (from, to) => m.Block.count({ where: { workspaceId: ctx.ws.id, number: { [m.Sequelize.Op.between]: [from, to] } } });
    let live = 0;
    const feed = setInterval(() => {
        const blockNumber = 2000 + ++live;
        queues.blockSync.add(`blockSync-${ctx.ws.id}-${blockNumber}`, { workspaceId: ctx.ws.id, blockNumber, source: 'cli-light' },
            { priority: 1, attempts: 50, backoff: { type: 'exponential', delay: 1000 } });
    }, 1500);
    await ctx.syncRange(1, 1000);
    const start = Date.now();
    await until(async () => !(await ctx.explorer.reload()).shouldSync || (await ctx.row()).status !== 'pending', 900, async i => {
        const counts = await queues.blockSync.getJobCounts('wait', 'prioritized', 'active', 'delayed');
        if (i % 30 === 0)
            say('overload', `t=${Math.round((Date.now() - start) / 1000)}s gap=${await inRange(1, 1000)}/1000 live=${await inRange(2001, 9000)}/${live} rejected=${ctx.chain.rejected} limit=${await conn.zscore(`slowRpc:block:${ctx.ws.id}:limit`, 'limit')} jobs=${JSON.stringify(counts)}`);
        if (i % 3 === 2 && !counts.wait && !counts.prioritized && !counts.active)
            await skipWait(ctx);
    });
    const queued = live;
    await until(async () => await inRange(2001, 2000 + queued) === queued, 60);
    clearInterval(feed);
    await ctx.explorer.reload();
    check('overload: explorer still on', ctx.explorer.shouldSync, `count=${ctx.explorer.syncFailedAttempts} rejected=${ctx.chain.rejected}`);
    check('overload: the gap closes', await inRange(1, 1000) === 1000, `stored=${await inRange(1, 1000)} after=${Math.round((Date.now() - start) / 1000)}s`);
    check('overload: live blocks keep being stored', await inRange(2001, 2000 + queued) === queued, `stored=${await inRange(2001, 2000 + queued)}/${queued}`);
    await extra.close();
    await queues.blockSync.obliterate({ force: true });
}

let api;
(async () => {
    await new Promise(r => rpc.listen(0, '127.0.0.1', r));
    await new Promise(r => pm2.listen(0, '127.0.0.1', r));
    process.env.PM2_HOST = `127.0.0.1:${pm2.address().port}`;
    process.env.PM2_SECRET = 'e2e';
    await new Promise(r => { api = app.listen(0, '127.0.0.1', r); });
    for (const name of ['batchBlockSync', 'blockSync', 'syncRecoveryCheck'])
        new Worker(name, job => jobs[name](job), { connection: conn, concurrency: 10 });

    // One after the other: the queues are shared and the waits are skipped when they are idle
    const scenarios = {
        'A-outage': () => outage('A-outage', false),
        'A-emptied': () => outage('A-emptied', true),
        http429: () => limited('http429', '429'),
        jsonlimit: () => limited('jsonlimit', 'limit'),
        timeouts: () => limited('timeouts', 'hang'),
        gateway503: () => limited('gateway503', '503'),
        all429: () => neverAnswers('all429', '429'),
        hanging: () => neverAnswers('hanging', 'hang'),
        dead503: () => neverAnswers('dead503', '503'),
        refused: refusedBlip,
        parallel: parallelDisable,
        overload,
        old: oldBlocksFail,
        live: () => Promise.all(['l1', 'trial', 'nogap'].flatMap(kind => [oldLiveBlock(kind, 'old429'), oldLiveBlock(kind, 'hangold')])),
        catchup: oldCatchup,
        oneretry: oneRetry,
        dead,
        low: lowTier,
        two: twoDrivers,
        nul: nullBlock
    };
    const only = process.env.E2E_ONLY && process.env.E2E_ONLY.split(',');
    for (const [name, scenario] of Object.entries(scenarios))
        if (!only || only.includes(name))
            await scenario();

    say(failures ? `${failures} FAILED` : 'ALL PASSED');
    process.exit(failures ? 1 : 0);
})().catch(error => {
    say('ERR', error.stack);
    process.exit(1);
});
