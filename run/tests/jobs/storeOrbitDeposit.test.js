require('../mocks/lib/logger');
require('../mocks/models');

const { Explorer, OrbitDeposit } = require('../mocks/models');
const storeOrbitDeposit = require('../../jobs/storeOrbitDeposit');

const data = {
    workspaceId: 101,
    l1Block: 55,
    l1TransactionHash: '0xabc',
    messageIndex: 7,
    sender: '0xsender',
    timestamp: '1700000000'
};

const syncingExplorer = { workspaceId: 101, shouldSync: true, syncStoppedAt: null, stripeSubscription: { id: 1 } };

beforeEach(() => {
    jest.clearAllMocks();
    Explorer.findAll.mockResolvedValue([syncingExplorer]);
    OrbitDeposit.create.mockResolvedValue({ id: 1 });
});

describe('storeOrbitDeposit', () => {
    it('Should store the deposit when the explorer is syncing', async () => {
        const res = await storeOrbitDeposit({ data });

        expect(Explorer.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: [101] } }));
        expect(OrbitDeposit.create).toHaveBeenCalledWith(data);
        expect(res).toEqual({ id: 1 });
    });

    it('Should skip, without failing, when the explorer is not syncing (no subscription, sync stopped)', async () => {
        Explorer.findAll.mockResolvedValue([{ ...syncingExplorer, shouldSync: false, stripeSubscription: null, syncStoppedAt: new Date() }]);

        const res = await storeOrbitDeposit({ data });

        expect(res).toEqual('Explorer is not syncing');
        expect(OrbitDeposit.create).not.toHaveBeenCalled();
    });

    it('Should store the deposit when sync is switched off for another reason (sync off, subscription, no marker)', async () => {
        Explorer.findAll.mockResolvedValue([{ ...syncingExplorer, shouldSync: false }]);

        const res = await storeOrbitDeposit({ data });

        expect(res).toEqual({ id: 1 });
        expect(OrbitDeposit.create).toHaveBeenCalled();
    });

    it('Should store the deposit when there is no subscription and no marker (the plan has not ended)', async () => {
        Explorer.findAll.mockResolvedValue([{ ...syncingExplorer, stripeSubscription: null }]);

        const res = await storeOrbitDeposit({ data });

        expect(res).toEqual({ id: 1 });
        expect(OrbitDeposit.create).toHaveBeenCalled();
    });

    it('Should store the deposit when there is a subscription, even if the marker is still set', async () => {
        Explorer.findAll.mockResolvedValue([{ ...syncingExplorer, syncStoppedAt: new Date() }]);

        const res = await storeOrbitDeposit({ data });

        expect(res).toEqual({ id: 1 });
        expect(OrbitDeposit.create).toHaveBeenCalled();
    });

    it('Should skip when the explorer cannot be found', async () => {
        Explorer.findAll.mockResolvedValue([]);

        const res = await storeOrbitDeposit({ data });

        expect(res).toEqual('Explorer is not syncing');
        expect(OrbitDeposit.create).not.toHaveBeenCalled();
    });

    it('Should throw when the workspace id is missing', async () => {
        await expect(storeOrbitDeposit({ data: { ...data, workspaceId: undefined } })).rejects.toThrow('Missing workspaceId');
        expect(OrbitDeposit.create).not.toHaveBeenCalled();
    });
});
