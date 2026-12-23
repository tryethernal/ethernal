const { Sequelize, DataTypes } = require('sequelize');
const defineOrbitBatch = require('../../models/orbitBatch');

describe('OrbitBatch.getFilteredTransactions', () => {
    const sequelize = new Sequelize({ dialect: 'postgres', logging: false });
    const OrbitBatch = defineOrbitBatch(sequelize, DataTypes);

    it.each([
        ['asc', 'ASC'],
        ['DESC', 'DESC'],
        ['sideways', 'DESC'],
        [['asc', 'x'], 'DESC'],
        [undefined, 'DESC']
    ])('sorts %p as %s', async (order, expected) => {
        const query = jest.spyOn(sequelize, 'query').mockResolvedValue([]);

        await OrbitBatch.build({ id: 1, workspaceId: 1 }).getFilteredTransactions(1, 10, order);

        const direction = query.mock.calls[0][0].match(/ORDER BY t\."blockNumber" (.*)/)[1].trim();
        expect(direction).toBe(expected);
        query.mockRestore();
    });
});
