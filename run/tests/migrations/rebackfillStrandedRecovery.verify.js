/**
 * @fileoverview Verifies 20261213000001-rebackfill-stranded-recovery-explorers
 * against a real, throwaway Postgres. The Jest suite is mocked and CI has no
 * database, so this is a standalone script (not picked up by `jest`).
 *
 * Usage: DATABASE_URL=postgres://user:pass@host:5432/throwaway node tests/migrations/rebackfillStrandedRecovery.verify.js
 *
 * It DROPS and recreates explorers, stripe_plans and stripe_subscriptions with
 * only the columns the migration reads/writes. Never point it at a real database.
 * Exits non-zero if any seeded row ends up in the wrong state.
 */

'use strict';

const { Sequelize } = require('sequelize');
const migration = require('../../migrations/20261213000001-rebackfill-stranded-recovery-explorers');

const BB_OWNER = 100;
const OTHER_OWNER = 200;

// name, userId, reason, nextRecoveryCheckAt, rpcServer, subscription plan slug, expected outcome:
//   'set'     -> gets a new staggered check date (and updatedAt moves)
//   'same'    -> untouched
//   'cleared' -> check date set to NULL, nothing else changed (updatedAt kept)
const ROWS = [
    ['stranded, no subscription',                         OTHER_OWNER, 'max_recovery_attempts_reached', null,                   'https://rpc.example.com',    null,              'set'],
    ['stranded, paid plan (explorer-150)',                OTHER_OWNER, 'max_recovery_attempts_reached', null,                   'https://rpc.example.com',    'explorer-150',    'set'],
    ['max attempts but already has a check date',         OTHER_OWNER, 'max_recovery_attempts_reached', '2026-12-20T00:00:00Z', 'https://rpc.example.com',    null,              'same'],
    ['deliberate disable (infra-prune)',                  OTHER_OWNER, 'infra-prune-idle',              null,                   'https://rpc.example.com',    null,              'same'],
    ['not disabled (no reason, no date)',                 OTHER_OWNER, null,                            null,                   'https://rpc.example.com',    null,              'same'],
    ['stranded, free plan',                               OTHER_OWNER, 'max_recovery_attempts_reached', null,                   'https://rpc.example.com',    'free',            'same'],
    ['stranded, free plan on a BuildBear RPC',            OTHER_OWNER, 'max_recovery_attempts_reached', null,                   'https://rpc.buildbear.io/z', 'free',            'same'],
    ['BuildBear owner, BuildBear Live subscription',      BB_OWNER,    'max_recovery_attempts_reached', null,                   'https://rpc.buildbear.io/x', 'buildbear-live',  'same'],
    ['BuildBear owner, no subscription',                  BB_OWNER,    'max_recovery_attempts_reached', null,                   'https://rpc.buildbear.io/y', null,              'same'],
    ['BuildBear owner, no subscription, check scheduled', BB_OWNER,    'max_recovery_attempts_reached', '2026-12-20T00:00:00Z', 'https://rpc.buildbear.io/w', null,              'cleared']
];

(async () => {
    if (!process.env.DATABASE_URL)
        throw new Error('DATABASE_URL is required (a throwaway Postgres)');

    const sequelize = new Sequelize(process.env.DATABASE_URL, { logging: false });
    /**
     * Runs a SELECT against the throwaway database.
     * @param {string} sql - Query text
     * @param {Object} [replacements] - Named replacements
     * @returns {Promise<Object[]>} Result rows
     */
    const q = (sql, replacements) => sequelize.query(sql, { replacements, type: Sequelize.QueryTypes.SELECT });

    await sequelize.query(`
        DROP TABLE IF EXISTS stripe_subscriptions, stripe_plans, explorers;
        CREATE TABLE explorers (
            id SERIAL PRIMARY KEY, name TEXT, "userId" INTEGER NOT NULL, "rpcServer" TEXT,
            "syncDisabledReason" TEXT, "nextRecoveryCheckAt" TIMESTAMPTZ,
            "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT '2026-01-01'
        );
        CREATE TABLE stripe_plans (id SERIAL PRIMARY KEY, slug TEXT, name TEXT);
        CREATE TABLE stripe_subscriptions (id SERIAL PRIMARY KEY, "explorerId" INTEGER, "stripePlanId" INTEGER);
        INSERT INTO stripe_plans (slug, name) VALUES ('free', 'Starter'), ('explorer-150', 'Team'), ('buildbear-live', 'Buildbear Live');
    `);

    for (const [name, userId, reason, checkAt, rpc, planSlug] of ROWS) {
        const [{ id }] = await q(
            `INSERT INTO explorers (name, "userId", "rpcServer", "syncDisabledReason", "nextRecoveryCheckAt")
             VALUES (:name, :userId, :rpc, :reason, :checkAt) RETURNING id`,
            { name, userId, rpc, reason, checkAt }
        );
        if (planSlug)
            await q(
                `INSERT INTO stripe_subscriptions ("explorerId", "stripePlanId")
                 SELECT :id, id FROM stripe_plans WHERE slug = :planSlug RETURNING id`,
                { id, planSlug }
            );
    }

    /**
     * Reads every seeded explorer's check date and update time.
     * @returns {Promise<Object[]>} Rows ordered by id
     */
    const snapshot = () => q(`SELECT name, "nextRecoveryCheckAt" AS at, "updatedAt" AS upd FROM explorers ORDER BY id`);
    const before = await snapshot();
    await migration.up(sequelize.getQueryInterface());
    const after = await snapshot();

    let failures = 0;
    /**
     * Formats a date for the report table.
     * @param {Date|null} d - Date or null
     * @returns {string} ISO string or 'NULL'
     */
    const iso = d => d ? d.toISOString() : 'NULL';
    console.log('| row | check date before | check date after | updatedAt moved | outcome | expected |');
    console.log('|---|---|---|---|---|---|');
    ROWS.forEach(([name, , , , , , expected], i) => {
        const dateChanged = iso(before[i].at) !== iso(after[i].at);
        const updMoved = iso(before[i].upd) !== iso(after[i].upd);
        const outcome = !dateChanged && !updMoved ? 'same'
            : dateChanged && after[i].at === null && !updMoved ? 'cleared'
            : dateChanged && after[i].at !== null && updMoved ? 'set'
            : 'other';
        const ok = outcome === expected;
        if (!ok) failures++;
        console.log(`| ${name} | ${iso(before[i].at)} | ${iso(after[i].at)} | ${updMoved ? 'yes' : 'no'} | ${outcome} | ${expected}${ok ? '' : '  <-- FAIL'} |`);
    });

    // The new date must fall inside the next 24h, staggered rather than a single instant.
    const [{ outside }] = await q(`
        SELECT count(*)::int AS outside FROM explorers
        WHERE "nextRecoveryCheckAt" IS NOT NULL AND "syncDisabledReason" = 'max_recovery_attempts_reached'
          AND "updatedAt" > '2026-06-01'
          AND ("nextRecoveryCheckAt" < now() - interval '1 minute' OR "nextRecoveryCheckAt" > now() + interval '24 hours 1 minute')`);
    if (outside) { failures++; console.log(`FAIL: ${outside} new dates outside the next 24h`); }

    // Idempotent: a second run changes nothing.
    await migration.up(sequelize.getQueryInterface());
    const again = await snapshot();
    if (JSON.stringify(again) !== JSON.stringify(after)) { failures++; console.log('FAIL: second run changed rows'); }

    await sequelize.close();
    console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK: all seeded rows in the expected state');
    process.exit(failures ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
