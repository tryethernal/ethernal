/**
 * @fileoverview Tests for the "not syncing" marker on explorers.
 *
 * - Explorer#safeEndSubscription removes the subscription (which stops syncing) and marks the explorer in
 *   one database transaction, and touches nothing else.
 * - A new subscription clears the marker and queues the catch-up of the blocks missed, once.
 *
 * Models are built against an unconnected Sequelize instance: nothing here runs a query.
 */

jest.mock('../../lib/logger');
jest.mock('../../lib/analytics', () => jest.fn().mockImplementation(() => ({ track: jest.fn(), shutdown: jest.fn() })));
jest.mock('../../lib/queue', () => ({
    enqueue: jest.fn().mockResolvedValue(true),
    bulkEnqueue: jest.fn().mockResolvedValue()
}));

const { Sequelize, DataTypes } = require('sequelize');
const { enqueue } = require('../../lib/queue');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Explorer = require('../../models/explorer')(sequelize, DataTypes);
const StripeSubscription = require('../../models/stripesubscription')(sequelize, DataTypes);

const dbTransaction = { id: 'tx' };

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(sequelize, 'transaction').mockImplementation(async callback => callback(dbTransaction));
});

describe('Explorer#safeEndSubscription', () => {
    const buildExplorer = (stripeSubscription) => {
        const explorer = Explorer.build({ id: 5, userId: 1, slug: 'kestrel' }, { isNewRecord: false });
        explorer.getStripeSubscription = jest.fn().mockResolvedValue(stripeSubscription);
        jest.spyOn(explorer, 'update').mockResolvedValue(explorer);
        return explorer;
    };

    it('Should mark the explorer with the date and the reason, then remove the subscription, in one transaction', async () => {
        const calls = [];
        const subscription = { id: 3, destroy: jest.fn(async () => calls.push('destroy')) };
        const explorer = buildExplorer(subscription);
        explorer.update.mockImplementation(async () => calls.push('update'));

        const ended = await explorer.safeEndSubscription('trial_ended');

        expect(ended).toBe(subscription);
        expect(calls).toEqual(['update', 'destroy']);
        expect(explorer.update).toHaveBeenCalledWith({ syncStoppedAt: expect.any(Date), syncStoppedReason: 'trial_ended' }, { transaction: dbTransaction });
        expect(subscription.destroy).toHaveBeenCalledWith({ transaction: dbTransaction });
        expect(explorer.getStripeSubscription).toHaveBeenCalledWith({ include: ['stripePlan'], transaction: dbTransaction });
    });

    it('Should change nothing but the marker and the subscription (branding, domains, workspace stay)', async () => {
        const explorer = buildExplorer({ id: 3, destroy: jest.fn() });

        await explorer.safeEndSubscription('plan_ended');

        expect(explorer.update).toHaveBeenCalledTimes(1);
        expect(Object.keys(explorer.update.mock.calls[0][0]).sort()).toEqual(['syncStoppedAt', 'syncStoppedReason']);
    });

    it('Should do nothing when the explorer has no subscription', async () => {
        const explorer = buildExplorer(null);

        expect(await explorer.safeEndSubscription('trial_ended')).toBeNull();
        expect(explorer.update).not.toHaveBeenCalled();
    });

    it('Should throw without a reason', async () => {
        const explorer = buildExplorer({ id: 3, destroy: jest.fn() });

        await expect(explorer.safeEndSubscription()).rejects.toThrow('Missing parameter');
    });
});

describe('Explorer#clearSyncStopped', () => {
    it('Should clear the marker and return what it held', async () => {
        const stoppedAt = new Date('2026-12-01T10:00:00.000Z');
        const explorer = Explorer.build({ id: 5, syncStoppedAt: stoppedAt, syncStoppedReason: 'plan_ended' }, { isNewRecord: false });
        jest.spyOn(explorer, 'update').mockResolvedValue(explorer);

        expect(await explorer.clearSyncStopped()).toEqual({ stoppedAt, reason: 'plan_ended' });
        expect(explorer.update).toHaveBeenCalledWith({ syncStoppedAt: null, syncStoppedReason: null });
    });

    it('Should do nothing for an explorer that was not marked', async () => {
        const explorer = Explorer.build({ id: 5, syncStoppedAt: null }, { isNewRecord: false });
        jest.spyOn(explorer, 'update').mockResolvedValue(explorer);

        expect(await explorer.clearSyncStopped()).toBeNull();
        expect(explorer.update).not.toHaveBeenCalled();
    });
});

describe('Explorer.findByDomain (custom domain lookup)', () => {
    const subscriptionWith = (capabilities) => ({ id: 3, stripePlan: { capabilities } });

    /**
     * Makes the custom domain table answer with an explorer.
     * @param {Object} explorerFields - Fields of the explorer attached to the domain
     * @returns {Object} The explorer
     */
    const domainOf = (explorerFields) => {
        const explorer = { id: 5, slug: 'kestrel', ...explorerFields };
        sequelize.models.ExplorerDomain = { findOne: jest.fn().mockResolvedValue({ domain: 'explorer.example.org', explorer }) };
        return explorer;
    };

    it('Should return an explorer on a plan with the custom domain capability', async () => {
        const explorer = domainOf({ stripeSubscription: subscriptionWith({ customDomain: true }) });

        expect(await Explorer.findByDomain('explorer.example.org')).toBe(explorer);
    });

    it('Should not return an explorer on a plan without the custom domain capability', async () => {
        domainOf({ stripeSubscription: subscriptionWith({ customDomain: false }) });

        expect(await Explorer.findByDomain('explorer.example.org')).toBeNull();
    });

    it('Should return an explorer that stopped syncing, so its custom domain keeps serving it', async () => {
        const explorer = domainOf({ stripeSubscription: null, syncStoppedAt: new Date('2026-12-01T10:00:00.000Z') });

        expect(await Explorer.findByDomain('explorer.example.org')).toBe(explorer);
    });

    it('Should load the not-syncing marker with the explorer', async () => {
        domainOf({ stripeSubscription: null, syncStoppedAt: new Date() });

        await Explorer.findByDomain('explorer.example.org');

        const include = sequelize.models.ExplorerDomain.findOne.mock.calls[0][0].include[0];
        expect(include.attributes).toContain('syncStoppedAt');
    });

    it('Should not return an explorer without a subscription and without the marker', async () => {
        domainOf({ stripeSubscription: null, syncStoppedAt: null });

        expect(await Explorer.findByDomain('explorer.example.org')).toBeNull();
    });
});

describe('StripeSubscription afterCreate (a plan is chosen again)', () => {
    const stoppedAt = new Date('2026-12-01T10:00:00.000Z');

    /**
     * Runs the afterCreate hook for a subscription of an explorer in the given state.
     * @param {Object} [markerFields] - Marker the explorer carries
     * @returns {Promise<Object>} The explorer the hook worked on
     */
    const createSubscriptionFor = async (markerFields = {}) => {
        const explorer = Explorer.build({ id: 5, userId: 1, ...markerFields }, { isNewRecord: false });
        explorer.workspace = { id: 8, qnEndpointId: null, integrityCheckStartBlockNumber: null };
        jest.spyOn(explorer, 'startSync').mockResolvedValue(explorer);
        jest.spyOn(explorer, 'update').mockResolvedValue(explorer);

        const subscription = StripeSubscription.build({ id: 3, explorerId: 5, stripePlanId: 2, status: 'active' }, { isNewRecord: false });
        subscription.getExplorer = jest.fn().mockResolvedValue(explorer);
        subscription.getStripePlan = jest.fn().mockResolvedValue({ slug: 'explorer-150' });

        await StripeSubscription.runHooks('afterCreate', subscription, {});
        return explorer;
    };

    it('Should clear the marker and queue the catch-up once for an explorer that stopped syncing', async () => {
        const explorer = await createSubscriptionFor({ syncStoppedAt: stoppedAt, syncStoppedReason: 'trial_ended' });

        expect(explorer.startSync).toHaveBeenCalled();
        expect(explorer.update).toHaveBeenCalledWith({ syncStoppedAt: null, syncStoppedReason: null });
        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith(
            'resumeExplorerSync',
            `resumeExplorerSync-5-${stoppedAt.getTime()}`,
            { explorerId: 5, stoppedAt: stoppedAt.toISOString(), stoppedReason: 'trial_ended', planSlug: 'explorer-150' },
            1, undefined, undefined, true
        );
    });

    it('Should not queue a catch-up for an explorer that was never marked', async () => {
        await createSubscriptionFor();

        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should keep the marker, and fail loudly, when the catch-up cannot be queued', async () => {
        enqueue.mockRejectedValueOnce(new Error('Redis down'));
        const explorer = Explorer.build({ id: 5, userId: 1, syncStoppedAt: stoppedAt, syncStoppedReason: 'trial_ended' }, { isNewRecord: false });
        explorer.workspace = { id: 8, qnEndpointId: null, integrityCheckStartBlockNumber: null };
        jest.spyOn(explorer, 'startSync').mockResolvedValue(explorer);
        jest.spyOn(explorer, 'update').mockResolvedValue(explorer);
        const subscription = StripeSubscription.build({ id: 3, explorerId: 5, stripePlanId: 2, status: 'active' }, { isNewRecord: false });
        subscription.getExplorer = jest.fn().mockResolvedValue(explorer);
        subscription.getStripePlan = jest.fn().mockResolvedValue({ slug: 'explorer-150' });

        await expect(StripeSubscription.runHooks('afterCreate', subscription, {})).rejects.toThrow('Redis down');

        expect(explorer.update).not.toHaveBeenCalled();
    });
});

describe('StripeSubscription afterUpdate (a repeated notice for a subscription whose catch-up was never queued)', () => {
    const stoppedAt = new Date('2026-12-01T10:00:00.000Z');

    /**
     * Runs the afterUpdate hook for a subscription of an explorer in the given state.
     * @param {Object} [markerFields] - Marker the explorer carries
     * @returns {Promise<Object>} The explorer the hook worked on
     */
    const updateSubscriptionFor = async (markerFields = {}) => {
        const explorer = Explorer.build({ id: 5, userId: 1, ...markerFields }, { isNewRecord: false });
        jest.spyOn(explorer, 'startSync').mockResolvedValue(explorer);
        jest.spyOn(explorer, 'update').mockResolvedValue(explorer);

        const subscription = StripeSubscription.build({ id: 3, explorerId: 5, stripePlanId: 2, status: 'active' }, { isNewRecord: false });
        subscription.getExplorer = jest.fn().mockResolvedValue(explorer);
        subscription.getStripePlan = jest.fn().mockResolvedValue({ slug: 'explorer-150' });

        await StripeSubscription.runHooks('afterUpdate', subscription, {});
        return explorer;
    };

    it('Should queue the catch-up and clear the marker when the explorer still carries it', async () => {
        const explorer = await updateSubscriptionFor({ syncStoppedAt: stoppedAt, syncStoppedReason: 'plan_ended' });

        expect(explorer.startSync).toHaveBeenCalled();
        expect(enqueue).toHaveBeenCalledWith(
            'resumeExplorerSync',
            `resumeExplorerSync-5-${stoppedAt.getTime()}`,
            { explorerId: 5, stoppedAt: stoppedAt.toISOString(), stoppedReason: 'plan_ended', planSlug: 'explorer-150' },
            1, undefined, undefined, true
        );
        expect(explorer.update).toHaveBeenCalledWith({ syncStoppedAt: null, syncStoppedReason: null });
    });

    it('Should do nothing more for an explorer that is not marked', async () => {
        const explorer = await updateSubscriptionFor();

        expect(explorer.startSync).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
    });
});
