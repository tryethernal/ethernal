/**
 * @fileoverview Record partial matches and unchecked constructor data only for new verifications.
 * The existing exactMatch flag also includes whether creation data was available.
 */
'use strict';

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async transaction => {
            for (const column of ['partialMatch', 'uncheckedConstructor'])
                await queryInterface.addColumn('contract_verifications', column, {
                    type: Sequelize.BOOLEAN,
                    allowNull: true
                }, { transaction });
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async transaction => {
            for (const column of ['uncheckedConstructor', 'partialMatch'])
                await queryInterface.removeColumn('contract_verifications', column, { transaction });
        });
    }
};
