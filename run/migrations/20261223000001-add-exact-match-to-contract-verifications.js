/**
 * @fileoverview Adds contract_verifications.exactMatch. Nullable: existing rows count as not exact.
 */
'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('contract_verifications', 'exactMatch', {
            type: Sequelize.BOOLEAN,
            allowNull: true
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('contract_verifications', 'exactMatch');
    }
};
