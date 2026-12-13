jest.mock('@sentry/node');
// The signup endpoint allows 10 requests a minute: this file sends more than that
jest.mock('express-rate-limit', () => () => (req, res, next) => next());
const mockCustomerCreate = jest.fn().mockResolvedValue({ id: 'cus_test123' });
jest.mock('stripe', () => jest.fn().mockImplementation(() => ({
    customers: { create: mockCustomerCreate }
})));
require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/flags');
require('../mocks/lib/rpc');
require('../mocks/lib/crypto');
require('../mocks/lib/utils');
require('../mocks/lib/env');
require('../mocks/lib/firebase');
require('../mocks/lib/chains');

const db = require('../../lib/firebase');
const { enqueue } = require('../../lib/queue');
const { ProviderConnector } = require('../../lib/rpc');
const crypto = require('../../lib/crypto');
const flags = require('../../lib/flags');
const chains = require('../../lib/chains');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/onboarding';

beforeEach(() => jest.clearAllMocks());

describe(`POST ${BASE_URL}/setup`, () => {
    it('Should return 400 if email is missing', (done) => {
        request.post(`${BASE_URL}/setup`)
            .send({ password: 'pass123', path: 'private' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Missing parameter.');
                done();
            });
    });

    it('Should return 400 if password is missing', (done) => {
        request.post(`${BASE_URL}/setup`)
            .send({ email: 'test@test.com', path: 'private' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Missing parameter.');
                done();
            });
    });

    it('Should return 400 if path is missing', (done) => {
        request.post(`${BASE_URL}/setup`)
            .send({ email: 'test@test.com', password: 'pass123' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Missing parameter.');
                done();
            });
    });

    it('Should return 400 if email is already in use', (done) => {
        jest.spyOn(db, 'getUserByEmail').mockResolvedValueOnce({ id: 1, email: 'test@test.com' });

        request.post(`${BASE_URL}/setup`)
            .send({ email: 'test@test.com', password: 'pass123', path: 'private' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('This email is already in use.');
                done();
            });
    });

    it('Should return 400 if public path and rpcServer is missing', (done) => {
        jest.spyOn(db, 'getUserByEmail').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/setup`)
            .send({ email: 'test@test.com', password: 'pass123', path: 'public', explorerName: 'My Explorer' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Missing parameter: rpcServer is required for public explorers.');
                done();
            });
    });

    it('Should return 400 if public path and explorerName is missing', (done) => {
        jest.spyOn(db, 'getUserByEmail').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/setup`)
            .send({ email: 'test@test.com', password: 'pass123', path: 'public', rpcServer: 'http://rpc.test' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Missing parameter: explorerName is required for public explorers.');
                done();
            });
    });

    it('Should return 400 if public path and RPC is unreachable', (done) => {
        jest.spyOn(db, 'getUserByEmail').mockResolvedValueOnce(null);
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockRejectedValue(new Error('unreachable'))
        }));

        request.post(`${BASE_URL}/setup`)
            .send({ email: 'test@test.com', password: 'pass123', path: 'public', rpcServer: 'http://rpc.test', explorerName: 'My Explorer' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual("Our servers can't query this RPC. Please use an RPC that is reachable from the internet.");
                done();
            });
    });

    it('Should return 400 and create nothing if public path and the network id is forbidden', (done) => {
        jest.spyOn(db, 'getUserByEmail').mockResolvedValueOnce(null);
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValue(56)
        }));
        jest.spyOn(chains, 'isChainAllowed').mockResolvedValueOnce(false);
        const createUser = jest.spyOn(db, 'createUser');
        const createExplorerFromOptions = jest.spyOn(db, 'createExplorerFromOptions');

        request.post(`${BASE_URL}/setup`)
            .send({ email: 'test@test.com', password: 'pass123', path: 'public', rpcServer: 'http://rpc.test', explorerName: 'My Explorer' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`You can't create a demo with this network id (56). If you'd still like an explorer for this chain. Please reach out to contact@tryethernal.com, and we'll set one up for you.`);
                expect(chains.isChainAllowed).toHaveBeenCalledWith(56);
                expect(createUser).not.toHaveBeenCalled();
                expect(createExplorerFromOptions).not.toHaveBeenCalled();
                expect(mockCustomerCreate).not.toHaveBeenCalled();
                expect(enqueue).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should return 200 for private path: creates user + workspace, passes the signup context to createUser', (done) => {
        jest.spyOn(flags, 'isFirebaseAuthEnabled').mockReturnValueOnce(false);
        jest.spyOn(db, 'getUserByEmail').mockResolvedValueOnce(null);
        jest.spyOn(db, 'createUser').mockResolvedValueOnce({ id: 1, firebaseUserId: 'uid-123' });
        jest.spyOn(db, 'createWorkspace').mockResolvedValueOnce({ id: 10, name: 'My Workspace' });
        jest.spyOn(db, 'setCurrentWorkspace').mockResolvedValueOnce(true);
        jest.spyOn(crypto, 'firebaseHash').mockResolvedValueOnce({ passwordHash: 'hash', passwordSalt: 'salt' });

        request.post(`${BASE_URL}/setup`)
            .send({ email: 'test@test.com', password: 'pass123', path: 'private' })
            .expect(200)
            .then(({ body }) => {
                expect(db.createUser).toHaveBeenCalledWith(
                    expect.any(String),
                    expect.objectContaining({ email: 'test@test.com' }),
                    { source: 'onboarding', flow: 'private', chain: null }
                );
                expect(db.createWorkspace).toHaveBeenCalledWith(
                    expect.any(String),
                    expect.objectContaining({ name: expect.any(String), public: false, tracing: 'hardhat' })
                );
                expect(db.setCurrentWorkspace).toHaveBeenCalled();
                // The User afterCreate hook is the only place enqueuing processUser, from the context given to createUser
                expect(enqueue).not.toHaveBeenCalledWith('processUser', expect.anything(), expect.anything());
                expect(body.token).toBeDefined();
                expect(body.user).toBeDefined();
                expect(body.workspace).toBeDefined();
                expect(body.explorer).toBeUndefined();
                done();
            });
    });

    describe('network id of a private workspace', () => {
        /**
         * Posts a private-workspace signup with the given extra fields.
         * @param {Object} extra - Fields merged into the signup body
         * @returns {Promise<Object>} The supertest response
         */
        const signupPrivate = (extra) => {
            jest.spyOn(flags, 'isFirebaseAuthEnabled').mockReturnValueOnce(false);
            jest.spyOn(db, 'getUserByEmail').mockResolvedValueOnce(null);
            jest.spyOn(db, 'createUser').mockResolvedValueOnce({ id: 1, firebaseUserId: 'uid-123' });
            jest.spyOn(db, 'createWorkspace').mockResolvedValueOnce({ id: 10, name: 'My Workspace' });
            jest.spyOn(db, 'setCurrentWorkspace').mockResolvedValueOnce(true);
            jest.spyOn(crypto, 'firebaseHash').mockResolvedValueOnce({ passwordHash: 'hash', passwordSalt: 'salt' });

            return request.post(`${BASE_URL}/setup`)
                .send({ email: 'test@test.com', password: 'pass123', path: 'private', ...extra })
                .expect(200);
        };

        it('Should store no network id (not mainnet) when the browser could not read it', async () => {
            await signupPrivate({ networkId: null });

            expect(db.createWorkspace.mock.calls[0][1].networkId).toBeNull();
        });

        it('Should store no network id when none is sent', async () => {
            await signupPrivate({});

            expect(db.createWorkspace.mock.calls[0][1].networkId).toBeNull();
        });

        it.each([
            [31337, '31337'],
            ['1337', '1337']
        ])('Should store the network id read by the browser (%p)', async (sent, stored) => {
            await signupPrivate({ networkId: sent });

            expect(db.createWorkspace.mock.calls[0][1].networkId).toBe(stored);
        });

        it.each([['abc'], [0], [-5], ['1.5'], ['0x7a69'], [{ a: 1 }]])('Should store no network id when the sent one is not a positive integer (%p)', async (sent) => {
            await signupPrivate({ networkId: sent });

            expect(db.createWorkspace.mock.calls[0][1].networkId).toBeNull();
        });
    });

    it('Should return 200 for public path: creates user + workspace + explorer, passes the signup context to createUser', (done) => {
        jest.spyOn(flags, 'isFirebaseAuthEnabled').mockReturnValueOnce(false);
        jest.spyOn(db, 'getUserByEmail').mockResolvedValueOnce(null);
        jest.spyOn(db, 'createUser').mockResolvedValueOnce({ id: 1, firebaseUserId: 'uid-123' });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 5, slug: 'free' });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 100, slug: 'my-explorer', name: 'My Explorer', workspaceId: 10 });
        jest.spyOn(db, 'getWorkspaceById').mockResolvedValueOnce({ id: 10, name: 'My Explorer' });
        jest.spyOn(crypto, 'firebaseHash').mockResolvedValueOnce({ passwordHash: 'hash', passwordSalt: 'salt' });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValue(123)
        }));

        request.post(`${BASE_URL}/setup`)
            .send({
                email: 'test@test.com',
                password: 'pass123',
                path: 'public',
                rpcServer: 'http://rpc.test',
                explorerName: 'My Explorer',
                nativeToken: 'ETH',
                chainParam: 'base'
            })
            .expect(200)
            .then(({ body }) => {
                expect(chains.isChainAllowed).toHaveBeenCalledWith(123);
                expect(db.createUser).toHaveBeenCalledWith(
                    expect.any(String),
                    expect.objectContaining({ email: 'test@test.com' }),
                    { source: 'onboarding', flow: 'public', chain: 'base' }
                );
                expect(db.createExplorerFromOptions).toHaveBeenCalledWith(
                    1,
                    expect.objectContaining({ name: 'My Explorer', onboarding_source: 'onboarding', chain: 'base' })
                );
                expect(enqueue).not.toHaveBeenCalledWith('processUser', expect.anything(), expect.anything());
                expect(body.token).toBeDefined();
                expect(body.user).toBeDefined();
                expect(body.workspace).toBeDefined();
                expect(body.explorer).toBeDefined();
                done();
            });
    });
});
