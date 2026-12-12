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

    it('Should store the deposit when sync is switched off for another reason (sync off, subscription, no marker)', async () => {
        Explorer.findAll.mockResolvedValue([{ ...syncingExplorer, shouldSync: false }]);

        const res = await storeOpDeposit({ data });

        expect(res).toEqual({ id: 1 });
        expect(OpDeposit.create).toHaveBeenCalled();
    });

    it('Should store the deposit when there is no subscription and no marker (the plan has not ended)', async () => {
        Explorer.findAll.mockResolvedValue([{ ...syncingExplorer, stripeSubscription: null }]);

        const res = await storeOpDeposit({ data });

        expect(res).toEqual({ id: 1 });
        expect(OpDeposit.create).toHaveBeenCalled();
    });

    it('Should store the deposit when there is a subscription, even if the marker is still set', async () => {
        Explorer.findAll.mockResolvedValue([{ ...syncingExplorer, syncStoppedAt: new Date() }]);

        const res = await storeOpDeposit({ data });

        expect(res).toEqual({ id: 1 });
        expect(OpDeposit.create).toHaveBeenCalled();
    });

    it('Should throw on missing parameters, even when the explorer is not syncing', async () => {
        Explorer.findAll.mockResolvedValue([]);

        await expect(storeOpDeposit({ data: { ...data, from: undefined } })).rejects.toThrow('Missing required parameters');
        await expect(storeOpDeposit({ data: { ...data, workspaceId: undefined } })).rejects.toThrow('Missing required parameters');
    });
});
