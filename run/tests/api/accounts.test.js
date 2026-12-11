require('../mocks/lib/queue');
require('../mocks/models');
require('../mocks/lib/firebase');
require('../mocks/lib/crypto');
require('../mocks/middlewares/auth');
require('../mocks/middlewares/workspaceAuth');
const db = require('../../lib/firebase');
const workspaceAuthMiddleware = require('../../middlewares/workspaceAuth');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/accounts';

/**
 * Makes the next request pass the workspace middleware as the workspace owner.
 * @returns {jest.Mock} The workspace middleware mock
 */
const asOwner = () => workspaceAuthMiddleware.mockImplementationOnce((req, res, next) => {
    req.query.firebaseUserId = 'owner-uid';
    req.query.workspace = { id: 7, name: 'Owner Workspace' };
    req.query.authenticated = true;
    next();
});

/**
 * Makes the next request pass the workspace middleware as an anonymous visitor of a public workspace.
 * @returns {jest.Mock} The workspace middleware mock
 */
const asAnonymousVisitor = () => workspaceAuthMiddleware.mockImplementationOnce((req, res, next) => {
    req.query.firebaseUserId = 'owner-uid';
    req.query.workspace = { id: 7, name: 'Public Workspace' };
    req.query.authenticated = false;
    next();
});

const forgedBody = { data: { firebaseUserId: 'victim-uid', workspace: { id: 999, name: 'Victim Workspace' } } };

describe(`GET ${BASE_URL}`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should return the list of native accounts', (done) => {
        const mockAccounts = [
            { address: '0x123', balance: '1234567890' },
            { address: '0x456', balance: '9876543210' }
        ];
        jest.spyOn(db, 'getFilteredNativeAccounts').mockResolvedValueOnce(mockAccounts);
        
        request.get(`${BASE_URL}`)
            .query({ page: 1, itemsPerPage: 10 })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ items: mockAccounts });
                expect(db.getFilteredNativeAccounts).toHaveBeenCalledWith(1, '1', '10');
                done();
            });
    });

    it('Should ignore a workspace supplied in the request body', (done) => {
        jest.spyOn(db, 'getFilteredNativeAccounts').mockResolvedValueOnce([]);
        asOwner();

        request.get(`${BASE_URL}`)
            .query({ page: 1, itemsPerPage: 10 })
            .send(forgedBody)
            .expect(200)
            .then(() => {
                expect(db.getFilteredNativeAccounts).toHaveBeenCalledWith(7, '1', '10');
                done();
            });
    });

    it('Should handle errors gracefully', (done) => {
        const error = new Error('Database error');
        jest.spyOn(db, 'getFilteredNativeAccounts').mockRejectedValueOnce(error);
        
        request.get(`${BASE_URL}`)
            .query({ page: 1, itemsPerPage: 10 })
            .expect(500)
            .then(() => {
                expect(db.getFilteredNativeAccounts).toHaveBeenCalledWith(1, '1', '10');
                done();
            });
    });
});

describe(`GET ${BASE_URL}/imported`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should return the list of accounts to the workspace owner', (done) => {
        jest.spyOn(db, 'getImportedAccounts').mockResolvedValueOnce([{ address: '0x123', balance: '1234567890' }]);
        asOwner();

        request.get(`${BASE_URL}/imported`)
            .query({ page: 2, itemsPerPage: 5, orderBy: 'address', order: 'desc' })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual([{ address: '0x123', balance: '1234567890' }]);
                expect(db.getImportedAccounts).toHaveBeenCalledWith('owner-uid', 'Owner Workspace', '2', '5', 'address', 'desc');
                done();
            });
    });

    it('Should return 404 and not query accounts when the caller is not the owner', (done) => {
        asAnonymousVisitor();

        request.get(`${BASE_URL}/imported`)
            .expect(404)
            .then(() => {
                expect(db.getImportedAccounts).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should ignore a user and workspace supplied in the request body', (done) => {
        jest.spyOn(db, 'getImportedAccounts').mockResolvedValueOnce({ items: [], total: 0 });
        asOwner();

        request.get(`${BASE_URL}/imported`)
            .send(forgedBody)
            .expect(200)
            .then(() => {
                expect(db.getImportedAccounts).toHaveBeenCalledWith('owner-uid', 'Owner Workspace', undefined, undefined, undefined, undefined);
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:address/syncBalance`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should return 200 status code', (done) => {
        request.post(`${BASE_URL}/123A/syncBalance`)
            .send({ data: { workspace: 'My Workspace', balance: '1234567' }})
            .expect(200)
            .then(() => {
                expect(db.updateAccountBalance).toHaveBeenCalledWith('123', 'My Workspace', '123a', '1234567');
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:address/privateKey`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should return 200 status code', (done) => {
        request.post(`${BASE_URL}/123A/privateKey`)
            .send({ data: { workspace: 'My Workspace', privateKey: '1234567' }})
            .expect(200)
            .then(() => {
                expect(db.storeAccountPrivateKey).toHaveBeenCalledWith('123', 'My Workspace', '123a', '1234');
                done();
            });
    });
});
