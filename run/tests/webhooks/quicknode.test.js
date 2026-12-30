require('../mocks/lib/queue');
require('../mocks/models');
require('../mocks/lib/env');
require('../mocks/lib/flags');
require('../mocks/lib/crypto');
require('../mocks/lib/rpc');
require('../mocks/lib/stripe');
require('../mocks/lib/firebase');
require('../mocks/middlewares/quicknode');

const db = require('../../lib/firebase');
const jwt = require('jsonwebtoken');
const { randomUUID } = require('crypto');
const env = require('../../lib/env');
const { enqueue } = require('../../lib/queue');
const { ProviderConnector } = require('../../lib/rpc');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/webhooks/quicknode';

describe.each(['deprovision', 'deactivate'])(`DELETE ${BASE_URL}/%s`, (action) => {
    beforeEach(() => {
        jest.clearAllMocks();
        // Only reset what these tests set up: the other mocks (env, crypto, stripe) keep their values
        [db.findQuicknodeUser, db.findQuicknodeWorkspaces, db.deleteExplorerSubscription, db.deleteExplorer, db.markWorkspaceForDeletion, enqueue]
            .forEach(mock => mock.mockReset());
        db.findQuicknodeUser.mockResolvedValue({ id: 7 });
        db.findQuicknodeWorkspaces.mockResolvedValue([]);
        enqueue.mockResolvedValue(true);
    });

    const data = {
        'quicknode-id': 'qn-user',
        'endpoint-id': 'qn-endpoint'
    };

    const remove = (body = data) => request.delete(`${BASE_URL}/${action}`).send(body);

    const expectNothingDeleted = () => {
        expect(db.deleteExplorerSubscription).not.toHaveBeenCalled();
        expect(db.deleteExplorer).not.toHaveBeenCalled();
        expect(db.markWorkspaceForDeletion).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
    };

    const expectDeletionJobs = (workspaceId) => {
        expect(enqueue).toHaveBeenCalledWith('workspaceReset', `workspaceReset-${workspaceId}`, { workspaceId, from: new Date(0), to: expect.any(Date) });
        expect(enqueue).toHaveBeenCalledWith('deleteWorkspace', `deleteWorkspace-${workspaceId}`, { workspaceId });
    };

    it('Should send success if no user', async () => {
        db.findQuicknodeUser.mockResolvedValue(null);

        const { status, body } = await remove();

        expect(status).toEqual(200);
        expect(body).toEqual({ status: 'success' });
        expectNothingDeleted();
    });

    it('Should send success if no workspace for this endpoint', async () => {
        const { status, body } = await remove();

        expect(status).toEqual(200);
        expect(body).toEqual({ status: 'success' });
        expectNothingDeleted();
    });

    it('Should delete the explorer and the workspace of this endpoint', async () => {
        db.findQuicknodeWorkspaces.mockResolvedValue([{ id: 2, userId: 7, explorer: { id: 3 } }]);

        const { status, body } = await remove();

        expect(status).toEqual(200);
        expect(body).toEqual({ status: 'success' });
        expect(db.findQuicknodeWorkspaces.mock.calls).toEqual([['qn-user', 'qn-endpoint']]);
        expect(db.deleteExplorerSubscription.mock.calls).toEqual([[7, 3]]);
        expect(db.deleteExplorer.mock.calls).toEqual([[7, 3]]);
        expect(db.markWorkspaceForDeletion.mock.calls).toEqual([[7, 2]]);
        expect(enqueue).toHaveBeenCalledTimes(2);
        expectDeletionJobs(2);
    });

    it('Should delete a workspace that has no explorer', async () => {
        db.findQuicknodeWorkspaces.mockResolvedValue([{ id: 2, userId: 7, explorer: null }]);

        const { status } = await remove();

        expect(status).toEqual(200);
        expect(db.deleteExplorer).not.toHaveBeenCalled();
        expect(db.markWorkspaceForDeletion.mock.calls).toEqual([[7, 2]]);
        expectDeletionJobs(2);
    });

    it('Should delete every workspace of this endpoint, including one left over from a reset', async () => {
        db.findQuicknodeWorkspaces.mockResolvedValue([
            { id: 2, userId: 7, explorer: null },
            { id: 4, userId: 7, explorer: { id: 3 } }
        ]);

        await remove();

        expect(db.markWorkspaceForDeletion.mock.calls).toEqual([[7, 2], [7, 4]]);
        expect(db.deleteExplorer.mock.calls).toEqual([[7, 3]]);
        expectDeletionJobs(2);
        expectDeletionJobs(4);
    });

    it.each([
        ['deleting the subscription', () => db.deleteExplorerSubscription],
        ['deleting the explorer', () => db.deleteExplorer],
        ['marking the workspace', () => db.markWorkspaceForDeletion],
        ['enqueuing the reset', () => enqueue]
    ])('Should finish on retry after a failure while %s', async (_, failingStep) => {
        db.findQuicknodeWorkspaces.mockResolvedValue([{ id: 2, userId: 7, explorer: { id: 3 } }]);
        failingStep().mockRejectedValueOnce(new Error('Step failed'));

        const first = await remove();
        const retry = await remove();

        expect(first.status).toEqual(401);
        expect(first.text).toEqual('Step failed');
        expect(retry.status).toEqual(200);
        expect(db.markWorkspaceForDeletion).toHaveBeenLastCalledWith(7, 2);
        expectDeletionJobs(2);
    });

    it.each([
        ['missing endpoint id', { 'quicknode-id': 'qn-user' }],
        ['missing quicknode id', { 'endpoint-id': 'qn-endpoint' }],
        ['empty endpoint id', Object.assign({}, data, { 'endpoint-id': '' })],
        ['empty quicknode id', Object.assign({}, data, { 'quicknode-id': '' })],
        ['list of endpoint ids', Object.assign({}, data, { 'endpoint-id': ['qn-endpoint', 'other'] })],
        ['list of quicknode ids', Object.assign({}, data, { 'quicknode-id': ['qn-user', 'other'] })]
    ])('Should not look up or delete anything with a %s', async (_, body) => {
        const { status, text } = await remove(body);

        expect(status).toEqual(401);
        expect(text).toEqual('Missing parameters.');
        expect(db.findQuicknodeWorkspaces).not.toHaveBeenCalled();
        expectNothingDeleted();
    });
});

describe(`GET ${BASE_URL}/sso`, () => {
    const secret = randomUUID();
    const token = jwt.sign({ quicknode_id: '123' }, secret);
    beforeEach(() => {
        jest.clearAllMocks();
        env.getQuicknodeSsoSecret.mockReturnValue(secret);
    });

    it('only accepts dashboard links signed for QuickNode', async () => {
        const appToken = jwt.sign({ quicknode_id: '123' }, env.getEncryptionJwtSecret());
        await request.get(`${BASE_URL}/sso`).query({ jwt: appToken }).expect(401);
        expect(db.findQuicknodeUser).not.toHaveBeenCalled();
        expect(() => jest.requireActual('../../lib/crypto').decode(token)).toThrow('invalid signature');
    });

    it.each([undefined, env.getEncryptionJwtSecret()])('opens the sign-in page without reading the link when no separate key is configured', async key => {
        env.getQuicknodeSsoSecret.mockReturnValueOnce(key);
        await request.get(`${BASE_URL}/sso`).query({ jwt: token })
            .expect(302)
            .expect('Location', 'ethernal.com/auth');
        expect(db.findQuicknodeUser).not.toHaveBeenCalled();
    });

    it('Should throw an error if no user', (done) => {
        jest.spyOn(db, 'findQuicknodeUser').mockResolvedValueOnce(null);
        request.get(`${BASE_URL}/sso`).query({ jwt: token })
            .expect(401)
            .then(({ text }) => {
                expect(text).toEqual('Could not find user.');
                done();
            });
    });

    it('Should redirect to the sign-in page', async () => {
        jest.spyOn(db, 'findQuicknodeUser').mockResolvedValueOnce({ apiToken: 'xxx', explorers: [{ id: 1 }]});
        await request.get(`${BASE_URL}/sso`).query({ jwt: token })
            .expect(302)
            .expect('Location', 'ethernal.com/auth');
        expect(db.findQuicknodeUser).toHaveBeenCalledWith('123');
    });
});

describe(`UPDATE ${BASE_URL}/update`, () => {
    beforeEach(() => jest.clearAllMocks());

    const data = {
        'quicknode-id': '123',
        'endpoint-id': '123',
        plan: 'appchain'
    };

    it('Should throw an error if no explorer', (done) => {
        jest.spyOn(db, 'findQuicknodeExplorer').mockResolvedValueOnce(null);
        request.put(`${BASE_URL}/update`)
            .send(data)
            .expect(401)
            .then(({ text }) => {
                expect(text).toEqual('Cannot find explorer.');
                done();
            });
    });

    it('Should throw an error if invalid plan slug', (done) => {
        jest.spyOn(db, 'findQuicknodeExplorer').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null)
        request.put(`${BASE_URL}/update`)
            .send(data)
            .expect(401)
            .then(({ text }) => {
                expect(text).toEqual('Cannot find plan.');
                done();
            });
    });

    it('Should return success if same plan', (done) => {
        jest.spyOn(db, 'findQuicknodeExplorer').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { slug: 'appchain' }}});
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ slug: 'appchain' });
        request.put(`${BASE_URL}/update`)
            .send(data)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ status: 'success' });
                done();
            });
    });

    it('Should update the subscription and return success', (done) => {
        jest.spyOn(db, 'findQuicknodeExplorer').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { slug: 'team' }}});
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, slug: 'appchain' });
        request.put(`${BASE_URL}/update`)
            .send(data)
            .expect(200)
            .then(({ body }) => {
                expect(db.updateQuicknodeSubscription).toHaveBeenCalledWith('123', '123', 1);
                expect(body).toEqual({ status: 'success' });
                done();
            });
    });
});

describe(`POST ${BASE_URL}/provision`, () => {
    beforeEach(() => jest.clearAllMocks());

    const data = {
        'http-url': '123',
        'quicknode-id': '123',
        'endpoint-id': '123',
        plan: 'appchain'
    };

    it('Should return a 401 if plan slug is invalid', (done) => {
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null);
        request.post(`${BASE_URL}/provision`)
            .send(data)
            .expect(401)
            .then(() => {
                done();
            });
    });

    it('Should return success if workspace already exists for this endpoint', (done) => {
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ slug: 'appchain' });
        jest.spyOn(db, 'findQuicknodeUser').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'findQuicknodeWorkspace').mockResolvedValueOnce({ id: 1 });
        request.post(`${BASE_URL}/provision`)
            .send(data)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ status: 'success' });
                done();
            });
    });

    it('Should return success if already an explorer for this user', (done) => {
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ slug: 'appchain' });
        jest.spyOn(db, 'findQuicknodeUser').mockResolvedValueOnce({ id: 1, explorers: [{}]});
        jest.spyOn(db, 'findQuicknodeWorkspace').mockResolvedValueOnce(null);
        jest.spyOn(db, 'createQuicknodeWorkspace').mockResolvedValueOnce({ id: 1 });

        request.post(`${BASE_URL}/provision`)
            .send(data)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ status: 'success' });
                done();
            });
    });

    it('Should create the user with the quicknode signup context when there is no user yet', (done) => {
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ slug: 'appchain' });
        jest.spyOn(db, 'findQuicknodeUser')
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: 1, explorers: [{}] });
        jest.spyOn(db, 'findQuicknodeWorkspace').mockResolvedValueOnce(null);
        jest.spyOn(db, 'createQuicknodeWorkspace').mockResolvedValueOnce({ id: 1 });

        request.post(`${BASE_URL}/provision`)
            .send(data)
            .expect(200)
            .then(() => {
                expect(db.createUser).toHaveBeenCalledWith(
                    expect.any(String),
                    expect.objectContaining({ qnId: '123' }),
                    { source: 'quicknode', flow: 'public' }
                );
                done();
            });
    });

    it('Should return success & links if explorer has been created', (done) => {
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ slug: 'appchain' });
        jest.spyOn(db, 'findQuicknodeUser').mockResolvedValueOnce({ id: 1, explorers: []});
        jest.spyOn(db, 'findQuicknodeWorkspace').mockResolvedValueOnce(null);
        jest.spyOn(db, 'createQuicknodeWorkspace').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'createExplorerFromWorkspace').mockResolvedValueOnce({
            domain: 'explorer',
            'dashboard-url': 'dashboard'
        });
        request.post(`${BASE_URL}/provision`)
            .send(data)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ status: 'success', 'access-url': 'explorer', 'dashboard-url': 'ethernal.com/webhooks/quicknode/sso' });
                done();
            });
    });
});

