/**
 * @fileoverview Tests for Transaction#safeCreateTransactionTrace: every positive step value becomes a native-token
 * transfer, and the amount must be exact whatever format the trace was pushed in (hosted backend: decimal string;
 * browser sync: decimal string; CLI: BigNumber JSON or hex string or a plain number).
 *
 * The model is built against an unconnected Sequelize instance, with the models it writes to stubbed.
 */

jest.mock('../../lib/pusher');
jest.mock('../../lib/logger');

const { Sequelize, DataTypes } = require('sequelize');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Transaction = require('../../models/transaction')(sequelize, DataTypes);

const A = '0x00000000000000000000000000000000000000a1';
const B = '0x00000000000000000000000000000000000000b2';
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

describe('Transaction#safeCreateTransactionTrace', () => {
    let transaction, tokenTransferBulkCreate, tokenTransferEventBulkCreate, stepBulkCreate;

    beforeEach(() => {
        tokenTransferBulkCreate = jest.fn(async rows => rows.map((row, i) => ({ id: i + 1, ...row })));
        tokenTransferEventBulkCreate = jest.fn().mockResolvedValue([]);
        stepBulkCreate = jest.fn(async rows => rows);
        sequelize.transaction = jest.fn(async callback => callback({ LOCK: { UPDATE: 'UPDATE' } }));
        sequelize.models = {
            TokenTransfer: { bulkCreate: tokenTransferBulkCreate },
            TokenTransferEvent: { bulkCreate: tokenTransferEventBulkCreate },
            Contract: { bulkCreate: jest.fn().mockResolvedValue([]) },
            Transaction: { findByPk: jest.fn().mockResolvedValue({ id: 1 }) },
            TransactionTraceStep: { bulkCreate: stepBulkCreate, findAll: jest.fn().mockResolvedValue([]) }
        };
        transaction = Transaction.build({ id: 1, workspaceId: 2, to: A, blockNumber: 10, timestamp: new Date() });
    });

    /**
     * Builds a CALL trace step with the supplied value.
     * @param {*} value - Amount in wei, in the format being tested
     * @returns {Object} CALL trace step
     */
    const step = value => ({ op: 'CALL', address: B, depth: 1, input: '0x', returnData: '0x', value });

    /**
     * Stores one step and returns the native transfers and trace steps that were written.
     * @param {*} value - Step value, in whatever format the pusher used
     * @returns {Promise<Object>} { transfers, steps }
     */
    const store = async value => {
        await transaction.safeCreateTransactionTrace([step(value)]);
        return { transfers: tokenTransferBulkCreate.mock.calls[0][0], steps: stepBulkCreate.mock.calls[0][0] };
    };

    it('Should create a transfer with the exact amount of a decimal string above 2^53 wei', async () => {
        const { transfers, steps } = await store('1500000000000000001');

        expect(transfers).toHaveLength(1);
        expect(transfers[0]).toMatchObject({ src: A, dst: B, token: NATIVE, amount: '1500000000000000001' });
        expect(steps[0].value).toBe('1500000000000000001');
    });

    it('Should keep many significant digits exact', async () => {
        const { transfers, steps } = await store('123456789012345678901234567890');

        expect(transfers[0].amount).toBe('123456789012345678901234567890');
        expect(steps[0].value).toBe('123456789012345678901234567890');
    });

    it('Should read a hex string value exactly (1.5 ETH + 1 wei)', async () => {
        const { transfers, steps } = await store('0x14d1120d7b160001');

        expect(transfers[0].amount).toBe('1500000000000000001');
        expect(steps[0].value).toBe('1500000000000000001');
    });

    it('Should read a BigNumber serialised as JSON ({ type, hex }) exactly', async () => {
        const { transfers, steps } = await store({ type: 'BigNumber', hex: '0x14d1120d7b160001' });

        expect(transfers[0].amount).toBe('1500000000000000001');
        expect(steps[0].value).toBe('1500000000000000001');
    });

    it('Should read a BigNumber serialised as JSON ({ _hex, _isBigNumber }) exactly', async () => {
        const { transfers, steps } = await store({ _hex: '0x14d1120d7b160001', _isBigNumber: true });

        expect(transfers[0].amount).toBe('1500000000000000001');
        expect(steps[0].value).toBe('1500000000000000001');
    });

    it('Should read a plain number and a number in e-notation', async () => {
        expect((await store(1000000000000000000)).transfers[0].amount).toBe('1000000000000000000');
        tokenTransferBulkCreate.mockClear();
        stepBulkCreate.mockClear();
        expect((await store('1.5e21')).transfers[0].amount).toBe('1500000000000000000000');
    });

    it('Should create no transfer for a zero or missing value, and keep the step', async () => {
        for (const value of [null, undefined, '0', '0x0', '0x']) {
            tokenTransferBulkCreate.mockClear();
            stepBulkCreate.mockClear();
            const { transfers, steps } = await store(value);

            expect(transfers).toEqual([]);
            expect(steps).toHaveLength(1);
        }
    });

    it('Should fail loudly on a value that is not a number', async () => {
        await expect(transaction.safeCreateTransactionTrace([step('not a number')])).rejects.toThrow();
        expect(stepBulkCreate).not.toHaveBeenCalled();
    });
});
