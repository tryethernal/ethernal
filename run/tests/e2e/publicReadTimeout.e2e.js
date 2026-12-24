/**
 * @fileoverview End-to-end check of the public read time limit against real Postgres: the queries the
 * models issue inside a bounded read join its transaction (CLS), Postgres cancels the slow one, and no
 * timeout stays on the pooled connections used later.
 *
 * Opt-in: not part of `npm test`. Needs a Postgres with every migration applied (TimescaleDB, database
 * `ethernal`) and a Redis. A table lock stands in for a slow query.
 *
 *   cd run && DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=postgres DB_PASSWORD=postgres \
 *     REDIS_URL=redis://127.0.0.1:6379 npx jest --config tests/e2e/jest.config.js publicReadTimeout
 */

const { randomBytes } = require('crypto');

process.env.NODE_ENV = 'development';
process.env.APP_DOMAIN = 'ethernal.test';
process.env.ENCRYPTION_KEY = randomBytes(16).toString('hex');
process.env.ENCRYPTION_JWT_SECRET = randomBytes(32).toString('hex');
process.env.REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '5432';
process.env.DB_USER = process.env.DB_USER || 'postgres';

const models = require('../../models');
const db = require('../../lib/firebase');
const { PublicReadTimeoutError } = require('../../lib/errors');

/**
 * Runs a statement and returns its rows.
 * @param {string} sql - The statement
 * @param {Object} [options] - Sequelize query options
 * @returns {Promise<Array>} The rows
 */
const select = (sql, options = {}) => models.sequelize.query(sql, { type: models.Sequelize.QueryTypes.SELECT, ...options });

afterAll(() => models.sequelize.close());

describe('public read time limit', () => {
    it('returns the rows of a list whose total takes too long', async () => {
        const [user] = await select(`INSERT INTO users ("firebaseUserId", email, "apiKey", "stripeCustomerId", "createdAt", "updatedAt")
            VALUES (:uid, :uid, :uid, :uid, now(), now()) RETURNING id`, { replacements: { uid: `total-${Date.now()}` } });
        const workspace = await models.Workspace.create({
            userId: user.id, name: 'total', public: true, chain: 'ethereum', networkId: 1, rpcServer: 'http://localhost:8545'
        });
        // Only the count reads token_transfer_events, so locking it slows the total and not the rows
        const blocker = await models.sequelize.transaction();
        try {
            await select('LOCK TABLE token_transfer_events IN ACCESS EXCLUSIVE MODE', { transaction: blocker });

            await expect(db.getAddressTokenTransfers(workspace.id, '0xab', 1, 10, 'id', 'DESC', []))
                .resolves.toStrictEqual({ items: [], total: undefined });
        } finally {
            await blocker.rollback();
        }
    });

    it('cancels a slow nested query in Postgres and leaves no timeout behind', async () => {
        const [user] = await select(`INSERT INTO users ("firebaseUserId", email, "apiKey", "stripeCustomerId", "createdAt", "updatedAt")
            VALUES (:uid, :uid, :uid, :uid, now(), now()) RETURNING id`, { replacements: { uid: `timeout-${Date.now()}` } });
        const workspace = await models.Workspace.create({
            userId: user.id, name: 'timeout', public: true, chain: 'ethereum', networkId: 1, rpcServer: 'http://localhost:8545'
        });

        const blocker = await models.sequelize.transaction();
        let elapsed;
        try {
            await select('LOCK TABLE blocks IN ACCESS EXCLUSIVE MODE', { transaction: blocker });

            const start = Date.now();
            // The blocked statement is issued by the Workspace model, not by the data access function itself
            await expect(db.getWorkspaceBlocks(workspace.id)).rejects.toBeInstanceOf(PublicReadTimeoutError);
            elapsed = Date.now() - start;

            const waiting = await select(`SELECT query FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%FROM "blocks"%'`, { transaction: blocker });
            expect(waiting).toEqual([]);
        } finally {
            await blocker.rollback();
        }

        expect(elapsed).toBeGreaterThanOrEqual(15000);
        expect(elapsed).toBeLessThan(20000);

        // A read that commits: a limit set for the session would survive it (a rollback would undo it)
        await db.getWorkspaceBlocks(workspace.id);

        // As many later queries as the pool has connections, the way a job would issue them
        const settings = await Promise.all(Array.from({ length: models.sequelize.config.pool.max },
            () => select('SELECT current_setting(\'statement_timeout\') AS value, pg_sleep(0.2)')));
        expect(new Set(settings.map(([row]) => row.value))).toEqual(new Set(['0']));
    });
});
