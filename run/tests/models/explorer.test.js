/**
 * @fileoverview Tests for paid and free demo claims.
 *
 * A demo explorer picked up from the demo account onto the free plan must, in one database transaction:
 * move to the new user, switch its subscription from the demo plan to the free plan, and clear every
 * flag the expiry job relies on (isDemo, pendingDeletion, deleteAfter), making the explorer public again.
 *
 * The model is built against an unconnected Sequelize instance with stubbed sibling models: nothing
 * here runs a query. The real-Postgres check lives in the end-to-end run described in the PR.
 */

jest.mock('../../lib/logger');
jest.mock('../../lib/analytics');
jest.mock('../../lib/queue', () => ({
    enqueue: jest.fn().mockResolvedValue(),
    bulkEnqueue: jest.fn().mockResolvedValue()
}));

const DEMO_USER_ID = 1;
const { Sequelize, DataTypes } = require('sequelize');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Explorer = require('../../models/explorer')(sequelize, DataTypes);

const transaction = { id: 'tx', LOCK: { UPDATE: 'UPDATE' } };
const newUser = { update: jest.fn() };
sequelize.models.User = { findByPk: jest.fn() };
sequelize.models.Explorer = { findByPk: jest.fn() };
sequelize.transaction = jest.fn(async callback => callback(transaction));

const freePlan = { id: 7, price: 0, capabilities: {} };

/**
 * Builds an explorer whose persistence calls are recorded instead of run.
 * @param {Object} [overrides] - Attribute and association overrides
 * @returns {Object} Explorer with stubbed workspace, subscription and update
 */
const buildExplorer = (overrides = {}) => {
    const workspace = { userId: DEMO_USER_ID, update: jest.fn(), ...overrides.workspace };
    const subscription = { update: jest.fn(), ...overrides.subscription };
    const explorer = Explorer.build({ id: 3, slug: 'my-chain', userId: DEMO_USER_ID, isDemo: true });
    explorer.getWorkspace = jest.fn().mockResolvedValue(workspace);
    explorer.getStripeSubscription = jest.fn().mockResolvedValue(subscription);
    explorer.update = jest.fn().mockResolvedValue(explorer);
    return { explorer, workspace, subscription };
};

beforeEach(() => {
    process.env.DEMO_USER_ID = String(DEMO_USER_ID);
    jest.clearAllMocks();
    sequelize.transaction = jest.fn(async callback => callback(transaction));
    sequelize.models.User.findByPk.mockResolvedValue(newUser);
    sequelize.models.Explorer.findByPk.mockResolvedValue({ id: 3, isDemo: true, userId: DEMO_USER_ID });
});

describe('Explorer#migrateDemoTo', () => {
    it('restores a demo claimed on a paid plan during the deletion grace period', async () => {
        const { explorer, workspace } = buildExplorer({
            workspace: { id: 8, public: false, pendingDeletion: true, deleteAfter: new Date(Date.now() + 3600000) }
        });
        sequelize.models.StripePlan = { findOne: jest.fn().mockResolvedValue({ capabilities: { txLimit: 123 } }) };

        await explorer.migrateDemoTo(42, { plan: { id: 'paid' } });

        expect(workspace.update).toHaveBeenCalledWith({
            userId: 42, dataRetentionLimit: 123, public: true, pendingDeletion: false, deleteAfter: null
        }, { transaction });
    });
});

describe('Explorer#migrateDemoToFreePlan', () => {
    it('Should move the explorer to the user, switch it to the free plan and clear the demo flags', async () => {
        const { explorer, workspace, subscription } = buildExplorer();

        await explorer.migrateDemoToFreePlan(42, freePlan);

        expect(sequelize.models.Explorer.findByPk).toHaveBeenCalledWith(3, { transaction, lock: 'UPDATE' });
        expect(newUser.update).toHaveBeenCalledWith({ currentWorkspaceId: workspace.id }, { transaction });
        expect(workspace.update).toHaveBeenCalledWith({
            userId: 42,
            dataRetentionLimit: 0,
            public: true,
            pendingDeletion: false,
            deleteAfter: null
        }, { transaction });
        expect(explorer.update).toHaveBeenCalledWith({ userId: 42, themes: { light: {} }, isDemo: false }, { transaction });
        expect(subscription.update).toHaveBeenCalledWith({
            stripePlanId: 7,
            stripeId: null,
            status: 'active',
            cycleEndsAt: new Date(0)
        }, { transaction });
    });

    it('Should refuse an explorer that is not on the demo account', async () => {
        const { explorer, workspace, subscription } = buildExplorer({ workspace: { userId: 99 } });

        await expect(explorer.migrateDemoToFreePlan(42, freePlan)).rejects.toThrow('Not allowed');

        expect(workspace.update).not.toHaveBeenCalled();
        expect(explorer.update).not.toHaveBeenCalled();
        expect(subscription.update).not.toHaveBeenCalled();
    });

    it('Should refuse a plan that is not free', async () => {
        const { explorer, workspace } = buildExplorer();

        await expect(explorer.migrateDemoToFreePlan(42, { id: 8, price: 150, capabilities: {} })).rejects.toThrow('Invalid plan');

        expect(workspace.update).not.toHaveBeenCalled();
    });

    it('Should throw if the explorer has no subscription instead of leaving it half migrated', async () => {
        const { explorer, workspace } = buildExplorer();
        explorer.getStripeSubscription.mockResolvedValue(null);

        await expect(explorer.migrateDemoToFreePlan(42, freePlan)).rejects.toThrow('Cannot find subscription.');

        expect(workspace.update).not.toHaveBeenCalled();
        expect(explorer.update).not.toHaveBeenCalled();
    });

    it('Should refuse an explorer that was claimed since it was loaded, and change nothing', async () => {
        const { explorer, workspace, subscription } = buildExplorer();
        sequelize.models.Explorer.findByPk.mockResolvedValue({ id: 3, isDemo: false, userId: 99 });

        await expect(explorer.migrateDemoToFreePlan(42, freePlan)).rejects.toMatchObject({ code: 'DEMO_ALREADY_CLAIMED' });

        expect(newUser.update).not.toHaveBeenCalled();
        expect(workspace.update).not.toHaveBeenCalled();
        expect(subscription.update).not.toHaveBeenCalled();
        expect(explorer.update).not.toHaveBeenCalled();
    });

    it('Should let only one of two visitors claim the same demo explorer when they race', async () => {
        // One shared database row. A transaction holds the row lock from the locking read to its end,
        // like Postgres SELECT ... FOR UPDATE, and each query takes a tick so the two claims interleave.
        const row = { isDemo: true, userId: DEMO_USER_ID };
        const tick = () => new Promise(resolve => setImmediate(resolve));
        let lockTail = Promise.resolve();
        sequelize.transaction = jest.fn(async callback => {
            const tx = { id: 'tx', LOCK: { UPDATE: 'UPDATE' }, release: null };
            try {
                return await callback(tx);
            } finally {
                if (tx.release) tx.release();
            }
        });
        sequelize.models.Explorer.findByPk.mockImplementation(async (id, options) => {
            if (options.lock) {
                const previous = lockTail;
                lockTail = new Promise(resolve => options.transaction.release = resolve);
                await previous;
            }
            await tick();
            return { id, ...row };
        });

        const claim = async userId => {
            const { explorer } = buildExplorer();
            explorer.update = jest.fn(async values => { await tick(); Object.assign(row, values); return explorer; });
            return explorer.migrateDemoToFreePlan(userId, freePlan);
        };

        const results = await Promise.allSettled([claim(42), claim(43)]);

        const winners = results.filter(result => result.status === 'fulfilled');
        const losers = results.filter(result => result.status === 'rejected');
        expect(winners).toHaveLength(1);
        expect(losers).toHaveLength(1);
        expect(losers[0].reason.code).toEqual('DEMO_ALREADY_CLAIMED');
        expect(row.userId).toEqual(results[0].status === 'fulfilled' ? 42 : 43);
        expect(row.isDemo).toBe(false);
    });

    it('Should throw if a parameter is missing', async () => {
        const { explorer } = buildExplorer();

        await expect(explorer.migrateDemoToFreePlan(null, freePlan)).rejects.toThrow('Missing parameter');
        await expect(explorer.migrateDemoToFreePlan(42)).rejects.toThrow('Missing parameter');
    });
});

describe('Explorer#incrementSyncFailures', () => {
    /** The row as the locking read returns it */
    const lockedRow = fields => {
        const row = Explorer.build({ id: 5, slug: 'my-chain', ...fields }, { isNewRecord: false });
        jest.spyOn(row, 'increment').mockResolvedValue();
        jest.spyOn(row, 'autoDisableSync').mockResolvedValue();
        sequelize.models.Explorer.findByPk.mockResolvedValue(row);
        return row;
    };
    const increment = () => Explorer.build({ id: 5, shouldSync: true }, { isNewRecord: false }).incrementSyncFailures('rpc_error');

    it('Should write nothing for an explorer that is already off', async () => {
        const row = lockedRow({ shouldSync: false, syncFailedAttempts: 3 });

        expect(await increment()).toEqual({ disabled: true, attempts: 3 });

        expect(row.increment).not.toHaveBeenCalled();
        expect(row.autoDisableSync).not.toHaveBeenCalled();
    });

    it('Should count a failure under a row lock', async () => {
        const row = lockedRow({ shouldSync: true, syncFailedAttempts: 1 });

        expect(await increment()).toEqual({ disabled: false, attempts: 2 });

        expect(sequelize.models.Explorer.findByPk).toHaveBeenCalledWith(5, { transaction, lock: 'UPDATE', rejectOnEmpty: true });
        expect(row.increment).toHaveBeenCalledWith('syncFailedAttempts', { transaction });
        expect(row.autoDisableSync).not.toHaveBeenCalled();
    });

    it('Should disable at the third failure, in the same transaction', async () => {
        const row = lockedRow({ shouldSync: true, syncFailedAttempts: 2 });

        expect(await increment()).toEqual({ disabled: true, attempts: 3 });

        expect(row.autoDisableSync).toHaveBeenCalledWith('rpc_error', { transaction });
    });
});
