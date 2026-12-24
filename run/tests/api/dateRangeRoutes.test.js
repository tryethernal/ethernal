/**
 * @fileoverview Checks that every date-based read route normalises its date range.
 */

jest.mock('ioredis');
require('../mocks/lib/queue');
require('../mocks/models');
require('../mocks/lib/firebase');
require('../mocks/middlewares/workspaceAuth');
const db = require('../../lib/firebase');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const ROUTES = [
    ['/api/stats/transactionFeeHistory', 'getTransactionFeeHistory'],
    ['/api/stats/blockSizeHistory', 'getBlockSizeHistory'],
    ['/api/stats/blockTimeHistory', 'getBlockTimeHistory'],
    ['/api/stats/transactions', 'getTransactionVolume'],
    ['/api/stats/tokenTransferVolume', 'getTokenTransferVolume'],
    ['/api/stats/uniqueWalletCount', 'getUniqueWalletCount'],
    ['/api/stats/cumulativeWalletCount', 'getCumulativeWalletCount'],
    ['/api/stats/deployedContractCount', 'getDeployedContractCount'],
    ['/api/stats/cumulativeDeployedContractCount', 'getCumulativeDeployedContractCount'],
    ['/api/stats/averageGasPrice', 'getAverageGasPrice'],
    ['/api/stats/averageTransactionFee', 'getAverageTransactionFee'],
    ['/api/gas/priceHistory', 'getGasPriceHistory'],
    ['/api/gas/limitHistory', 'getGasLimitHistory'],
    ['/api/gas/utilizationRatioHistory', 'getGasUtilizationRatioHistory'],
    ['/api/addresses/0x123/tokenTransferHistory', 'getAddressTokenTransferHistory'],
    ['/api/addresses/0x123/spentTransactionFeeHistory', 'getAddressSpentTransactionFeeHistory'],
    ['/api/addresses/0x123/transactionHistory', 'getAddressTransactionHistory'],
    ['/api/faucets/1/tokenVolume', 'getFaucetTokenVolume'],
    ['/api/faucets/1/requestVolume', 'getFaucetRequestVolume'],
    ['/api/contracts/0x123/holderHistory', 'getTokenHolderHistory'],
    ['/api/contracts/0x123/circulatingSupply', 'getTokenCirculatingSupply']
];

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(db, 'getFaucet').mockResolvedValue({ id: 1, explorer: { workspace: { id: 1 } } });
});

describe.each(ROUTES)('GET %s', (route, query) => {
    it('turns an oversized range into all time up to today', async () => {
        jest.spyOn(db, query).mockResolvedValue([]);
        const today = new Date().toISOString().slice(0, 10);

        await request.get(`${route}?from=0001-01-01&to=9999-12-31`).expect(200);

        expect(db[query].mock.calls[0]).toEqual(expect.arrayContaining(['1970-01-01T00:00:00.000Z', `${today}T23:59:59.999Z`]));
    });

    it('answers 400 to an invalid date without querying', async () => {
        jest.spyOn(db, query).mockResolvedValue([]);

        await request.get(`${route}?from=nope&to=2024-01-01`).expect(400, 'Invalid date.');

        expect(db[query]).not.toHaveBeenCalled();
    });
});
