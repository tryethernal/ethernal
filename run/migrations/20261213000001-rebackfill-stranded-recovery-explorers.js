/**
 * @fileoverview Re-run the staggered backfill of nextRecoveryCheckAt for
 * explorers stranded at max recovery attempts with no next check.
 *
 * 20260427000001-backfill-stuck-recovery-explorers.js already ran in production,
 * but it was undone: migrations run before the rollout, so the old code (which
 * set nextRecoveryCheckAt = NULL on reaching MAX_RECOVERY_ATTEMPTS) was still
 * running afterwards and re-stranded every row it checked. No current code path
 * writes that state, so repeating the repair is now safe.
 *
 * Same rules as the original: the checks are staggered over the next 24h to
 * avoid a thundering herd, and only rows whose reason is
 * 'max_recovery_attempts_reached' are touched. Deliberate disables
 * (e.g. infra-prune-*), rows that already have a date, and rows with any other
 * reason are left alone.
 *
 * BuildBear is retired, so explorers whose owner holds a BuildBear Live
 * subscription are skipped too. The match is on the owner's subscription (plan
 * slug), never on the RPC address, and the exclusion covers every explorer that
 * owner has, including those with no subscription of their own.
 *
 * Only paid explorers are backfilled: explorers on the free plan (slug 'free')
 * are skipped. Explorers with no subscription at all are still included.
 *
 * BuildBear Live owners' explorers that currently have a recovery check
 * scheduled get that date cleared so the daily recovery job stops probing them.
 * Only nextRecoveryCheckAt is changed.
 */

'use strict';

// True when the owner of explorer alias `e` holds a BuildBear Live subscription.
const OWNER_HAS_BUILDBEAR = `EXISTS (
    SELECT 1
    FROM explorers owned
    JOIN stripe_subscriptions s ON s."explorerId" = owned.id
    JOIN stripe_plans p ON p.id = s."stripePlanId"
    WHERE owned."userId" = e."userId"
      AND p.slug = 'buildbear-live'
)`;

module.exports = {
    /**
     * Schedules a staggered recovery check for stranded paid explorers and
     * clears the scheduled checks of BuildBear-owned explorers.
     * @param {import('sequelize').QueryInterface} queryInterface - Sequelize query interface
     * @returns {Promise<void>}
     * @throws {Error} If either UPDATE fails
     */
    async up(queryInterface) {
        await queryInterface.sequelize.query(`
            UPDATE explorers e
            SET "nextRecoveryCheckAt" = now() + (random() * interval '24 hours'),
                "updatedAt" = now()
            WHERE e."syncDisabledReason" = 'max_recovery_attempts_reached'
              AND e."nextRecoveryCheckAt" IS NULL
              AND NOT ${OWNER_HAS_BUILDBEAR}
              AND NOT EXISTS (
                  SELECT 1
                  FROM stripe_subscriptions s
                  JOIN stripe_plans p ON p.id = s."stripePlanId"
                  WHERE s."explorerId" = e.id
                    AND p.slug = 'free'
              )
        `);

        await queryInterface.sequelize.query(`
            UPDATE explorers e
            SET "nextRecoveryCheckAt" = NULL
            WHERE e."nextRecoveryCheckAt" IS NOT NULL
              AND ${OWNER_HAS_BUILDBEAR}
        `);
    },

    /**
     * No-op rollback.
     * @returns {Promise<void>}
     */
    async down() {
        // No-op: we have no record of which rows were NULL before or which
        // dates were cleared, and both changes are safe to leave in place.
    }
};
