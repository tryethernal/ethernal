/**
 * @fileoverview Tests for what the TokenTransfer model publishes on the real-time channel of a private workspace.
 * Uses an unconnected Sequelize instance: every query is mocked.
 */

require('../mocks/lib/queue');
jest.mock('../../lib/pusher');

const { Sequelize, DataTypes } = require('sequelize');
const { trigger } = require('../../lib/pusher');

describe('TokenTransfer', () => {
    let TokenTransfer;

    beforeEach(() => {
        jest.clearAllMocks();
        const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
        TokenTransfer = require('../../models/tokentransfer')(sequelize, DataTypes);
    });

    describe('afterCreateWithTransaction', () => {
        it('Should publish only what the browser needs to process the transaction of a private workspace', async () => {
            const tokenTransfers = [{ id: 1, src: '0xa', dst: '0xb', token: '0xc' }];
            const transaction = {
                hash: '0xhash',
                blockNumber: 12,
                tokenTransfers,
                workspace: {
                    id: 5,
                    public: false,
                    name: 'ws',
                    rpcServer: 'https://rpc.example',
                    user: { firebaseUserId: 'firebase-uid' }
                }
            };
            transaction.toJSON = () => ({ ...transaction });

            await TokenTransfer.build({ workspaceId: 5 }).afterCreateWithTransaction(transaction, {});

            expect(trigger).toHaveBeenCalledTimes(1);
            expect(trigger).toHaveBeenCalledWith('private-processableTransactions;workspace=5', 'new', {
                hash: '0xhash',
                blockNumber: 12,
                tokenTransfers
            });
        });
    });
});
