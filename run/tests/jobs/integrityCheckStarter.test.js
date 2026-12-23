const { Explorer } = require('../mocks/models');
const { sequelize } = require('../../models');
require('../mocks/lib/queue');

const { enqueue } = require('../../lib/queue');
const integrityCheckStarter = require('../../jobs/integrityCheckStarter');

beforeEach(() => jest.clearAllMocks());

describe('integrityCheckStarter', () => {
    it('Should enqueue integrity check processes if integrityCheck start number is set', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([
            {
                id: 2,
                workspaceId: 2,
                workspace: {
                    integrityCheckStarterBlockNumber: 5
                }
            }
        ]);

        await integrityCheckStarter({});

        expect(enqueue).toHaveBeenNthCalledWith(1, 'integrityCheck', 'integrityCheck-2', {
            workspaceId: 2,
        });
    });

    it('Should restart the backfills that are due', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([]);
        sequelize.query.mockResolvedValueOnce([{ id: 7, workspaceId: 2, pass: 3 }]);

        await integrityCheckStarter({});

        expect(enqueue).toHaveBeenCalledWith('batchBlockSync', 'batchBlockSync-backfill-7-3', { workspaceId: 2, backfillId: 7, pass: 3 });
    });

    it('Should still run integrity checks, and fail, if the backfill lookup fails', async () => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValueOnce([{ workspaceId: 2 }]);
        sequelize.query.mockRejectedValueOnce(new Error('db down'));

        await expect(integrityCheckStarter({})).rejects.toThrow('db down');
        expect(enqueue).toHaveBeenCalledWith('integrityCheck', 'integrityCheck-2', { workspaceId: 2 });
    });
});
