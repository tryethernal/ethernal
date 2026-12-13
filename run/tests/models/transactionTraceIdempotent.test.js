/**
 * @fileoverview Tests that Transaction#safeCreateTransactionTrace is idempotent.
 *
 * Browser sync and `ethernal listen` can both POST the trace of the same transaction.
 * The second store must not insert trace steps, native transfers or transfer events again,
 * and two concurrent stores must not both pass the "already traced?" check.
 *
 * The models are registered on an unconnected Sequelize instance. The data layer is replaced by
 * an in-memory fake: `TransactionTraceStep.bulkCreate` appends to an array, and
 * `Transaction.findOne({ ..., lock })` behaves like a row lock held until the surrounding
 * database transaction ends, so a second caller waits for the first one to finish.
 */

jest.mock('../../lib/pusher');
jest.mock('../../lib/logger');

const { Sequelize, DataTypes } = require('sequelize');
const transactionFactory = require('../../models/transaction');

const WORKSPACE_ID = 7;
const TX_ID = 42;
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const FROM = '0x00000000000000000000000000000000000000aa';
const TO = '0x00000000000000000000000000000000000000bb';
const INNER = '0x00000000000000000000000000000000000000cc';

const STEPS = [
    { op: 'CALL', address: TO, depth: 1, value: '5', input: '0x', returnData: '0x' },
    { op: 'CALL', address: INNER, depth: 2, value: '0', input: '0x01', returnData: '0x' }
];

/**
 * Builds the model with an in-memory fake of the tables touched by safeCreateTransactionTrace.
 * @returns {{ transaction: Object, db: { steps: Object[], transfers: Object[], events: Object[] }, sequelize: Object }}
 */
const build = () => {
    const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
    const Transaction = transactionFactory(sequelize, DataTypes);
    const stand = (name, table) => sequelize.define(name, { workspaceId: DataTypes.INTEGER }, { tableName: table, timestamps: false });
    const TokenTransfer = stand('TokenTransfer', 'token_transfers');
    const TokenTransferEvent = stand('TokenTransferEvent', 'token_transfer_events');
    const Contract = stand('Contract', 'contracts');
    const TransactionTraceStep = stand('TransactionTraceStep', 'transaction_trace_steps');

    const db = { steps: [], transfers: [], events: [] };

    // Row lock emulation: held from findOne(lock) until the transaction callback settles.
    let rowLockTail = Promise.resolve();
    jest.spyOn(sequelize, 'transaction').mockImplementation(async callback => {
        const tx = { LOCK: { UPDATE: 'UPDATE' }, releaseLock: null };
        try {
            return await callback(tx);
        } finally {
            if (tx.releaseLock) tx.releaseLock();
        }
    });
    jest.spyOn(Transaction, 'findOne').mockImplementation(async (options = {}) => {
        if (options.lock && options.transaction) {
            const previous = rowLockTail;
            let release;
            rowLockTail = new Promise(resolve => { release = resolve; });
            options.transaction.releaseLock = release;
            await previous;
        }
        return { id: options.where && options.where.id };
    });

    jest.spyOn(TransactionTraceStep, 'findAll').mockImplementation(async () => {
        // Let other callers interleave here, as a real query round trip would
        await new Promise(resolve => setImmediate(resolve));
        return [...db.steps];
    });
    jest.spyOn(TransactionTraceStep, 'bulkCreate').mockImplementation(async rows => {
        await new Promise(resolve => setImmediate(resolve));
        const created = rows.map((row, i) => ({ id: db.steps.length + i + 1, ...row }));
        db.steps.push(...created);
        return created;
    });
    jest.spyOn(TokenTransfer, 'bulkCreate').mockImplementation(async rows => {
        const created = rows.map((row, i) => ({ id: db.transfers.length + i + 1, ...row }));
        db.transfers.push(...created);
        return created;
    });
    jest.spyOn(TokenTransferEvent, 'bulkCreate').mockImplementation(async rows => {
        db.events.push(...rows);
        return rows;
    });
    jest.spyOn(Contract, 'bulkCreate').mockResolvedValue([]);

    const transaction = Transaction.build({
        id: TX_ID,
        workspaceId: WORKSPACE_ID,
        to: TO,
        from: FROM,
        blockNumber: 1,
        timestamp: new Date('2026-01-01T00:00:00Z')
    }, { isNewRecord: false });

    return { transaction, db, sequelize };
};

describe('Transaction#safeCreateTransactionTrace idempotency', () => {
    afterEach(() => jest.restoreAllMocks());

    it('Should store the steps, native transfer and transfer event the first time', async () => {
        const { transaction, db } = build();

        const steps = await transaction.safeCreateTransactionTrace(STEPS);

        expect(steps).toHaveLength(2);
        expect(db.steps).toHaveLength(2);
        expect(db.transfers).toEqual([expect.objectContaining({ token: NATIVE, amount: '5', src: TO, dst: TO })]);
        expect(db.events).toHaveLength(1);
    });

    it('Should not create anything when the transaction already has trace steps, and return them', async () => {
        const { transaction, db } = build();
        const first = await transaction.safeCreateTransactionTrace(STEPS);

        const second = await transaction.safeCreateTransactionTrace(STEPS);

        expect(db.steps).toHaveLength(2);
        expect(db.transfers).toHaveLength(1);
        expect(db.events).toHaveLength(1);
        expect(second.map(s => s.id)).toEqual(first.map(s => s.id));
    });

    it('Should create the trace only once when two stores run concurrently', async () => {
        const { transaction, db } = build();

        const [a, b] = await Promise.all([
            transaction.safeCreateTransactionTrace(STEPS),
            transaction.safeCreateTransactionTrace(STEPS)
        ]);

        expect(db.steps).toHaveLength(2);
        expect(db.transfers).toHaveLength(1);
        expect(db.events).toHaveLength(1);
        expect(a.map(s => s.id)).toEqual(b.map(s => s.id));
    });
});
