/**
 * @fileoverview SQL of the default public lists: the joined transaction is filtered on the explorer and the
 * sort goes through a block number that a per-explorer index covers (the transaction's, or for events the
 * event's own), with the row id as last sort key so that pages never overlap. The real models are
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

const sequelize = new Sequelize({ dialect: 'postgres', logging: false });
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

const TRANSACTION_JOIN = 'INNER JOIN "transactions" AS "transaction" ON "TokenTransfer"."transactionId" = "transaction"."id" AND "transaction"."workspaceId" = 7';

const LISTS = {
    'address token transfers': {
        list: (orderBy, order = 'DESC') => workspace.getFilteredAddressTokenTransfers(ADDRESS, 1, 10, orderBy, order),
        join: TRANSACTION_JOIN,
        sort: order => `ORDER BY "transaction"."blockNumber" ${order}, "TokenTransfer"."id" ${order}`
    },
    'contract token transfers': {
        list: (orderBy, order = 'DESC') => contract.getTokenTransfers(1, 10, orderBy, order),
        join: TRANSACTION_JOIN,
        sort: order => `ORDER BY "transaction"."blockNumber" ${order}, "TokenTransfer"."id" ${order}`
    },
    'contract events': {
        list: (orderBy, order = 'DESC') => contract.getFilteredLogs(null, 1, 10, orderBy, order),
        join: 'INNER JOIN "transactions" AS "receipt->transaction" ON "receipt"."transactionId" = "receipt->transaction"."id" AND "receipt->transaction"."workspaceId" = 7',
        sort: order => `ORDER BY "TransactionLog"."blockNumber" ${order}, "TransactionLog"."id" ${order}`
    }
};

describe.each(Object.entries(LISTS))('%s', (_, { list, join, sort }) => {
    it('joins the transaction on the explorer, as required', async () => {
        expect(await sqlOf(() => list(undefined))).toContain(join);
    });

    it.each([undefined, 'id', 'timestamp', 'blockNumber'])('sorts %s by block number, then row id, both ways', async orderBy => {
        expect(await sqlOf(() => list(orderBy, 'DESC'))).toContain(sort('DESC'));
        expect(await sqlOf(() => list(orderBy, 'ASC'))).toContain(sort('ASC'));
    });
});

describe('address token transfers', () => {
    it('excludes native-token transfers with a range an index can use', async () => {
        const sql = await sqlOf(() => workspace.getFilteredAddressTokenTransfers(ADDRESS));

        expect(sql).toContain(`("TokenTransfer"."token" < '${NATIVE}' OR "TokenTransfer"."token" > '${NATIVE}')`);
        expect(sql).not.toContain('!=');
    });

    it('breaks the ties of another sort field with the row id', async () => {
        const sql = await sqlOf(() => workspace.getFilteredAddressTokenTransfers(ADDRESS, 1, 10, 'src', 'ASC'));

        expect(sql).toContain('ORDER BY "TokenTransfer"."src" ASC, "TokenTransfer"."id" ASC');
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

    it('breaks the ties of another sort field with the row id', async () => {
        const sql = await sqlOf(() => contract.getFilteredLogs(null, 1, 10, 'logIndex', 'ASC'));

        expect(sql).toContain('ORDER BY "TransactionLog"."logIndex" ASC, "TransactionLog"."id" ASC');
    });
});

describe('transactions', () => {
    /**
     * The sort by a column, then row id.
     * @param {string} column - Sort column
     * @param {string} [order='ASC'] - Direction of both keys
     * @returns {string} The ORDER BY clause
     */
    const sorted = (column, order = 'ASC') => `ORDER BY "Transaction"."${column}" ${order}, "Transaction"."id" ${order}`;

    it.each(['ASC', 'DESC'])('sorts by block number, then row id, %s', async order => {
        expect(await sqlOf(() => workspace.getFilteredTransactions(1, 10, order, 'blockNumber'))).toContain(sorted('blockNumber', order));
    });

    // One address can hold a large share of the rows: ordering them by id would read them all
    describe.each(['from', 'to', 'hash'])('sorted by %s', column => {
        it.each(['ASC', 'DESC'])('does not add the row id, %s', async order => {
            for (const address of [undefined, ADDRESS]) {
                const sql = await sqlOf(() => workspace.getFilteredTransactions(1, 10, order, column, address));

                expect(sql).toContain(`ORDER BY "Transaction"."${column}" ${order} LIMIT 10`);
            }
        });
    });

    it.each(['timestamp', 'value', 'gasPrice', 'nope'])('sorts by block number when asked for %s', async orderBy => {
        expect(await sqlOf(() => workspace.getFilteredTransactions(1, 10, 'ASC', orderBy))).toContain(sorted('blockNumber'));
    });

    it('sorts the transactions of an address the same way', async () => {
        expect(await sqlOf(() => workspace.getFilteredTransactions(1, 10, 'ASC', 'value', ADDRESS))).toContain(sorted('blockNumber'));
    });
});

describe('contract events filtered by signature', () => {
    const SIGNATURE = '0x' + 'ab'.repeat(32);

    it('keeps the logs of the signature only, inside the explorer and in block order', async () => {
        const sql = await sqlOf(() => contract.getFilteredLogs(SIGNATURE));

        expect(sql).toContain(`"TransactionLog"."topics"[1] = '${SIGNATURE}'`);
        expect(sql).not.toContain('@>');
        expect(sql).toContain('AND "TransactionLog"."workspaceId" = "contract"."workspaceId"');
        expect(sql).toContain('"TransactionLog"."workspaceId" = 7');
        expect(sql).toContain('ORDER BY "TransactionLog"."blockNumber" DESC, "TransactionLog"."id" DESC');
    });

    it('does not filter on the topics without a signature', async () => {
        const sql = await sqlOf(() => contract.getFilteredLogs(undefined));

        expect(sql).not.toContain('"topics"[1]');
        expect(sql).not.toContain('@>');
    });
});

describe('workspace token transfers sorted by amount', () => {
    it.each([['asc', 'asc'], ['ASC', 'ASC'], ['desc', 'desc'], [undefined, 'DESC'], ['asc, 1', 'DESC']])(
        'applies the direction %s as %s', async (order, applied) => {
            const sql = await sqlOf(() => workspace.getFilteredTokenTransfers(1, 10, 'amount', order));

            expect(sql).toContain(`ORDER BY "tte"."amount"::numeric ${applied} LIMIT`);
        });
});
