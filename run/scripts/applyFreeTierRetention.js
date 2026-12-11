/**
 * @fileoverview OPT-IN, DESTRUCTIVE (once the daily job has run): puts the 7-day retention limit on the free
 * private workspaces that are currently unlimited.
 *
 * Background: private workspaces created at signup got `dataRetentionLimit = 0` (never cleaned), those created in the
 * app got 7. The free plan promises 7 days, so the code now gives every new free workspace 7. This script does the
 * same for the free workspaces that already exist with 0. It does NOT delete anything itself: the next run of
 * `jobs/enforceDataRetentionForWorkspace` (daily, 00:00) deletes their blocks and contracts older than the limit, and
 * resets their accounts and integrity checks.
 *
 * Which rows are affected: workspaces with `public = false`, no explorer, `dataRetentionLimit = 0`, whose owner is on
 * the `free` plan. Premium owners are never matched. The limit is FREE_TIER_DEFAULT_RETENTION_DAYS (default 7).
 *
 * Usage (from `run/`, with the usual DB_* environment of the target database):
 *     node scripts/applyFreeTierRetention.js            # dry run: prints how many rows the next job run would delete, writes nothing
 *     node scripts/applyFreeTierRetention.js --apply    # sets the limit. Only run this once the owner has agreed
 *
 * The dry run counts rows in the big tables and can take several minutes on production; `--apply` does not count.
 * Re-running --apply is safe: once a row has the limit it no longer matches. Only counts are printed.
 * @module scripts/applyFreeTierRetention
 */

const { QueryTypes } = require('sequelize');
const { getFreeTierDefaultRetentionDays } = require('../lib/env');

const CANDIDATES = `
    SELECT w.id
    FROM workspaces w
    JOIN users u ON u.id = w."userId"
    WHERE u.plan = 'free'
        AND w.public = false
        AND w."dataRetentionLimit" = 0
        AND NOT EXISTS (SELECT 1 FROM explorers e WHERE e."workspaceId" = w.id)`;

const COUNT_WORKSPACES = `SELECT count(*)::int AS "workspaces" FROM (${CANDIDATES}) c`;

const COUNT_BLOCKS = `
    SELECT count(DISTINCT b."workspaceId")::int AS "workspaces", count(*)::bigint AS "rows"
    FROM blocks b JOIN (${CANDIDATES}) c ON c.id = b."workspaceId"
    WHERE b."createdAt" < now() - make_interval(days => :days)`;

const COUNT_TRANSACTIONS = `
    SELECT count(DISTINCT t."workspaceId")::int AS "workspaces", count(*)::bigint AS "rows"
    FROM transactions t JOIN (${CANDIDATES}) c ON c.id = t."workspaceId"
    WHERE t."createdAt" < now() - make_interval(days => :days)`;

const COUNT_CONTRACTS = `
    SELECT count(DISTINCT x."workspaceId")::int AS "workspaces", count(*)::bigint AS "rows"
    FROM contracts x JOIN (${CANDIDATES}) c ON c.id = x."workspaceId"
    WHERE x."createdAt" < now() - make_interval(days => :days)`;

const COUNT_WHOLE_TABLES = {
    accounts: `SELECT count(*)::bigint AS "rows" FROM accounts a JOIN (${CANDIDATES}) c ON c.id = a."workspaceId"`,
    integrity_checks: `SELECT count(*)::bigint AS "rows" FROM integrity_checks i JOIN (${CANDIDATES}) c ON c.id = i."workspaceId"`
};

const UPDATE_CANDIDATES = `
    UPDATE workspaces SET "dataRetentionLimit" = :days, "updatedAt" = now()
    WHERE id IN (${CANDIDATES})`;

/**
 * Reads one count row.
 * @param {import('sequelize').Sequelize} sequelize - Sequelize instance
 * @param {string} sql - A query returning a single row
 * @param {number} days - Retention in days
 * @returns {Promise<Object>} The row
 */
const one = async (sequelize, sql, days) => {
    const [row] = await sequelize.query(sql, { replacements: { days }, type: QueryTypes.SELECT });
    return row;
};

/**
 * Reports how much the next job run would delete, and with `apply` sets the limit.
 * @param {import('sequelize').Sequelize} sequelize - Sequelize instance
 * @param {Object} [options]
 * @param {boolean} [options.apply=false] - Write the limit. Otherwise a read-only report
 * @param {Function} [options.log=console.log] - Output function
 * @returns {Promise<{ found: number, updated: number, impact: (Object|null) }>}
 */
const run = async (sequelize, { apply = false, log = console.log } = {}) => {
    const days = getFreeTierDefaultRetentionDays();
    const { workspaces: found } = await one(sequelize, COUNT_WORKSPACES, days);

    log(`${apply ? 'APPLY' : 'DRY RUN'}: ${found} free private workspace(s) with no explorer and no limit -> ${days} days`);

    let updated = 0;
    let impact = null;
    if (apply) {
        const [, meta] = await sequelize.query(UPDATE_CANDIDATES, { replacements: { days } });
        updated = meta.rowCount;
        log(`Limit set on ${updated} workspace(s). The next daily retention job run will delete their older data.`);
    }
    else {
        impact = {
            blocks: await one(sequelize, COUNT_BLOCKS, days),
            transactions: await one(sequelize, COUNT_TRANSACTIONS, days),
            contracts: await one(sequelize, COUNT_CONTRACTS, days)
        };
        for (const [table, sql] of Object.entries(COUNT_WHOLE_TABLES))
            impact[table] = await one(sequelize, sql, days);

        log(`The next job run would delete, older than ${days} days:`);
        ['blocks', 'transactions', 'contracts'].forEach(t =>
            log(`  ${t}: ${impact[t].rows} row(s) in ${impact[t].workspaces} workspace(s)`));
        log('and, whatever their age (the reset job does not filter these by date):');
        Object.keys(COUNT_WHOLE_TABLES).forEach(t => log(`  ${t}: ${impact[t].rows} row(s)`));
        log('Nothing written. Re-run with --apply only once the owner has agreed.');
    }

    return { found, updated, impact };
};

module.exports = { run, CANDIDATES, UPDATE_CANDIDATES };

if (require.main === module) {
    const { sequelize } = require('../models');
    run(sequelize, { apply: process.argv.includes('--apply') })
        .then(() => sequelize.close())
        .then(() => process.exit(0))
        .catch(error => {
            console.error(error);
            process.exit(1);
        });
}
