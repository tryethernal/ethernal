require('../mocks/lib/firebase');
require('../mocks/models');
require('../mocks/lib/firebase-admin');
require('../mocks/lib/utils');
require('../mocks/lib/crypto');
const workspaceAuth = require('../../middlewares/workspaceAuth');
const { getAuth } = require('firebase-admin/auth');
const db = require('../../lib/firebase');
const { getEnv } = require('../../lib/utils');
const { decode, decrypt } = require('../../lib/crypto');

describe('workspaceAuth', () => {
    const send = jest.fn();
    let res = {
        status: jest.fn(() => ({
            send: send,
        })),
        sendStatus: jest.fn()
    };

    it('Should allow access when using valid api token', async () => {
        jest.spyOn(db, 'getWorkspaceByNameAuth').mockResolvedValue({ name: 'My Workspace', public: true });
        jest.spyOn(db, 'getUser').mockResolvedValue({ apiKey: '123' });
        decode.mockReturnValue({ apiKey: '456', firebaseUserId: 'abc'});
        decrypt.mockReturnValue('456');

        const next = jest.fn();
        const req = {
            headers: {
                authorization: 'Bearer jwtToken'
            },
            body: {},
            query: {
                workspace: 'My Workspace'
            }
        };

        await workspaceAuth(req, res, next);

        expect(next).toHaveBeenCalled();
    });

    it('Should reject access if api token does not contain user', async () => {
        jest.spyOn(db, 'getWorkspaceByNameAuth').mockResolvedValue({ name: 'My Workspace', public: true });
        jest.spyOn(db, 'getUser').mockResolvedValue(null);
        decode.mockReturnValue({ apiKey: '456', firebaseUserId: 'abc'});
        
        const next = jest.fn();
        const req = {
            headers: {
                authorization: 'Bearer jwtToken'
            },
            body: {},
            query: {
                workspace: 'My Workspace'
            }
        };

        await workspaceAuth(req, res, next);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(send).toHaveBeenCalledWith('Invalid firebaseUserId');
        expect(next).not.toHaveBeenCalled();
    });

    it('Should reject access if api token does not contain the right api key', async () => {
        jest.spyOn(db, 'getWorkspaceByNameAuth').mockResolvedValue({ name: 'My Workspace', public: true });
        jest.spyOn(db, 'getUser').mockResolvedValue({ apiKey: '123' });
        decode.mockReturnValue({ apiKey: '456', firebaseUserId: 'abc'});
        decrypt.mockReturnValue('yui');
        
        const next = jest.fn();
        const req = {
            headers: {
                authorization: 'Bearer jwtToken'
            },
            body: {},
            query: {
                workspace: 'My Workspace'
            }
        };

        await workspaceAuth(req, res, next);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(send).toHaveBeenCalledWith('Invalid authorization header');
        expect(next).not.toHaveBeenCalled();
    });

    it('Should reject access if auth header has invalid format', async () => {
        const next = jest.fn();
        const req = {
            headers: {
                authorization: 'jwtToken'
            },
            body: {},
            query: {
                workspace: 'My Workspace'
            }
        };

        await workspaceAuth(req, res, next);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(send).toHaveBeenCalledWith('Invalid authorization header');
        expect(next).not.toHaveBeenCalled();
    });

    it('Should return a 401 if no firebaseUserId & no auth header', async () => {
        getEnv.mockReturnValueOnce('production');
        const next = jest.fn();
        const req = {
            headers: {},
            body: {},
            query: {
                firebaseUserId: null,
                workspace: 'My Workspace'
            }
        };

        await workspaceAuth(req, res, next);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(send).toHaveBeenCalledWith('Missing parameter');
        expect(next).not.toHaveBeenCalled();
    });

    it('Should return a 401 if auth is good but no workspace', async () => {
        const next = jest.fn();
        const req = {
            headers: {},
            body: {},
            query: {
                firebaseUserId: '123',
                workspace: null
            }
        };

        await workspaceAuth(req, res, next);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(send).toHaveBeenCalledWith('Missing parameter');
        expect(next).not.toHaveBeenCalled();
    });

    it('Should return 404 if workspace does not exist', async () => {
        jest.spyOn(db, 'getWorkspaceByNameAuth').mockResolvedValue(null);
        const next = jest.fn();
        const req = {
            headers: {},
            body: {},
            query: {
                firebaseUserId: '123',
                workspace: 'My Workspace'
            }
        };

        await workspaceAuth(req, res, next);

        expect(res.sendStatus).toHaveBeenCalledWith(404);
    });

    it('Should return 404 if workspace is not public and external user wants to access', async () => {
        process.env.NODE_ENV = 'production';
        jest.spyOn(db, 'getWorkspaceByNameAuth').mockResolvedValue({ name: 'My Workspace', public: false });
        getAuth.mockReturnValueOnce({
            verifyIdToken: jest.fn().mockResolvedValue({ user_id: '456' })
        });

        const next = jest.fn();
        const req = {
            headers: {},
            body: {},
            query: {
                firebaseAuthToken: '123',
                firebaseUserId: '123',
                workspace: 'My Workspace'
            }
        };

        await workspaceAuth(req, res, next);

        expect(res.sendStatus).toHaveBeenCalledWith(404);
    });

    it('Should allow access if workspace is public and external user wants to access', async () => {
        process.env.NODE_ENV = 'production';
        jest.spyOn(db, 'getWorkspaceByNameAuth').mockResolvedValue({ name: 'My Workspace', public: true });
        getAuth.mockReturnValueOnce({
            verifyIdToken: jest.fn().mockResolvedValue({ user_id: '456' })
        });
        
        const next = jest.fn();
        const req = {
            headers: {},
            body: {},
            query: {
                firebaseAuthToken: '123',
                firebaseUserId: '123',
                workspace: 'My Workspace'
            }
        };

        await workspaceAuth(req, res, next);

        expect(next).toHaveBeenCalled();
    });

    describe('pagination parameters', () => {
        const normalise = async (query) => {
            jest.spyOn(db, 'getWorkspaceByNameAuth').mockResolvedValue({ name: 'My Workspace', public: true });
            decode.mockReturnValue({ apiKey: '456', firebaseUserId: 'abc' });
            decrypt.mockReturnValue('456');
            jest.spyOn(db, 'getUser').mockResolvedValue({ apiKey: '123' });
            const next = jest.fn();
            const req = { headers: { authorization: 'Bearer jwtToken' }, body: {}, query: { ...query, workspace: 'My Workspace' } };

            await workspaceAuth(req, res, next);

            expect(next).toHaveBeenCalled();
            const { page, itemsPerPage } = req.query;
            return { page, itemsPerPage };
        };

        it.each([
            [{ page: '3', itemsPerPage: '50' }, { page: '3', itemsPerPage: '50' }],
            [{ itemsPerPage: '1000000' }, { itemsPerPage: '100' }],
            [{ itemsPerPage: '-1' }, { itemsPerPage: '1' }],
            [{ page: '0' }, { page: '1' }],
            [{ page: 'x', itemsPerPage: 'y' }, { page: '1', itemsPerPage: '10' }],
            [{ page: ['2', '9'], itemsPerPage: ['1000000', '5'] }, { page: '2', itemsPerPage: '100' }],
            [{ page: { toString: '1' }, itemsPerPage: { toString: '1' } }, { page: '1', itemsPerPage: '10' }],
            [{ page: [{ toString: '1' }], itemsPerPage: [[{ valueOf: '1' }]] }, { page: '1', itemsPerPage: '10' }],
            [{}, {}]
        ])('normalises %p', async (query, expected) => {
            expect(await normalise(query)).toEqual(expected);
        });

        it('Should answer a signed-out request that sends a malformed page', async () => {
            const send = jest.fn();
            const status = jest.fn(() => ({ send }));
            const next = jest.fn();

            await workspaceAuth({ headers: {}, body: {}, query: { page: { toString: '1' }, itemsPerPage: { toString: '1' } } }, { locals: {}, status }, next);

            expect(status).toHaveBeenCalledWith(401);
            expect(send).toHaveBeenCalled();
            expect(next).not.toHaveBeenCalled();
        });
    });
});
