jest.mock('@sentry/node');
const mockTrack = jest.fn();
jest.mock('../../lib/analytics', () => jest.fn().mockImplementation(() => ({ track: mockTrack, shutdown: jest.fn() })));
const mockSubscriptionCreate = jest.fn().mockResolvedValue({ id: 'id' });
jest.mock('random-word-slugs', () => ({
    generateSlug: jest.fn()
}));
jest.mock('stripe', () => {
    return jest.fn().mockImplementation(() => {
        return {
            subscriptions: {
                create: mockSubscriptionCreate
            }
        }
    });
});
const mockAxiosGet = jest.fn().mockResolvedValue({ data: 'export default {}' });
jest.mock('axios', () => ({
    get: mockAxiosGet
}));
const mockCountUp = jest.fn();
const mockGetCount = jest.fn();
jest.mock('../../lib/counter', () => ({
    countUp: mockCountUp,
    getCount: mockGetCount
}));
require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/mailjet');
require('../mocks/lib/flags');
require('../mocks/lib/rpc');
require('../mocks/lib/crypto');
require('../mocks/lib/utils');
require('../mocks/lib/env');
require('../mocks/lib/firebase');
require('../mocks/middlewares/auth');
require('../mocks/lib/chains');

const { __limitWithInfo: mockLimitWithInfo } = require('rolling-rate-limiter');
const db = require('../../lib/firebase');
const { enqueue } = require('../../lib/queue');
const { ProviderConnector, DexConnector } = require('../../lib/rpc');
const crypto = require('../../lib/crypto');
const chains = require('../../lib/chains');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/demo';

beforeEach(() => {
    jest.clearAllMocks();
    mockLimitWithInfo.mockReset();
    mockLimitWithInfo.mockResolvedValue({ blocked: false });
});

describe(`POST ${BASE_URL}/explorers/:id/v2_dexes`, () => {
    it('Should throw an error if no explorer', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/explorers/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                done();
            });
    });

    it('Should throw an error if no demo user', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/explorers/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find demo account.');
                done();
            });
    });

    it('Should throw an error if the explorer is not a demo', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({
            id: 1,
            isDemo: false
        });

        request.post(`${BASE_URL}/explorers/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                done();
            });
    });

    it('Should throw an error if cannot get factory address', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({
            id: 1,
            workspace: { rpcServer: 'rpc' },
            isDemo: true
        });
        DexConnector.mockImplementation(() => ({
            getFactory: jest.fn().mockRejectedValueOnce('Error')
        }));

        request.post(`${BASE_URL}/explorers/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Couldn't get factory address for router. Check that the factory method is present and returns an address.`);
                done();
            });
    });

    it('Should throw an error if invalid factory address', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({
            id: 1,
            workspace: { rpcServer: 'rpc' },
            isDemo: true
        });
        DexConnector.mockImplementation(() => ({
            getFactory: jest.fn().mockResolvedValueOnce('0x123')
        }));

        request.post(`${BASE_URL}/explorers/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Invalid factory address.`);
                done();
            });
    });

    it('Should fail if missing parameters', (done) => {
        request.post(`${BASE_URL}/explorers/1/v2_dexes`)
            .send({ data: {} })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Missing parameters');
                done();
            });
    });

    it('Should return the created dex', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({
            id: 1,
            workspace: { rpcServer: 'rpc' },
            isDemo: true
        });
        DexConnector.mockImplementation(() => ({
            getFactory: jest.fn().mockResolvedValueOnce('0x4150e51980114468aa8309bb72f027d8bff41353')
        }));
        jest.spyOn(db, 'createExplorerV2Dex').mockResolvedValueOnce({ id: 1, routerAddress: '0x123', factoryAddress: '0x456' });

        request.post(`${BASE_URL}/explorers/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ v2Dex: { id: 1, routerAddress: '0x123', factoryAddress: '0x456' } });
                done();
            });
    });
});

describe(`GET ${BASE_URL}/explorers`, () => {
    it('accepts a later reminder email but not the original demo banner link', async () => {
        const real = jest.requireActual('../../lib/crypto');
        const bannerToken = real.encode({ explorerId: 1, iat: 1000 });
        const emailToken = real.encode({ explorerId: 1, iat: 260200 });
        crypto.decode.mockImplementation(real.decode);
        try {
            for (const token of [bannerToken, emailToken]) {
                db.getExplorerById.mockResolvedValueOnce({ id: 1, isDemo: true, themes: { banner: `<a data-jwt="${bannerToken}">` } });
                db.getUser.mockResolvedValue({ id: 2 });
                await request.get(`${BASE_URL}/explorers`).query({ token }).expect(token === emailToken ? 200 : 400);
            }
        } finally {
            crypto.decode.mockReturnValue('1234');
        }
    });

    it('Should fail if no user', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce(null);

        request.get(`${BASE_URL}/explorers?token=token`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find user.');
                done();
            });
    });

    it('Should return an error if invalid token', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce(null);

        request.get(`${BASE_URL}/explorers?token=token`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Invalid token.');
                done();
            });
    });

    it('Should return if cannot find explorer', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.get(`${BASE_URL}/explorers?token=token`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                done();
            });
    });

    it('Should return an error if not a demo anymore', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: false });

        request.get(`${BASE_URL}/explorers?token=token`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('This token has already been used. Please create another demo explorer and try again.');
                done();
            });
    })

    it('Should return explorer info', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true, name: 'explorer', rpcServer: 'rpc.demo' });

        request.get(`${BASE_URL}/explorers?token=token`)
            .send({ data: { token: 'token' }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ id: 1, name: 'explorer', rpcServer: 'rpc.demo' });
                done();
            });
    });
});

describe(`POST ${BASE_URL}/migrateExplorer`, () => {
    it('Should fail if trial has already been used', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });

        request.post(`${BASE_URL}/migrateExplorer`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`You've already used your trial.`);
                done();
            });
    });

    it('Should fail if token is invalid', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce(null);

        request.post(`${BASE_URL}/migrateExplorer`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Invalid token.');
                done();
            });
    });

    it('Should fail if cannot find explorer', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/migrateExplorer`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                done();
            });
    });

    it('Should fail if explorer is not a demo anymore', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: false });

        request.post(`${BASE_URL}/migrateExplorer`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('This token has already been used. Please create another demo explorer and try again.');
                done();
            });
    });

    it('Should fail if no user', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/migrateExplorer`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find user.');
                done();
            });
    });

    it('Should fail if cannot find plan', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, canTrial: true });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/migrateExplorer`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find plan.');
                done();
            });
    });

    it('Should return the migrated explorer id', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true, workspace: { name: 'explorer' }});
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, canTrial: true });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ stripePriceId: 'id' });
        jest.spyOn(db, 'migrateDemoExplorer').mockResolvedValueOnce();

        request.post(`${BASE_URL}/migrateExplorer`)
            .send({ data: { token: 'token' }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ explorerId: 1 });
                done();
            });
    });
});

it.each(['migrateExplorer', 'migrateExplorerToFreePlan'])('requires the email link for %s', async route => {
    crypto.decode.mockReturnValueOnce({ explorerId: 1, iat: 1000 });
    db.getExplorerById.mockResolvedValueOnce({ id: 1, isDemo: true });
    await request.post(`${BASE_URL}/${route}`).send({ data: { token: 'previous' } }).expect(400, 'Invalid token.');
    expect(mockSubscriptionCreate).not.toHaveBeenCalled();
    expect(db.migrateDemoExplorerToFreePlan).not.toHaveBeenCalled();
});

describe(`POST ${BASE_URL}/migrateExplorerToFreePlan`, () => {
    const freePlan = { id: 7, slug: 'free', price: 0 };

    it('Should fail if token is missing', (done) => {
        request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: {}})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Missing parameter.');
                expect(db.migrateDemoExplorerToFreePlan).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should fail if token is invalid', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce(null);

        request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Invalid token.');
                expect(db.migrateDemoExplorerToFreePlan).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should fail if the explorer is not owned by the demo account', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                expect(db.getExplorerById).toHaveBeenCalledWith(1, 1);
                expect(db.migrateDemoExplorerToFreePlan).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should fail if explorer is not a demo anymore', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: false });

        request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('This token has already been used. Please create another demo explorer and try again.');
                expect(db.migrateDemoExplorerToFreePlan).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should fail if no user', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find user.');
                expect(db.migrateDemoExplorerToFreePlan).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should fail if the free plan does not exist', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 2 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(db.getStripePlan).toHaveBeenCalledWith('free');
                expect(text).toEqual('Could not find plan.');
                expect(db.migrateDemoExplorerToFreePlan).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should not move the explorer to a plan that is not free', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 2 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 8, slug: 'free', price: 150 });

        request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find plan.');
                expect(db.migrateDemoExplorerToFreePlan).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should move the explorer to the user on the free plan and stop the drip emails', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, slug: 'my-chain', isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 2 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(freePlan);
        jest.spyOn(db, 'migrateDemoExplorerToFreePlan').mockResolvedValueOnce();

        request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ explorerId: 1 });
                expect(db.getUser).toHaveBeenCalledWith('123');
                expect(db.migrateDemoExplorerToFreePlan).toHaveBeenCalledWith(1, 2, freePlan);
                expect(db.skipDripEmailsForExplorer).toHaveBeenCalledWith(1);
                expect(enqueue).toHaveBeenCalledWith('updateExplorerSyncingProcess', 'updateExplorerSyncingProcess-1', {
                    explorerSlug: 'my-chain', reset: true
                });
                done();
            });
    });

    it('Should send the demo_migrate event, keyed on the user like the paid migration, once the explorer is kept', async () => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, slug: 'my-chain', isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 2 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(freePlan);
        jest.spyOn(db, 'migrateDemoExplorerToFreePlan').mockResolvedValueOnce();

        await request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(200);

        expect(mockTrack).toHaveBeenCalledTimes(1);
        expect(mockTrack).toHaveBeenCalledWith(2, 'explorer:demo_migrate', { is_trial: false, plan_slug: 'free' });
    });

    it('Should not report success if the migration fails', (done) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, slug: 'my-chain', isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 2 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(freePlan);
        jest.spyOn(db, 'migrateDemoExplorerToFreePlan').mockRejectedValueOnce(new Error('Not allowed'));

        request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(500)
            .then(() => {
                expect(db.skipDripEmailsForExplorer).not.toHaveBeenCalled();
                expect(enqueue).not.toHaveBeenCalled();
                expect(mockTrack).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should answer "already used" to the visitor who lost a race for the same demo explorer', async () => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, slug: 'my-chain', isDemo: true });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 2 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(freePlan);
        jest.spyOn(db, 'migrateDemoExplorerToFreePlan').mockRejectedValueOnce(Object.assign(new Error('claimed'), { code: 'DEMO_ALREADY_CLAIMED' }));

        const { text } = await request.post(`${BASE_URL}/migrateExplorerToFreePlan`)
            .send({ data: { token: 'token' }})
            .expect(400);

        expect(text).toEqual('This token has already been used. Please create another demo explorer and try again.');
        expect(db.skipDripEmailsForExplorer).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
        expect(mockTrack).not.toHaveBeenCalled();
    });
});

describe(`POST ${BASE_URL}/migrateExplorer plan choice`, () => {
    describe('with a plan the trial can start on', () => {
        beforeEach(() => {
            jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });
            jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, isDemo: true, workspaceId: 3 });
            jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, canTrial: true, stripeCustomerId: 'cus_1' });
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ stripePriceId: 'price_chosen' });
        });

        it('Should start the trial on the plan the visitor chose', async () => {
            await request.post(`${BASE_URL}/migrateExplorer`)
                .send({ data: { token: 'token', stripePlanSlug: 'explorer-150' }})
                .expect(200);

            expect(db.getStripePlan).toHaveBeenCalledWith('explorer-150');
            expect(mockSubscriptionCreate).toHaveBeenCalledWith(expect.objectContaining({
                items: [{ price: 'price_chosen' }],
                metadata: { explorerId: 1 }
            }));
        });

        it('Should return the date the trial ends, for the confirmation shown to the owner', async () => {
            mockSubscriptionCreate.mockResolvedValueOnce({ id: 'id', trial_end: 1797000000 });

            const { body } = await request.post(`${BASE_URL}/migrateExplorer`)
                .send({ data: { token: 'token', stripePlanSlug: 'explorer-150' }})
                .expect(200);

            expect(body).toEqual({ explorerId: 1, trialEndsAt: '2026-12-11T14:40:00.000Z' });
        });

        it('Should accept App Chain too', async () => {
            await request.post(`${BASE_URL}/migrateExplorer`)
                .send({ data: { token: 'token', stripePlanSlug: 'explorer-500' }})
                .expect(200);

            expect(db.getStripePlan).toHaveBeenCalledWith('explorer-500');
        });

        it('Should fall back to the DEMO_TRIAL_SLUG plan when no plan is sent, for a window opened before the change', async () => {
            await request.post(`${BASE_URL}/migrateExplorer`)
                .send({ data: { token: 'token' }})
                .expect(200);

            expect(db.getStripePlan).toHaveBeenCalledWith('slug');
        });
    });

    it.each(['free', 'enterprise', 'demo', 'quicknode'])('Should refuse %s as a trial plan', async (slug) => {
        jest.spyOn(crypto, 'decode').mockReturnValueOnce({ explorerId: 1, purpose: 'demo-claim' });

        await request.post(`${BASE_URL}/migrateExplorer`)
            .send({ data: { token: 'token', stripePlanSlug: slug }})
            .expect(400)
            .then(({ text }) => expect(text).toEqual('Invalid plan.'));

        expect(mockSubscriptionCreate).not.toHaveBeenCalled();
    });
});

describe(`POST ${BASE_URL}/explorers`, () => {
    mockAxiosGet.mockResolvedValueOnce({ data: 'export default { "1": "ethereum" }' });
    const flags = require('../../lib/flags');
    beforeEach(() => flags.isSelfHosted.mockReturnValue(false));

    it('refuses self-hosted demo creation even with email configured', async () => {
        flags.isSelfHosted.mockReturnValue(true);
        await request.post(`${BASE_URL}/explorers`).send({ rpcServer: 'rpc.demo', email: 'dev@example.com' })
            .expect(400, 'Demo explorers require email delivery.');
        expect(ProviderConnector).not.toHaveBeenCalled();
        expect(db.createExplorerFromOptions).not.toHaveBeenCalled();
    });

    it('does not start a demo without email delivery', async () => {
        require('../../lib/flags').isMailjetEnabled.mockReturnValueOnce(false);
        await request.post(`${BASE_URL}/explorers`).send({ rpcServer: 'rpc.demo', email: 'dev@example.com' })
            .expect(400, 'Demo explorers require email delivery.');
        expect(db.createExplorerFromOptions).not.toHaveBeenCalled();
    });

    it('sends the welcome link to the creator and accepts it on Starter without drip', async () => {
        require('../../lib/flags').isDripEmailEnabled.mockReturnValueOnce(false);
        db.getUserById.mockResolvedValueOnce({ id: 123 });
        db.getStripePlan.mockResolvedValueOnce({ id: 1 });
        db.createExplorerFromOptions.mockResolvedValueOnce({ id: 4, slug: 'slug' });
        ProviderConnector.mockImplementationOnce(() => ({ fetchNetworkId: jest.fn().mockResolvedValue(1337) }));
        const { text } = await request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', email: 'dev@example.com' }).expect(200);
        expect(text).toBe('OK');
        const [, , data] = enqueue.mock.calls.find(([name]) => name === 'sendDemoExplorerLink');
        const real = jest.requireActual('../../lib/crypto');
        crypto.encode.mockImplementationOnce(real.encode);
        await require('../../jobs/sendDemoExplorerLink')({ data });
        const message = require('node-mailjet').apiConnect().post.mock.results[0].value.request.mock.calls[0][0].Messages[0];
        expect(message.To).toEqual([{ Email: 'dev@example.com' }]);
        const token = message.TextPart.match(/explorerToken=([^&\s]+)/)[1];
        crypto.decode.mockImplementationOnce(real.decode);
        db.getExplorerById.mockResolvedValueOnce({ id: 4, slug: 'slug', isDemo: true });
        db.getUser.mockResolvedValueOnce({ id: 2 });
        db.getStripePlan.mockResolvedValueOnce({ id: 7, slug: 'free', price: 0 });
        await request.post(`${BASE_URL}/migrateExplorerToFreePlan`).send({ data: { token } }).expect(200);
        expect(db.migrateDemoExplorerToFreePlan).toHaveBeenCalledWith(4, 2, expect.anything());
    });

    it('Should return an error if trying to create an explorer for a forbidden network id', (done) => {
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValueOnce(1)
        }));
        jest.spyOn(chains, 'isChainAllowed').mockResolvedValueOnce(false);

        request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`You can't create a demo with this network id (1). If you'd still like an explorer for this chain. Please reach out to contact@tryethernal.com, and we'll set one up for you.`);
                done();
            });
    });

    it('Should return an error if the rpc url is refused as private or internal', (done) => {
        ProviderConnector.mockImplementationOnce(() => {
            throw new Error('This RPC URL is not allowed: it must be a publicly reachable address');
        });

        request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'http://169.254.169.254', nativeToken: 'token', email: 'email@email.com' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Our servers can't query this rpc, please use a rpc that is reachable from the internet.`);
                expect(db.createExplorerFromOptions).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should answer 429 and create nothing when the client is over the hourly limit', async () => {
        mockLimitWithInfo.mockResolvedValueOnce({ blocked: true, millisecondsUntilAllowed: 90000 });

        const response = await request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(429);

        expect(response.headers['retry-after']).toEqual('90');
        expect(response.text).toMatch(/Too many demo explorers/);
        expect(response.text).toMatch(/contact@tryethernal\.com/);
        expect(ProviderConnector).not.toHaveBeenCalled();
        expect(db.createExplorerFromOptions).not.toHaveBeenCalled();
    });

    it('Should answer 429 when the client is over the daily limit', async () => {
        mockLimitWithInfo
            .mockResolvedValueOnce({ blocked: false })
            .mockResolvedValueOnce({ blocked: true, millisecondsUntilAllowed: 3600000 });

        const response = await request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(429);

        expect(response.text).toMatch(/today/);
        expect(db.createExplorerFromOptions).not.toHaveBeenCalled();
    });

    it('Should count the client by the address the proxy in front of the app reports, not by what the client claims', async () => {
        mockLimitWithInfo.mockResolvedValue({ blocked: true, millisecondsUntilAllowed: 1000 });

        await request.post(`${BASE_URL}/explorers`)
            .set('X-Forwarded-For', '1.2.3.4, 8.8.4.4')
            .send({ rpcServer: 'rpc.demo', email: 'email@email.com' })
            .expect(429);

        expect(mockLimitWithInfo).toHaveBeenCalledWith('8.8.4.4');
        expect(mockLimitWithInfo).not.toHaveBeenCalledWith('1.2.3.4');
    });

    it('Should fall back to the connection address when the forwarded address is not an IP', async () => {
        mockLimitWithInfo.mockResolvedValue({ blocked: true, millisecondsUntilAllowed: 1000 });

        await request.post(`${BASE_URL}/explorers`)
            .set('X-Forwarded-For', 'not-an-ip')
            .send({ rpcServer: 'rpc.demo', email: 'email@email.com' })
            .expect(429);

        expect(mockLimitWithInfo).toHaveBeenCalledWith('127.0.0.1');
    });

    it('Should return an error if rpc is not reachable', (done) => {
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockRejectedValue()
        }));

        request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Our servers can't query this rpc, please use a rpc that is reachable from the internet.`);
                done();
            });
    });

    it('Should return an error if creation fails', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 123 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce(null);
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValueOnce(1)
        }));

        request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not create explorer. Please retry.');
                done();
            });
    });

    it('Should return an error if the plan is invalid', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 123 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null);
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValueOnce(1)
        }));

        request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Error setting up the explorer. Please retry.');
                done();
            });
    });

    it('Should send the demo_create event, keyed on the explorer because a demo has no account', async () => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 123 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 4, slug: 'slug' });
        jest.spyOn(db, 'createDripSchedule').mockResolvedValueOnce([{ id: 10, step: 1 }]);
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValueOnce(1337)
        }));

        await request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(200);

        expect(mockTrack).toHaveBeenCalledWith('demo:4', 'explorer:demo_create', { explorer_id: 4, chain_id: 1337 });
    });

    it('Should create the demo explorer', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 123 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, capabilities: { expiresAfter: 7 } });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1, slug: 'slug' });
        jest.spyOn(db, 'createDripSchedule').mockResolvedValueOnce([
            { id: 10, step: 1 }, { id: 13, step: 4 }, { id: 14, step: 5 }, { id: 15, step: 6 }
        ]);
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValueOnce(1)
        }));
        mockGetCount.mockResolvedValueOnce(0);

        request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(200)
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('sendDiscordMessage', 'sendDiscordMessage-1', { content: expect.any(String), channel: expect.any(String) });
                expect(enqueue).toHaveBeenCalledWith('sendDripEmail', 'sendDripEmail-step1-1', {
                    scheduleId: 10,
                    email: 'email@email.com',
                    explorerSlug: 'slug',
                    step: 1,
                    expiresAfterDays: 7
                }, 1);
                done();
            });
    });

    it('Should not enqueue AI profile research for the new demo, even with the research keys configured', async () => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 123 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, capabilities: { expiresAfter: 7 } });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1, slug: 'slug' });
        jest.spyOn(db, 'createDripSchedule').mockResolvedValueOnce([{ id: 10, step: 1 }]);
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValueOnce(1)
        }));

        await request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(200);

        expect(enqueue).toHaveBeenCalledWith('sendDripEmail', 'sendDripEmail-step1-1', expect.anything(), 1);
        expect(enqueue).not.toHaveBeenCalledWith('enrichDemoProfile', expect.anything(), expect.anything());
    });

    it('Should tell the step 1 email there is no expiry when the default plan has none', (done) => {
        jest.spyOn(db, 'getUserById').mockResolvedValueOnce({ id: 123 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, capabilities: {} });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1, slug: 'slug' });
        jest.spyOn(db, 'createDripSchedule').mockResolvedValueOnce([
            { id: 10, step: 1 }, { id: 13, step: 4 }, { id: 14, step: 5 }, { id: 15, step: 6 }
        ]);
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValueOnce(1)
        }));
        mockGetCount.mockResolvedValueOnce(0);

        request.post(`${BASE_URL}/explorers`)
            .send({ name: 'demo', rpcServer: 'rpc.demo', nativeToken: 'token', email: 'email@email.com' })
            .expect(200)
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('sendDripEmail', 'sendDripEmail-step1-1', {
                    scheduleId: 10,
                    email: 'email@email.com',
                    explorerSlug: 'slug',
                    step: 1,
                    expiresAfterDays: null
                }, 1);
                done();
            });
    });
});
