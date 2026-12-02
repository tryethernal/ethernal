/**
 * @fileoverview ExplorerDomain model - manages custom domains for explorers.
 * Allows explorers to use custom domain names with SSL.
 *
 * @module models/ExplorerDomain
 *
 * @property {number} id - Primary key
 * @property {number} explorerId - Foreign key to explorer
 * @property {string} domain - Custom domain name
 */

'use strict';
const {
  Model
} = require('sequelize');
const { enqueue } = require('../lib/queue');
const { isSelfHosted } = require('../lib/flags');

module.exports = (sequelize, DataTypes) => {
  class ExplorerDomain extends Model {
    /**
     * Helper method for defining associations.
     * This method is not a part of Sequelize lifecycle.
     * The `models/index` file will call this method automatically.
     */
    static associate(models) {
        ExplorerDomain.belongsTo(models.Explorer, { foreignKey: 'explorerId', as: 'explorer' });
    }
  }
  ExplorerDomain.init({
    explorerId: DataTypes.INTEGER,
    domain: {
        type: DataTypes.STRING,
        set(value) {
            this.setDataValue('domain', value.toLowerCase());
        }
    },
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  }, {
    hooks: {
        afterCreate(explorerDomain, options) {
          if (isSelfHosted()) return;

          const afterCommitFn = () => {
            return enqueue('updateApproximatedRecord', `updateApproximatedRecord-${explorerDomain.id}-${explorerDomain.domain}`, { explorerDomain });
          }

          if (options.transaction)
            return options.transaction.afterCommit(afterCommitFn);
          else
              return afterCommitFn();
        },
        afterDestroy(explorerDomain, options) {
          if (isSelfHosted()) return;

          const afterCommitFn = () => {
            return enqueue('updateApproximatedRecord', `updateApproximatedRecord-${explorerDomain.id}-${explorerDomain.domain}`, { explorerDomain });
          }

          if (options.transaction)
            return options.transaction.afterCommit(afterCommitFn);
          else
              return afterCommitFn();
        }
    },
    sequelize,
    modelName: 'ExplorerDomain',
    tableName: 'explorer_domains'
  });
  return ExplorerDomain;
};
