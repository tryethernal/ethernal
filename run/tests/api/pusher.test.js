require('../mocks/lib/queue');
require('../mocks/models');
require('../mocks/lib/analytics');
require('../mocks/lib/flags');
require('../mocks/middlewares/workspaceAuth');
require('../mocks/middlewares/auth');
require('../mocks/lib/pusher');

const supertest = require('supertest');
const workspaceAuth = require('../../middlewares/workspaceAuth');
const auth = require('../../middlewares/auth');
const { pusher } = require('../../lib/pusher');
const db = require('../../lib/firebase');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/pusher';

// workspaceAuth as it behaves for a public explorer: anonymous visitors get through
const authorizeWorkspace = ({ id = 1, public: isPublic = true, authenticated = false } = {}) => {
    workspaceAuth.mockImplementation((req, res, next) => {
        req.query.firebaseUserId = '123';
        req.query.authenticated = authenticated;
        req.query.workspace = { id, name: 'My Workspace', public: isPublic };
        next();
    });
};

// auth as it behaves with a valid Bearer token
const authenticateUser = (id = 1) => {
    auth.mockImplementation((req, res, next) => {
        req.body.data = { ...(req.body.data || {}), uid: 'uid', user: { id } };
        next();
    });
};

describe(`POST ${BASE_URL}/authorization`, () => {
    beforeEach(() => {
        jest.clearAllMocks();
        authorizeWorkspace();
        authenticateUser();
    });

    describe('workspace channels', () => {
        it('Should sign a channel of the authorized workspace', async () => {
            const { status, text } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer token')
                .send({ socket_id: '1.2', channel_name: 'private-blocks;workspace=1' });

            expect(status).toEqual(200);
            expect(text).toEqual('1234');
        });

        it.each([
            'private-blocks;workspace=1',
            'private-transactions;workspace=1',
            'private-transactions;workspace=1;address=0xabc',
            'private-processableTransactions;workspace=1',
            'private-failedTransactions;workspace=1',
            'private-contracts;workspace=1',
            'private-contractLog;workspace=1;contract=0xabc',
            'private-accounts;workspace=1',
            'private-tokens;workspace=1',
            'private-nft;workspace=1',
            'private-cache-block-events;workspace=1'
        ])('Should sign %s', async (channel_name) => {
            const { status } = await request.post(`${BASE_URL}/authorization`).set('Authorization', 'Bearer token').send({ socket_id: '1.2', channel_name });

            expect(status).toEqual(200);
        });

        it('Should refuse a channel of another workspace', async () => {
            const { status } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer token')
                .send({ socket_id: '1.2', channel_name: 'private-blocks;workspace=2' });

            expect(status).toEqual(403);
            expect(pusher.authorizeChannel).not.toHaveBeenCalled();
        });

        it('Should refuse the other workspace even when it is smuggled in an extra segment', async () => {
            const { status } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer token')
                .send({ socket_id: '1.2', channel_name: 'private-blocks;workspace=1;workspace=2' });

            expect(status).toEqual(403);
        });

        it('Should refuse a private workspace when the logged-in caller does not own it', async () => {
            authorizeWorkspace({ public: false, authenticated: false });

            const { status } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer token')
                .send({ socket_id: '1.2', channel_name: 'private-blocks;workspace=1' });

            expect(status).toEqual(403);
        });

        it('Should sign a private workspace channel for its owner', async () => {
            authorizeWorkspace({ public: false, authenticated: true });

            const { status } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer token')
                .send({ socket_id: '1.2', channel_name: 'private-blocks;workspace=1' });

            expect(status).toEqual(200);
        });
    });

    describe('logged-in callers', () => {
        it('Should still go through the workspace authorization and not through the anonymous path', async () => {
            const { status } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer token')
                .send({ socket_id: '1.2', channel_name: 'private-accounts;workspace=1', firebaseUserId: '123', workspace: 'My Workspace' });

            expect(status).toEqual(200);
            expect(workspaceAuth).toHaveBeenCalledTimes(1);
            expect(db.isWorkspacePublic).not.toHaveBeenCalled();
        });

        it('Should ignore a posted workspaceId when the caller is logged in', async () => {
            authorizeWorkspace({ id: 1, public: false, authenticated: false });
            db.isWorkspacePublic.mockResolvedValue(true);

            const { status } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer token')
                .send({ socket_id: '1.2', channel_name: 'private-blocks;workspace=1', workspaceId: '1' });

            expect(status).toEqual(403);
            expect(db.isWorkspacePublic).not.toHaveBeenCalled();
        });
    });

    describe('anonymous callers', () => {
        const anonymous = (channel_name, workspaceId = '1') => request.post(`${BASE_URL}/authorization`)
            .send({ socket_id: '1.2', channel_name, workspaceId });

        beforeEach(() => {
            db.isWorkspacePublic.mockResolvedValue(true);
        });

        it('Should sign a channel of a public workspace', async () => {
            const { status, text } = await anonymous('private-blocks;workspace=1');

            expect(status).toEqual(200);
            expect(text).toEqual('1234');
            expect(db.isWorkspacePublic).toHaveBeenCalledWith('1');
            expect(workspaceAuth).not.toHaveBeenCalled();
        });

        it('Should refuse a workspace id too large to exist without querying the database', async () => {
            const { status } = await anonymous('private-blocks;workspace=99999999999', '99999999999');

            expect(status).toEqual(403);
            expect(db.isWorkspacePublic).not.toHaveBeenCalled();
        });

        it.each([
            'private-blocks;workspace=1',
            'private-transactions;workspace=1',
            'private-transactions;workspace=1;address=0xabc',
            'private-contracts;workspace=1',
            'private-contractLog;workspace=1;contract=0xabc',
            'private-tokens;workspace=1',
            'private-nft;workspace=1',
            'private-cache-block-events;workspace=1'
        ])('Should sign %s', async (channel_name) => {
            const { status } = await anonymous(channel_name);

            expect(status).toEqual(200);
        });

        it('Should refuse a private workspace', async () => {
            db.isWorkspacePublic.mockResolvedValue(false);

            const { status } = await anonymous('private-blocks;workspace=1');

            expect(status).toEqual(403);
            expect(pusher.authorizeChannel).not.toHaveBeenCalled();
        });

        it('Should refuse a channel of another workspace than the one sent', async () => {
            const { status } = await anonymous('private-blocks;workspace=2', '1');

            expect(status).toEqual(403);
            expect(db.isWorkspacePublic).not.toHaveBeenCalledWith('2');
            expect(pusher.authorizeChannel).not.toHaveBeenCalled();
        });

        it.each([
            'private-accounts;workspace=1',
            'private-processableTransactions;workspace=1',
            'private-failedTransactions;workspace=1',
            'private-cache-users;id=1'
        ])('Should refuse %s even on a public workspace', async (channel_name) => {
            const { status } = await anonymous(channel_name);

            expect(status).toEqual(403);
            expect(pusher.authorizeChannel).not.toHaveBeenCalled();
        });

        it.each([
            ['no workspace id', null],
            ['a workspace name', 'My Workspace'],
            ['a non numeric id', '1 OR 1=1'],
            ['a list', ['1']]
        ])('Should refuse a request with %s', async (_label, workspaceId) => {
            const { status } = await anonymous('private-blocks;workspace=1', workspaceId);

            expect(status).toEqual(403);
            expect(db.isWorkspacePublic).not.toHaveBeenCalled();
        });

        it('Should not resolve the workspace from the host headers', async () => {
            const { status } = await request.post(`${BASE_URL}/authorization`)
                .set('apx-incoming-host', 'mychain.ethernal.com')
                .set('x-forwarded-host', 'mychain.ethernal.com')
                .send({ socket_id: '1.2', channel_name: 'private-blocks;workspace=1' });

            expect(status).toEqual(403);
            expect(db.isWorkspacePublic).not.toHaveBeenCalled();
        });

        it('Should not accept the former admin id and workspace name', async () => {
            const { status } = await request.post(`${BASE_URL}/authorization`)
                .send({ socket_id: '1.2', channel_name: 'private-blocks;workspace=1', firebaseUserId: '123', workspace: 'My Workspace' });

            expect(status).toEqual(403);
            expect(workspaceAuth).not.toHaveBeenCalled();
        });

        it('Should answer an error when the workspace lookup fails', async () => {
            db.isWorkspacePublic.mockRejectedValue(new Error('db down'));

            const { status } = await anonymous('private-blocks;workspace=1');

            expect(status).toEqual(500);
            expect(pusher.authorizeChannel).not.toHaveBeenCalled();
        });
    });

    describe('unknown channels', () => {
        it.each([
            'hello',
            'private-unknown;workspace=1',
            'presence-blocks;workspace=1',
            'private-blocks',
            'private-blocks;workspace=abc',
            'private-blocks;workspace=1;extra=1',
            'private-contractLog;workspace=1',
            'private-cache-users;workspace=1',
            'private-sentry-pipeline;workspace=1',
            ''
        ])('Should refuse "%s"', async (channel_name) => {
            const { status } = await request.post(`${BASE_URL}/authorization`).send({ socket_id: '1.2', channel_name });

            expect(status).toEqual(403);
            expect(pusher.authorizeChannel).not.toHaveBeenCalled();
        });

        it('Should refuse a channel name that is not a string', async () => {
            const { status } = await request.post(`${BASE_URL}/authorization`)
                .send({ socket_id: '1.2', channel_name: ['private-blocks;workspace=1'] });

            expect(status).toEqual(403);
        });
    });

    describe('user channels', () => {
        it('Should refuse a caller that only has public explorer parameters', async () => {
            const { status } = await request.post(`${BASE_URL}/authorization`)
                .send({ socket_id: '1.2', channel_name: 'private-cache-users;id=1', firebaseUserId: '123', workspace: 'My Workspace' });

            expect(status).toEqual(403);
            expect(auth).not.toHaveBeenCalled();
            expect(pusher.authorizeChannel).not.toHaveBeenCalled();
        });

        it('Should refuse the channel of another user', async () => {
            const { status } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer token')
                .send({ socket_id: '1.2', channel_name: 'private-cache-users;id=2' });

            expect(status).toEqual(403);
            expect(pusher.authorizeChannel).not.toHaveBeenCalled();
        });

        it('Should sign the channel of the authenticated user', async () => {
            const { status, text } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer token')
                .send({ socket_id: '1.2', channel_name: 'private-cache-users;id=1' });

            expect(status).toEqual(200);
            expect(text).toEqual('1234');
        });

        it('Should not trust a user posted in the request body', async () => {
            auth.mockImplementation((req, res) => res.status(401).send('Invalid authorization header'));

            const { status } = await request.post(`${BASE_URL}/authorization`)
                .set('Authorization', 'Bearer bad')
                .send({ socket_id: '1.2', channel_name: 'private-cache-users;id=2', data: { user: { id: 2 } } });

            expect(status).toEqual(401);
            expect(pusher.authorizeChannel).not.toHaveBeenCalled();
        });
    });
});
