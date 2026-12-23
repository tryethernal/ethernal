'use strict';

/**
 * Adds `block_backfills`: one row per requested block range, kept until its blocks are stored
 * (or the range is marked incomplete). Additive: older code ignores the table.
 */
module.exports = {
    async up(queryInterface, Sequelize) {
        const { INTEGER, DATE, STRING } = Sequelize.DataTypes;
        const counter = { type: INTEGER, allowNull: false, defaultValue: 0 };

        await queryInterface.sequelize.transaction(async transaction => {
            await queryInterface.createTable('block_backfills', {
                id: { type: INTEGER, allowNull: false, autoIncrement: true, primaryKey: true },
                workspaceId: {
                    type: INTEGER,
                    allowNull: false,
                    references: { model: 'workspaces', key: 'id' },
                    onDelete: 'CASCADE'
                },
                fromBlock: { type: INTEGER, allowNull: false },
                toBlock: { type: INTEGER, allowNull: false },
                nextBlock: { type: INTEGER, allowNull: false },
                windowEnd: { type: INTEGER, allowNull: true },
                firstQueuedBlock: { type: INTEGER, allowNull: true },
                windowPass: { type: INTEGER, allowNull: true },
                windowQueuedAt: { type: DATE, allowNull: true },
                missingBlocks: counter,
                queuedBlocks: counter,
                queuedThrough: { type: INTEGER, allowNull: true },
                sweeps: counter,
                stalls: counter,
                pass: counter,
                status: { type: STRING, allowNull: false, defaultValue: 'pending' },
                nextRunAt: { type: DATE, allowNull: false },
                lastProgressAt: { type: DATE, allowNull: false },
                createdAt: { type: DATE, allowNull: false },
                updatedAt: { type: DATE, allowNull: false }
            }, { transaction });

            await queryInterface.addIndex('block_backfills', ['status', 'nextRunAt'], {
                name: 'block_backfills_status_next_run_at',
                transaction
            });
            await queryInterface.addIndex('block_backfills', ['workspaceId', 'fromBlock', 'toBlock'], {
                name: 'block_backfills_pending_range_unique',
                unique: true,
                where: { status: 'pending' },
                transaction
            });
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('block_backfills');
    }
};
