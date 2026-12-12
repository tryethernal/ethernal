/**
 * @fileoverview StripeSubscription model - manages billing subscriptions.
 * Links explorers/users to Stripe subscription data and plans.
 *
 * @module models/StripeSubscription
 *
 * @property {number} id - Primary key
 * @property {number} explorerId - Foreign key to explorer (nullable)
 * @property {number} userId - Foreign key to user (nullable)
 * @property {number} stripePlanId - Foreign key to plan
 * @property {string} stripeId - Stripe subscription ID
 * @property {boolean} isPendingCancelation - Whether scheduled for cancellation
 * @property {number} cycleEndsAt - Timestamp of billing cycle end
 */

'use strict';
const {
  Model
} = require('sequelize');
const Analytics = require('../lib/analytics');
const { enqueue } = require('../lib/queue');
const analytics = new Analytics();

/**
 * Brings back an explorer that was online but not syncing, now that it has a subscription: queues the catch-up
 * of the blocks missed in between (once per stop: the job id carries the stop date), then clears the marker.
 * The marker is cleared last, so if the queue is down it stays and the next notice for the subscription retries.
 * @param {Object} explorer - Explorer (with `syncStoppedAt`) that has a subscription
 * @param {Object} stripePlan - Plan the explorer now has (reads `slug`)
 * @returns {Promise<void>}
 */
const resumeSyncIfStopped = async (explorer, stripePlan) => {
  if (!explorer.syncStoppedAt)
    return;

  await enqueue('resumeExplorerSync', `resumeExplorerSync-${explorer.id}-${explorer.syncStoppedAt.getTime()}`, {
    explorerId: explorer.id,
    stoppedAt: explorer.syncStoppedAt.toISOString(),
    stoppedReason: explorer.syncStoppedReason,
    planSlug: stripePlan.slug
  }, 1, undefined, undefined, true);
  await explorer.clearSyncStopped();
};

module.exports = (sequelize, DataTypes) => {
  class StripeSubscription extends Model {
    /**
     * Helper method for defining associations.
     * This method is not a part of Sequelize lifecycle.
     * The `models/index` file will call this method automatically.
     */
    static associate(models) {
        StripeSubscription.belongsTo(models.Explorer, { foreignKey: 'explorerId', as: 'explorer' });
        StripeSubscription.belongsTo(models.User, { foreignKey: 'userId', as: 'user' });
        StripeSubscription.belongsTo(models.StripePlan, { foreignKey: 'stripePlanId', as: 'stripePlan' });
        StripeSubscription.hasOne(models.StripeQuotaExtension, { foreignKey: 'stripeSubscriptionId', as: 'stripeQuotaExtension' });
    }

    async safeDestroyStripeQuotaExtension() {
      const stripeQuotaExtension = await this.getStripeQuotaExtension();

      if (stripeQuotaExtension)
        return stripeQuotaExtension.destroy();
    }

    safeCreateStripeQuotaExtension(stripeId, stripePlanId, quota) {
      if (!stripeId || !stripePlanId || !quota)
        throw new Error('Missing parameter');

      return this.createStripeQuotaExtension({ stripeId, stripePlanId, quota });
    }

    async safeUpdateStripeQuotaExtension(quota) {
      if (!quota)
        throw new Error('Missing parameter');

      const stripeQuotaExtension = await this.getStripeQuotaExtension();
      if (!stripeQuotaExtension)
        throw new Error('Could not find quota extension');

      return stripeQuotaExtension.update({ quota });
    }
  }
  StripeSubscription.init({
    explorerId: DataTypes.INTEGER,
    userId: DataTypes.INTEGER,
    stripePlanId: DataTypes.INTEGER,
    stripeId: DataTypes.STRING,
    status: DataTypes.ENUM('active', 'pending_cancelation', 'trial', 'trial_with_card'),
    transactionQuota: DataTypes.INTEGER,
    formattedStatus: {
      type: DataTypes.VIRTUAL,
      get() {
        switch(this.getDataValue('status')) {
          case 'active':
            return 'Active';
          case 'trial':
          case 'trial_with_card':
            return 'Trial';
          case 'pending_cancelation':
            return 'Pending Cancelation';
          default:
            return '/';
        };
      }
    },
    isActive: {
        type: DataTypes.VIRTUAL,
        get() {
            return this.getDataValue('status') == 'active';
        }
    },
    isPendingCancelation: {
      type: DataTypes.VIRTUAL,
      get() {
          return this.getDataValue('status') == 'pending_cancelation';
      }
    },
    isTrialing: {
      type: DataTypes.VIRTUAL,
      get() {
        return this.getDataValue('status') == 'trial';
      }
    },
    isTrialingWithCard: {
      type: DataTypes.VIRTUAL,
      get() {
        return this.getDataValue('status') == 'trial_with_card';
      }
    },
    cycleEndsAt: DataTypes.DATE,
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  }, {
    hooks: {
      afterUpdate(stripeSubscription, options) {
        const afterUpdate = async () => {
          const explorer = await stripeSubscription.getExplorer();
          if (!explorer) return;
          const stripePlan = await stripeSubscription.getStripePlan();
          analytics.track(explorer.userId, 'explorer:subscription_update', {
            is_demo: explorer.isDemo,
            plan_slug: stripePlan.slug,
            status: stripeSubscription.status
          });
          await analytics.shutdown();
          // An explorer that has a subscription but still carries the marker lost its catch-up when it was created
          // (queue down): a repeated notice from Stripe for the subscription retries it
          if (explorer.syncStoppedAt) {
            await explorer.startSync();
            await resumeSyncIfStopped(explorer, stripePlan);
          }
        };
        return options.transaction ? options.transaction.afterCommit(afterUpdate) : afterUpdate();
      },
      afterCreate(stripeSubscription, options) {
        const afterCreateFn = async () => {
          const explorer = await stripeSubscription.getExplorer({ include: ['workspace'] });
          if (!explorer || explorer.workspace.qnEndpointId) return;
          const stripePlan = await stripeSubscription.getStripePlan();
          const metadata = stripeSubscription.metadata;
          analytics.track(explorer.userId, 'explorer:subscription_create', {
            is_demo: explorer.isDemo,
            plan_slug: stripePlan.slug,
            status: stripeSubscription.status,
            is_onboarding: metadata?.is_onboarding || false
          });
          analytics.shutdown();
          await explorer.startSync();
          await resumeSyncIfStopped(explorer, stripePlan);
          if (explorer.workspace.integrityCheckStartBlockNumber)
            return enqueue('blockSync', `blockSync-${explorer.workspace.id}-${explorer.workspace.integrityCheckStartBlockNumber}`, {
              workspaceId: explorer.workspace.id,
              blockNumber: explorer.workspace.integrityCheckStartBlockNumber,
              source: 'subscriptionStart'
            }, 1);
        };
        return options.transaction ? options.transaction.afterCommit(afterCreateFn) : afterCreateFn();
      },
      afterDestroy(stripeSubscription, options) {
        const afterDestroyFn = async () => {
          const explorer = await stripeSubscription.getExplorer();
          if (!explorer) return;
          const stripePlan = await stripeSubscription.getStripePlan();
          analytics.track(explorer.userId, 'explorer:subscription_delete', {
            is_demo: explorer.isDemo,
            plan_slug: stripePlan.slug,
          });
          analytics.shutdown();
          return explorer.stopSync();
        };
        return options.transaction ? options.transaction.afterCommit(afterDestroyFn) : afterDestroyFn();
      }
    },
    sequelize,
    modelName: 'StripeSubscription',
    tableName: 'stripe_subscriptions'
  });
  return StripeSubscription;
};



