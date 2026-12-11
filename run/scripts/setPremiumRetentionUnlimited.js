/**
 * @fileoverview One-off, idempotent repair: gives Premium users' private workspaces unlimited data retention.
 *
 * Background: the daily `jobs/enforceDataRetentionForWorkspace` deletes data older than each private workspace's
 * own `dataRetentionLimit` (days, 0 = unlimited). That column used to be set when the workspace was created and never
 * changed when the owner upgraded, so Premium users ("unlimited data retention") kept a 7-day limit and had their
 * data deleted. New code keeps the column in step with the plan; this script fixes the rows that already exist.
 *
 * Which rows are affected: workspaces with `public = false` whose owner is on the `premium` plan and whose
 * `dataRetentionLimit` is not 0. They are set to 0. Nothing else is touched.
 *
 * Usage (from `run/`, with the usual DB_* environment of the target database):
 *     node scripts/setPremiumRetentionUnlimited.js            # dry run: prints counts, writes nothing
 *     node scripts/setPremiumRetentionUnlimited.js --apply    # writes
 *
 * Re-running is safe: once a row has been fixed it no longer matches. Only counts are printed (no ids, emails or names).
 * @module scripts/setPremiumRetentionUnlimited
 */

const { QueryTypes } = require('sequelize');

const AFFECTED_FROM = `
    FROM workspaces w
    JOIN users u ON u.id = w."userId"
    WHERE u.plan = 'premium'
        AND w.public = false
        AND w."dataRetentionLimit" <> 0`;

const COUNT_BY_LIMIT = `
    SELECT w."dataRetentionLimit" AS "limit", count(*)::int AS "count"
    ${AFFECTED_FROM}
    GROUP BY 1 ORDER BY 1`;

const UPDATE_AFFECTED = `
    UPDATE workspaces SET "dataRetentionLimit" = 0, "updatedAt" = now()
    WHERE id IN (SELECT w.id ${AFFECTED_FROM})`;

/**
 * Counts, and with `apply` fixes, the Premium workspaces that still carry a retention limit.
 * @param {import('sequelize').Sequelize} sequelize - Sequelize instance
 * @param {Object} [options]
 * @param {boolean} [options.apply=false] - Write the changes. Otherwise a dry run
 * @param {Function} [options.log=console.log] - Output function
 * @returns {Promise<{ found: number, updated: number }>}
 */
const run = async (sequelize, { apply = false, log = console.log } = {}) => {
    const groups = await sequelize.query(COUNT_BY_LIMIT, { type: QueryTypes.SELECT });
    const found = groups.reduce((sum, g) => sum + Number(g.count), 0);

    log(`${apply ? 'APPLY' : 'DRY RUN'}: ${found} private workspace(s) of premium users with a retention limit -> 0 (unlimited)`);
    groups.forEach(g => log(`  limit ${g.limit} days: ${g.count} workspace(s)`));

    let updated = 0;
    if (apply) {
        const [, meta] = await sequelize.query(UPDATE_AFFECTED);
        updated = meta.rowCount;
        log(`Updated ${updated}.`);
    }
    else
        log('Nothing written. Re-run with --apply to write.');

    return { found, updated };
};

module.exports = { run, COUNT_BY_LIMIT, UPDATE_AFFECTED };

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
