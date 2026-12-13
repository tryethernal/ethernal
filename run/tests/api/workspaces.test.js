const mockPm2Start = jest.fn();
const mockPm2Find = jest.fn();
const mockPm2Restart = jest.fn();

jest.mock('../../lib/pm2', () => {
    return jest.fn().mockImplementation(() => ({
        start: mockPm2Start,
        find: mockPm2Find,
        restart: mockPm2Restart
    }))
});
require('../mocks/lib/rpc');
require('../mocks/models');
require('../mocks/lib/firebase');
require('../mocks/lib/crypto');
require('../mocks/middlewares/auth');
require('../mocks/middlewares/workspaceAuth');
require('../mocks/middlewares/secret');
require('../mocks/lib/queue');
const db = require('../../lib/firebase');
const { ProviderConnector } = require('../../lib/rpc');
const { enqueue } = require('../../lib/queue');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/workspaces';

describe(`GET ${BASE_URL}/:id/tokenTransfers`, () => {
    it('Should return token transfers', (done) => {
        jest.spyOn(db, 'getWorkspaceTokenTransfers').mockResolvedValueOnce([{ hash: '0x123' }]);

        request.get(`${BASE_URL}/:id/tokenTransfers`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ items: [{ hash: '0x123' }] });
                done();
            });
    });
});

describe(`GET ${BASE_URL}/:id/tokenTransfers scoping`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should use the authorized workspace and ignore one supplied in the request body', (done) => {
        jest.spyOn(db, 'getWorkspaceTokenTransfers').mockResolvedValueOnce([]);

        request.get(`${BASE_URL}/1/tokenTransfers`)
            .query({ page: 1, itemsPerPage: 10 })
            .send({ data: { workspace: { id: 999, name: 'Victim Workspace' }, firebaseUserId: 'victim-uid' } })
            .expect(200)
            .then(() => {
                expect(db.getWorkspaceTokenTransfers).toHaveBeenCalledWith(1, '1', '10', undefined, undefined, undefined);
                done();
            });
    });
});

describe(`DELETE ${BASE_URL}/:id`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should delete workspace', (done) => {
        jest.spyOn(db, 'deleteWorkspace').mockResolvedValueOnce();

        request.delete(`${BASE_URL}/1`)
            .expect(200)
            .then(() => done());
    });
});

describe(`GET ${BASE_URL}/:id`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should return workspace', (done) => {
        jest.spyOn(db, 'getWorkspaceById').mockResolvedValueOnce([{ name: 'local' }]);

        request.get(`${BASE_URL}/1`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual([{ name: 'local' }]);
                done();
            });
    });
});

describe(`GET ${BASE_URL}`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should return user workspaces', (done) => {
        jest.spyOn(db, 'getUserWorkspaces').mockResolvedValueOnce([{ name: 'local' }]);

        request.get(BASE_URL)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual([{ name: 'local' }]);
                done();
            });
    });
});

describe(`POST ${BASE_URL}/reset`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should return batch reset flag at true', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameAuth').mockResolvedValueOnce({ id: 1  });
        jest.spyOn(db, 'workspaceNeedsBatchReset').mockResolvedValueOnce(true);

        request.post(`${BASE_URL}/reset`)
            .send({ data: { workspace: 'My Workspace' }})
            .expect(200)
            .then(({ body }) => {
                expect(db.markWorkspaceForDeletion).toHaveBeenCalledWith(1, 1);
                expect(db.replaceWorkspace).toHaveBeenCalledWith(1, 1);
                expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-1', { workspaceId: 1, from: new Date(0), to: expect.anything() });
                expect(enqueue).toHaveBeenCalledWith('deleteWorkspace', 'deleteWorkspace-1', { workspaceId: 1 });
                expect(body).toEqual({ needsBatchReset: true });
                done();
            });
    });

    it('Should return batch reset flag at false', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameAuth').mockResolvedValueOnce({ id: 1  });
        jest.spyOn(db, 'workspaceNeedsBatchReset').mockResolvedValueOnce(false);
        request.post(`${BASE_URL}/reset`)
            .send({ data: { workspace: 'My Workspace' }})
            .expect(200)
            .then(({ body }) => {
                expect(db.resetWorkspace).toHaveBeenCalledWith('123', 'My Workspace');
                expect(body).toEqual({ needsBatchReset: false });
                done();
            });
    });
});

describe(`POST ${BASE_URL}/setCurrent`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should return 200 status code', (done) => {
        request.post(`${BASE_URL}/setCurrent`)
            .send({ data: { workspace: 'My Workspace' }})
            .expect(200)
            .then(() => {
                expect(db.setCurrentWorkspace).toHaveBeenCalledWith('123', 'My Workspace');
                done();
            });
    });
});

describe(`POST ${BASE_URL}/settings`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should not restart pm2 if sync is disabled', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameLight').mockResolvedValueOnce({ public: true, rpcServer: 'myrpc', explorer: { slug: 'slug', shouldSync: false }});

        request.post(`${BASE_URL}/settings`)
            .send({ data: { workspace: 'My Workspace', settings: { rpcServer: 'otherrpc' }}})
            .expect(200)
            .then(() => {
                expect(mockPm2Find).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should restart pm2 if workspace is public & rpc is reachable', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameLight').mockResolvedValueOnce({ public: true, rpcServer: 'myrpc', explorer: { slug: 'slug', shouldSync: true }});
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValue(1)
        }));
        mockPm2Find.mockResolvedValue({ data: { id: 1 }});

        request.post(`${BASE_URL}/settings`)
            .send({ data: { workspace: 'My Workspace', settings: { rpcServer: 'otherrpc' }}})
            .expect(200)
            .then(() => {
                expect(mockPm2Restart).toHaveBeenCalledWith('slug');
                done();
            });
    });

    it('Should start pm2 if workspace is public & rpc is reachable & process not found', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameLight').mockResolvedValueOnce({ id: 1, public: true, rpcServer: 'myrpc', explorer: { slug: 'slug', shouldSync: true }});
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValue(1)
        }));
        mockPm2Find.mockResolvedValue({ data: null });

        request.post(`${BASE_URL}/settings`)
            .send({ data: { workspace: 'My Workspace', settings: { rpcServer: 'otherrpc' }}})
            .expect(200)
            .then(() => {
                expect(mockPm2Start).toHaveBeenCalledWith('slug', 1);
                done();
            });
    });

    it('Should fail if workspace is public & rpc is not reachable', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameLight').mockResolvedValueOnce({ id: 1, public: true, rpcServer: 'myrpc', explorer: { slug: 'slug', shouldSync: true }});
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockRejectedValue()
        }));

        request.post(`${BASE_URL}/settings`)
            .send({ data: { workspace: 'My Workspace', settings: { rpcServer: 'otherrpc' }}})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Our servers can't query this rpc, please use a rpc that is reachable from the internet.`);
                done();
            });
    });

    it('Should return 200 status code', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameLight').mockResolvedValueOnce({ id: 1, public: false, rpcServer: 'myrpc' });
        request.post(`${BASE_URL}/settings`)
            .send({ data: { workspace: 'My Workspace', settings: { rpcServer: 'http://localhost:8545' }}})
            .expect(200)
            .then(() => {
                expect(db.updateWorkspaceSettings).toHaveBeenCalledWith('123', 'My Workspace', { rpcServer: 'http://localhost:8545' });
                done();
            });
    });
});

describe(`POST ${BASE_URL}/settings network id`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should save the network id read by the browser on a private workspace, as a string', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameLight').mockResolvedValueOnce({ id: 1, public: false, rpcServer: 'http://localhost:8545' });

        request.post(`${BASE_URL}/settings`)
            .send({ data: { workspace: 'My Workspace', settings: { networkId: 31337 }}})
            .expect(200)
            .then(() => {
                expect(db.updateWorkspaceSettings).toHaveBeenCalledWith('123', 'My Workspace', { networkId: '31337' });
                done();
            });
    });

    it.each([['abc'], [0], [-1], ['1.5'], ['0x7a69']])('Should reject a private workspace network id that is not a positive integer (%p)', (networkId, done) => {
        jest.spyOn(db, 'getWorkspaceByNameLight').mockResolvedValueOnce({ id: 1, public: false, rpcServer: 'http://localhost:8545' });

        request.post(`${BASE_URL}/settings`)
            .send({ data: { workspace: 'My Workspace', settings: { networkId }}})
            .expect(400)
            .then(() => {
                expect(db.updateWorkspaceSettings).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should ignore a network id sent for a public explorer', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameLight').mockResolvedValueOnce({ id: 1, public: true, rpcServer: 'myrpc', explorer: { slug: 'slug', shouldSync: false }});

        request.post(`${BASE_URL}/settings`)
            .send({ data: { workspace: 'My Workspace', settings: { name: 'Renamed', networkId: 5 }}})
            .expect(200)
            .then(() => {
                expect(db.updateWorkspaceSettings).toHaveBeenCalledWith('123', 'My Workspace', { name: 'Renamed' });
                done();
            });
    });

    it('Should keep the network id read by the server when the rpc of a public explorer changes, not the one sent', (done) => {
        jest.spyOn(db, 'getWorkspaceByNameLight').mockResolvedValueOnce({ id: 1, public: true, rpcServer: 'myrpc', explorer: { slug: 'slug', shouldSync: false }});
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValue(10)
        }));

        request.post(`${BASE_URL}/settings`)
            .send({ data: { workspace: 'My Workspace', settings: { rpcServer: 'otherrpc', networkId: 1 }}})
            .expect(200)
            .then(() => {
                expect(db.updateWorkspaceSettings).toHaveBeenCalledWith('123', 'My Workspace', { rpcServer: 'otherrpc', networkId: 10 });
                done();
            });
    });
});

describe(`POST ${BASE_URL}`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should fail if workspace is public & rpc not reachable', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockRejectedValue()
        }));
        mockPm2Find.mockResolvedValue({ data: { id: 1 }});

        request.post(`${BASE_URL}`)
            .send({ data: { name: 'My Workspace', workspaceData: { public: true, rpcServer: 'http://localhost:8545' }}})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Our servers can't query this rpc, please use a rpc that is reachable from the internet.`);
                done();
            });
    });

    it('Should create a private workspace with the network id sent by the browser, as a string', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'createWorkspace').mockResolvedValueOnce({ name: 'My Workspace' });

        request.post(`${BASE_URL}`)
            .send({ data: { name: 'My Workspace', workspaceData: { rpcServer: 'http://localhost:8545', networkId: 31337 }}})
            .expect(200)
            .then(() => {
                expect(db.createWorkspace.mock.calls[0][1].networkId).toBe('31337');
                done();
            });
    });

    it('Should create a private workspace with no network id when the one sent is not a positive integer', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'createWorkspace').mockResolvedValueOnce({ name: 'My Workspace' });

        request.post(`${BASE_URL}`)
            .send({ data: { name: 'My Workspace', workspaceData: { rpcServer: 'http://localhost:8545', networkId: 'abc' }}})
            .expect(200)
            .then(() => {
                expect(db.createWorkspace.mock.calls[0][1]).not.toHaveProperty('networkId');
                done();
            });
    });

    it('Should return 200 status code, leaving the data retention to the plan-based default of the user model', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, defaultDataRetentionLimit: 7 });
        jest.spyOn(db, 'createWorkspace').mockResolvedValueOnce({ name: 'My Workspace' });
        request.post(`${BASE_URL}`)
            .send({ data: { name: 'My Workspace', workspaceData: { notvalid: 'ok', rpcServer: 'http://localhost:8545' }}})
            .expect(200)
            .then(() => {
                expect(db.setCurrentWorkspace).toHaveBeenCalled();
                expect(db.createWorkspace).toHaveBeenCalledWith('123', {
                    name: 'My Workspace',
                    rpcServer: 'http://localhost:8545',
                    tracing: 'hardhat',
                    erc721LoadingEnabled: false
                });
                done();
            });
    });

    it('Should not set a tracing value on a public workspace', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ defaultDataRetentionLimit: 7 });
        jest.spyOn(db, 'createWorkspace').mockResolvedValueOnce({ name: 'My Workspace' });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValue(1)
        }));
        request.post(`${BASE_URL}`)
            .send({ data: { name: 'My Workspace', workspaceData: { public: true, rpcServer: 'http://localhost:8545' }}})
            .expect(200)
            .then(() => {
                const created = db.createWorkspace.mock.calls[0][1];
                expect(created.public).toBe(true);
                expect(created).not.toHaveProperty('tracing');
                done();
            });
    });

    it('Should keep the tracing value the user chose for a private workspace', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ defaultDataRetentionLimit: 7 });
        jest.spyOn(db, 'createWorkspace').mockResolvedValueOnce({ name: 'My Workspace' });
        request.post(`${BASE_URL}`)
            .send({ data: { name: 'My Workspace', workspaceData: { rpcServer: 'http://localhost:8545', tracing: 'disabled' }}})
            .expect(200)
            .then(() => {
                expect(db.createWorkspace).toHaveBeenCalledWith('123', expect.objectContaining({ tracing: 'disabled' }));
                done();
            });
    });
});

