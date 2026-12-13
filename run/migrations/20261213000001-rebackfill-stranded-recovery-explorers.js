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
 * slug), never on the RPC address: a customer on another plan who points at a
 * BuildBear RPC is still repaired.
 */

'use strict';

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.query(`
            UPDATE explorers e
            SET "nextRecoveryCheckAt" = now() + (random() * interval '24 hours'),
                "updatedAt" = now()
            WHERE e."syncDisabledReason" = 'max_recovery_attempts_reached'
              AND e."nextRecoveryCheckAt" IS NULL
              AND NOT EXISTS (
                  SELECT 1
                  FROM explorers owned
                  JOIN stripe_subscriptions s ON s."explorerId" = owned.id
                  JOIN stripe_plans p ON p.id = s."stripePlanId"
                  WHERE owned."userId" = e."userId"
                    AND p.slug = 'buildbear-live'
              )
        `);
    },

    async down() {
        // No-op: we have no record of which rows were NULL before, and the
        // backfill is idempotent and safe to leave in place.
    }
};
