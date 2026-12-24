/**
 * @fileoverview Block range backfills. A requested range is a `block_backfills` row, worked through
 * one window at a time until its blocks are stored: the queues may lose jobs, the row does not.
 * Each driver job ("pass") looks at what is stored, queues what is missing, and schedules the next one.
 * @module lib/backfill
 */

const { Op, QueryTypes } = require('sequelize');
const { BlockBackfill, Workspace, Explorer, StripeSubscription, RpcHealthCheck, IntegrityCheck, Block, OrbitChainConfig, OpChainConfig, sequelize } = require('../models');
const { enqueue, bulkEnqueue } = require('./queue');
const queueCaps = require('./queueCaps');

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Most block numbers looked at by one query, and held by one window */
const SCAN_SIZE = 5000;
const MAX_SCANS_PER_PASS = 10;
const PASS_DELAY = 15 * SECOND;
/** During a sweep delay, a pass earlier than this before nextRunAt is a repeated request */
const EARLY_TOLERANCE = MINUTE;
const STALL_TIMEOUT = 10 * MINUTE;
/** Wait after each consecutive window where nothing got stored; the last one repeats */
const STALL_BACKOFF = [5 * MINUTE, 15 * MINUTE, HOUR, 6 * HOUR, 24 * HOUR];
const MAX_STALLS = 10;
/** Longer than the 60 minutes after which a block still missing receipts is deleted */
const SWEEP_DELAY = 70 * MINUTE;
const MAX_SWEEPS = 5;
/** A block stored for less than this may still be deleted for missing receipts: those 60 minutes, and the 5 between two checks */
const UNSETTLED_AGE = 65 * MINUTE;
/** A pending row this long past its nextRunAt has lost its driver job */
const DUE_GRACE = 2 * MINUTE;
const MAX_DUE_BACKFILLS = 500;

/**
 * Loads a workspace with what is needed to decide whether to sync its blocks.
 *
 * @param {number} workspaceId
 * @returns {Promise<Object|null>} Workspace with explorer, subscription, health and integrity checks
 */
function loadWorkspace(workspaceId) {
    return Workspace.findByPk(workspaceId, {
        include: [
            {
                model: Explorer,
                as: 'explorer',
                attributes: ['id', 'shouldSync'],
                include: {
                    model: StripeSubscription,
                    as: 'stripeSubscription',
                    attributes: ['id']
                }
            },
            {
                model: RpcHealthCheck,
                as: 'rpcHealthCheck',
                attributes: ['id', 'isReachable']
            },
            {
                model: IntegrityCheck,
                as: 'integrityCheck',
                attributes: ['id', 'isHealthy', 'isRecovering']
            }
        ]
    });
}

/**
 * Tells why blocks must not be synced for a workspace right now.
 *
 * @param {Object} workspace - As returned by loadWorkspace
 * @returns {string|null} Reason, or null if syncing can go ahead
 */
function getSkipReason(workspace) {
    const isCustomL1Parent = workspace.isCustomL1Parent === true;

    if (!isCustomL1Parent) {
        if (!workspace.explorer)
            return 'No active explorer for this workspace';

        if (!workspace.explorer.shouldSync)
            return 'Sync is disabled';

        if (workspace.rpcHealthCheckEnabled && workspace.rpcHealthCheck && !workspace.rpcHealthCheck.isReachable)
            return 'RPC is not reachable';

        if (!workspace.explorer.stripeSubscription)
            return 'No active subscription';
    }

    return null;
}

/**
 * Builds the workspace snapshot passed to blockSync jobs, so they don't each query it.
 *
 * @param {Object} workspace - As returned by loadWorkspace
 * @returns {Promise<Object>} Value of the job's `cachedWorkspace`
 */
async function buildCachedWorkspace(workspace) {
    const workspaceId = workspace.id;

    // Check if workspace needs L2 configurations loaded
    // Use model-based approach for compatibility with test mocks
    const [hasOrbitConfigs, hasOpConfigs] = await Promise.all([
        OrbitChainConfig.findOne({
            where: {
                [Op.or]: [
                    { workspaceId },
                    { parentWorkspaceId: workspaceId }
                ]
            },
            attributes: ['id'],
            limit: 1
        }),
        OpChainConfig.findOne({
            where: {
                [Op.or]: [
                    { workspaceId },
                    { parentWorkspaceId: workspaceId }
                ]
            },
            attributes: ['id'],
            limit: 1
        })
    ]);
    const hasL2Configs = !!(hasOrbitConfigs || hasOpConfigs);

    // Load L2 configurations if needed to avoid N+1 queries in blockSync jobs
    let l2Configs = null;
    if (hasL2Configs) {
        l2Configs = await Workspace.findByPk(workspaceId, {
            attributes: ['id'],
            include: [
                {
                    model: OrbitChainConfig,
                    as: 'orbitConfig',
                    attributes: [
                        'rollupContract',
                        'sequencerInboxContract',
                        'bridgeContract',
                        'inboxContract',
                        'outboxContract',
                        'stakeToken',
                        'l1GatewayRouter',
                        'l1Erc20Gateway',
                        'l1WethGateway',
                        'l1CustomGateway',
                        'l2GatewayRouter',
                        'l2Erc20Gateway',
                        'l2WethGateway',
                        'l2CustomGateway'
                    ],
                    required: false,
                    include: {
                        model: Workspace,
                        as: 'parentWorkspace',
                        attributes: ['id', 'rpcServer'],
                        required: false
                    }
                },
                {
                    model: OrbitChainConfig,
                    as: 'orbitChildConfigs',
                    attributes: [
                        'workspaceId',
                        'rollupContract',
                        'sequencerInboxContract',
                        'bridgeContract',
                        'inboxContract',
                        'outboxContract',
                        'stakeToken',
                        'l1GatewayRouter',
                        'l1Erc20Gateway',
                        'l1WethGateway',
                        'l1CustomGateway',
                        'l2GatewayRouter',
                        'l2Erc20Gateway',
                        'l2WethGateway',
                        'l2CustomGateway'
                    ],
                    required: false
                },
                {
                    model: OpChainConfig,
                    as: 'opChildConfigs',
                    attributes: [
                        'workspaceId',
                        'batchInboxAddress',
                        'beaconUrl',
                        'l2BlockTime',
                        'l2GenesisTimestamp'
                    ],
                    required: false
                }
            ]
        });
    }

    // Cache workspace data to avoid N+1 queries in blockSync jobs
    return {
        rpcServer: workspace.rpcServer,
        browserSyncEnabled: workspace.browserSyncEnabled,
        isCustomL1Parent: workspace.isCustomL1Parent,
        rpcHealthCheckEnabled: workspace.rpcHealthCheckEnabled,
        public: workspace.public,
        rateLimitInterval: workspace.rateLimitInterval,
        rateLimitMaxInInterval: workspace.rateLimitMaxInInterval,
        hasL2Configs,
        explorer: workspace.explorer ? {
            id: workspace.explorer.id,
            shouldSync: workspace.explorer.shouldSync,
            stripeSubscription: workspace.explorer.stripeSubscription ? {
                id: workspace.explorer.stripeSubscription.id
            } : null
        } : null,
        rpcHealthCheck: workspace.rpcHealthCheck ? {
            id: workspace.rpcHealthCheck.id,
            isReachable: workspace.rpcHealthCheck.isReachable
        } : null,
        integrityCheck: workspace.integrityCheck ? {
            id: workspace.integrityCheck.id,
            isHealthy: workspace.integrityCheck.isHealthy,
            isRecovering: workspace.integrityCheck.isRecovering
        } : null,
        // Cache L2 configs to avoid N+1 queries in blockSync jobs
        orbitConfig: l2Configs?.orbitConfig || null,
        orbitChildConfigs: l2Configs?.orbitChildConfigs || null,
        opChildConfigs: l2Configs?.opChildConfigs || null
    };
}

/**
 * Records a requested range. An identical range still pending is reused.
 *
 * @param {number} workspaceId
 * @param {number} from - First block
 * @param {number} to - Last block
 * @returns {Promise<Object>} The backfill row
 */
async function createBackfill(workspaceId, from, to) {
    const now = new Date();
    const [backfill] = await BlockBackfill.findOrCreate({
        where: { workspaceId, fromBlock: from, toBlock: to, status: 'pending' },
        defaults: { nextBlock: from, nextRunAt: now, lastProgressAt: now }
    });

    return backfill;
}

/**
 * Looks up which blocks are stored between two numbers (at most SCAN_SIZE apart).
 *
 * @param {number} workspaceId
 * @param {number} from
 * @param {number} to
 * @returns {Promise<{missing: number[], newestStoredAt: number, firstUnsettled: number}>} Missing numbers, when the latest stored
 * block was created, and the first stored block that may still be deleted (Infinity if none)
 */
async function scanBlocks(workspaceId, from, to) {
    const blocks = await Block.findAll({
        where: { workspaceId, number: { [Op.between]: [from, to] } },
        attributes: ['number', 'createdAt'],
        raw: true
    });

    const stored = new Set();
    let newestStoredAt = 0;
    let firstUnsettled = Infinity;
    const settledBefore = Date.now() - UNSETTLED_AGE;
    for (const block of blocks) {
        const number = Number(block.number);
        const storedAt = new Date(block.createdAt).getTime();
        stored.add(number);
        newestStoredAt = Math.max(newestStoredAt, storedAt);
        if (storedAt > settledBefore)
            firstUnsettled = Math.min(firstUnsettled, number);
    }

    const missing = [];
    for (let number = from; number <= to; number++)
        if (!stored.has(number))
            missing.push(number);

    return { missing, newestStoredAt, firstUnsettled };
}

/**
 * Number of blocks that may be queued at once: one minute of the rate limit if there is one,
 * and no more than the room left under the queue cap for low tier workspaces.
 *
 * @param {Object} workspace
 * @returns {Promise<number>} May be 0, meaning no room for now
 */
async function getWindowSize(workspace) {
    let size = SCAN_SIZE;

    const { rateLimitInterval, rateLimitMaxInInterval } = workspace;
    if (rateLimitInterval && rateLimitMaxInInterval)
        size = Math.min(size, Math.max(1, Math.floor(rateLimitMaxInInterval * MINUTE / rateLimitInterval)));

    if (await queueCaps.isLowTierWorkspace(workspace.id)) {
        const waiting = await queueCaps.countWaitingForWorkspace('blockSync', workspace.id);
        size = Math.min(size, Math.max(0, queueCaps.getCap('blockSync') - waiting));
    }

    return size;
}

/**
 * Queues one blockSync job per block, spread out at the workspace's rate limit.
 * Names carry the backfill and pass, so a later pass can queue the same block again.
 *
 * @param {Object} data - Driver job payload
 * @param {Object} workspace
 * @param {number[]} numbers - Blocks to queue
 * @returns {Promise<void>}
 */
async function queueBlocks(data, workspace, numbers) {
    const cachedWorkspace = await buildCachedWorkspace(workspace);
    const { rateLimitInterval, rateLimitMaxInInterval } = workspace;
    const spacing = rateLimitInterval && rateLimitMaxInInterval ? rateLimitInterval / rateLimitMaxInInterval : 0;

    await bulkEnqueue('blockSync', numbers.map((blockNumber, i) => ({
        name: `blockSync-${workspace.id}-${blockNumber}-b${data.backfillId}-${data.pass}`,
        data: {
            userId: data.userId,
            workspace: data.workspace,
            workspaceId: workspace.id,
            blockNumber,
            source: data.source || 'batchSync',
            rateLimited: true,
            cachedWorkspace,
            // Lets a retry of this job see that the window has moved on
            backfill: { id: data.backfillId, windowPass: data.pass }
        },
        delay: Math.round(i * spacing)
    })));
}

/**
 * Checks on the window a previous pass queued: move past it once stored, or once stuck after
 * storing something; otherwise start it over after backing off.
 *
 * @param {Object} state - Row values, updated in place
 * @param {number} workspaceId
 * @param {number} now
 * @returns {Promise<number>} How long to wait before the next pass, 0 for the normal pace
 */
async function checkWindow(state, workspaceId, now) {
    const { missing, newestStoredAt } = await scanBlocks(workspaceId, state.nextBlock, state.windowEnd);

    if (newestStoredAt > state.lastProgressAt.getTime()) {
        state.lastProgressAt = new Date(newestStoredAt);
        state.stalls = 0;
    }

    const stalled = now - state.lastProgressAt.getTime() >= STALL_TIMEOUT;
    if (missing.length && !stalled)
        return 0;

    // Blocks stored before the window was queued say nothing about the RPC
    if (!missing.length || state.lastProgressAt > state.windowQueuedAt) {
        // What is left behind is retried by the next sweep
        state.missingBlocks += missing.length;
        state.nextBlock = state.windowEnd + 1;
        state.windowEnd = null;
        state.stalls = 0;
        return 0;
    }

    state.windowEnd = null;
    state.stalls++;
    if (state.stalls >= MAX_STALLS) {
        state.missingBlocks += missing.length;
        state.status = 'incomplete';
        return 0;
    }

    return STALL_BACKOFF[Math.min(state.stalls, STALL_BACKOFF.length) - 1];
}

/**
 * Looks for the next missing blocks and queues them as a new window.
 *
 * @param {Object} state - Row values, updated in place
 * @param {Object} data - Driver job payload
 * @param {Object} workspace
 * @param {number} toBlock - Last requested block
 * @returns {Promise<void>}
 */
async function openWindow(state, data, workspace, toBlock) {
    for (let scan = 0; scan < MAX_SCANS_PER_PASS && state.nextBlock <= toBlock; scan++) {
        const end = Math.min(state.nextBlock + SCAN_SIZE - 1, toBlock);
        const { missing, firstUnsettled } = await scanBlocks(workspace.id, state.nextBlock, end);

        // The next sweep starts at the first block that was missing or could still be deleted
        const recheckFrom = Math.min(missing.length ? missing[0] : Infinity, firstUnsettled);
        if (state.firstQueuedBlock === null && recheckFrom !== Infinity)
            state.firstQueuedBlock = recheckFrom;

        if (!missing.length) {
            state.nextBlock = end + 1;
            continue;
        }

        const size = await getWindowSize(workspace);
        if (!size)
            return;

        const numbers = missing.slice(0, size);
        await queueBlocks(data, workspace, numbers);

        state.windowEnd = missing.length > size ? numbers[numbers.length - 1] : end;
        state.windowPass = data.pass;
        state.windowQueuedAt = state.lastProgressAt = new Date();
        // A window queued again must not count its blocks twice
        state.queuedBlocks += numbers.filter(number => state.queuedThrough === null || number > state.queuedThrough).length;
        state.queuedThrough = Math.max(state.queuedThrough || 0, state.windowEnd);
        return;
    }
}

/**
 * The sweep reached the end of the range: done if every block was stored for good, otherwise check again.
 *
 * @param {Object} state - Row values, updated in place
 * @returns {number} How long to wait before the next pass, 0 if there is none
 */
function endSweep(state) {
    if (state.firstQueuedBlock === null) {
        state.status = 'completed';
        return 0;
    }

    state.sweeps++;
    if (state.sweeps >= MAX_SWEEPS) {
        state.status = 'incomplete';
        // They may all be stored right now, but they were still being lost and queued again
        state.missingBlocks = state.queuedBlocks;
        return 0;
    }

    state.nextBlock = state.firstQueuedBlock;
    state.firstQueuedBlock = null;
    state.missingBlocks = 0;
    state.queuedBlocks = 0;
    state.queuedThrough = null;
    return SWEEP_DELAY;
}

/**
 * Runs one driver pass of a backfill. The row is only written by the job holding its current
 * pass number, so stale or duplicate jobs never start a second chain.
 *
 * @param {Object} data - Job payload: workspaceId, backfillId, pass, and optionally userId, workspace, source
 * @returns {Promise<string>} What the pass did
 * @throws {Error} If a parameter is missing
 */
async function runBackfillPass(data) {
    if (!data.workspaceId)
        throw new Error('Missing workspaceId.');
    if (data.pass === undefined || data.pass === null)
        throw new Error('Missing parameter.');

    const { backfillId, workspaceId, pass } = data;
    const backfill = await BlockBackfill.findOne({ where: { id: backfillId, workspaceId }, raw: true });
    if (!backfill || backfill.status !== 'pending' || backfill.pass !== pass)
        return 'Stale backfill pass';

    const now = Date.now();
    // A repeated request must not cut the sweep delay short
    if (backfill.sweeps > 0 && backfill.stalls === 0 && now < new Date(backfill.nextRunAt).getTime() - EARLY_TOLERANCE)
        return 'Backfill pass not due yet';

    const ownedRow = { where: { id: backfillId, pass, status: 'pending' } };

    const workspace = await loadWorkspace(workspaceId);
    if (!workspace)
        return 'Invalid workspace.';

    let skipReason = getSkipReason(workspace);
    if (!skipReason && !workspace.isCustomL1Parent) {
        const explorer = await Explorer.findByPk(workspace.explorer.id);
        if (await explorer.hasReachedTransactionQuota())
            skipReason = 'Transaction quota reached';
    }
    if (skipReason) {
        // Queued blocks are dropped by blockSync now; the starter brings the row back later
        await BlockBackfill.update({ windowEnd: null, nextRunAt: new Date(now) }, ownedRow);
        return skipReason;
    }

    const { nextBlock, toBlock, windowEnd, windowPass, firstQueuedBlock, missingBlocks, queuedBlocks, queuedThrough, sweeps, stalls, status, nextRunAt } = backfill;
    const state = {
        nextBlock, windowEnd, windowPass, firstQueuedBlock, missingBlocks, queuedBlocks, queuedThrough, sweeps, stalls, status,
        lastProgressAt: new Date(backfill.lastProgressAt),
        windowQueuedAt: backfill.windowQueuedAt && new Date(backfill.windowQueuedAt)
    };

    // Time without any pass (lost job, stopped worker) says nothing about the RPC: queue the window again
    if (now - new Date(nextRunAt).getTime() > STALL_TIMEOUT)
        state.windowEnd = null;

    let wait = 0;
    if (state.windowEnd !== null)
        wait = await checkWindow(state, workspaceId, now);

    if (state.status === 'pending' && !wait && state.windowEnd === null) {
        await openWindow(state, data, workspace, toBlock);
        if (state.windowEnd === null && state.nextBlock > toBlock)
            wait = endSweep(state);
    }

    const [updated] = await BlockBackfill.update({ ...state, pass: pass + 1, nextRunAt: new Date(now + (wait || PASS_DELAY)) }, ownedRow);
    if (!updated)
        return 'Stale backfill pass';

    // Long waits hold no job: the starter picks the row up once it is due
    if (state.status === 'pending' && !wait)
        await enqueue('batchBlockSync', `batchBlockSync-backfill-${backfillId}-${pass + 1}`, { ...data, pass: pass + 1 }, null, null, PASS_DELAY);

    return `Backfill ${state.status}`;
}

/**
 * Restarts pending backfills that are due and can sync, the longest waiting one of each workspace.
 *
 * @returns {Promise<void>}
 */
async function enqueueDueBackfills() {
    const due = await sequelize.query(`
        SELECT "id", "workspaceId", "pass" FROM (
            SELECT DISTINCT ON (b."workspaceId") b."id", b."workspaceId", b."pass", b."nextRunAt"
            FROM block_backfills b
            JOIN workspaces w ON w."id" = b."workspaceId"
            LEFT JOIN explorers e ON e."workspaceId" = w."id"
            LEFT JOIN stripe_subscriptions s ON s."explorerId" = e."id"
            WHERE b."status" = 'pending'
                AND b."nextRunAt" < :dueBefore
                AND (w."isCustomL1Parent" IS TRUE OR (e."shouldSync" IS TRUE AND s."id" IS NOT NULL))
            ORDER BY b."workspaceId", b."nextRunAt"
        ) due
        ORDER BY "nextRunAt"
        LIMIT :limit
    `, {
        replacements: { dueBefore: new Date(Date.now() - DUE_GRACE), limit: MAX_DUE_BACKFILLS },
        type: QueryTypes.SELECT
    });

    for (const { id, workspaceId, pass } of due)
        await enqueue('batchBlockSync', `batchBlockSync-backfill-${id}-${pass}`, { workspaceId, backfillId: id, pass });
}

/**
 * Tells whether a block job queued by a backfill pass is still worth an RPC call. Giving one up loses
 * nothing: the row remembers the range and a later pass queues what is still missing. Read live, as the
 * workspace data cached in a job dates from when it was queued.
 *
 * @param {Object} backfill - {id, windowPass} carried by the job
 * @param {number} workspaceId
 * @returns {Promise<string|null>} Why to drop the job, null to run it
 */
async function getBackfillStopReason({ id, windowPass }, workspaceId) {
    const health = await RpcHealthCheck.findOne({
        where: { workspaceId },
        attributes: ['isReachable'],
        include: { model: Workspace, as: 'workspace', attributes: ['rpcHealthCheckEnabled'] }
    });
    if (health && !health.isReachable && health.workspace && health.workspace.rpcHealthCheckEnabled)
        return 'RPC is not reachable';

    const row = await BlockBackfill.findOne({
        where: { id, workspaceId },
        attributes: ['status', 'pass', 'windowPass', 'windowEnd'],
        raw: true
    });
    // Jobs are queued just before the row records their window: same pass means not recorded yet
    const current = row && row.status === 'pending'
        && (row.pass === windowPass || (row.windowPass === windowPass && row.windowEnd !== null));

    return current ? null : 'Superseded by the backfill';
}

/**
 * Latest requested range of a workspace, for the status API.
 *
 * @param {number} workspaceId
 * @returns {Promise<Object|null>} {from, to, nextBlock, missingBlocks, status}; status is 'paused'
 * when the range is pending but the explorer doesn't sync
 */
async function getLatestBackfill(workspaceId) {
    const backfill = await BlockBackfill.findOne({ where: { workspaceId }, order: [['createdAt', 'DESC'], ['id', 'DESC']], raw: true });
    if (!backfill)
        return null;

    let { status } = backfill;
    if (status === 'pending') {
        const explorer = await Explorer.findOne({ where: { workspaceId }, attributes: ['shouldSync'] });
        if (explorer && !explorer.shouldSync)
            status = 'paused';
    }

    const { fromBlock, toBlock, nextBlock, missingBlocks } = backfill;
    return { from: fromBlock, to: toBlock, nextBlock, missingBlocks, status };
}

module.exports = {
    loadWorkspace,
    getSkipReason,
    buildCachedWorkspace,
    createBackfill,
    runBackfillPass,
    enqueueDueBackfills,
    getBackfillStopReason,
    getLatestBackfill
};
