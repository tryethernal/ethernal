/**
 * @fileoverview Tests for Workspace#safeDestroyAccounts: it must only delete the workspace's own accounts.
 * The model is built against an unconnected Sequelize instance with a stubbed Account model.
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
const destroy = jest.fn().mockResolvedValue();

sequelize.models.Account = {
    findAll: jest.fn().mockResolvedValue([{ destroy }, { destroy }])
};

describe('Workspace#safeDestroyAccounts', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(sequelize, 'transaction').mockImplementation(async cb => cb(transaction));
    });

    it('Should only load and delete accounts of this workspace', async () => {
        const workspace = Workspace.build({ id: 42 });

        await workspace.safeDestroyAccounts();

        expect(sequelize.models.Account.findAll).toHaveBeenCalledWith({ where: { workspaceId: 42 }, transaction });
        expect(destroy).toHaveBeenCalledTimes(2);
        expect(destroy).toHaveBeenCalledWith({ transaction });
    });
});
