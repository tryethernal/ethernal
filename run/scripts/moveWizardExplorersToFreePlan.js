/**
 * @fileoverview One-off, idempotent repair: moves real (non-demo) explorers that are stuck on the expiring `demo`
 * plan to the free Starter plan (slug `free`, no expiry).
 *
 * Background: explorers created by the signup wizard used to start on the 7-day `demo` plan and stayed on it after
 * "Continue with Free". `jobs/removeExpiredExplorers` hides such an explorer on day 7 and deletes it 48h later.
 *
 * Which rows are affected: subscriptions on the `demo` plan, with no Stripe subscription behind them
 * (`stripeId IS NULL`), whose explorer is not a demo explorer (`isDemo = false`). Real demo explorers
 * (`isDemo = true`, owned by the demo user) are left alone.
 *
 * Per row, in one transaction:
 *  - the subscription's plan becomes `free`;
 *  - if `removeExpiredExplorers` already started the grace period (`pendingDeletion` / `deleteAfter`), that is
 *    cleared, and the explorer is made public again (the job is what hid it).
 *
 * Usage (from `run/`, with the usual DB_* environment of the target database):
 *     node scripts/moveWizardExplorersToFreePlan.js            # dry run: prints the rows, writes nothing
 *     node scripts/moveWizardExplorersToFreePlan.js --apply    # writes
 *
 * Re-running is safe: once a row has moved it no longer matches, and each update is guarded on the old plan.
 * Rows are printed by id only (no emails or names).
 * @module scripts/moveWizardExplorersToFreePlan
 */

const { QueryTypes } = require('sequelize');

const DEMO_SLUG = 'demo';
const FREE_SLUG = 'free';

const SELECT_AFFECTED = `
    SELECT
        s.id AS "subscriptionId",
        e.id AS "explorerId",
        e."createdAt" AS "createdAt",
        w.id AS "workspaceId",
        w.public AS "public",
        w."pendingDeletion" AS "pendingDeletion",
        w."deleteAfter" AS "deleteAfter"
    FROM stripe_subscriptions s
    JOIN stripe_plans p ON p.id = s."stripePlanId"
    JOIN explorers e ON e.id = s."explorerId"
    JOIN workspaces w ON w.id = e."workspaceId"
    WHERE p.slug = :demoSlug
        AND e."isDemo" = false
        AND s."stripeId" IS NULL
    ORDER BY e.id`;

/**
 * Finds the plans involved and the explorers to move.
 * @param {import('sequelize').Sequelize} sequelize - Sequelize instance
 * @returns {Promise<{ demoPlanId: number, freePlanId: number, rows: Object[] }>}
 * @throws {Error} If the demo or free plan cannot be found, or if the free plan expires
 */
const findAffected = async (sequelize) => {
    const plans = await sequelize.query(
        `SELECT id, slug, capabilities FROM stripe_plans WHERE slug IN (:slugs)`,
        { replacements: { slugs: [DEMO_SLUG, FREE_SLUG] }, type: QueryTypes.SELECT }
    );
    const demo = plans.find(p => p.slug === DEMO_SLUG);
    const free = plans.find(p => p.slug === FREE_SLUG);
    if (!demo) throw new Error(`Cannot find the "${DEMO_SLUG}" plan.`);
    if (!free) throw new Error(`Cannot find the "${FREE_SLUG}" plan.`);
    if (free.capabilities && free.capabilities.expiresAfter != null)
        throw new Error(`The "${FREE_SLUG}" plan expires (expiresAfter=${free.capabilities.expiresAfter}), refusing to move explorers onto it.`);

    const rows = await sequelize.query(SELECT_AFFECTED, {
        replacements: { demoSlug: DEMO_SLUG },
        type: QueryTypes.SELECT
    });
    return { demoPlanId: demo.id, freePlanId: free.id, rows };
};

/**
 * Moves one explorer to the free plan.
 * @param {import('sequelize').Sequelize} sequelize - Sequelize instance
 * @param {Object} row - A row returned by findAffected
 * @param {number} demoPlanId - Plan the subscription must still be on
 * @param {number} freePlanId - Plan to move to
 * @returns {Promise<void>}
 * @throws {Error} If the subscription is no longer on the demo plan (changed since it was read)
 */
const moveRow = (sequelize, row, demoPlanId, freePlanId) => sequelize.transaction(async (transaction) => {
    const [, subscriptionUpdate] = await sequelize.query(
        `UPDATE stripe_subscriptions SET "stripePlanId" = :freePlanId, "updatedAt" = now()
         WHERE id = :subscriptionId AND "stripePlanId" = :demoPlanId`,
        { replacements: { freePlanId, demoPlanId, subscriptionId: row.subscriptionId }, transaction }
    );
    if (subscriptionUpdate.rowCount !== 1)
        throw new Error(`Subscription ${row.subscriptionId} changed since it was read, nothing was written for explorer ${row.explorerId}.`);

    if (row.pendingDeletion || row.deleteAfter)
        await sequelize.query(
            `UPDATE workspaces
             SET "pendingDeletion" = false, "deleteAfter" = NULL,
                 public = CASE WHEN "pendingDeletion" = true THEN true ELSE public END,
                 "updatedAt" = now()
             WHERE id = :workspaceId`,
            { replacements: { workspaceId: row.workspaceId }, transaction }
        );
});

/**
 * Lists, and with `apply` moves, the affected explorers.
 * @param {import('sequelize').Sequelize} sequelize - Sequelize instance
 * @param {Object} [options]
 * @param {boolean} [options.apply=false] - Write the changes. Otherwise a dry run
 * @param {Function} [options.log=console.log] - Output function
 * @returns {Promise<{ found: number, moved: number }>}
 */
const run = async (sequelize, { apply = false, log = console.log } = {}) => {
    const { demoPlanId, freePlanId, rows } = await findAffected(sequelize);

    log(`${apply ? 'APPLY' : 'DRY RUN'}: ${rows.length} explorer(s) on plan ${DEMO_SLUG} (id ${demoPlanId}) -> ${FREE_SLUG} (id ${freePlanId})`);
    rows.forEach(r => log(
        `  explorer ${r.explorerId} subscription ${r.subscriptionId} created ${new Date(r.createdAt).toISOString()}` +
        ` public=${r.public} pendingDeletion=${!!r.pendingDeletion} deleteAfter=${r.deleteAfter ? new Date(r.deleteAfter).toISOString() : null}`
    ));

    let moved = 0;
    if (apply) {
        for (const row of rows) {
            await moveRow(sequelize, row, demoPlanId, freePlanId);
            moved++;
            log(`  moved explorer ${row.explorerId}`);
        }
        log(`Moved ${moved}/${rows.length}.`);
    }
    else
        log('Nothing written. Re-run with --apply to move them.');

    return { found: rows.length, moved };
};

module.exports = { run, findAffected, SELECT_AFFECTED };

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
