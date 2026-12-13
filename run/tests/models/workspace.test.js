/**
 * @fileoverview Tests for Workspace#safeCreatePartialBlock transaction quota counting.
 *
 * For explorers on the default (demo) plan the subscription's transactionQuota is incremented by the
 * block's transaction count in the same database transaction as the inserts, so the counter moves if
 * and only if the block is stored.
 *
 * The model is built against an unconnected Sequelize instance with stubbed sibling models: nothing
 * here runs a query.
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

const sequelizeTransaction = { id: 'tx' };
const calls = [];

sequelize.models.Block = {
    bulkCreate: jest.fn(async () => {
        calls.push('block');
        return [{ id: 5 }];
    })
};
sequelize.models.Transaction = {
    rawAttributes: { hash: {}, from: {}, to: {} },
    bulkCreate: jest.fn(async transactions => {
        calls.push('transactions');
        return transactions.map((transaction, i) => ({ id: i + 1, hash: transaction.hash }));
    })
};
sequelize.models.StripeSubscription = {
    increment: jest.fn(async () => calls.push('quota'))
};

/**
 * Builds a raw block the way blockSync hands it over.
 * @param {number} transactionCount - Number of transactions in the block
 * @returns {Object} Raw block
 */
const rawBlock = transactionCount => ({
    number: 1,
    hash: '0xblock',
    timestamp: 1700000000,
    transactions: Array.from({ length: transactionCount }, (_, i) => ({ hash: `0x${i}`, from: '0xa', to: '0xb' }))
});

let workspace;

beforeEach(() => {
    jest.clearAllMocks();
    calls.length = 0;
    jest.spyOn(sequelize, 'transaction').mockImplementation(async callback => callback(sequelizeTransaction));
    workspace = Workspace.build({ id: 1 }, { isNewRecord: false });
    jest.spyOn(workspace, 'reload').mockResolvedValue({ id: 1, public: false });
});

describe('Workspace#safeCreatePartialBlock transaction quota', () => {
    it('Should increment the subscription quota by the transaction count, inside the transaction, after the inserts', async () => {
        const stored = await workspace.safeCreatePartialBlock(rawBlock(3), { quotaSubscriptionId: 42 });

        expect(stored.transactions).toHaveLength(3);
        expect(sequelize.models.StripeSubscription.increment).toHaveBeenCalledTimes(1);
        expect(sequelize.models.StripeSubscription.increment).toHaveBeenCalledWith('transactionQuota', {
            by: 3,
            where: { id: 42 },
            transaction: sequelizeTransaction
        });
        expect(calls).toEqual(['block', 'transactions', 'quota']);
    });

    it('Should not touch the quota when no subscription is given', async () => {
        await workspace.safeCreatePartialBlock(rawBlock(3));
        await workspace.safeCreatePartialBlock(rawBlock(3), {});
        await workspace.safeCreatePartialBlock(rawBlock(3), { quotaSubscriptionId: null });

        expect(sequelize.models.StripeSubscription.increment).not.toHaveBeenCalled();
    });

    it('Should hand the billing exemption to the block hooks, so the block is not billed later either', async () => {
        await workspace.safeCreatePartialBlock(rawBlock(3), { skipBillingQuota: true });

        expect(sequelize.models.Block.bulkCreate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ skipBillingQuota: true }));
    });

    it('Should not touch the quota for an empty block', async () => {
        await workspace.safeCreatePartialBlock(rawBlock(0), { quotaSubscriptionId: 42 });

        expect(sequelize.models.StripeSubscription.increment).not.toHaveBeenCalled();
    });

    it('Should not count a block that already exists', async () => {
        sequelize.models.Block.bulkCreate.mockResolvedValueOnce([{ id: null }]);

        const stored = await workspace.safeCreatePartialBlock(rawBlock(3), { quotaSubscriptionId: 42 });

        expect(stored).toBeNull();
        expect(sequelize.models.Transaction.bulkCreate).not.toHaveBeenCalled();
        expect(sequelize.models.StripeSubscription.increment).not.toHaveBeenCalled();
    });

    it('Should propagate a failing increment so the whole transaction rolls back', async () => {
        sequelize.models.StripeSubscription.increment.mockRejectedValueOnce(new Error('deadlock detected'));

        await expect(workspace.safeCreatePartialBlock(rawBlock(2), { quotaSubscriptionId: 42 }))
            .rejects.toThrow('deadlock detected');
    });
});

describe('Workspace#safeCreatePartialBlock wei amounts', () => {
    // 2e18 + 1 wei: above 2^53 (~0.009 ETH), so a JS number cannot hold it
    const exactHex = '0x1bc16d674ec80001';
    const exactDecimal = '2000000000000000001';
    const originalRawAttributes = sequelize.models.Transaction.rawAttributes;

    beforeAll(() => {
        sequelize.models.Transaction.rawAttributes = Object.fromEntries(
            ['hash', 'from', 'to', 'value', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'nonce', 'type'].map(k => [k, {}])
        );
    });

    afterAll(() => {
        sequelize.models.Transaction.rawAttributes = originalRawAttributes;
    });

    /**
     * Stores a one-transaction raw block and returns what was handed to the insert.
     * @param {Object} transaction - Fields of the raw transaction, as the RPC returns them
     * @returns {Promise<Object>} The transaction row passed to bulkCreate
     */
    const storedRow = async transaction => {
        await workspace.safeCreatePartialBlock({
            number: 1,
            hash: '0xblock',
            timestamp: 1700000000,
            transactions: [{ hash: '0x1', from: '0xa', to: '0xb', ...transaction }]
        });
        return sequelize.models.Transaction.bulkCreate.mock.calls[0][0][0];
    };

    it('Should store a transaction value above 2^53 exactly', async () => {
        const row = await storedRow({ value: exactHex });

        expect(row.value).toBe(exactDecimal);
    });

    it('Should store gas prices above 2^53 exactly', async () => {
        const row = await storedRow({ value: '0x0', gasPrice: exactHex, maxFeePerGas: exactHex, maxPriorityFeePerGas: exactHex });

        expect(row).toMatchObject({ gasPrice: exactDecimal, maxFeePerGas: exactDecimal, maxPriorityFeePerGas: exactDecimal });
    });

    it('Should still store small values, and keep nonce and type as numbers', async () => {
        const row = await storedRow({ value: '0xde0b6b3a7640000', gasPrice: '0x3b9aca00', nonce: '0x7', type: '0x2' });

        expect(row).toMatchObject({ value: '1000000000000000000', gasPrice: '1000000000', nonce: 7, type: 2 });
    });

    it('Should store a zero gas price as "0" instead of falling back to the fee cap', async () => {
        const row = await storedRow({ value: '0x0', gasPrice: '0x0', maxFeePerGas: '0x5' });

        expect(row.gasPrice).toBe('0');
    });
});
