require('../mocks/lib/queue');
require('../mocks/lib/rpc');
require('../mocks/lib/lock');
require('../mocks/lib/utils');
require('../mocks/models');
require('../mocks/lib/firebase');
require('../mocks/middlewares/auth');
require('../mocks/middlewares/workspaceAuth');
const db = require('../../lib/firebase');
const workspaceAuth = require('../../middlewares/workspaceAuth');
const { ProviderConnector, WalletConnector } = require('../../lib/rpc');
const { validateBNString } = require('../../lib/utils');
const Lock = require('../../lib/lock');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/faucets';

beforeEach(() => {
    jest.clearAllMocks();
});

describe(`GET ${BASE_URL}/:id/transactionHistory`, () => {
    it('Should throw an error if could not find faucet', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(null);
        request.get(`${BASE_URL}/1/transactionHistory?from=2024-06-01&to=2024-06-10`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find faucet');
                done();
            });
    });

    it('Should return transaction history', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ id: 1, explorer: { workspace: { id: 1 } } });
        jest.spyOn(db, 'getFaucetTransactionHistory').mockResolvedValueOnce({ rows: [{ hash: '0x123' }], count: 1 });
        request.get(`${BASE_URL}/1/transactionHistory?from=2024-06-01&to=2024-06-10`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ transactions: [{ hash: '0x123' }], count: 1 });
                done();
            });
    });

    it('Should not return data of a faucet that belongs to another workspace', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ id: 1, explorer: { workspace: { id: 2 } } });

        const { status, text } = await request.get(`${BASE_URL}/1/transactionHistory?from=2024-06-01&to=2024-06-10`);

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(db.getFaucetTransactionHistory).not.toHaveBeenCalled();
    });
});

describe(`GET ${BASE_URL}/:id/tokenVolume`, () => {
    it('Should throw an error if could not find faucet', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(null);
        request.get(`${BASE_URL}/1/tokenVolume?from=2024-06-01&to=2024-06-10`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find faucet');
                done();
            });
    });

    it('Should return token volume', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ id: 1, explorer: { workspace: { id: 1 } } });
        jest.spyOn(db, 'getFaucetTokenVolume').mockResolvedValueOnce([{ amount: String(1 ** 18), date: '20124-06-10' }]);
        request.get(`${BASE_URL}/1/tokenVolume?from=2024-06-01&to=2024-06-10`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual([{ amount: String(1 ** 18), date: '20124-06-10' }]);
                done();
            });
    });

    it('Should not return data of a faucet that belongs to another workspace', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ id: 1, explorer: { workspace: { id: 2 } } });

        const { status, text } = await request.get(`${BASE_URL}/1/tokenVolume?from=2024-06-01&to=2024-06-10`);

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(db.getFaucetTokenVolume).not.toHaveBeenCalled();
    });
});

describe(`GET ${BASE_URL}/:id/requestVolume`, () => {
    it('Should throw an error if could not find faucet', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(null);
        request.get(`${BASE_URL}/1/requestVolume?from=2024-06-01&to=2024-06-10`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find faucet');
                done();
            });
    });

    it('Should return request volume', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ id: 1, explorer: { workspace: { id: 1 } } });
        jest.spyOn(db, 'getFaucetRequestVolume').mockResolvedValueOnce([{ count: 4, date: '20124-06-10' }]);
        request.get(`${BASE_URL}/1/requestVolume?from=2024-06-01&to=2024-06-10`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual([{ count: 4, date: '20124-06-10' }]);
                done();
            });
    });

    it('Should not return data of a faucet that belongs to another workspace', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ id: 1, explorer: { workspace: { id: 2 } } });

        const { status, text } = await request.get(`${BASE_URL}/1/requestVolume?from=2024-06-01&to=2024-06-10`);

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(db.getFaucetRequestVolume).not.toHaveBeenCalled();
    });
});

describe(`DELETE ${BASE_URL}/:id`, () => {
    it('Should delete the faucet and return 200', (done) => {
        jest.spyOn(db, 'deleteFaucet').mockResolvedValueOnce();
        request.delete(`${BASE_URL}/1`)
            .expect(200)
            .then(() => {
                done();
            });
    });
});

describe(`GET ${BASE_URL}/:id/privateKey`, () => {
    it('Should throw an error if not faucet admin', (done) => {
        jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(false);
        request.get(`${BASE_URL}/1/privateKey`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find faucet');
                done();
            });
    });

    it('Should throw an error if could not get private key', (done) => {
        jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(true);
        jest.spyOn(db, 'getFaucetPrivateKey').mockResolvedValueOnce(null);
        request.get(`${BASE_URL}/1/privateKey`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not get private key. Please retry.');
                done();
            });
    });

    it('Should return a 200 and private key', (done) => {
        jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(true);
        jest.spyOn(db, 'getFaucetPrivateKey').mockResolvedValueOnce('0x123');
        request.get(`${BASE_URL}/1/privateKey`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ privateKey: '0x123' });
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:id/drip`, () => {
    const faucetWorkspace = { id: 1, public: true, rpcServer: 'http://faucet-rpc' };

    it('Should throw an error if faucet does not exists', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(null);
        request.post(`${BASE_URL}/1/drip`)
            .send({ data: { address: '0x123', firebaseUserId: '123', workspace: 'My Workspace' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find faucet');
                done();
            });
    });

    it('Should throw an error if faucet is not active', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: false, explorer: { workspace: faucetWorkspace } });
        request.post(`${BASE_URL}/1/drip`)
            .send({ data: { address: '0x123', firebaseUserId: '123', workspace: 'My Workspace' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find faucet');
                done();
            });
    });

    it('Should throw an error if cooldown is not finished', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: true, explorer: { workspace: faucetWorkspace } });
        jest.spyOn(db, 'getFaucetCooldown').mockResolvedValueOnce(120);
        request.post(`${BASE_URL}/1/drip`)
            .send({ data: { address: '0x123', firebaseUserId: '123', workspace: 'My Workspace' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Too soon to claim more tokens for this address. Try again in 2 hours.');
                done();
            });
    });

    it('Should throw an error if there is already a request being processed for this address', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: true, explorer: { workspace: faucetWorkspace } });
        jest.spyOn(db, 'getFaucetCooldown').mockResolvedValueOnce(0);
        Lock.mockImplementationOnce(() => ({
            acquire: jest.fn().mockResolvedValue(false)
        }));
        request.post(`${BASE_URL}/1/drip`)
            .send({ data: { address: '0x123', firebaseUserId: '123', workspace: 'My Workspace' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('We are still processing a request for this address. Please try again in a few seconds.');
                done();
            });
    });

    it('Should throw an error if could not obtain faucet private key', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: true, explorer: { workspace: faucetWorkspace } });
        jest.spyOn(db, 'getFaucetCooldown').mockResolvedValueOnce(0);
        jest.spyOn(db, 'getFaucetPrivateKey').mockResolvedValueOnce(null);
        request.post(`${BASE_URL}/1/drip`)
            .send({ data: { address: '0x123', firebaseUserId: '123', workspace: 'My Workspace' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not obtain faucet private key. Please retry.');
                done();
            });
    });

    it('Should throw an error if unsuficient funds in the faucet', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: true, explorer: { workspace: faucetWorkspace } });
        jest.spyOn(db, 'getFaucetCooldown').mockResolvedValueOnce(0);
        jest.spyOn(db, 'getFaucetPrivateKey').mockResolvedValueOnce('0x123');
        WalletConnector.mockImplementationOnce(() => ({
            send: jest.fn().mockRejectedValue({ code: 'INSUFFICIENT_FUNDS' })
        }));
        request.post(`${BASE_URL}/1/drip`)
            .send({ data: { address: '0x123', firebaseUserId: '123', workspace: 'My Workspace' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Insufficient funds. Refill the faucet and try again.');
                done();
            });
    });

    it('Should throw an error if could not obtain tx hash', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: true, explorer: { workspace: faucetWorkspace } });
        jest.spyOn(db, 'getFaucetCooldown').mockResolvedValueOnce(0);
        jest.spyOn(db, 'getFaucetPrivateKey').mockResolvedValueOnce('0x123');
        WalletConnector.mockImplementationOnce(() => ({
            send: jest.fn().mockResolvedValue({})
        }));
        request.post(`${BASE_URL}/1/drip`)
            .send({ data: { address: '0x123', firebaseUserId: '123', workspace: 'My Workspace' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual("Couldn't create transaction. Please retry.");
                done();
            });
    });

    it('Should send tokens and return tx hash & cooldown', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: true, explorer: { workspace: faucetWorkspace } });
        jest.spyOn(db, 'getFaucetCooldown')
            .mockResolvedValueOnce(0)
            .mockResolvedValueOnce(120);
        jest.spyOn(db, 'getFaucetPrivateKey').mockResolvedValueOnce('0x123');
        request.post(`${BASE_URL}/1/drip`)
            .send({ data: { address: '0x123', firebaseUserId: '123', workspace: 'My Workspace' }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ hash: '0x123', cooldown: 120 });
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:id/drip workspace named by the request`, () => {
    const faucetOf = (overrides = {}, workspace = {}) => ({
        id: 1,
        active: true,
        amount: '1000',
        explorer: { id: 3, workspace: { id: 7, public: true, rpcServer: 'http://faucet-rpc', ...workspace } },
        ...overrides
    });
    const callerWorkspace = (workspace, authenticated) => workspaceAuth.mockImplementationOnce((req, res, next) => {
        req.query.firebaseUserId = '123';
        req.query.workspace = workspace;
        if (authenticated)
            req.query.authenticated = true;
        next();
    });
    const drip = () => request.post(`${BASE_URL}/1/drip`).send({ data: { address: '0xabc', firebaseUserId: '123', workspace: 'Named' }});

    beforeEach(() => {
        jest.spyOn(db, 'getFaucetCooldown').mockResolvedValue(0);
        jest.spyOn(db, 'getFaucetPrivateKey').mockResolvedValue('0xkey');
    });

    it('Should send through the RPC of the faucet, never the one of a merely claimed workspace', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf());
        callerWorkspace({ id: 1, public: true, rpcServer: 'http://attacker-rpc' }, false);

        const { status } = await drip();

        expect(status).toEqual(200);
        expect(WalletConnector).toHaveBeenCalledTimes(1);
        expect(WalletConnector).toHaveBeenCalledWith('http://faucet-rpc', '0xkey');
    });

    it('Should refuse a faucet of a private workspace named by a claimed public workspace', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf({}, { public: false }));
        callerWorkspace({ id: 1, public: true, rpcServer: 'http://attacker-rpc' }, false);

        const { status, text } = await drip();

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(WalletConnector).not.toHaveBeenCalled();
        expect(db.getFaucetPrivateKey).not.toHaveBeenCalled();
    });

    it('Should refuse an inactive faucet of another workspace to an authenticated caller', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf({ active: false }));
        callerWorkspace({ id: 1, public: true, rpcServer: 'http://attacker-rpc' }, true);

        const { status, text } = await drip();

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(WalletConnector).not.toHaveBeenCalled();
    });

    it('Should refuse an active faucet of a private workspace of another owner to an authenticated caller', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf({}, { public: false }));
        callerWorkspace({ id: 1, public: true, rpcServer: 'http://attacker-rpc' }, true);

        const { status, text } = await drip();

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(WalletConnector).not.toHaveBeenCalled();
    });

    it('Should serve an authenticated visitor of another explorer like an anonymous claim, through the faucet RPC', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf());
        callerWorkspace({ id: 1, public: true, rpcServer: 'http://other-rpc' }, true);

        const { status } = await drip();

        expect(status).toEqual(200);
        expect(WalletConnector).toHaveBeenCalledWith('http://faucet-rpc', '0xkey');
    });

    it('Should let the authenticated owner test an inactive faucet of their own workspace', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf({ active: false }, { public: false }));
        callerWorkspace({ id: 7, rpcServer: 'http://stale-rpc' }, true);

        const { status } = await drip();

        expect(status).toEqual(200);
        expect(WalletConnector).toHaveBeenCalledWith('http://faucet-rpc', '0xkey');
    });

    it('Should send an active faucet for its authenticated owner through the faucet RPC', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf());
        callerWorkspace({ id: 7, rpcServer: 'http://stale-rpc' }, true);

        const { status } = await drip();

        expect(status).toEqual(200);
        expect(WalletConnector).toHaveBeenCalledWith('http://faucet-rpc', '0xkey');
    });

    it('Should compare workspace ids across number and string types', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf({ active: false }, { id: '7' }));
        callerWorkspace({ id: 7 }, true);

        const { status } = await drip();

        expect(status).toEqual(200);
    });

    it('Should not let a claimed workspace (not authenticated) own an inactive faucet, even with the same id', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf({ active: false }));
        callerWorkspace({ id: 7, public: true, rpcServer: 'http://attacker-rpc' }, false);

        const { status } = await drip();

        expect(status).toEqual(400);
        expect(WalletConnector).not.toHaveBeenCalled();
    });
});

describe(`GET ${BASE_URL}/:id/* faucet owned through another workspace of the same user`, () => {
    // The request names workspace 1 (the caller's current workspace); the faucet lives in workspace 7
    const otherWorkspaceFaucet = (overrides = {}) => ({
        id: 1,
        active: true,
        address: '0x123',
        explorer: { workspace: { id: 7, rpcServer: 'rpc.com' }},
        ...overrides
    });
    const callerWorkspace = (authenticated) => workspaceAuth.mockImplementationOnce((req, res, next) => {
        req.query.firebaseUserId = '123';
        req.query.workspace = { id: 1, name: 'My Workspace' };
        req.query.authenticated = authenticated;
        next();
    });
    const routes = [
        ['transactionHistory', 'getFaucetTransactionHistory', { rows: [{ hash: '0x123' }], count: 1 }, { transactions: [{ hash: '0x123' }], count: 1 }],
        ['tokenVolume', 'getFaucetTokenVolume', [{ amount: '1', date: '2024-06-10' }], [{ amount: '1', date: '2024-06-10' }]],
        ['requestVolume', 'getFaucetRequestVolume', [{ count: 4, date: '2024-06-10' }], [{ count: 4, date: '2024-06-10' }]]
    ];

    routes.forEach(([route, dbFunction, dbResult, expected]) => {
        it(`Should serve ${route} to the authenticated owner of the faucet`, async () => {
            jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(otherWorkspaceFaucet());
            jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(true);
            jest.spyOn(db, dbFunction).mockResolvedValueOnce(dbResult);
            callerWorkspace(true);

            const { status, body } = await request.get(`${BASE_URL}/1/${route}?from=2024-06-01&to=2024-06-10`);

            expect(status).toEqual(200);
            expect(body).toEqual(expected);
            expect(db.ownFaucet).toHaveBeenCalledWith('123', 1);
        });

        it(`Should refuse ${route} to an authenticated user who does not own the faucet`, async () => {
            jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(otherWorkspaceFaucet());
            jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(false);
            callerWorkspace(true);

            const { status, text } = await request.get(`${BASE_URL}/1/${route}?from=2024-06-01&to=2024-06-10`);

            expect(status).toEqual(400);
            expect(text).toEqual('Could not find faucet');
            expect(db[dbFunction]).not.toHaveBeenCalled();
        });

        it(`Should refuse ${route} to a caller who is not authenticated, whatever the faucet owner`, async () => {
            jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(otherWorkspaceFaucet());
            jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(true);
            callerWorkspace(false);

            const { status, text } = await request.get(`${BASE_URL}/1/${route}?from=2024-06-01&to=2024-06-10`);

            expect(status).toEqual(400);
            expect(text).toEqual('Could not find faucet');
            expect(db.ownFaucet).not.toHaveBeenCalled();
            expect(db[dbFunction]).not.toHaveBeenCalled();
            db.ownFaucet.mockReset();
        });
    });

    it('Should return the balance of an inactive faucet to its authenticated owner, from the faucet RPC', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(otherWorkspaceFaucet({ active: false }));
        jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(true);
        ProviderConnector.mockImplementationOnce(() => ({
            getBalance: jest.fn().mockResolvedValueOnce('1234')
        }));
        callerWorkspace(true);

        const { status, body } = await request.get(`${BASE_URL}/1/balance`);

        expect(status).toEqual(200);
        expect(body).toEqual({ balance: '1234' });
        expect(ProviderConnector).toHaveBeenCalledWith('rpc.com');
    });

    it('Should refuse the balance to an authenticated user who does not own the faucet', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(otherWorkspaceFaucet());
        jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(false);
        callerWorkspace(true);

        const { status, text } = await request.get(`${BASE_URL}/1/balance`);

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(ProviderConnector).not.toHaveBeenCalled();
    });
});

describe(`POST ${BASE_URL}/:id/drip faucet owned through another workspace of the same user`, () => {
    const faucetOf = (overrides = {}, workspace = {}) => ({
        id: 1,
        active: false,
        amount: '1000',
        explorer: { id: 3, workspace: { id: 7, public: false, rpcServer: 'http://faucet-rpc', ...workspace } },
        ...overrides
    });
    const callerWorkspace = (authenticated) => workspaceAuth.mockImplementationOnce((req, res, next) => {
        req.query.firebaseUserId = '123';
        req.query.workspace = { id: 1, public: true, rpcServer: 'http://current-rpc' };
        req.query.authenticated = authenticated;
        next();
    });
    const drip = () => request.post(`${BASE_URL}/1/drip`).send({ data: { address: '0xabc', firebaseUserId: '123', workspace: 'Named' }});

    beforeEach(() => {
        jest.spyOn(db, 'getFaucetCooldown').mockResolvedValue(0);
        jest.spyOn(db, 'getFaucetPrivateKey').mockResolvedValue('0xkey');
    });

    it('Should let the authenticated owner test an inactive private faucet of another of their workspaces, through the faucet RPC', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf());
        jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(true);
        callerWorkspace(true);

        const { status } = await drip();

        expect(status).toEqual(200);
        expect(db.ownFaucet).toHaveBeenCalledWith('123', 1);
        expect(WalletConnector).toHaveBeenCalledWith('http://faucet-rpc', '0xkey');
    });

    it('Should refuse an authenticated user who does not own the inactive private faucet', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf());
        jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(false);
        callerWorkspace(true);

        const { status, text } = await drip();

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(WalletConnector).not.toHaveBeenCalled();
    });

    it('Should not let a merely claimed workspace make its user the owner', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(faucetOf());
        jest.spyOn(db, 'ownFaucet').mockResolvedValueOnce(true);
        callerWorkspace(false);

        const { status, text } = await drip();

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(db.ownFaucet).not.toHaveBeenCalled();
        expect(WalletConnector).not.toHaveBeenCalled();
        db.ownFaucet.mockReset();
    });
});

describe(`POST ${BASE_URL}/:id/drip without credentials (public explorer visitor)`, () => {
    const publicFaucet = (overrides = {}, workspace = {}) => ({
        id: 1,
        active: true,
        amount: '1000',
        explorer: { id: 3, workspace: { id: 7, public: true, rpcServer: 'http://public-rpc', ...workspace } },
        ...overrides
    });

    it('Should send tokens from the workspace of the faucet, without calling workspaceAuth', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(publicFaucet());
        jest.spyOn(db, 'getFaucetCooldown').mockResolvedValueOnce(0).mockResolvedValueOnce(120);
        jest.spyOn(db, 'getFaucetPrivateKey').mockResolvedValueOnce('0xkey');

        const { status, body } = await request.post(`${BASE_URL}/1/drip`).send({ data: { address: '0xabc' }});

        expect(status).toEqual(200);
        expect(body).toEqual({ hash: '0x123', cooldown: 120 });
        expect(workspaceAuth).not.toHaveBeenCalled();
        expect(WalletConnector).toHaveBeenCalledWith('http://public-rpc', '0xkey');
        expect(db.createFaucetDrip).toHaveBeenCalledWith('1', '0xabc', '1000', '0x123');
    });

    it('Should refuse a faucet of a private workspace', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(publicFaucet({}, { public: false }));

        const { status, text } = await request.post(`${BASE_URL}/1/drip`).send({ data: { address: '0xabc' }});

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(WalletConnector).not.toHaveBeenCalled();
        expect(db.getFaucetPrivateKey).not.toHaveBeenCalled();
    });

    it('Should refuse a faucet that is not active, even when the request claims to be authenticated', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(publicFaucet({ active: false }));

        const { status, text } = await request.post(`${BASE_URL}/1/drip?authenticated=true`).send({ data: { address: '0xabc' }});

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(WalletConnector).not.toHaveBeenCalled();
    });

    it('Should refuse a faucet whose explorer has no workspace information', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ id: 1, active: true, amount: '1000' });

        const { status } = await request.post(`${BASE_URL}/1/drip`).send({ data: { address: '0xabc' }});

        expect(status).toEqual(400);
        expect(WalletConnector).not.toHaveBeenCalled();
    });

    it('Should keep enforcing the cooldown', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(publicFaucet());
        jest.spyOn(db, 'getFaucetCooldown').mockResolvedValueOnce(120);

        const { status, text } = await request.post(`${BASE_URL}/1/drip`).send({ data: { address: '0xabc' }});

        expect(status).toEqual(400);
        expect(text).toEqual('Too soon to claim more tokens for this address. Try again in 2 hours.');
        expect(WalletConnector).not.toHaveBeenCalled();
    });

    it('Should keep requiring an address', async () => {
        const { status, text } = await request.post(`${BASE_URL}/1/drip`).send({ data: {}});

        expect(status).toEqual(400);
        expect(text).toEqual('Missing parameters');
    });
});

describe(`PUT ${BASE_URL}/:id/deactivate`, () => {
    it('Should deactivate the faucet', (done) => {
        request.put(`${BASE_URL}/1/deactivate`)
            .expect(200)
            .then(() => {
                expect(db.deactivateFaucet).toHaveBeenCalledWith('123', '1');
                done();
            });
    });
});

describe(`PUT ${BASE_URL}/:id/activate`, () => {
    it('Should activate the faucet', (done) => {
        request.put(`${BASE_URL}/1/activate`)
            .expect(200)
            .then(() => {
                expect(db.activateFaucet).toHaveBeenCalledWith('123', '1');
                done();
            });
    });
});

describe(`GET ${BASE_URL}/:id/balance`, () => {
    it('Should throw an error if faucet does not exist', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce(null);
        request.get(`${BASE_URL}/1/balance`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find faucet');
                done();
            });
    });

    it('Should throw an error if faucet is inactive & not an admin', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: false, explorer: { workspace: { id: 1, rpcServer: 'rpc.com' }}});
        request.get(`${BASE_URL}/1/balance`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find faucet');
                done();
            });
    });

    it('Should return faucet balance if inactive but admin', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({
            active: false,
            address: '0x123',
            explorer: { workspace: { id: 1, rpcServer: 'rpc.com' }}
        });

        workspaceAuth.mockImplementationOnce((req, res, next) => {
            req.query.authenticated = true;
            req.query.firebaseUserId = '123';
            req.query.workspace = { id: 1, name: 'My Workspace' }
            next();
        });
        ProviderConnector.mockImplementationOnce(() => ({
            getBalance: jest.fn().mockResolvedValueOnce('1234')
        }));

        request.get(`${BASE_URL}/1/balance`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ balance: '1234' });
                done();
            });
    });

    it('Should return faucet balance', (done) => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({
            active: true,
            address: '0x123',
            explorer: { workspace: { id: 1, rpcServer: 'rpc.com' }}
        });
        ProviderConnector.mockImplementationOnce(() => ({
            getBalance: jest.fn().mockResolvedValueOnce('1234')
        }));

        request.get(`${BASE_URL}/1/balance`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ balance: '1234' });
                done();
            });
    });

    it('Should not return the balance of a faucet that belongs to another workspace', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: true, address: '0x123', explorer: { workspace: { id: 2, rpcServer: 'rpc.com' }}});

        const { status, text } = await request.get(`${BASE_URL}/1/balance`);

        expect(status).toEqual(400);
        expect(text).toEqual('Could not find faucet');
        expect(ProviderConnector).not.toHaveBeenCalled();
    });

    it('Should accept a faucet workspace id given as a string', async () => {
        jest.spyOn(db, 'getFaucet').mockResolvedValueOnce({ active: true, address: '0x123', explorer: { workspace: { id: '1', rpcServer: 'rpc.com' }}});
        ProviderConnector.mockImplementationOnce(() => ({
            getBalance: jest.fn().mockResolvedValueOnce('1234')
        }));

        const { status, body } = await request.get(`${BASE_URL}/1/balance`);

        expect(status).toEqual(200);
        expect(body).toEqual({ balance: '1234' });
    });
});

describe(`PUT ${BASE_URL}/:id`, () => {
    it('Should update the faucet and return a 200', (done) => {
        request.put(`${BASE_URL}/1`)
            .send({ data: { amount: String(1 ** 18), interval: 48 * 60 }})
            .expect(200)
            .then(() => {
                expect(db.updateFaucet).toHaveBeenCalledWith('123', '1', String(1 ** 18), 48 * 60);
                done();
            });
    });

    it('Should throw an error if amount is invalid', (done) => {
        validateBNString.mockReturnValueOnce(false);
        request.put(`${BASE_URL}/1`)
            .send({ data: { amount: '-1', interval: 48 * 60 }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Invalid amount.');
                done();
            });
    });

    it('Should throw an error if interval is invalid', (done) => {
        request.put(`${BASE_URL}/1`)
            .send({ data: { amount: String(1 ** 18), interval: -1 }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Interval must be greater than zero.');
                done();
            });
    });
});