'use strict';

/**
 * Adds the "not syncing" marker to explorers.
 * `syncStoppedAt` is set when an unpaid trial or a cancelled paid plan ends: the explorer stays online
 * but stops syncing. `syncStoppedReason` says which one ('trial_ended' or 'plan_ended').
 * Both are null for every existing explorer, so the explorers that are already switched off keep today's behaviour.
 */
module.exports = {
  async up (queryInterface, Sequelize) {
    const transaction = await queryInterface.sequelize.transaction();
    try {
      await queryInterface.addColumn('explorers', 'syncStoppedAt', {
        type: Sequelize.DataTypes.DATE,
        allowNull: true
      }, { transaction });

      await queryInterface.addColumn('explorers', 'syncStoppedReason', {
        type: Sequelize.DataTypes.STRING,
        allowNull: true
      }, { transaction });

      await transaction.commit();
    } catch(error) {
      await transaction.rollback();
      throw error;
    }
  },

  async down(queryInterface) {
    const transaction = await queryInterface.sequelize.transaction();
    try {
      await queryInterface.removeColumn('explorers', 'syncStoppedAt', { transaction });
      await queryInterface.removeColumn('explorers', 'syncStoppedReason', { transaction });

      await transaction.commit();
    } catch(error) {
      await transaction.rollback();
      throw error;
    }
  }
};
