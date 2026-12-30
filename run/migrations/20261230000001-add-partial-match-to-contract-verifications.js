/**
 * @fileoverview Record metadata differences only for new verifications.
 * The existing exactMatch flag also includes whether creation data was available.
 */
'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('contract_verifications', 'partialMatch', {
            type: Sequelize.BOOLEAN,
            allowNull: true
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('contract_verifications', 'partialMatch');
    }
};
