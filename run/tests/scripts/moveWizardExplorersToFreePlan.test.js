/**
 * @fileoverview Tests for the one-off script that moves real explorers stuck on the expiring demo plan to free.
 * The database is faked: these tests pin what the script decides to read and write.
 */
const { run } = require('../../scripts/moveWizardExplorersToFreePlan');

const DEMO = { id: 37, slug: 'demo', capabilities: { expiresAfter: 7 }};
const FREE = { id: 47, slug: 'free', capabilities: { expiresAfter: null }};

const row = (overrides = {}) => ({
    subscriptionId: 8736,
    explorerId: 10356,
    createdAt: new Date('2026-12-04T19:04:38Z'),
    workspaceId: 500,
    public: true,
    pendingDeletion: false,
    deleteAfter: null,
    ...overrides
});

/**
 * Builds a fake sequelize. SELECTs return `plans` then `rows`; UPDATEs are recorded.
 */
const fakeSequelize = ({ plans = [DEMO, FREE], rows = [], subscriptionRowCount = 1 } = {}) => {
    const writes = [];
    const sequelize = {
        writes,
        query: jest.fn(async (sql, options) => {
            if (/^\s*SELECT/i.test(sql))
                return /FROM stripe_plans/.test(sql) && !/stripe_subscriptions/.test(sql) ? plans : rows;
            writes.push({ sql: sql.replace(/\s+/g, ' ').trim(), replacements: options.replacements, transaction: options.transaction });
            return [[], { rowCount: /stripe_subscriptions/.test(sql) ? subscriptionRowCount : 1 }];
        }),
        transaction: jest.fn(async (fn) => fn({ id: 'tx' }))
    };
    return sequelize;
};

describe('moveWizardExplorersToFreePlan', () => {
    it('Dry run lists the rows and writes nothing', async () => {
        const sequelize = fakeSequelize({ rows: [row()] });
        const log = jest.fn();

        const result = await run(sequelize, { log });

        expect(result).toEqual({ found: 1, moved: 0 });
        expect(sequelize.writes).toEqual([]);
        expect(sequelize.transaction).not.toHaveBeenCalled();
        expect(log.mock.calls.map(c => c[0]).join('\n')).toContain('explorer 10356 subscription 8736');
    });

    it('Only selects non-demo explorers on the demo plan with no Stripe subscription', async () => {
        const sequelize = fakeSequelize();

        await run(sequelize, { log: jest.fn() });

        const select = sequelize.query.mock.calls.map(c => c[0]).find(sql => /stripe_subscriptions s/.test(sql));
        expect(select).toMatch(/p\.slug = :demoSlug/);
        expect(select).toMatch(/e\."isDemo" = false/);
        expect(select).toMatch(/s\."stripeId" IS NULL/);
    });

    it('--apply moves each subscription to the free plan inside a transaction, guarded on the demo plan', async () => {
        const sequelize = fakeSequelize({ rows: [row(), row({ subscriptionId: 8737, explorerId: 10357, workspaceId: 501 })] });

        const result = await run(sequelize, { apply: true, log: jest.fn() });

        expect(result).toEqual({ found: 2, moved: 2 });
        expect(sequelize.transaction).toHaveBeenCalledTimes(2);
        expect(sequelize.writes).toHaveLength(2);
        expect(sequelize.writes[0].sql).toMatch(/UPDATE stripe_subscriptions SET "stripePlanId" = :freePlanId/);
        expect(sequelize.writes[0].sql).toMatch(/AND "stripePlanId" = :demoPlanId/);
        expect(sequelize.writes[0].replacements).toEqual({ freePlanId: 47, demoPlanId: 37, subscriptionId: 8736 });
        expect(sequelize.writes[0].transaction).toEqual({ id: 'tx' });
        expect(sequelize.writes[1].replacements.subscriptionId).toBe(8737);
    });

    it('--apply also lifts the grace period the expiry job started, and leaves other workspaces alone', async () => {
        const sequelize = fakeSequelize({
            rows: [
                row({ pendingDeletion: true, public: false, deleteAfter: new Date('2026-12-13T19:04:00Z') }),
                row({ subscriptionId: 8737, explorerId: 10357, workspaceId: 501 })
            ]
        });

        await run(sequelize, { apply: true, log: jest.fn() });

        const workspaceWrites = sequelize.writes.filter(w => /UPDATE workspaces/.test(w.sql));
        expect(workspaceWrites).toHaveLength(1);
        expect(workspaceWrites[0].replacements).toEqual({ workspaceId: 500 });
        expect(workspaceWrites[0].sql).toMatch(/"pendingDeletion" = false, "deleteAfter" = NULL/);
        expect(workspaceWrites[0].sql).toMatch(/public = CASE WHEN "pendingDeletion" = true THEN true ELSE public END/);
    });

    it('Is idempotent: with nothing left on the demo plan it finds and writes nothing', async () => {
        const sequelize = fakeSequelize({ rows: [] });

        const result = await run(sequelize, { apply: true, log: jest.fn() });

        expect(result).toEqual({ found: 0, moved: 0 });
        expect(sequelize.writes).toEqual([]);
    });

    it('Fails loudly, writing nothing for that row, if the subscription is no longer on the demo plan', async () => {
        const sequelize = fakeSequelize({ rows: [row({ pendingDeletion: true })], subscriptionRowCount: 0 });

        await expect(run(sequelize, { apply: true, log: jest.fn() })).rejects.toThrow('Subscription 8736 changed since it was read');
        expect(sequelize.writes.filter(w => /UPDATE workspaces/.test(w.sql))).toEqual([]);
    });

    it('Refuses to run if the free plan is missing or expires', async () => {
        await expect(run(fakeSequelize({ plans: [DEMO] }), { apply: true, log: jest.fn() })).rejects.toThrow('Cannot find the "free" plan');
        await expect(run(fakeSequelize({ plans: [FREE] }), { apply: true, log: jest.fn() })).rejects.toThrow('Cannot find the "demo" plan');
        await expect(run(
            fakeSequelize({ plans: [DEMO, { ...FREE, capabilities: { expiresAfter: 7 }}] }), { apply: true, log: jest.fn() }
        )).rejects.toThrow('refusing to move explorers onto it');
    });
});
