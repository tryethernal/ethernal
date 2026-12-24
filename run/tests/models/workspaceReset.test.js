/**
 * @fileoverview Tests for Workspace#reset: the requested block ranges go with the blocks.
 * The model is built against an unconnected Sequelize instance with stubbed related models.
 */

jest.mock('../../lib/logger');
jest.mock('../../lib/analytics');
jest.mock('../../lib/queue', () => ({
    enqueue: jest.fn().mockResolvedValue(),
    bulkEnqueue: jest.fn().mockResolvedValue()
}));

const { Sequelize, DataTypes } = require('sequelize');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Workspace = require('../../models/workspace')(sequelize, DataTypes);

const transaction = { id: 'tx' };
for (const name of ['Contract', 'Block', 'Account'])
    sequelize.models[name] = { findAll: jest.fn().mockResolvedValue([]) };
sequelize.models.BlockBackfill = { destroy: jest.fn().mockResolvedValue() };

describe('Workspace#reset', () => {
    it('Should delete the requested ranges of this workspace', async () => {
        const workspace = Workspace.build({ id: 42 });
        for (const method of ['safeDestroyIntegrityCheck', 'safeDestroyRpcHealthCheck', 'safeDestroyOrbitData'])
            jest.spyOn(workspace, method).mockResolvedValue();

        await workspace.reset(null, transaction);

        expect(sequelize.models.BlockBackfill.destroy).toHaveBeenCalledWith({ where: { workspaceId: 42 }, transaction });
    });
});
