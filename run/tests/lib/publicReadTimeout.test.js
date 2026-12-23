/**
 * @fileoverview Tests for the time limit on public reads: which data access functions run under it, and
 * how the API answers when Postgres cancels one. The Postgres side is covered by
 * tests/e2e/publicReadTimeout.e2e.js.
 */

require('../mocks/lib/logger');
jest.mock('../../models', () => ({
    Workspace: { findByPk: jest.fn() },
    sequelize: {
        query: jest.fn().mockResolvedValue([]),
        transaction: jest.fn(work => work({ id: 'tx' }))
    }
}));

const Sentry = require('@sentry/node');
const express = require('express');
const supertest = require('supertest');

const models = require('../../models');
const db = require('../../lib/firebase');
const { PublicReadTimeoutError, unmanagedError } = require('../../lib/errors');

const LISTS = [
    'getLatestGasConsumers',
    'getLatestGasSpenders',
    'getAddressTransactionTraceSteps',
    'getBlockTransactions',
    'getContractLogs',
    'getFaucetTransactionHistory',
    'getOpBatchBlocks',
    'getOpBatchTransactions',
    'getOrbitBatchBlocks',
    'getTokenTransfers',
    'getTransactionLogs',
    'getTransactionTokenBalanceChanges',
    'getTransactionTokenTransfers',
    'getWorkspaceBlocks',
    'getWorkspaceOrbitBatchTransactions',
    'getWorkspaceTokenTransfers',
    'getWorkspaceTransactionTraceSteps'
];

const DATE_CHARTS = [
    'getTransactionVolume',
    'getTokenTransferVolume',
    'getTokenCirculatingSupply',
    'getTokenHolderHistory',
    'getAverageGasPrice',
    'getAverageTransactionFee',
    'getUniqueWalletCount',
    'getCumulativeWalletCount',
    'getDeployedContractCount',
    'getCumulativeDeployedContractCount',
    'getFaucetRequestVolume',
    'getFaucetTokenVolume',
    'getGasPriceHistory',
    'getGasLimitHistory',
    'getGasUtilizationRatioHistory',
    'getBlockTimeHistory',
    'getBlockSizeHistory',
    'getTransactionFeeHistory',
    'getAddressTransactionHistory',
    'getAddressSpentTransactionFeeHistory',
    'getAddressTokenTransferHistory'
];

/**
 * A database error as Sequelize reports it.
 * @param {string} code - SQLSTATE
 * @returns {Error} The error
 */
const databaseError = code => Object.assign(new Error('database error'), { parent: { code } });

beforeEach(() => jest.clearAllMocks());

describe.each([
    ...LISTS.map(name => [name, 15000]),
    ...DATE_CHARTS.map(name => [name, 30000])
])('%s', (name, timeout) => {
    it(`runs under a ${timeout}ms statement timeout set inside its own transaction`, async () => {
        await db[name](1, 2, 3, 4, 5, 6).catch(() => {});

        expect(models.sequelize.transaction).toHaveBeenCalledTimes(1);
        expect(models.sequelize.query.mock.calls[0]).toEqual([`SET LOCAL statement_timeout = ${timeout}`, { transaction: { id: 'tx' } }]);
    });
});

describe.each([
    ['getWorkspaceTransactions', 'getFilteredTransactions', 'countTransactions', count => db.getWorkspaceTransactions(1, 1, 10, 'DESC', 'blockNumber', count)],
    ['getAddressTransactions', 'getFilteredTransactions', 'countTransactions', count => db.getAddressTransactions(1, '0xab', 1, 10, 'DESC', 'blockNumber', count)],
    ['getAddressTokenTransfers', 'getFilteredAddressTokenTransfers', 'countAddressTokenTransfers', count => db.getAddressTokenTransfers(1, '0xab', 1, 10, 'id', 'DESC', [], count)]
])('%s, rows and total', (_, list, count, read) => {
    let workspace, openTransactions, deepest;

    beforeEach(() => {
        openTransactions = 0;
        deepest = 0;
        models.sequelize.transaction.mockImplementation(async work => {
            deepest = Math.max(deepest, ++openTransactions);
            try {
                return await work({ id: 'tx' });
            } finally {
                openTransactions--;
            }
        });
        workspace = {
            [list]: jest.fn().mockResolvedValue([{ toJSON: () => ({ hash: '0x1' }) }]),
            [count]: jest.fn().mockResolvedValue(42)
        };
        models.Workspace.findByPk.mockResolvedValue(workspace);
    });

    it('reads them one after the other, each under its own 15s limit', async () => {
        await expect(read('true')).resolves.toEqual({ items: [{ hash: '0x1' }], total: 42 });

        expect(models.sequelize.query.mock.calls.map(([sql]) => sql))
            .toEqual(['SET LOCAL statement_timeout = 15000', 'SET LOCAL statement_timeout = 15000']);
        expect(deepest).toEqual(1);
    });

    it('returns the rows without a total when counting takes too long', async () => {
        workspace[count].mockRejectedValue(databaseError('57014'));

        await expect(read('true')).resolves.toStrictEqual({ items: [{ hash: '0x1' }], total: undefined });
    });

    it('fails when counting fails for another reason', async () => {
        const failure = databaseError('42P01');
        workspace[count].mockRejectedValue(failure);

        await expect(read('true')).rejects.toBe(failure);
    });

    it('reports a timeout when the rows take too long, without counting', async () => {
        workspace[list].mockRejectedValue(databaseError('57014'));

        await expect(read('true')).rejects.toBeInstanceOf(PublicReadTimeoutError);
        expect(workspace[count]).not.toHaveBeenCalled();
    });
});

describe('a cancelled public read', () => {
    it('is reported as a timeout', async () => {
        models.Workspace.findByPk.mockRejectedValueOnce(databaseError('57014'));

        await expect(db.getWorkspaceBlocks(1)).rejects.toBeInstanceOf(PublicReadTimeoutError);
    });

    it('leaves other database errors alone', async () => {
        const failure = databaseError('42P01');
        models.Workspace.findByPk.mockRejectedValueOnce(failure);

        await expect(db.getWorkspaceBlocks(1)).rejects.toBe(failure);
    });

    it('answers 503 "try again" without a crash report', async () => {
        const app = express();
        app.get('/slow', (req, res, next) => unmanagedError(new PublicReadTimeoutError(), req, next));

        await supertest(app).get('/slow').expect(503, 'This request took too long. Please try again.');

        expect(Sentry.setTags).not.toHaveBeenCalled();
        expect(Sentry.captureException).not.toHaveBeenCalled();
    });
});
