require('../mocks/lib/logger');
require('../mocks/models');

const { Explorer, OpDeposit } = require('../mocks/models');
const storeOpDeposit = require('../../jobs/storeOpDeposit');

const data = {
    workspaceId: 101,
    l1BlockNumber: 55,
    l1TransactionHash: '0xABC',
    l1TransactionId: 9,
    from: '0xfrom',
    to: '0xto',
    value: '1000',
    gasLimit: '21000',
    data: '0x',
    isCreation: false,
    timestamp: new Date('2026-12-01T10:00:00.000Z')
};

const syncingExplorer = { workspaceId: 101, shouldSync: true, syncStoppedAt: null, stripeSubscription: { id: 1 } };

beforeEach(() => {
    jest.clearAllMocks();
    Explorer.findAll.mockResolvedValue([syncingExplorer]);
    OpDeposit.findOne.mockResolvedValue(null);
    OpDeposit.create.mockResolvedValue({ id: 1 });
});

describe('storeOpDeposit', () => {
    it('Should store the deposit when the explorer is syncing', async () => {
        const res = await storeOpDeposit({ data });

        expect(OpDeposit.create).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 101, l1TransactionHash: '0xABC', status: 'pending' }));
        expect(res).toEqual({ id: 1 });
    });

    it('Should skip, without failing, when the explorer is not syncing (no subscription, sync stopped)', async () => {
        Explorer.findAll.mockResolvedValue([{ ...syncingExplorer, shouldSync: false, stripeSubscription: null, syncStoppedAt: new Date() }]);

        const res = await storeOpDeposit({ data });

        expect(res).toEqual('Explorer is not syncing');
        expect(OpDeposit.findOne).not.toHaveBeenCalled();
        expect(OpDeposit.create).not.toHaveBeenCalled();
    });

    it('Should throw on missing parameters, even when the explorer is not syncing', async () => {
        Explorer.findAll.mockResolvedValue([]);

        await expect(storeOpDeposit({ data: { ...data, from: undefined } })).rejects.toThrow('Missing required parameters');
        await expect(storeOpDeposit({ data: { ...data, workspaceId: undefined } })).rejects.toThrow('Missing required parameters');
    });
});
