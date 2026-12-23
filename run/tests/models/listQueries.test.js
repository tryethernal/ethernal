/**
 * @fileoverview SQL of the default public lists: the joined transaction is filtered on the explorer and the
 * sort goes through its block number, so that the per-explorer indexes can be used. The real models are
 * associated on an unconnected Sequelize instance and only the generated SQL is captured: nothing runs.
 * The rows themselves are compared against real Postgres outside the unit tests.
 */

jest.mock('../../lib/logger');
jest.mock('../../lib/analytics');
jest.mock('../../lib/queue', () => ({
    enqueue: jest.fn().mockResolvedValue(),
    bulkEnqueue: jest.fn().mockResolvedValue()
}));

const fs = require('fs');
const path = require('path');
const { Sequelize, DataTypes } = require('sequelize');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const directory = path.join(__dirname, '../../models');
const models = {};
fs.readdirSync(directory)
    .filter(file => file !== 'index.js' && file.endsWith('.js'))
    .forEach(file => {
        const model = require(path.join(directory, file))(sequelize, DataTypes);
        models[model.name] = model;
    });
Object.values(models).forEach(model => model.associate && model.associate(models));

const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ADDRESS = '0x00000000000000000000000000000000000000aa';

const workspace = models.Workspace.build({ id: 7 });
const contract = models.Contract.build({ id: 3, workspaceId: 7, address: ADDRESS });

let query;
beforeEach(() => { query = jest.spyOn(sequelize, 'query').mockResolvedValue([]); });
afterEach(() => query.mockRestore());

/**
 * Runs a list and returns the SQL it would have sent.
 * @param {Function} list - Calls the model method
 * @returns {Promise<string>} The statement
 */
const sqlOf = async list => {
    await list();
    expect(query).toHaveBeenCalledTimes(1);
    const sql = query.mock.calls[0][0];
    query.mockClear();
    return typeof sql === 'string' ? sql : sql.query;
};

const LISTS = {
    'address token transfers': {
        list: orderBy => workspace.getFilteredAddressTokenTransfers(ADDRESS, 1, 10, orderBy, 'DESC'),
        join: 'INNER JOIN "transactions" AS "transaction" ON "TokenTransfer"."transactionId" = "transaction"."id" AND "transaction"."workspaceId" = 7',
        sort: 'ORDER BY "transaction"."blockNumber" DESC'
    },
    'contract token transfers': {
        list: orderBy => contract.getTokenTransfers(1, 10, orderBy, 'DESC'),
        join: 'INNER JOIN "transactions" AS "transaction" ON "TokenTransfer"."transactionId" = "transaction"."id" AND "transaction"."workspaceId" = 7',
        sort: 'ORDER BY "transaction"."blockNumber" DESC'
    },
    'contract events': {
        list: orderBy => contract.getFilteredLogs(null, 1, 10, orderBy, 'DESC'),
        join: 'INNER JOIN "transactions" AS "receipt->transaction" ON "receipt"."transactionId" = "receipt->transaction"."id" AND "receipt->transaction"."workspaceId" = 7',
        sort: 'ORDER BY "receipt->transaction"."blockNumber" DESC'
    }
};

describe.each(Object.entries(LISTS))('%s', (_, { list, join, sort }) => {
    it('joins the transaction on the explorer, as required', async () => {
        expect(await sqlOf(() => list(undefined))).toContain(join);
    });

    it.each([undefined, 'id', 'timestamp', 'blockNumber'])('sorts %s by the block of the transaction', async orderBy => {
        expect(await sqlOf(() => list(orderBy))).toContain(sort);
    });
});

describe('address token transfers', () => {
    it('excludes native-token transfers with a range an index can use', async () => {
        const sql = await sqlOf(() => workspace.getFilteredAddressTokenTransfers(ADDRESS));

        expect(sql).toContain(`("TokenTransfer"."token" < '${NATIVE}' OR "TokenTransfer"."token" > '${NATIVE}')`);
        expect(sql).not.toContain('!=');
    });
});

describe('address token transfer count', () => {
    it('compares the address in lower case, as it is stored', async () => {
        query.mockResolvedValueOnce([{ count: 0 }]);

        await workspace.countAddressTokenTransfers('0x00000000000000000000000000000000000000AA');

        expect(query.mock.calls[0][1].replacements.address).toEqual(ADDRESS);
    });
});

describe('contract events', () => {
    it('also requires the receipt', async () => {
        const sql = await sqlOf(() => contract.getFilteredLogs(null));

        expect(sql).toContain('INNER JOIN "transaction_receipts" AS "receipt" ON "TransactionLog"."transactionReceiptId" = "receipt"."id"');
    });
});

describe('transactions', () => {
    const sorted = column => `ORDER BY "Transaction"."${column}" ASC`;

    it.each(['blockNumber', 'from', 'to', 'hash'])('sorts by %s', async orderBy => {
        expect(await sqlOf(() => workspace.getFilteredTransactions(1, 10, 'ASC', orderBy))).toContain(sorted(orderBy));
    });

    it.each(['timestamp', 'value', 'gasPrice', 'nope'])('sorts by block number when asked for %s', async orderBy => {
        expect(await sqlOf(() => workspace.getFilteredTransactions(1, 10, 'ASC', orderBy))).toContain(sorted('blockNumber'));
    });

    it('sorts the transactions of an address the same way', async () => {
        expect(await sqlOf(() => workspace.getFilteredTransactions(1, 10, 'ASC', 'value', ADDRESS))).toContain(sorted('blockNumber'));
    });
});
