/**
 * @fileoverview Plan given to the explorer created by the signup wizard (POST /api/onboarding/setup).
 * Separate from onboarding.test.js because that suite already uses up the endpoint's 10 req/min rate limit.
 */
jest.mock('@sentry/node');
jest.mock('stripe', () => jest.fn().mockImplementation(() => ({
    customers: { create: jest.fn().mockResolvedValue({ id: 'cus_test123' }) }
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
const { ProviderConnector } = require('../../lib/rpc');
const crypto = require('../../lib/crypto');
const flags = require('../../lib/flags');
const env = require('../../lib/env');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/onboarding';

const publicSetup = {
    email: 'test@test.com',
    password: 'pass123',
    path: 'public',
    rpcServer: 'http://rpc.test',
    explorerName: 'My Explorer'
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(flags, 'isFirebaseAuthEnabled').mockReturnValue(false);
    jest.spyOn(db, 'getUserByEmail').mockResolvedValue(null);
    jest.spyOn(db, 'createUser').mockResolvedValue({ id: 1, firebaseUserId: 'uid-123' });
    jest.spyOn(db, 'getStripePlan').mockResolvedValue({ id: 47, slug: 'free' });
    jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValue({ id: 100, slug: 'my-explorer', workspaceId: 10 });
    jest.spyOn(db, 'getWorkspaceById').mockResolvedValue({ id: 10, name: 'My Explorer' });
    jest.spyOn(crypto, 'firebaseHash').mockResolvedValue({ passwordHash: 'hash', passwordSalt: 'salt' });
    ProviderConnector.mockImplementation(() => ({
        fetchNetworkId: jest.fn().mockResolvedValue(123)
    }));
});

afterEach(() => {
    flags.isStripeEnabled.mockReturnValue(true);
    env.getDefaultPlanSlug.mockReturnValue('selfhosted');
});

describe(`POST ${BASE_URL}/setup, plan of the new explorer`, () => {
    it('Should put the explorer on the free Starter plan, not on the expiring default (demo) plan, when Stripe is enabled', async () => {
        env.getDefaultPlanSlug.mockReturnValue('demo');

        await request.post(`${BASE_URL}/setup`).send(publicSetup).expect(200);

        expect(db.getStripePlan).toHaveBeenCalledTimes(1);
        expect(db.getStripePlan).toHaveBeenCalledWith('free');
        expect(db.createExplorerFromOptions).toHaveBeenCalledWith(
            1,
            expect.objectContaining({ subscription: expect.objectContaining({ stripePlanId: 47, stripeId: null, status: 'active' }) })
        );
    });

    it('Should use the default plan when Stripe is not enabled (self-hosted)', async () => {
        flags.isStripeEnabled.mockReturnValue(false);
        env.getDefaultPlanSlug.mockReturnValue('selfhosted');

        await request.post(`${BASE_URL}/setup`).send(publicSetup).expect(200);

        expect(db.getStripePlan).toHaveBeenCalledWith('selfhosted');
    });
});
