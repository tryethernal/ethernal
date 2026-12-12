/**
 * @fileoverview Tests for the Block model's afterCreate trace job queuing.
 * Same approach as transaction.test.js: unconnected Sequelize instance, instance methods stubbed.
 */

jest.mock('../../lib/pusher');
jest.mock('../../lib/logger');
jest.mock('../../lib/queue', () => ({
    enqueue: jest.fn().mockResolvedValue(true),
    bulkEnqueue: jest.fn().mockResolvedValue({ attempted: 0, accepted: 0, dropped: 0 })
}));

const { Sequelize, DataTypes } = require('sequelize');
const { bulkEnqueue } = require('../../lib/queue');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Block = require('../../models/block')(sequelize, DataTypes);

const afterCreateWith = async tracing => {
    const block = Block.build({ id: 1, number: 5, workspaceId: 7, timestamp: 1 });
    block.getTransactions = jest.fn().mockResolvedValue([{ id: 11, hash: '0xabc' }]);
    // integrityCheckStartBlockNumber is set so the hook doesn't try to update the workspace
    const workspace = { public: true, tracing, integrityCheckStartBlockNumber: 0 };
    await block.afterCreate({ cachedWorkspace: workspace });
};

describe('Block.afterCreate trace jobs', () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should queue trace jobs for a public workspace fetched by the server ("other")', async () => {
        await afterCreateWith('other');

        expect(bulkEnqueue).toHaveBeenCalledWith('processTransactionTrace', [
            { name: 'processTransactionTrace-7-0xabc', data: { transactionId: 11 } }
        ]);
    });

    it.each(['disabled', null, 'hardhat'])('Should not queue trace jobs when tracing is %p', async tracing => {
        await afterCreateWith(tracing);

        expect(bulkEnqueue).not.toHaveBeenCalled();
    });
});
