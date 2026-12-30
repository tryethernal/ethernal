/**
 * @fileoverview Tests for how the User model hands analytics context to the signup and explorer creation hooks.
 *
 * - The afterCreate hook is the only place enqueuing processUser (one auth:user_signup event per signup).
 * - createExplorerFromOptions passes the caller's onboarding_source and chain in the Sequelize create options,
 *   where the Explorer afterCreate hook reads them for the explorer:explorer_create event.
 * - createExplorerFromOptions gives demo explorers a banner stating the demo plan's lifetime.
 *
 * Uses an unconnected Sequelize instance: every query is mocked.
 */

require('../mocks/lib/queue');
jest.mock('../../lib/pusher');
jest.mock('../../lib/crypto', () => ({ ...jest.requireActual('../../lib/crypto'), encode: jest.fn(() => 'demo-jwt') }));

const { Sequelize, DataTypes } = require('sequelize');
const { enqueue } = require('../../lib/queue');
const { trigger } = require('../../lib/pusher');

describe('User', () => {
    let sequelize, User;

    beforeEach(() => {
        jest.clearAllMocks();
        sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
        User = require('../../models/user')(sequelize, DataTypes);
        // The INSERT returns the instance being saved, with the generated id
        jest.spyOn(sequelize, 'query').mockImplementation(async (sql, options) => {
            options.instance.set('id', 7);
            return [options.instance, 1];
        });
    });

    describe('afterCreate', () => {
        const values = { firebaseUserId: 'uid', email: 'a@b.c', apiKey: 'key', stripeCustomerId: 'cus', plan: 'free' };

        it('Should enqueue processUser once, with the signup context given in the create options', async () => {
            await User.create(values, { signupContext: { source: 'onboarding', flow: 'public', chain: 'base' } });

            expect(enqueue).toHaveBeenCalledTimes(1);
            expect(enqueue).toHaveBeenCalledWith('processUser', 'processUser-7', {
                id: 7,
                source: 'onboarding',
                flow: 'public',
                chain: 'base'
            });
        });

        it('Should enqueue processUser with the user id only when there is no signup context', async () => {
            await User.create(values);

            expect(enqueue).toHaveBeenCalledTimes(1);
            expect(enqueue).toHaveBeenCalledWith('processUser', 'processUser-7', { id: 7 });
        });
    });

    describe('afterUpdate', () => {
        it('Should broadcast the safe fields of the user only', async () => {
            const user = User.build({
                id: 7,
                firebaseUserId: 'uid',
                email: 'a@b.c',
                plan: 'premium',
                currentWorkspaceId: 3,
                canTrial: false,
                cryptoPaymentEnabled: false,
                apiKey: 'encrypted-api-key',
                passwordHash: 'hash',
                passwordSalt: 'salt',
                stripeCustomerId: 'cus_123',
                explorerSubscriptionId: 'sub_123',
                qnId: 'qn'
            });

            await User.runHooks('afterUpdate', user, {});

            expect(trigger).toHaveBeenCalledTimes(1);
            const [channel, event, payload] = trigger.mock.calls[0];
            expect(channel).toEqual('private-cache-users;id=7');
            expect(event).toEqual('updated');
            expect(payload).toEqual({
                id: 7,
                email: 'a@b.c',
                plan: 'premium',
                isPremium: true,
                currentWorkspaceId: 3,
                canTrial: false,
                cryptoPaymentEnabled: false
            });
            const serialized = JSON.stringify(payload);
            ['apiKey', 'apiToken', 'passwordHash', 'passwordSalt', 'stripeCustomerId', 'qnId', 'encrypted-api-key', 'hash', 'salt'].forEach(secret =>
                expect(serialized).not.toContain(secret)
            );
        });
    });

    describe('findByAuthId', () => {
        it('Should return null for an unknown user', async () => {
            jest.spyOn(User, 'findOne').mockResolvedValueOnce(null);

            await expect(User.findByAuthId('unknown')).resolves.toBeNull();
        });
    });

    describe('safeCreate', () => {
        it('Should pass the signup context to the create options', async () => {
            sequelize.models.Workspace = {};
            jest.spyOn(User, 'findOne').mockResolvedValueOnce(null);

            await User.safeCreate('uid', 'a@b.c', 'key', 'cus', 'free', undefined, undefined, undefined, undefined, { source: 'onboarding', flow: 'private', chain: null });

            expect(enqueue).toHaveBeenCalledTimes(1);
            expect(enqueue).toHaveBeenCalledWith('processUser', 'processUser-7', { id: 7, source: 'onboarding', flow: 'private', chain: null });
        });
    });

    describe('data retention of private workspaces', () => {
        let transaction, createWorkspace, workspaceUpdate;

        beforeEach(() => {
            transaction = { id: 'fake-transaction' };
            workspaceUpdate = jest.fn().mockResolvedValue([1]);
            createWorkspace = jest.fn().mockResolvedValue({ id: 2 });
            sequelize.models.Workspace = {
                findOne: jest.fn().mockResolvedValue(null),
                update: workspaceUpdate
            };
            jest.spyOn(sequelize, 'transaction').mockImplementation(callback => callback(transaction));
        });

        /**
         * Builds a user instance on the given plan.
         * @param {string} plan - 'free' or 'premium'
         * @returns {Object} User model instance
         */
        const buildUser = (plan) => {
            const user = User.build({ id: 5, plan });
            user.createWorkspace = createWorkspace;
            return user;
        };

        describe('safeCreateWorkspace', () => {
            it('Should give a free user the 7-day limit when the caller sets none (workspace created at signup)', async () => {
                await buildUser('free').safeCreateWorkspace({ name: 'ws', public: false }, transaction);

                expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ dataRetentionLimit: 7 }), { transaction });
            });

            it('Should give a premium user no limit (0) when the caller sets none', async () => {
                await buildUser('premium').safeCreateWorkspace({ name: 'ws', public: false }, transaction);

                expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ dataRetentionLimit: 0 }), { transaction });
            });

            it('Should not apply the plan default to a public workspace (the retention job would delete its data)', async () => {
                await buildUser('free').safeCreateWorkspace({ name: 'ws', public: true }, transaction);

                expect(createWorkspace).toHaveBeenCalledTimes(1);
                expect(createWorkspace.mock.calls[0][0].dataRetentionLimit).toBeUndefined();
            });

            it('Should keep a limit the caller sets explicitly, 0 included', async () => {
                await buildUser('free').safeCreateWorkspace({ name: 'ws', public: true, dataRetentionLimit: 0 }, transaction);

                expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ dataRetentionLimit: 0 }), { transaction });
            });
        });

        describe('safeUpdatePlan', () => {
            it('Should clear the limit of the private workspaces when upgrading to premium', async () => {
                const user = buildUser('free');
                const update = jest.spyOn(user, 'update').mockResolvedValue(user);

                await user.safeUpdatePlan('premium');

                expect(update).toHaveBeenCalledWith({ plan: 'premium' }, { transaction });
                expect(workspaceUpdate).toHaveBeenCalledWith(
                    { dataRetentionLimit: 0 },
                    { where: { userId: 5, public: false }, transaction }
                );
            });

            it('Should restore the 7-day limit of the private workspaces when downgrading to free', async () => {
                const user = buildUser('premium');
                jest.spyOn(user, 'update').mockResolvedValue(user);

                await user.safeUpdatePlan('free');

                expect(workspaceUpdate).toHaveBeenCalledWith(
                    { dataRetentionLimit: 7 },
                    { where: { userId: 5, public: false }, transaction }
                );
            });

            it('Should leave the workspaces alone when the plan does not change (free users keep their current limit)', async () => {
                const user = buildUser('free');
                const update = jest.spyOn(user, 'update').mockResolvedValue(user);

                await user.safeUpdatePlan('free');

                expect(workspaceUpdate).not.toHaveBeenCalled();
                expect(update).not.toHaveBeenCalled();
            });
        });
    });

    describe('createExplorerFromOptions', () => {
        let user, createExplorer, createWorkspace, transaction;

        beforeEach(() => {
            transaction = { id: 'fake-transaction' };
            createExplorer = jest.fn().mockResolvedValue({ id: 1 });
            createWorkspace = jest.fn().mockResolvedValue({ id: 2, name: 'My Explorer', networkId: 1, createExplorer });
            sequelize.models.Workspace = { findOne: jest.fn().mockResolvedValue(null) };
            sequelize.models.Explorer = { findOne: jest.fn().mockResolvedValue(null) };
            jest.spyOn(sequelize, 'transaction').mockImplementation(callback => callback(transaction));
            user = User.build({ id: 5, currentWorkspaceId: 2 });
            user.createWorkspace = createWorkspace;
        });

        const baseOptions = { backendRpcServer: 'http://rpc.test', name: 'My Explorer', networkId: 1 };

        it('Should pass onboarding_source and chain to the explorer create options, next to the transaction', async () => {
            await user.createExplorerFromOptions({ ...baseOptions, onboarding_source: 'onboarding', chain: 'base' });

            expect(createExplorer).toHaveBeenCalledWith(
                expect.objectContaining({ userId: 5 }),
                { transaction, onboarding_source: 'onboarding', chain: 'base' }
            );
        });

        it('Should report a null chain when the caller gave none, and keep the ethereum default on the workspace', async () => {
            await user.createExplorerFromOptions({ ...baseOptions, onboarding_source: 'dashboard' });

            expect(createExplorer).toHaveBeenCalledWith(
                expect.anything(),
                { transaction, onboarding_source: 'dashboard', chain: null }
            );
            expect(createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ chain: 'ethereum' }), { transaction });
        });

        describe('demo banner', () => {
            let safeUpdateBranding;

            beforeEach(() => {
                safeUpdateBranding = jest.fn().mockResolvedValue(true);
                createExplorer.mockResolvedValue({ id: 1, safeUpdateBranding, safeCreateSubscription: jest.fn().mockResolvedValue(true) });
                sequelize.models.StripePlan = { findByPk: jest.fn() };
            });

            it('Should state the plan lifetime and the deletion grace period', async () => {
                sequelize.models.StripePlan.findByPk.mockResolvedValueOnce({ capabilities: { expiresAfter: 7 }});

                await user.createExplorerFromOptions({ ...baseOptions, isDemo: true, subscription: { stripePlanId: 9, stripeId: null, status: 'active' }});

                expect(sequelize.models.StripePlan.findByPk).toHaveBeenCalledWith(9, { transaction });
                const { banner } = safeUpdateBranding.mock.calls[0][0];
                expect(banner).toContain('expire after 7 days');
                expect(banner).toContain('deleted 48 hours later');
                expect(banner).not.toContain('24 hours');
                expect(banner).toContain('We emailed the link to keep this explorer to the address used to create it.');
                expect(banner).not.toContain('data-jwt');
                expect(banner).not.toContain('<a');
            });

            it('Should follow the lifetime set on the plan', async () => {
                sequelize.models.StripePlan.findByPk.mockResolvedValueOnce({ capabilities: { expiresAfter: 3 }});

                await user.createExplorerFromOptions({ ...baseOptions, isDemo: true, subscription: { stripePlanId: 9 }});

                expect(safeUpdateBranding.mock.calls[0][0].banner).toContain('expire after 3 days');
            });

            it('Should not announce an expiry when the plan has none', async () => {
                sequelize.models.StripePlan.findByPk.mockResolvedValueOnce({ capabilities: { txLimit: 5000 }});

                await user.createExplorerFromOptions({ ...baseOptions, isDemo: true, subscription: { stripePlanId: 9 }});

                const { banner } = safeUpdateBranding.mock.calls[0][0];
                expect(banner).not.toContain('expire');
                expect(banner).toContain('demo explorer');
            });
        });
    });
});
