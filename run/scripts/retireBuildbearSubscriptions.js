/**
 * @fileoverview One-off: export, then end, every "Buildbear Live" subscription.
 * BuildBear (white-label partner) went into hibernation on 2026-08-31; its explorers no longer
 * sync and the subscriptions only inflate "active customers". See docs/specs/2026-12-12-buildbear-retirement.md.
 *
 * Usage (from run/, with the DB_* env vars of the target database, and REDIS_URL for a --confirm run:
 * stopping an explorer's sync queues a background job; the production backend image already has both):
 *   node scripts/retireBuildbearSubscriptions.js --out <dir>             # dry run: writes the export, changes nothing
 *   node scripts/retireBuildbearSubscriptions.js --out <dir> --confirm   # removes the subscriptions
 *
 * Behaviour:
 * - Subscriptions are selected by plan name only. Only those whose workspace is on the `buildbear`
 *   chain and that have no `stripeId` are removed; any other one is listed and skipped. A row with a
 *   `stripeId` is a Stripe-billed subscription: it is reported before anything is removed and is never
 *   deleted here (deleting the local row would orphan the Stripe billing).
 * - The export is written BEFORE any removal (a write failure aborts the run). It is a new
 *   timestamped file per run and never overwrites an earlier one. Nothing is written when there is
 *   nothing to remove, so a re-run (idempotent) cannot clobber the record.
 * - When run from a git checkout, `--out` must be outside it (the repo is public; the export holds customer ids).
 *   It must never be inside the backend source directory either (e.g. /app in the images or the dev mount).
 * - A removal deletes the subscription row and stops the explorer's sync, like cancelling a
 *   subscription without Stripe billing does. Unlike the product path it emits NO
 *   `explorer:subscription_delete` analytics event, so these don't count as customer churn.
 * - Each removal is independent; failures are listed and the exit code is 1. Re-run to finish.
 *
 * Restore (only if BuildBear comes back): for an export row, call
 * `db.createExplorerSubscription(explorer.userId, row.explorerId, row.stripePlanId)` (run/lib/firebase.js).
 * That restarts sync for the explorer.
 *
 * Delete this file once the run is done (project convention for one-off scripts).
 * @module scripts/retireBuildbearSubscriptions
 */

const fs = require('fs');
const path = require('path');

const PLAN_NAME = 'Buildbear Live';
const BUILDBEAR_CHAIN = 'buildbear';
/**
 * Finds the git checkout the script runs from, or null when there is none (e.g. inside the backend image,
 * where the script sits at /app/scripts and nothing around it is the public repo).
 * @param {string} start - Directory to start from
 * @returns {string|null} Repository root, or null
 */
const findRepoRoot = start => {
    let dir = path.resolve(start);
    while (true) {
        if (fs.existsSync(path.join(dir, '.git')))
            return dir;
        const parent = path.dirname(dir);
        if (parent === dir)
            return null;
        dir = parent;
    }
};
const REPO_ROOT = findRepoRoot(__dirname);
/** The backend source directory (run/ in a checkout, /app in the images). */
const APP_ROOT = path.resolve(__dirname, '..');

/**
 * Throws if `dir` is inside `repoRoot`.
 * @param {string} dir - Directory to check
 * @param {string} repoRoot - Repository root
 * @throws {Error} If the directory is inside the repository
 */
const assertOutsideRepo = (dir, repoRoot) => {
    /**
     * Resolves symlinks of the longest existing part of a path (the export directory may not exist yet).
     * @param {string} target - Absolute path
     * @returns {string} Real path
     */
    const realPath = target => {
        let existing = target;
        const rest = [];
        while (!fs.existsSync(existing) && path.dirname(existing) !== existing) {
            rest.unshift(path.basename(existing));
            existing = path.dirname(existing);
        }
        return path.join(fs.realpathSync(existing), ...rest);
    };
    const relative = path.relative(realPath(path.resolve(repoRoot)), realPath(path.resolve(dir)));
    const outside = relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
    if (!outside)
        throw new Error(`Export directory ${dir} is inside the repository (${repoRoot}); the repo is public. Use a directory outside it.`);
};

/**
 * Exports, then (with confirm) removes, the "Buildbear Live" subscriptions on `buildbear`-chain workspaces.
 * @param {Object} params
 * @param {Object} params.StripePlan - StripePlan model
 * @param {Object} params.StripeSubscription - StripeSubscription model
 * @param {string} params.outDir - Directory (outside the repo) receiving the export file
 * @param {boolean} [params.confirm=false] - Remove the subscriptions; otherwise dry run
 * @param {string} [params.repoRoot] - Repository root, overridable for tests
 * @param {string} [params.appRoot] - Backend source directory, overridable for tests
 * @param {Function} [params.log] - Output function
 * @param {Function} [params.checkRedis] - Resolves when Redis answers, rejects otherwise (called once before any removal)
 * @returns {Promise<{found: number, exportPath: string|null, removed: number, skipped: Object[], failures: Object[]}>}
 * @throws {Error} If the plan can't be found uniquely, the export dir is invalid or the export can't be written
 */
const retire = async ({ StripePlan, StripeSubscription, outDir, confirm = false, repoRoot = REPO_ROOT, appRoot = APP_ROOT, log = console.log, checkRedis }) => {
    if (!outDir)
        throw new Error('Missing parameter: outDir');
    // Never inside the backend source directory either (it is the mounted checkout in the dev Docker setup, where .git is not visible)
    assertOutsideRepo(outDir, appRoot);
    if (repoRoot)
        assertOutsideRepo(outDir, repoRoot);

    const plans = await StripePlan.findAll({ where: { name: PLAN_NAME } });
    if (plans.length !== 1)
        throw new Error(`Expected exactly one plan named "${PLAN_NAME}", found ${plans.length}`);

    const subscriptions = await StripeSubscription.findAll({
        where: { stripePlanId: plans[0].id },
        include: [{ association: 'explorer', include: [{ association: 'workspace' }] }],
        order: [['id', 'ASC']]
    });

    const rows = subscriptions.map(subscription => ({
        subscriptionId: subscription.id,
        explorerId: subscription.explorerId,
        workspaceId: subscription.explorer && subscription.explorer.workspace ? subscription.explorer.workspace.id : null,
        workspaceChain: subscription.explorer && subscription.explorer.workspace ? subscription.explorer.workspace.chain : null,
        stripePlanId: subscription.stripePlanId,
        stripeId: subscription.stripeId || null,
        status: subscription.status,
        createdAt: subscription.createdAt
    }));

    log(`${rows.length} "${PLAN_NAME}" subscription(s) found.`);
    if (rows.length === 0)
        return { found: 0, exportPath: null, removed: 0, skipped: [], failures: [] };

    const exportPath = path.join(outDir, `buildbear-live-subscriptions-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(exportPath, JSON.stringify(rows, null, 2), { flag: 'wx', mode: 0o600 });
    log(`Export written to ${exportPath}`);

    /**
     * Why a row must not be removed, or null when it can be.
     * @param {Object} row - Export row
     * @returns {string|null}
     */
    const skipReason = row => {
        if (row.stripeId)
            return `it has a Stripe subscription (${row.stripeId}); end it in Stripe, not here`;
        if (row.workspaceChain !== BUILDBEAR_CHAIN)
            return `workspace chain is ${JSON.stringify(row.workspaceChain)}, not "${BUILDBEAR_CHAIN}"`;
        return null;
    };

    const skipped = rows.filter(row => skipReason(row));
    skipped.forEach(row => log(`SKIP subscription ${row.subscriptionId} (explorer ${row.explorerId}): ${skipReason(row)}`));

    const toRemove = subscriptions.filter((_, i) => !skipReason(rows[i]));
    log(`${toRemove.length} to remove, ${skipped.length} skipped.`);

    if (!confirm) {
        log('Dry run: nothing changed. Re-run with --confirm to remove.');
        return { found: rows.length, exportPath, removed: 0, skipped, failures: [] };
    }

    // Stopping sync queues a job: check the queue's Redis answers before removing anything, so a missing
    // REDIS_URL fails fast instead of hanging on the first removal.
    if (checkRedis)
        await checkRedis();

    let removed = 0;
    const failures = [];
    for (const subscription of toRemove) {
        try {
            // Stop sync first so a failure leaves the row for the re-run to finish.
            await subscription.explorer.stopSync();
            // hooks: false skips the "subscription_delete" analytics event (and the hook's own stopSync, done above).
            await subscription.destroy({ hooks: false });
            removed++;
        } catch (error) {
            failures.push({ subscriptionId: subscription.id, explorerId: subscription.explorerId, error: error.message });
            log(`FAILED subscription ${subscription.id} (explorer ${subscription.explorerId}): ${error.message}`);
        }
    }
    log(`Removed ${removed}, skipped ${skipped.length}, failed ${failures.length}.`);

    return { found: rows.length, exportPath, removed, skipped, failures };
};

/**
 * Parses CLI arguments.
 * @param {string[]} argv - Arguments after the script name
 * @returns {{outDir: string|undefined, confirm: boolean}}
 */
const parseArgs = argv => {
    const outIndex = argv.indexOf('--out');
    return { outDir: outIndex > -1 ? argv[outIndex + 1] : undefined, confirm: argv.includes('--confirm') };
};

if (require.main === module) {
    const { StripePlan, StripeSubscription, sequelize } = require('../models');
    const { outDir, confirm } = parseArgs(process.argv.slice(2));

    /**
     * Pings the Redis used by the job queues, with a timeout.
     * @returns {Promise<void>}
     */
    const checkRedis = async () => {
        const redis = require('../lib/redis');
        const { withTimeout } = require('../lib/utils');
        try {
            await withTimeout(redis.ping(), 5000);
        } catch (error) {
            throw new Error(`Redis is not reachable (check REDIS_URL): ${error.message}`);
        }
    };

    retire({ StripePlan, StripeSubscription, outDir, confirm, checkRedis })
        .then(result => {
            if (result.failures.length > 0)
                process.exitCode = 1;
        })
        .catch(error => {
            console.error(error.message);
            process.exitCode = 1;
        })
        .finally(() => sequelize.close().then(() => process.exit()));
}

module.exports = { retire, parseArgs, PLAN_NAME, BUILDBEAR_CHAIN, findRepoRoot };
