/**
 * @fileoverview "All time" gas histories start at the first block instead of 1970.
 * The model is built against an unconnected Sequelize instance: nothing here runs a query.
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

const ALL_TIME = '1970-01-01T00:00:00.000Z';
const TO = '2024-02-01T00:00:00.000Z';
const FIRST_BLOCK = new Date('2023-06-15T10:00:00.000Z');

describe.each([
    'getGasPriceHistory',
    'getGasLimitHistory',
    'getGasUtilizationRatioHistory'
])('Workspace#%s', (method) => {
    const workspace = Workspace.build({ id: 1 });
    let query;

    beforeEach(() => {
        query = jest.spyOn(sequelize, 'query').mockResolvedValue([]);
        workspace.getBlocks = jest.fn().mockResolvedValue([{ timestamp: FIRST_BLOCK }]);
    });
    afterEach(() => query.mockRestore());

    it('starts an all time range at the first block', async () => {
        await workspace[method](ALL_TIME, TO);

        expect(query.mock.calls[0][1].replacements).toEqual({ workspaceId: 1, from: FIRST_BLOCK, to: TO });
    });

    it('keeps an explicit start date', async () => {
        await workspace[method]('2024-01-01T00:00:00.000Z', TO);

        expect(query.mock.calls[0][1].replacements.from).toEqual(new Date('2024-01-01T00:00:00.000Z'));
    });

    it('returns nothing for all time when there is no block', async () => {
        workspace.getBlocks.mockResolvedValue([]);

        await expect(workspace[method](ALL_TIME, TO)).resolves.toEqual([]);
        expect(query).not.toHaveBeenCalled();
    });
});

describe.each([
    'getAddressTransactionHistory',
    'getAddressSpentTransactionFeeHistory'
])('Workspace#%s', (method) => {
    const workspace = Workspace.build({ id: 1 });
    let query;

    beforeEach(() => {
        query = jest.spyOn(sequelize, 'query').mockResolvedValue([]);
        workspace.getBlocks = jest.fn().mockResolvedValue([{ timestamp: FIRST_BLOCK }]);
    });
    afterEach(() => query.mockRestore());

    // These queries group by day and compare the day's midnight with the start date
    it('includes the first block\'s day in an all time range', async () => {
        await workspace[method]('0x123', ALL_TIME, TO);

        expect(query.mock.calls[0][1].replacements.from).toEqual(new Date('2023-06-15T00:00:00.000Z'));
    });

    it('keeps an explicit start date', async () => {
        await workspace[method]('0x123', '2024-01-01T00:00:00.000Z', TO);

        expect(query.mock.calls[0][1].replacements.from).toEqual(new Date('2024-01-01T00:00:00.000Z'));
    });
});
