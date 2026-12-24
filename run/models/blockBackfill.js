/**
 * @fileoverview BlockBackfill model - a requested block range that must end fully stored,
 * or visibly incomplete. Driven pass by pass by lib/backfill.
 *
 * @module models/BlockBackfill
 *
 * @property {number} workspaceId - Foreign key to workspace
 * @property {number} fromBlock - First requested block
 * @property {number} toBlock - Last requested block
 * @property {number} nextBlock - First block not yet dealt with in the current sweep
 * @property {number|null} windowEnd - Last block of the window being waited on
 * @property {number|null} windowPass - Pass that queued the current window
 * @property {Date|null} windowQueuedAt - When that window was queued
 * @property {number} queuedBlocks - Blocks queued during the current sweep
 * @property {number|null} queuedThrough - Last block counted in queuedBlocks
 * @property {number|null} firstQueuedBlock - First block of the current sweep that was missing, or could still be deleted: the next sweep starts there
 * @property {number} missingBlocks - Blocks given up on in the current sweep
 * @property {number} sweeps - Sweeps of the range that still had blocks to queue
 * @property {number} stalls - Consecutive windows where nothing got stored
 * @property {number} pass - Number of the driver job allowed to move the row
 * @property {string} status - pending/completed/incomplete
 * @property {Date} nextRunAt - When the next pass is expected
 * @property {Date} lastProgressAt - Last time the current window progressed
 */

'use strict';
const { Model } = require('sequelize');

module.exports = (sequelize, DataTypes) => {
    class BlockBackfill extends Model {
        static associate(models) {
            BlockBackfill.belongsTo(models.Workspace, { foreignKey: 'workspaceId', as: 'workspace' });
        }
    }

    BlockBackfill.init({
        workspaceId: DataTypes.INTEGER,
        fromBlock: DataTypes.INTEGER,
        toBlock: DataTypes.INTEGER,
        nextBlock: DataTypes.INTEGER,
        windowEnd: DataTypes.INTEGER,
        firstQueuedBlock: DataTypes.INTEGER,
        windowPass: DataTypes.INTEGER,
        windowQueuedAt: DataTypes.DATE,
        missingBlocks: { type: DataTypes.INTEGER, defaultValue: 0 },
        queuedBlocks: { type: DataTypes.INTEGER, defaultValue: 0 },
        queuedThrough: DataTypes.INTEGER,
        sweeps: { type: DataTypes.INTEGER, defaultValue: 0 },
        stalls: { type: DataTypes.INTEGER, defaultValue: 0 },
        pass: { type: DataTypes.INTEGER, defaultValue: 0 },
        status: { type: DataTypes.STRING, defaultValue: 'pending' },
        nextRunAt: DataTypes.DATE,
        lastProgressAt: DataTypes.DATE
    }, {
        sequelize,
        modelName: 'BlockBackfill',
        tableName: 'block_backfills'
    });
    return BlockBackfill;
};
