const mockCustomersRetrieve = jest.fn();
const mockSubscriptionCreate = jest.fn();
const mockSubscriptionRetrieve = jest.fn();
const mockSubscriptionUpdate = jest.fn();
const mockSubscriptionItemDelete = jest.fn();
const mockInvoiceListUpcomingLines = jest.fn();
const mockSubscriptionItemUpdate = jest.fn();
const mockSubscriptionCancel = jest.fn();
const mockTrack = jest.fn();

jest.mock('../../lib/analytics', () => jest.fn().mockImplementation(() => ({ track: mockTrack, shutdown: jest.fn() })));

jest.mock('stripe', () => {
    return jest.fn().mockImplementation(() => {
        return {
            customers: {
                retrieve: mockCustomersRetrieve
            },
            subscriptions: {
                create: mockSubscriptionCreate,
                retrieve: mockSubscriptionRetrieve,
                update: mockSubscriptionUpdate,
                cancel: mockSubscriptionCancel
            },
            subscriptionItems: {
                del: mockSubscriptionItemDelete,
                update: mockSubscriptionItemUpdate
            },
            invoices: {
                listUpcomingLines: mockInvoiceListUpcomingLines
            }
        }
    });
});

require('../mocks/lib/queue');
require('../mocks/lib/rpc');
require('../mocks/lib/utils');
require('../mocks/lib/firebase');
require('../mocks/lib/pm2');
require('../mocks/lib/flags');
require('../mocks/lib/chains');
require('../mocks/lib/env');
require('../mocks/middlewares/auth');
const { Explorer } = require('../mocks/models');
const { enqueue, bulkEnqueue } = require('../../lib/queue');
const db = require('../../lib/firebase');
const { BannerTooLongError } = require('../../lib/sanitizeBanner');
const PM2 = require('../../lib/pm2');
const { ProviderConnector, DexConnector } = require('../../lib/rpc');
const { withTimeout, validateBNString } = require('../../lib/utils');
const flags = require('../../lib/flags');
const chains = require('../../lib/chains');
const authMiddleware = require('../../middlewares/auth');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/explorers';

const hasReachedTransactionQuota = jest.fn().mockResolvedValue(false);

beforeEach(() => {
    // Restore all mocks to their original implementations
    // This is crucial to prevent persistent mocks from previous tests affecting current test
    jest.restoreAllMocks();
    jest.clearAllMocks();
    
    // Explicitly restore spies that are commonly overridden with persistent mocks
    // This ensures they start fresh for each test
    if (jest.isMockFunction(db.getStripePlan)) {
        db.getStripePlan.mockRestore();
    }
    if (jest.isMockFunction(db.getUser)) {
        db.getUser.mockRestore();
    }
    if (jest.isMockFunction(db.getWorkspaceById)) {
        db.getWorkspaceById.mockRestore();
    }
    if (jest.isMockFunction(db.createExplorerFromOptions)) {
        db.createExplorerFromOptions.mockRestore();
    }
    
    // Reset mock implementations that are overridden in individual tests
    // This ensures tests don't affect each other when run together
    authMiddleware.mockReset();
    authMiddleware.mockImplementation((req, res, next) => {
        req.body.data = { 
            ...(req.body.data || {}),
            uid: '123',
            user: { id: 1 }
        };
        next();
    });
    
    // Reset ProviderConnector if it was overridden, then restore default
    ProviderConnector.mockReset();
    ProviderConnector.mockImplementation(() => ({
        fetchNetworkId: jest.fn().mockResolvedValue(1),
        fetchRawBlockWithTransactions: jest.fn().mockResolvedValue({
            number: '0x1',
            transactions: []
        }),
        fetchBlockWithTransactions: jest.fn().mockResolvedValue({
            number: 1,
            transactions: []
        }),
        fetchTransactionReceipt: jest.fn().mockResolvedValue({
            status: 1
        })
    }));
    
    // Reset DexConnector if it was overridden, then restore default
    DexConnector.mockReset();
    DexConnector.mockImplementation(() => ({
        getFactory: jest.fn().mockResolvedValue('0x123')
    }));
    
    // Reset PM2 if it was overridden
    PM2.mockReset();
    
    // Re-create spies that are needed by default
    jest.spyOn(db, 'getWorkspaceById').mockResolvedValue({ id: 1 });
});

describe(`POST ${BASE_URL}/:id/v2_dexes`, () => {
    it('Should throw an error if no explorer', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                done();
            });
    });

    it('Should throw an error if cannot get factory address', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({
            id: 1,
            workspace: { rpcServer: 'rpc' }
        });
        DexConnector.mockImplementation(() => ({
            getFactory: jest.fn().mockRejectedValueOnce('Error')
        }));

        request.post(`${BASE_URL}/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Couldn't get factory address for router. Check that the factory method is present and returns an address.`);
                done();
            });
    });

    it('Should throw an error if invalid factory address', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({
            id: 1,
            workspace: { rpcServer: 'rpc' }
        });
        DexConnector.mockImplementation(() => ({
            getFactory: jest.fn().mockResolvedValueOnce('0x123')
        }));

        request.post(`${BASE_URL}/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Invalid factory address.`);
                done();
            });
    });

    it('Should return the created dex', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({
            id: 1,
            workspace: { rpcServer: 'rpc' }
        });
        DexConnector.mockImplementation(() => ({
            getFactory: jest.fn().mockResolvedValueOnce('0x4150e51980114468aa8309bb72f027d8bff41353')
        }));
        jest.spyOn(db, 'createExplorerV2Dex').mockResolvedValueOnce({ id: 1, routerAddress: '0x123', factoryAddress: '0x456' });

        request.post(`${BASE_URL}/1/v2_dexes`)
            .send({ data: { routerAddress: '0x123', wrappedNativeTokenAddress: '0x456' }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ v2Dex: { id: 1, routerAddress: '0x123', factoryAddress: '0x456' }});
                done();
            });
    });
})

describe(`POST ${BASE_URL}/:id/faucets`, () => {
    it('Should return faucet info', (done) => {
        jest.spyOn(db, 'createFaucet').mockResolvedValueOnce({ id: 1, address: '0x123' });
        request.post(`${BASE_URL}/1/faucets`)
            .send({ data: { amount: String(1 ** 18), interval: 24 * 60 }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ id: 1, address: '0x123' });
                done();
            });
    })

    it('Should throw an error if invalid amount', (done) => {
        validateBNString.mockReturnValueOnce(false);
        request.post(`${BASE_URL}/1/faucets`)
            .send({ data: { amount: '-1', interval: 24 * 60 }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Invalid amount.');
                done();
            });
    });

    it('Should throw an error if invalid interval', (done) => {
        request.post(`${BASE_URL}/1/faucets`)
            .send({ data: { amount: String(1 ** 18), interval: -1 }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Interval must be greater than 0.');
                done();
            });
    });
});

describe(`GET ${BASE_URL}/billing`, () => {
    it('Should only return active explorers', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
        mockInvoiceListUpcomingLines.mockResolvedValueOnce({ data: [{ amount: 10000 }, { amount: 0 }, { amount: -10000 }]});
        jest.spyOn(db, 'getStripeSubscriptionsByExplorerIds')
            .mockResolvedValueOnce([{
                explorerId: 1,
                stripePlan: { name: 'Team' },
                formattedStatus: 'Active',
                stripeId: 'test'
            }]);
        jest.spyOn(db, 'getUserExplorers').mockResolvedValueOnce({
            items: [
                { id: 1, name: 'Test' },
                { id: 2 }
            ]
        });

        request.get(`${BASE_URL}/billing`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    activeExplorers: [
                        { id: 1, name: 'Test', planName: 'Team', planCost: 100, subscriptionStatus: 'Active' }
                    ],
                    totalCost: 100
                });
                done();
            });
    });

    it('Should handle subscription without stripeId', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripeSubscriptionsByExplorerIds')
            .mockResolvedValueOnce([{
                explorerId: 1,
                stripePlan: { name: 'Team' },
                formattedStatus: 'Active'
            }]);
        jest.spyOn(db, 'getUserExplorers').mockResolvedValueOnce({
            items: [
                { id: 1, name: 'Test' },
            ]
        });

        request.get(`${BASE_URL}/billing`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    activeExplorers: [
                        { id: 1, name: 'Test', planName: 'Team', planCost: 0, subscriptionStatus: 'Active' }
                    ],
                    totalCost: 0
                });
                done();
            });
    });

    it('Should handle canceled trials', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
        mockInvoiceListUpcomingLines.mockRejectedValueOnce({ code: 'invoice_upcoming_none' });
        jest.spyOn(db, 'getStripeSubscriptionsByExplorerIds')
            .mockResolvedValueOnce([{
                explorerId: 1,
                stripePlan: { name: 'Team' },
                formattedStatus: 'Trial',
                stripeId: 'test'
            }]);
        jest.spyOn(db, 'getUserExplorers').mockResolvedValueOnce({
            items: [
                { id: 1, name: 'Test' },
            ]
        });

        request.get(`${BASE_URL}/billing`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    activeExplorers: [
                        { id: 1, name: 'Test', planName: 'Team', planCost: 0, subscriptionStatus: 'Trial' }
                    ],
                    totalCost: 0
                });
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:id/startTrial`, () => {
    it('Should return an error if cannot find user', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/1/startTrial`)
            .send({ data: { stripePlanSlug: 'slug' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Could not find user.`);
                done();
            });
    });

    it('Should return an error if user cannot trial', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ canTrial: false });

        request.post(`${BASE_URL}/1/startTrial`)
            .send({ data: { stripePlanSlug: 'slug' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`You've already used your trial.`);
                done();
            });
    });

    it('Should return an error if cannot find explorer', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ canTrial: true });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/1/startTrial`)
            .send({ data: { stripePlanSlug: 'slug' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                done();
            });
    });

    it('Should return an error if cannot find plan', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ canTrial: true });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/1/startTrial`)
            .send({ data: { stripePlanSlug: 'slug' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find plan.');
                done();
            });
    });

    it('Should return an error if cannot start subscription', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ canTrial: true });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ stripePriceId: 'id' });
        mockSubscriptionCreate.mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/1/startTrial`)
            .send({ data: { stripePlanSlug: 'explorer-150' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Error while starting trial. Please try again.');
                done();
            });
    });

    it('Should return a 200 if trial has been started', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, canTrial: true });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, stripePriceId: 'id' });
        mockSubscriptionCreate.mockResolvedValueOnce({ id: 'subscription' });
        mockCustomersRetrieve.mockResolvedValueOnce({ id: 'customer' })

        request.post(`${BASE_URL}/1/startTrial`)
            .send({ data: { stripePlanSlug: 'explorer-150' }})
            .expect(200)
            .then(() => {
                expect(db.createExplorerSubscription).toHaveBeenCalledWith(1, 1, 1, { id: 'subscription', customer: { id: 'customer' }});
                expect(db.disableUserTrial).toHaveBeenCalledWith(1);
                done();
            });
    });

    it('Should move the explorer\'s existing subscription to the trial plan instead of adding a second one', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, canTrial: true });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { id: 9, stripePlanId: 47 }});
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 2, stripePriceId: 'id' });
        mockSubscriptionCreate.mockResolvedValueOnce({ id: 'subscription' });
        mockCustomersRetrieve.mockResolvedValueOnce({ id: 'customer' })

        request.post(`${BASE_URL}/1/startTrial`)
            .send({ data: { stripePlanSlug: 'explorer-150' }})
            .expect(200)
            .then(() => {
                expect(db.updateExplorerSubscription).toHaveBeenCalledWith(1, 1, 2, { id: 'subscription', customer: { id: 'customer' }});
                expect(db.createExplorerSubscription).not.toHaveBeenCalled();
                expect(db.disableUserTrial).toHaveBeenCalledWith(1);
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:id/startTrial subscription record`, () => {
    beforeEach(() => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, canTrial: true });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 3, slug: 'explorer-150', stripePriceId: 'id' });
        mockSubscriptionCreate.mockResolvedValueOnce({ id: 'subscription' });
        mockCustomersRetrieve.mockResolvedValueOnce({ id: 'customer' });
    });

    // An explorer made in the signup wizard already has a (7-day demo) subscription record
    it('Should replace the plan of the record the explorer already has instead of adding a second one', async () => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { id: 9, stripeId: null }});

        await request.post(`${BASE_URL}/1/startTrial`).send({ data: { stripePlanSlug: 'explorer-150' }}).expect(200);

        expect(db.updateExplorerSubscription).toHaveBeenCalledWith(1, 1, 3, { id: 'subscription', customer: { id: 'customer' }});
        expect(db.createExplorerSubscription).not.toHaveBeenCalled();
    });

    it('Should create the record when the explorer has none', async () => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: null });

        await request.post(`${BASE_URL}/1/startTrial`).send({ data: { stripePlanSlug: 'explorer-150' }}).expect(200);

        expect(db.createExplorerSubscription).toHaveBeenCalledWith(1, 1, 3, { id: 'subscription', customer: { id: 'customer' }});
        expect(db.updateExplorerSubscription).not.toHaveBeenCalled();
    });

    it('Should send the trial_start event with the source the client reports', async () => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });

        await request.post(`${BASE_URL}/1/startTrial`).send({ data: { stripePlanSlug: 'explorer-150', source: 'onboarding' }}).expect(200);

        expect(mockTrack).toHaveBeenCalledWith(1, 'explorer:trial_start', { explorer_id: 1, plan_slug: 'explorer-150', source: 'onboarding' });
    });

    it('Should count a trial with no known source as started from the dashboard', async () => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });

        await request.post(`${BASE_URL}/1/startTrial`).send({ data: { stripePlanSlug: 'explorer-150', source: 'whatever' }}).expect(200);

        expect(mockTrack).toHaveBeenCalledWith(1, 'explorer:trial_start', { explorer_id: 1, plan_slug: 'explorer-150', source: 'dashboard' });
    });
});

describe(`POST ${BASE_URL}/syncExplorers`, () => {
    it('Should enqueue all explorers for processing', (done) => {
        jest.spyOn(Explorer, 'findAll').mockResolvedValue([
            { id: 1, slug: 'explorer-1' },
            { id: 2, slug: 'explorer-2' }
        ]);
        request.post(`${BASE_URL}/syncExplorers?secret=secret`)
            .expect(200)
            .then(() => {
                expect(bulkEnqueue).toHaveBeenCalledWith('updateExplorerSyncingProcess', [
                    { name: 'updateExplorerSyncingProcess-1', data: { explorerSlug: 'explorer-1' }},
                    { name: 'updateExplorerSyncingProcess-2', data: { explorerSlug: 'explorer-2' }}
                ]);
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:slug/syncFailure`, () => {
    it('Should return 401 if no secret provided', (done) => {
        request.post(`${BASE_URL}/test-explorer/syncFailure`)
            .send({ reason: 'rpc_error', source: 'blockSync' })
            .expect(401)
            .then(() => done());
    });

    it('Should return 401 if invalid secret provided', (done) => {
        request.post(`${BASE_URL}/test-explorer/syncFailure?secret=invalid`)
            .send({ reason: 'rpc_error', source: 'blockSync' })
            .expect(401)
            .then(() => done());
    });

    it('Should return 404 if explorer not found', (done) => {
        jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce(null);
        request.post(`${BASE_URL}/nonexistent/syncFailure?secret=secret`)
            .send({ reason: 'rpc_error', source: 'blockSync' })
            .expect(404)
            .then(({ body }) => {
                expect(body.error).toEqual('Explorer not found');
                done();
            });
    });

    it('Should increment failure counter and return result', (done) => {
        const mockIncrementSyncFailures = jest.fn().mockResolvedValue({ disabled: false, attempts: 1 });
        jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce({
            id: 1,
            slug: 'test-explorer',
            incrementSyncFailures: mockIncrementSyncFailures
        });

        request.post(`${BASE_URL}/test-explorer/syncFailure?secret=secret`)
            .send({ reason: 'rpc_error', source: 'blockSync' })
            .expect(200)
            .then(({ body }) => {
                expect(mockIncrementSyncFailures).toHaveBeenCalledWith('rpc_error');
                expect(body.disabled).toBe(false);
                expect(body.attempts).toBe(1);
                expect(body.message).toContain('Failure recorded');
                done();
            });
    });

    it('Should auto-disable after threshold and return disabled status', (done) => {
        const mockIncrementSyncFailures = jest.fn().mockResolvedValue({ disabled: true, attempts: 3 });
        jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce({
            id: 1,
            slug: 'test-explorer',
            incrementSyncFailures: mockIncrementSyncFailures
        });

        request.post(`${BASE_URL}/test-explorer/syncFailure?secret=secret`)
            .send({ reason: 'rpc_unreachable', source: 'pm2' })
            .expect(200)
            .then(({ body }) => {
                expect(mockIncrementSyncFailures).toHaveBeenCalledWith('rpc_unreachable');
                expect(body.disabled).toBe(true);
                expect(body.attempts).toBe(3);
                expect(body.message).toContain('auto-disabled');
                done();
            });
    });

    it('Should use default reason if not provided', (done) => {
        const mockIncrementSyncFailures = jest.fn().mockResolvedValue({ disabled: false, attempts: 1 });
        jest.spyOn(Explorer, 'findOne').mockResolvedValueOnce({
            id: 1,
            slug: 'test-explorer',
            incrementSyncFailures: mockIncrementSyncFailures
        });

        request.post(`${BASE_URL}/test-explorer/syncFailure?secret=secret`)
            .send({})
            .expect(200)
            .then(() => {
                expect(mockIncrementSyncFailures).toHaveBeenCalledWith('rpc_error');
                done();
            });
    });
});

describe(`PUT ${BASE_URL}/:id/stopSync`, () => {
    it('Should return an error if cannot find explorer', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);
        request.put(`${BASE_URL}/1/stopSync`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Couldn't find explorer.`);
                done();
            });
    });

    it('Should stop sync', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, workspace: { rpcServer: 'rpc' }, stripeSubscription: {}});
        request.put(`${BASE_URL}/1/stopSync`)
            .expect(200)
            .then(() => {
                expect(db.stopExplorerSync).toHaveBeenCalledWith(1);
                done();
            });
    });
});

describe(`PUT ${BASE_URL}/:id/startSync`, () => {
    it('Should return an error if cannot find explorer', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);
        request.put(`${BASE_URL}/1/startSync`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Couldn't find explorer.`);
                done();
            });
    });

    it('Should return an error if no subscription', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        request.put(`${BASE_URL}/1/startSync`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`No active subscription for this explorer.`);
                done();
            });
    });

    it('Should return an error if rpc not reachable', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, hasReachedTransactionQuota, workspace: { rpcServer: 'rpc' }, stripeSubscription: {}});
        withTimeout.mockRejectedValueOnce('Timeout');
        request.put(`${BASE_URL}/1/startSync`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`This explorer's RPC is not reachable. Please update it in order to start syncing.`);
                done();
            });
    });

    it('Should return an error if transaction quota has been reached', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, hasReachedTransactionQuota: jest.fn().mockResolvedValueOnce(true), workspace: { rpcServer: 'rpc' }, stripeSubscription: {}});
        request.put(`${BASE_URL}/1/startSync`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Transaction quota reached. Upgrade your plan to resume sync.`);
                done();
            });
    });

    it('Should start sync', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, hasReachedTransactionQuota, workspace: { rpcServer: 'rpc' }, stripeSubscription: {}});
        request.put(`${BASE_URL}/1/startSync`)
            .expect(200)
            .then(() => {
                expect(db.startExplorerSync).toHaveBeenCalledWith(1);
                done();
            });
    });
});

describe(`GET ${BASE_URL}/:id/syncStatus`, () => {
    it('Should return unreachable status if rpchealthcheck fails', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, hasReachedTransactionQuota, workspace: { rpcHealthCheck: { isReachable: false }}});
        request.get(`${BASE_URL}/1/syncStatus`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ status: 'unreachable' });
                done();
            });
    });

    it('Should return quota exceeded status', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, hasReachedTransactionQuota: jest.fn().mockResolvedValueOnce(true), workspace: { rpcHealthCheck: { isReachable: true }}});
        PM2.mockImplementation(() => ({
            find: jest.fn().mockResolvedValue({ data: { pm2_env: { status: 'online' }}})
        }));
        request.get(`${BASE_URL}/1/syncStatus`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ status: 'transactionQuotaReached' });
                done();
            });
    });

    it('Should return pm2 process status', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, hasReachedTransactionQuota, workspace: { rpcHealthCheck: { isReachable: true }}});
        PM2.mockImplementation(() => ({
            find: jest.fn().mockResolvedValue({ data: { pm2_env: { status: 'online' }}})
        }));
        request.get(`${BASE_URL}/1/syncStatus`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ status: 'online' });
                done();
            });
    });

    it('Should return stopped status if cannot find process', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, hasReachedTransactionQuota, workspace: { rpcHealthCheck: { isReachable: true }}});
        PM2.mockImplementation(() => ({
            find: jest.fn().mockResolvedValue({ data: { pm2_env: null }})
        }));
        request.get(`${BASE_URL}/1/syncStatus`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ status: 'stopped' });
                done();
            });
    });
});

describe(`DELETE ${BASE_URL}/:id/quotaExtension`, () => {
    it('Should throw an error if no explorer', done => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);
        request.delete(`${BASE_URL}/1/quotaExtension`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find explorer.`);
                done();
            });
    });

    it('Should return a 200 if no quota extension', done => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ stripeSubscription: {} });
        request.delete(`${BASE_URL}/1/quotaExtension`)
            .expect(200)
            .then(() => {
                done();
            });
    });

    it('Should destroy quota extension on stripe & in the db', done => {
        const reload = jest.fn();
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ stripeSubscription: { id: 1, reload, stripeQuotaExtension: { stripeId: 'id' }}});
        request.delete(`${BASE_URL}/1/quotaExtension`)
            .expect(200)
            .then(() => {
                expect(mockSubscriptionItemDelete).toHaveBeenCalledWith('id');
                expect(db.destroyStripeQuotaExtension).toHaveBeenCalledWith(1);
                expect(reload).toHaveBeenCalled();
                done();
            });
    });
});

describe(`PUT ${BASE_URL}/:id/quotaExtension`, () => {
    it('Should throw an error if quota < 10000', done => {
        request.put(`${BASE_URL}/1/quotaExtension`)
            .send({ data: { quota: 5, stripePlanSlug: 'quota-extension' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Quota extension needs to be at least 10,000.');
                done();
            });
    });

    it('Should throw an error if no subscription', done => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({});
        request.put(`${BASE_URL}/1/quotaExtension`)
            .send({ data: { quota: 20000, stripePlanSlug: 'quota-extension' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find explorer.`);
                done();
            });
    });

    it('Should throw an error if invalid plan', done => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ stripeSubscription: {} });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ capabilities: {} });
        request.put(`${BASE_URL}/1/quotaExtension`)
            .send({ data: { quota: 20000, stripePlanSlug: 'quota-extension' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find plan.`);
                done();
            });
    });

    it('Should create the subscription locally & on stripe by updating the existing invoice ', done => {
        const reload = jest.fn();
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ stripeSubscription: { id: 1, stripeId: 'monthly', reload }});
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, capabilities: { quotaExtension: true }, stripePriceId: 'quota-extension' });
        mockSubscriptionUpdate.mockResolvedValueOnce({
            items: {
                data: [
                    { id: 'stripe-quota-id', price: { id: 'quota-extension' }}
                ]
            }
        });
        request.put(`${BASE_URL}/1/quotaExtension`)
            .send({ data: { quota: 20000, stripePlanSlug: 'quota-extension' }})
            .expect(200)
            .then(({ body }) => {
                expect(mockSubscriptionUpdate).toHaveBeenCalledWith('monthly', { cancel_at_period_end: false, proration_behavior: 'always_invoice', items: [{ price: 'quota-extension', quantity: 20000 }]});
                expect(db.createStripeQuotaExtension).toHaveBeenCalledWith(1, 'stripe-quota-id', 1, 20000);
                expect(reload).toHaveBeenCalled();
                expect(body).toEqual({ stripeSubscription: { id: 1, stripeId: 'monthly' }});
                done();
            });
    });

    it('Should update the subscription locally & on stripe by updating the existing invoice ', done => {
        const reload = jest.fn();
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ stripeSubscription: { id: 1, stripeId: 'monthly', stripeQuotaExtension: { stripeId: 'stripe-quota-id' }, reload }});
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, capabilities: { quotaExtension: true }, stripePriceId: 'quota-extension' });
        mockSubscriptionUpdate.mockResolvedValueOnce({
            items: {
                data: [
                    { price: { id: 'quota-extension' }}
                ]
            }
        });
        request.put(`${BASE_URL}/1/quotaExtension`)
            .send({ data: { quota: 20000, stripePlanSlug: 'quota-extension' }})
            .expect(200)
            .then(({ body }) => {
                expect(mockSubscriptionUpdate).toHaveBeenCalledWith('monthly', { cancel_at_period_end: false, proration_behavior: 'always_invoice', items: [{ id: 'stripe-quota-id', quantity: 20000 }]});
                expect(db.updateStripeQuotaExtension).toHaveBeenCalledWith(1, 20000);
                expect(reload).toHaveBeenCalled();
                expect(body).toEqual({ stripeSubscription: { id: 1, stripeId: 'monthly', stripeQuotaExtension: { stripeId: 'stripe-quota-id' }}});
                done();
            });
    });
});

describe(`PUT ${BASE_URL}/:id/subscription`, () => {
    it('Should update the plan without calling stripe if no stripeId', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { id: 1, slug: 'slug' }}});
        jest.spyOn(db, 'getStripePlan').mockResolvedValue({ public: true, stripePriceId: 'priceId', price: 1 });

        request.put(`${BASE_URL}/1/subscription`)
            .send({ data: { explorerId: 1, newStripePlanSlug: 'explorer-150' }})
            .expect(200)
            .then(() => {
                expect(mockSubscriptionRetrieve).not.toHaveBeenCalled();
                expect(mockSubscriptionUpdate).not.toHaveBeenCalled();
                expect(db.updateExplorerSubscription).toHaveBeenCalled();
                done();
            });
    });

    it('Should return an error if invalid explorer', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);
        request.put(`${BASE_URL}/1/subscription`)
            .send({ data: { newStripePlanSlug: 'slug' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find explorer.`);
                done();
            });
    });

    it('Should return an error if plan is not public', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ explorerId: 1, stripeSubscription: { stripePlan: { slug: 'slug' }, stripeId: 'subscriptionId' }});
        jest.spyOn(db, 'getStripePlan').mockResolvedValue({ public: false })

        request.put(`${BASE_URL}/1/subscription`)
            .send({ data: { newStripePlanSlug: 'explorer-150' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find plan.`);
                done();
            });
    });

    it('Should return an error if trying to update a canceled plan', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ explorerId: 1, stripeSubscription: { isPendingCancelation: true, stripePlan: { slug: 'slug' }, stripeId: 'subscriptionId' }});
        jest.spyOn(db, 'getStripePlan').mockResolvedValue({ public: false })

        request.put(`${BASE_URL}/1/subscription`)
            .send({ data: { newStripePlanSlug: 'slug-2' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Revert plan cancelation before choosing a new plan.`);
                done();
            });
    });

    it('Should delete the subscription & create a new free one and return a 200', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { slug: 'slug' }, stripeId: 'subscriptionId' }});
        jest.spyOn(db, 'getStripePlan').mockResolvedValue({ public: true, stripePriceId: 'priceId', price: 0 });
        mockSubscriptionRetrieve.mockResolvedValueOnce({ id: 'subscriptionId', items: { data: [{ id: 'itemId' }]}});

        request.put(`${BASE_URL}/1/subscription`)
            .send({ data: { explorerId: 1, newStripePlanSlug: 'explorer-150' }})
            .expect(200)
            .then(() => {
                expect(mockSubscriptionRetrieve).toHaveBeenCalledWith('subscriptionId', { expand: ['customer']});
                expect(mockSubscriptionCancel).toHaveBeenCalledWith('subscriptionId', { prorate: true });
                expect(db.deleteExplorerSubscription).toHaveBeenCalled();
                expect(db.createExplorerSubscription).toHaveBeenCalled();
                done();
            });
    });

    it('Should update the subscription and return a 200', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { slug: 'slug' }, stripeId: 'subscriptionId' }});
        jest.spyOn(db, 'getStripePlan').mockResolvedValue({ public: true, stripePriceId: 'priceId', price: 1 });
        mockSubscriptionRetrieve.mockResolvedValueOnce({ id: 'subscriptionId', items: { data: [{ id: 'itemId' }]}});

        request.put(`${BASE_URL}/1/subscription`)
            .send({ data: { explorerId: 1, newStripePlanSlug: 'explorer-150' }})
            .expect(200)
            .then(() => {
                expect(mockSubscriptionRetrieve).toHaveBeenCalledWith('subscriptionId', { expand: ['customer']});
                expect(mockSubscriptionUpdate).toBeCalledWith('subscriptionId', {
                    cancel_at_period_end: false,
                    proration_behavior: 'always_invoice',
                    items: [{
                        id: 'itemId',
                        price: 'priceId'
                    }]
                });
                expect(db.updateExplorerSubscription).toHaveBeenCalled();
                done();
            });
    });

    it('Should revert subscription cancelation and return a 200', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { isPendingCancelation: true, stripePlan: { slug: 'explorer-150' }, stripeId: 'subscriptionId' }});
        jest.spyOn(db, 'getStripePlan').mockResolvedValue({ public: true, stripePriceId: 'priceId' });
        mockSubscriptionRetrieve.mockResolvedValueOnce({ id: 'subscriptionId', items: { data: [{ id: 'itemId' }]}});

        request.put(`${BASE_URL}/1/subscription`)
            .send({ data: { explorerId: 1, newStripePlanSlug: 'explorer-150' }})
            .expect(200)
            .then(() => {
                expect(mockSubscriptionRetrieve).toHaveBeenCalledWith('subscriptionId', { expand: ['customer']});
                expect(mockSubscriptionUpdate).toBeCalledWith('subscriptionId', {
                    cancel_at_period_end: false,
                    proration_behavior: 'always_invoice',
                    items: [{
                        id: 'itemId',
                        price: 'priceId'
                    }]
                });
                expect(db.revertExplorerSubscriptionCancelation).toHaveBeenCalled();
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:id/subscription`, () => {
    it('Should return a 200 if the subscription is created', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, public: true, stripePriceId: 'priceId', capabilities: { skipBilling: true }});

        request.post(`${BASE_URL}/1/subscription`)
            .send({ data: { planSlug: 'free' }})
            .expect(200)
            .then(() => {
                expect(db.createExplorerSubscription).toHaveBeenCalledWith(1, 1, 1);
               done();
            });
    });

    it('Should return a 200 if the subscription is created for a free plan', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, price: 0, public: true, stripePriceId: 'priceId', capabilities: {}});

        request.post(`${BASE_URL}/1/subscription`)
            .send({ data: { planSlug: 'free' }})
            .expect(200)
            .then(() => {
                expect(db.createExplorerSubscription).toHaveBeenCalledWith(1, 1, 1);
               done();
            });
    });

    it('Should return an error if no explorer found', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/1/subscription`)
            .send({ data: { planSlug: 'slug' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find explorer.`);
                done();
            });
    });

    it('Should return an error if there is already a subscription', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { slug: 'slug' }}});

        request.post(`${BASE_URL}/1/subscription`)
            .send({ data: { planSlug: 'slug' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Explorer already has a subscription.`);
                done();
            });
    });

    it('Should return an error if cannot find plan', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/1/subscription`)
            .send({ data: { planSlug: 'slug' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find plan.`);
                done();
            });
    });

    it('Should return an error if plan does not have skipBilling capability and is not free', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 1, price: 1, public: true, stripePriceId: 'priceId', capabilities: {}});

        request.post(`${BASE_URL}/1/subscription`)
            .send({ data: { planSlug: 'explorer-150' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`This plan cannot be used via the API at the moment. Start the subscription using the dashboard, or reach out to contact@tryethernal.com.`);
                done();
            });
    });
});

describe(`DELETE ${BASE_URL}/:id/subscription`, () => {
    it('Should  delete the subscription without calling stripe if no stripeId', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { slug: 'slug' }}});

        request.delete(`${BASE_URL}/1/subscription`)
            .send({ data: { explorerId: 1, newStripePlanSlug: 'slug' }})
            .expect(200)
            .then(() => {
                expect(mockSubscriptionRetrieve).not.toHaveBeenCalled();
                expect(mockSubscriptionUpdate).not.toHaveBeenCalled();
                expect(db.deleteExplorerSubscription).toHaveBeenCalledWith(1, 1);
                done();
            });
    });

    it('Should return an error', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        request.delete(`${BASE_URL}/1/subscription`)
            .send({ data: { explorerId: 1 }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find explorer.`);
                done();
            });
    });

    it('Should delete the free subscription and return a 200', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({
            id: 1,
            stripeSubscription: {
                stripeId: 'subscriptionId',
                stripePlan: { price: 0 }
            }
        });
        mockSubscriptionRetrieve.mockResolvedValueOnce({ id: 'subscriptionId' });

        request.delete(`${BASE_URL}/1/subscription`)
            .send({ data: { explorerId: 1 }})
            .expect(200)
            .then(() => {
                expect(mockSubscriptionRetrieve).toHaveBeenCalledWith('subscriptionId');
                expect(mockSubscriptionUpdate).toBeCalledWith('subscriptionId', { cancel_at_period_end: true });
                expect(db.deleteExplorerSubscription).toHaveBeenCalled();
                done();
            });
    });

    it('Should cancel the paid subscription and return a 200', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({
            id: 1,
            stripeSubscription: {
                stripeId: 'subscriptionId',
                stripePlan: { price: 1 }
            }
        });
        mockSubscriptionRetrieve.mockResolvedValueOnce({ id: 'subscriptionId' });

        request.delete(`${BASE_URL}/1/subscription`)
            .send({ data: { explorerId: 1 }})
            .expect(200)
            .then(() => {
                expect(mockSubscriptionRetrieve).toHaveBeenCalledWith('subscriptionId');
                expect(mockSubscriptionUpdate).toBeCalledWith('subscriptionId', { cancel_at_period_end: true });
                expect(db.cancelExplorerSubscription).toHaveBeenCalled();
                done();
            });
    });
});

describe(`POST ${BASE_URL}/1/cryptoSubscription`, () => {
    it('requires the email link for a demo subscription', async () => {
        authMiddleware.mockImplementationOnce((req, res, next) => {
            req.body.data.user = { id: 2, cryptoPaymentEnabled: true };
            next();
        });
        db.getExplorerById.mockResolvedValueOnce({ id: 1, isDemo: true });
        await request.post(`${BASE_URL}/1/cryptoSubscription`)
            .send({ data: { stripePlanSlug: 'explorer-150' }}).expect(403);
        expect(mockSubscriptionCreate).not.toHaveBeenCalled();
    });

    it('Should return an error if crypto payment is not enabled', (done) => {
        request.post(`${BASE_URL}/1/cryptoSubscription`)
            .send({ data: { stripePlanSlug: 'slug' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Crypto payment is not available for your account. Please reach out to contact@tryethernal.com if you'd like to enable it.`);
                done();
            });
    });

    it('Should return an error if plan is not public', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                uid: '123',
                user: { id: 1, cryptoPaymentEnabled: true }
            });
            next();
        });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValue({ public: false })

        request.post(`${BASE_URL}/1/cryptoSubscription`)
            .send({ data: { stripePlanSlug: 'explorer-150' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find plan.`);
                done();
            });
    });

    it('Should create the subscription and return a 200', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                uid: '123',
                user: { id: 1, cryptoPaymentEnabled: true, stripeCustomerId: 'customerId' }
            });
            next();
        });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValue({ public: true, stripePriceId: 'priceId' });

        request.post(`${BASE_URL}/1/cryptoSubscription`)
            .send({ data: { stripePlanSlug: 'explorer-150' }})
            .expect(200)
            .then(() => {
                expect(mockSubscriptionCreate).toBeCalledWith({
                    customer: 'customerId',
                    collection_method: 'send_invoice',
                    days_until_due: 7,
                    items: [
                        { price: 'priceId' }
                    ],
                    metadata: { explorerId: 1 }
                });
                done();
            });
    });
});

describe(`DELETE ${BASE_URL}/:id`, () => {
    it('Should update the subscription for volume pricing', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripeId: 'subscriptionId', stripePlan: { slug: 'slug', capabilities: { volumeSubscription: true } }}});
        mockSubscriptionRetrieve.mockResolvedValueOnce({
            id: 'subscriptionId',
            items: {
                data: [
                    { id: 'itemId', quantity: 2 }
                ]
            }
        });

        request.delete(`${BASE_URL}/1?cancelSubscription=true`)
            .expect(200)
            .then(() => {
                expect(mockSubscriptionItemUpdate).toHaveBeenCalledWith('itemId', { quantity: 1, proration_behavior: 'always_invoice' });
                expect(db.deleteExplorerSubscription).toHaveBeenCalledWith(1, 1);
                expect(db.deleteExplorer).toHaveBeenCalledWith(1, 1);
                done();
            });
    });

    it('Should return 200 if it only needs to delete the explorer', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: null });

        request.delete(`${BASE_URL}/1`)
            .expect(200)
            .then(() => {
                expect(db.deleteExplorer).toHaveBeenCalledWith(1, 1);
                done();
            });
    });

    it('Should cancel the subscription with stripe and delete the explorer', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripeId: 'subscriptionId', stripePlan: { slug: 'slug', capabilities: {} }}});
        mockSubscriptionRetrieve.mockResolvedValueOnce({ id: 'subscriptionId' });

        request.delete(`${BASE_URL}/1?cancelSubscription=true`)
            .expect(200)
            .then(() => {
                expect(db.cancelExplorerSubscription).toHaveBeenCalledWith(1, 1);
                expect(db.deleteExplorer).toHaveBeenCalledWith(1, 1);
                done();
            });
    });

    it('Should delete the subscription if no stripe id', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { slug: 'slug', capabilities: {} }}});

        request.delete(`${BASE_URL}/1?cancelSubscription=true`)
            .expect(200)
            .then(() => {
                expect(db.deleteExplorerSubscription).toHaveBeenCalledWith(1, 1);
                expect(db.deleteExplorer).toHaveBeenCalledWith(1, 1);
                done();
            });
    });

    it('Should return an error if trying to delete an explorer with a subscription without the cancelSubscription param', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripeId: 'subscriptionId' }});

        request.delete(`${BASE_URL}/1`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't delete an explorer with an active subscription.`);
                done();
            });
    });

    it.each(['', '?deleteWorkspace=false'])('Should keep the workspace and its data without the flag (%p)', async (query) => {
        jest.clearAllMocks();
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, workspaceId: 1, stripeSubscription: null });

        await request.delete(`${BASE_URL}/1${query}`).expect(200);

        expect(db.deleteExplorer).toHaveBeenCalledWith(1, 1);
        expect(db.markWorkspaceForDeletion).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should delete the workspace if the flag is passed', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, workspaceId: 1, stripeSubscription: { stripePlan: { slug: 'slug', capabilities: {} }}});

        request.delete(`${BASE_URL}/1?cancelSubscription=true&deleteWorkspace=true`)
            .expect(200)
            .then(() => {
                expect(db.deleteExplorerSubscription).toHaveBeenCalledWith(1, 1);
                expect(db.deleteExplorer).toHaveBeenCalledWith(1, 1);
                expect(db.markWorkspaceForDeletion).toHaveBeenCalledWith(1, 1);
                expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-1', {
                    workspaceId: 1,
                    from: expect.any(Date),
                    to: expect.any(Date)
                });
                expect(enqueue).toHaveBeenCalledWith('deleteWorkspace', 'deleteWorkspace-1', {
                    workspaceId: 1
                });
                done();
            });
    });
});

describe(`Signed-in user in ${BASE_URL} routes`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should delete using the signed-in user', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, workspaceId: 1 });
        jest.spyOn(db, 'deleteExplorer').mockResolvedValueOnce();

        request.delete(`${BASE_URL}/1?user[id]=2&uid=456`)
            .expect(200)
            .then(() => {
                expect(db.getExplorerById).toHaveBeenCalledWith(1, '1');
                expect(db.deleteExplorer).toHaveBeenCalledWith(1, 1);
                done();
            });
    });

    it('Should list the explorers of the signed-in user with the query options', (done) => {
        jest.spyOn(db, 'getUserExplorers').mockResolvedValueOnce({ items: [], total: 0 });

        request.get(`${BASE_URL}?user[id]=2&uid=456&page=2&itemsPerPage=5&order=ASC&orderBy=name`)
            .expect(200)
            .then(() => {
                expect(db.getUserExplorers).toHaveBeenCalledWith(1, '2', '5', 'ASC', 'name');
                done();
            });
    });

    it('Should not let the caller pick the user nor more than 100 explorers per page', async () => {
        jest.spyOn(db, 'getUserExplorers').mockResolvedValueOnce({ items: [], total: 0 });

        await request.get(`${BASE_URL}?user[id]=2&uid=456&page=2&itemsPerPage=1000000`)
            .send({ data: { user: { id: 3 }, uid: '789' } })
            .expect(200);

        expect(db.getUserExplorers).toHaveBeenCalledWith(1, '2', '100', undefined, undefined);
    });

    it('Should cap a page size sent in the request body', async () => {
        jest.spyOn(db, 'getUserExplorers').mockResolvedValueOnce({ items: [], total: 0 });

        await request.get(BASE_URL)
            .send({ data: { itemsPerPage: 1000000 } })
            .expect(200);

        expect(db.getUserExplorers).toHaveBeenCalledWith(1, undefined, '100', undefined, undefined);
    });

    it('Should answer when the page or page size is malformed, in the query or in the body', async () => {
        jest.spyOn(db, 'getUserExplorers').mockResolvedValue({ items: [], total: 0 });

        await request.get(`${BASE_URL}?page[toString]=1&itemsPerPage[toString]=1`)
            .expect(200);
        await request.get(BASE_URL)
            .send({ data: { page: { toString: '1' }, itemsPerPage: [{ toString: '1' }] } })
            .expect(200);

        expect(db.getUserExplorers).toHaveBeenNthCalledWith(1, 1, '1', '10', undefined, undefined);
        expect(db.getUserExplorers).toHaveBeenNthCalledWith(2, 1, '1', '10', undefined, undefined);
    });
});

describe(`GET ${BASE_URL}/plans`, () => {
    it('Should return plans', (done) => {
        jest.spyOn(db, 'getExplorerPlans').mockResolvedValueOnce([{ slug: 'my-plan' }]);

        request.get(`${BASE_URL}/plans`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual([{ slug: 'my-plan' }]);
                done();
            });
    });

    // The activation window shows prices to a visitor who has no account yet
    it('Should return plans without signing in', async () => {
        jest.spyOn(db, 'getExplorerPlans').mockResolvedValueOnce([{ slug: 'explorer-150', price: 150 }]);

        await request.get(`${BASE_URL}/plans`).expect(200);

        expect(authMiddleware).not.toHaveBeenCalled();
    });
});

describe(`POST ${BASE_URL}/:id/domains`, () => {
    describe('Hosted aliases', () => {
        const dns = require('node:dns').promises;
        const domain = 'chain.example.org';
        let txt;

        beforeEach(() => {
            flags.isSelfHosted.mockReturnValue(false);
            txt = jest.spyOn(dns, 'resolveTxt').mockResolvedValue([['another-account']]);
            db.getExplorerById.mockResolvedValue({ id: 123, toJSON: () => ({ id: 123 }) });
            db.createExplorerDomain.mockResolvedValue({ id: 7 });
        });

        afterEach(() => {
            flags.isSelfHosted.mockReturnValue(true);
            db.getExplorerById.mockReset();
            db.createExplorerDomain.mockReset();
            db.getPublicExplorerParamsByDomain.mockReset();
            db.isValidExplorerDomain.mockReset();
        });

        it('Only serves the alias after the account record is published, even if DNS later fails', async () => {
            const aliases = new Set(['existing.example.org']);
            db.isValidExplorerDomain.mockImplementation(async host => aliases.has(host));
            db.createExplorerDomain.mockImplementation(async (id, host) => {
                aliases.add(host);
                return { id: 7 };
            });
            db.getPublicExplorerParamsByDomain.mockImplementation(async host => aliases.has(host) ? {
                id: 123, workspace: { public: true }, stripeSubscription: { stripePlan: { capabilities: {} } }
            } : null);
            const save = () => request.post(`${BASE_URL}/123/domains`).send({ data: { domain: 'Chain.Example.org' } });
            const lookup = host => request.get(`${BASE_URL}/search`).query({ domain: host });
            const certificate = () => request.get('/api/caddy/validDomain').query({ domain });

            await save().expect(400);
            expect(db.createExplorerDomain).not.toHaveBeenCalled();
            await lookup(domain).expect(400);
            await certificate().expect(400);
            const { body } = await request.get(`${BASE_URL}/123`).expect(200);
            expect(body.domainVerification).toMatch(/^ethernal-verification=[a-f0-9]+$/);
            txt.mockResolvedValueOnce([[body.domainVerification]]);
            await save().expect(200);
            expect(txt).toHaveBeenCalledWith('_ethernal.chain.example.org');
            txt.mockRejectedValue(new Error('DNS unavailable'));
            await lookup(domain).expect(200);
            await certificate().expect(200);
            await lookup('existing.example.org').expect(200);
            expect(txt).toHaveBeenCalledTimes(2);
        });

        it('Does not register a domain when DNS is unavailable', async () => {
            txt.mockRejectedValueOnce(new Error('DNS unavailable'));
            await request.post(`${BASE_URL}/123/domains`).send({ data: { domain } }).expect(400);
            expect(db.createExplorerDomain).not.toHaveBeenCalled();
        });

        it('Allows demo-enabled accounts to include a new domain at creation without TXT', async () => {
            db.getUser.mockResolvedValueOnce({ id: 1, canUseDemoPlan: true });
            db.getStripePlan.mockResolvedValueOnce({ id: 1, capabilities: {} });
            db.createExplorerFromOptions.mockResolvedValueOnce({ id: 123 });
            await request.post(BASE_URL).send({ data: { name: 'Chain', rpcServer: 'rpc', domains: ['Chain.Example.org.'] } }).expect(200);
            expect(db.createExplorerFromOptions).toHaveBeenCalledWith(1, expect.objectContaining({ domains: [domain] }));
            expect(txt).not.toHaveBeenCalled();
        });

        it('Still refuses registered domains at creation for demo-enabled accounts', async () => {
            db.getUser.mockResolvedValueOnce({ id: 1, canUseDemoPlan: true });
            db.isValidExplorerDomain.mockResolvedValueOnce(true);
            await request.post(BASE_URL).send({ data: { name: 'Chain', rpcServer: 'rpc', domains: [domain] } })
                .expect(400, 'This domain is already used.');
            expect(db.createExplorerFromOptions).not.toHaveBeenCalled();
        });

        it('Only limits the number of domains at creation on the hosted version', async () => {
            const domains = Array.from({ length: 11 }, (_, i) => `chain${i}.example.org`);
            const create = () => request.post(BASE_URL).send({ data: { name: 'Chain', rpcServer: 'rpc', domains } });
            db.getUser.mockResolvedValueOnce({ id: 1 });
            await create().expect(400);
            expect(db.createExplorerFromOptions).not.toHaveBeenCalled();

            flags.isSelfHosted.mockReturnValue(true);
            db.getUser.mockResolvedValueOnce({ id: 1, canUseDemoPlan: true });
            db.getStripePlan.mockResolvedValueOnce({ id: 1, capabilities: {} });
            db.createExplorerFromOptions.mockResolvedValueOnce({ id: 123 });
            await create().expect(200);
            expect(db.createExplorerFromOptions).toHaveBeenCalledWith(1, expect.objectContaining({ domains }));
        });

        it('Checks domains supplied during explorer creation before starting a subscription', async () => {
            db.getUser.mockResolvedValueOnce({ id: 1, canUseDemoPlan: false });
            await request.post(BASE_URL).send({ data: { name: 'Chain', rpcServer: 'rpc', domains: [domain], canUseDemoPlan: true } }).expect(400);
            expect(txt).toHaveBeenCalledWith('_ethernal.chain.example.org');
            expect(db.createExplorerFromOptions).not.toHaveBeenCalled();
            expect(mockSubscriptionCreate).not.toHaveBeenCalled();
        });
    });

    it('Matches reserved names regardless of case or a final dot', async () => {
        await request.post(`${BASE_URL}/123/domains`).send({ data: { domain: 'Free.ETHERNAL.com.' } }).expect(400);
        expect(db.getExplorerById).not.toHaveBeenCalled();
    });

    it('Rejects an uppercase duplicate of a registered alias', async () => {
        db.getExplorerById.mockResolvedValueOnce({ id: 123 });
        db.isValidExplorerDomain.mockImplementationOnce(async host => host === 'chain.example.org');
        await request.post(`${BASE_URL}/123/domains`).send({ data: { domain: 'CHAIN.EXAMPLE.ORG' } }).expect(400, 'This domain is already used.');
        expect(db.createExplorerDomain).not.toHaveBeenCalled();
    });

    it('Should return an error if trying to add an app domain domain', (done) => {
        request.post(`${BASE_URL}/123/domains`)
            .send({ data: { domain: 'test.ethernal.com' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`You can only have one ethernal.com domain. If you'd like a different one, update the "Ethernal Domain" field, in the "Settings" panel.`);
                done();
            });
    });

    it('Should return an error if the explorer does not exist', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/123/domains`)
            .send({ data: { domain: 'test' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                done();
            });
    });

    it('Should return 200', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'createExplorerDomain').mockResolvedValueOnce({ id: 1 });

        request.post(`${BASE_URL}/123/domains`)
            .send({ data: { domain: 'test' }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ id: 1 });
                done()
            });
    });
});

describe(`POST ${BASE_URL}/:id/branding`, () => {
    it('Should return an error if the explorer does not exist', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/:id/branding`)
            .send({ data: { domain: 'test' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                done();
            });
    });

    it('Should return 200', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'updateExplorerBranding').mockResolvedValueOnce({ id: 1 });

        request.post(`${BASE_URL}/:id/branding`)
            .send({ data: { themes: {} }})
            .expect(200)
            .then(() => done());
    });

    it('Should explain why a banner that is too long is refused', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'updateExplorerBranding').mockRejectedValueOnce(new BannerTooLongError());

        request.post(`${BASE_URL}/1/branding`)
            .send({ data: { banner: 'a'.repeat(2001) }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`The banner can't be longer than 2,000 characters.`);
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:id/settings`, () => {
    it('Should return an error if the explorer does not exist', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/123/settings`)
            .send({ data: { name: 'test' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not find explorer.');
                done();
            });
    });

    it('Should update settings & return 200', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, workspace: { name: 'hardhat' }});
        jest.spyOn(db, 'updateExplorerSettings').mockResolvedValueOnce();

        request.post(`${BASE_URL}/:id/settings`)
            .send({ data: { name: 'New name' }})
            .expect(200)
            .then(() => done());
    });

    it('Should update the rpc server', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, rpcServer: 'old.rpc' });
        jest.spyOn(db, 'updateExplorerSettings').mockResolvedValueOnce();

        request.post(`${BASE_URL}/:id/settings`)
            .send({ data: { rpcServer: 'new.rpc' }})
            .expect(200)
            .then(() => done());
    });
});

describe(`POST ${BASE_URL}`, () => {
    it('Should update a volume subscription', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, stripeCustomerId: 'customerId', workspaces: [{ id: 2 }] });
        jest.spyOn(db, 'getUserStripeSubscription').mockResolvedValueOnce({ id: '1234' });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ stripePriceId: 'priceId', public: false, id: 1, capabilities: { volumeSubscription: true }});
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });

        mockSubscriptionRetrieve.mockResolvedValueOnce({
            id: '1234',
            status: 'active',
            current_period_end: 1,
            items: {
                data: [
                    { id: '1234', quantity: 1 }
                ]
            }
        });

        mockSubscriptionUpdate.mockResolvedValueOnce({
            id: '1234',
            status: 'active',
            current_period_end: 1
        });

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test.rpc', name: 'explorer', plan: 'explorer-150' }})
            .expect(200)
            .then(({ body }) => {
                expect(mockSubscriptionItemUpdate).toHaveBeenCalledWith('1234',
                    { quantity: 2, proration_behavior: 'always_invoice' }
                );
                expect(db.createExplorerFromOptions).toHaveBeenCalledWith(1, {
                    onboarding_source: 'dashboard',
                    backendRpcServer: 'test.rpc',
                    name: 'explorer',
                    networkId: 1,
                    subscription: {
                        stripePlanId: 1,
                        stripeId: '1234',
                        cycleEndsAt: new Date(1000),
                        status: 'active'
                    }
                });
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should create a volume subscription', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, stripeCustomerId: 'customerId', workspaces: [{ id: 2 }] });
        jest.spyOn(db, 'getUserStripeSubscription').mockResolvedValueOnce(null);
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ stripePriceId: 'priceId', public: false, id: 1, capabilities: { volumeSubscription: true }});
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });

        mockSubscriptionCreate.mockResolvedValueOnce({
            id: '1234',
            status: 'active',
            current_period_end: 1
        });

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test.rpc', name: 'explorer', plan: 'explorer-150' }})
            .expect(200)
            .then(({ body }) => {
                expect(db.createExplorerFromOptions).toHaveBeenCalledWith(1, {
                    onboarding_source: 'dashboard',
                    backendRpcServer: 'test.rpc',
                    name: 'explorer',
                    networkId: 1,
                    subscription: {
                        stripePlanId: 1,
                        stripeId: '1234',
                        cycleEndsAt: new Date(1000),
                        status: 'active'
                    }
                });
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should create the explorer with a starting block and a geth tracer', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, workspaces: [{ id: 2 }] });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, id: 1, capabilities: { customStartingBlock: true }});
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });

        request.post(BASE_URL)
            .send({ data: { tracing: 'geth', rpcServer: 'test.rpc', name: 'explorer', plan: 'explorer-150', fromBlock: 1 }})
            .expect(200)
            .then(({ body }) => {
                expect(db.createExplorerFromOptions).toHaveBeenCalledWith(1, {
                    onboarding_source: 'dashboard',
                    backendRpcServer: 'test.rpc',
                    name: 'explorer',
                    networkId: 1,
                    integrityCheckStartBlockNumber: 1,
                    tracing: 'geth'
                });
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should ignore the starting block param', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, workspaces: [{ id: 2 }] });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, id: 1, capabilities: { allowAllChains: true }});
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test.rpc', name: 'explorer', plan: 'explorer-150', fromBlock: 1 }})
            .expect(200)
            .then(({ body }) => {
                expect(db.createExplorerFromOptions).toHaveBeenCalledWith(1, {
                    onboarding_source: 'dashboard',
                    backendRpcServer: 'test.rpc',
                    name: 'explorer',
                    networkId: 1
                });
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should create explorer for a non-allowed network id if stripe plan allows all chains', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, workspaces: [{ id: 2 }] });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, id: 1, capabilities: {}});
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValueOnce(1)
        }));

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test.rpc', name: 'explorer', plan: 'explorer-150' }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should create both the explorer and workspace', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, workspaces: [{ id: 2 }] });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, id: 1, capabilities: {}});
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test.rpc', name: 'explorer', plan: 'explorer-150' }})
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should fail if network id is not allowed', (done) => {
        jest.spyOn(db, 'getWorkspaceById').mockResolvedValueOnce({ id: 1, rpcServer: 'rpc' });
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, workspaces: [{ id: 2 }] });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, id: 1, capabilities: {}});
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockResolvedValueOnce(1)
        }));
        jest.spyOn(chains, 'isChainAllowed').mockResolvedValueOnce(false);

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test', name: 'test' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('You can\'t create an explorer with this network id (1). If you\'d still like an explorer for this chain. Please reach out to contact@tryethernal.com, and we\'ll set one up for you.');
                done();
            });
    });

    it('Should not accept a rpc without a name', (done) => {
        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test.rpc' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Missing parameters.');
                done();
            });
    });

    it('Should return an error if explorer cannot be created', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, workspaces: [{ id: 2 }], canUseDemoPlan: true });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, id: 1, capabilities: {}});
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce(null);

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test', name: 'test' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Could not create explorer.');
                done();
            });
    });

    it('Should create a demo subscription if stripe user has demo flag', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, canUseDemoPlan: true, workspaces: [{ id: 1 }] });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, id: 1, capabilities: {}});
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(flags, 'isStripeEnabled').mockReturnValueOnce(true);

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test', name: 'test' }})
            .expect(200)
            .then(({ body }) => {
                expect(db.getStripePlan).toHaveBeenCalledWith('selfhosted');
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should create a self hosted subscription if stripe is not enabled', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, workspaces: [{ id: 1 }] });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, id: 1, capabilities: {}});
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(flags, 'isStripeEnabled').mockReturnValueOnce(false);

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test', name: 'test' }})
            .expect(200)
            .then(({ body }) => {
                expect(db.getStripePlan).toHaveBeenCalledWith('selfhosted');
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should not start a subscription if stripe plan does not exist', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, workspaces: [{ id: 1 }] });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}?startSubscription=true`)
            .send({ data: { plan: 'slug', rpcServer: 'test', name: 'test' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Can't find plan.`);
                done();
            });
    });

    it('Should throw an error if the rpc is not reachable', (done) => {
        jest.spyOn(db, 'getWorkspaceById').mockResolvedValueOnce({ id: 1, rpcServer: 'rpc' });
        ProviderConnector.mockImplementationOnce(() => ({
            fetchNetworkId: jest.fn().mockRejectedValue()
        }));

        request.post(BASE_URL)
            .send({ data: { rpcServer: 'test', name: 'test' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Our servers can't query this rpc, please use a rpc that is reachable from the internet.`);
                done();
            });
    });

    it('Should not start a subscription if crypto payment not enabled & no payment method', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, stripeCustomerId: 'customerId', workspaces: [{ id: 1, rpcServer: 'test' }] });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, stripePriceId: 'priceId', capabilities: {} });
        mockCustomersRetrieve.mockResolvedValueOnce({ default_source: null })

        request.post(`${BASE_URL}?startSubscription=true`)
            .send({ data: { rpcServer: 'test', name: 'test', plan: 'explorer-150' }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`There doesn't seem to be a payment method associated to your account. If you never subscribed to an explorer plan, please start your first one using the dashboard. You can also reach out to support on Discord or at contact@tryethernal.com.`);
                done();
            });
    });

    it('Should start a subscription if crypto payment not enabled & payment method available', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, stripeCustomerId: 'customerId', workspaces: [{ id: 1 }] });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, stripePriceId: 'priceId', id: 1, capabilities: {}});
        mockCustomersRetrieve.mockResolvedValueOnce({ default_source: 'card' })

        request.post(`${BASE_URL}?startSubscription=true`)
            .send({ data: { rpcServer: 'test', name: 'test', plan: 'explorer-150' }})
            .expect(200)
            .then(({ body }) => {
                expect(mockSubscriptionCreate).toHaveBeenCalledWith({
                    customer: 'customerId',
                    items: [{ price: 'priceId' }],
                    metadata: { explorerId: 1 }
                });
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should start a subscription if crypto payment enabled', (done) => {
        jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, cryptoPaymentEnabled: true, stripeCustomerId: 'customerId', workspaces: [{ id: 1 }] });
        jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ public: true, stripePriceId: 'priceId', capabilities: {}});
        mockCustomersRetrieve.mockResolvedValueOnce({ default_source: 'card' })

        request.post(`${BASE_URL}?startSubscription=true`)
        .send({ data: { rpcServer: 'test', name: 'test', plan: 'explorer-150' }})
            .expect(200)
            .then(({ body }) => {
                expect(mockSubscriptionCreate).toHaveBeenCalledWith({
                    customer: 'customerId',
                    items: [{ price: 'priceId' }],
                    metadata: { explorerId: 1 },
                    collection_method: 'send_invoice',
                    days_until_due: 7
                });
                expect(body).toEqual({ id: 1 });
                done();
            });
    });
});

describe(`GET ${BASE_URL}/search`, () => {
    const PUBLIC_WORKSPACE = { id: 12, public: true, storageEnabled: true };

    it('shows email instructions instead of a stored demo link', async () => {
        db.getPublicExplorerParamsBySlug.mockResolvedValueOnce({
            isDemo: true, workspace: PUBLIC_WORKSPACE,
            stripeSubscription: { stripePlan: { capabilities: { branding: true, expiresAfter: 7 }}},
            themes: { banner: '<a data-jwt="previous">click here</a>' }
        });
        const { body, text } = await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(200);
        expect(text).not.toContain('previous');
        expect(body.explorer.themes.banner).toContain('We emailed the link');
    });

    it('Should return a 200 if this is admin domain', (done) => {
        request.get(`${BASE_URL}/search?domain=ethernal.com`)
            .expect(200)
            .then(() => done());
    });

    it('Should return adsEnabled at false if capabilities.adsEnabled is false', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({
            stripeSubscription: { stripePlan: { capabilities: { adsEnabled: false }}},
            slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
            workspace: PUBLIC_WORKSPACE
        });
        request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    explorer: { token: 'ether', slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
                        adsEnabled: false,
                        workspace: PUBLIC_WORKSPACE,
                        totalSupply: null,
                        syncStoppedAt: null,
                        mainDomain: 'ethernal.com'
                    }
                });
                done();
            });
    });

    it('Should return totalSupply if capabilities.totalSupply is true', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({
            stripeSubscription: { stripePlan: { capabilities: { totalSupply: true }}},
            slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
            workspace: PUBLIC_WORKSPACE,
            totalSupply: '1'
        });
        request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    explorer: { token: 'ether', totalSupply: '1', slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
                        adsEnabled: true,
                        workspace: PUBLIC_WORKSPACE,
                        syncStoppedAt: null,
                        mainDomain: 'ethernal.com'
                    }
                });
                done();
            });
    });

    it('Should return the correct explorer if this is a base subdomain', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({
            stripeSubscription: { stripePlan: { capabilities: { nativeToken: true }}},
            slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
            workspace: PUBLIC_WORKSPACE
        });
        request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    explorer: {
                        totalSupply: null, slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
                        adsEnabled: true,
                        workspace: PUBLIC_WORKSPACE,
                        syncStoppedAt: null,
                        mainDomain: 'ethernal.com'
                    }
                });
                done();
            });
    });

    it('Should return the corresponding explorer when passed a domain', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsByDomain').mockResolvedValueOnce({
            stripeSubscription: { stripePlan: { capabilities: { nativeToken: true, totalSupply: '1' }}},
            slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
            workspace: PUBLIC_WORKSPACE
        });
        request.get(`${BASE_URL}/search?domain=explorer.domain.com`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    explorer: {
                        slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
                        adsEnabled: true,
                        workspace: PUBLIC_WORKSPACE,
                        syncStoppedAt: null,
                        mainDomain: 'ethernal.com'
                    }
                });
                done();
            });
    });

    it('Should return an error if explorer does not exist', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsByDomain').mockResolvedValueOnce(null);
        request.get(`${BASE_URL}/search?domain=ethernal.domain.com`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(JSON.stringify({ error: "Couldn't find explorer.", mainDomain: 'ethernal.com' }));
                done();
            });
    });

    it('Should not expose the admin user id nor the workspace name', async () => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({
            stripeSubscription: { stripePlan: { capabilities: {}}},
            slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
            admin: { firebaseUserId: 'secret-firebase-id' },
            workspace: { ...PUBLIC_WORKSPACE, name: 'secret-workspace-name' }
        });

        const { body, text } = await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(200);

        expect(body.explorer.admin).toBeUndefined();
        expect(body.explorer.workspace).toEqual(PUBLIC_WORKSPACE);
        expect(text).not.toContain('secret-firebase-id');
        expect(text).not.toContain('secret-workspace-name');
    });

    describe('private workspace', () => {
        const privateExplorer = (overrides = {}) => ({
            stripeSubscription: { stripePlan: { capabilities: {}}},
            slug: 'ethernal', name: 'Ethernal Explorer', themes: { light: {}},
            rpcServer: 'http://secret-rpc.internal:8545',
            admin: { firebaseUserId: 'secret-firebase-id' },
            workspace: { id: 12, name: 'secret-workspace-name', public: false, defaultAccount: '0xsecretaccount', functions: [{ function: 'secretFunction' }] },
            ...overrides
        });
        const notFound = { error: "Couldn't find explorer.", mainDomain: 'ethernal.com' };

        it('Should return nothing for an explorer found by slug', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(privateExplorer());

            const { body, text } = await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(400);

            expect(body).toEqual(notFound);
            expect(text).not.toContain('secret');
        });

        it('Should return nothing for an explorer found by custom domain', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsByDomain').mockResolvedValueOnce(privateExplorer());

            const { body, text } = await request.get(`${BASE_URL}/search?domain=explorer.domain.com`).expect(400);

            expect(body).toEqual(notFound);
            expect(text).not.toContain('secret');
        });

        it('Should return nothing for a private explorer that stopped syncing', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(privateExplorer({
                stripeSubscription: null, syncStoppedAt: '2026-12-18T10:00:00.000Z'
            }));

            const { body } = await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(400);

            expect(body).toEqual(notFound);
            expect(db.getStripePlan).not.toHaveBeenCalled();
        });

        it('Should return nothing for an explorer without a workspace', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(privateExplorer({ workspace: undefined }));

            const { body } = await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(400);

            expect(body).toEqual(notFound);
        });
    });

    describe('explorer that stopped syncing', () => {
        const STOPPED_AT = '2026-12-18T10:00:00.000Z';
        const starterPlan = { slug: 'free', capabilities: { customDomain: false, branding: false, nativeToken: false, totalSupply: false }};
        const notSyncingExplorer = (overrides = {}) => ({
            stripeSubscription: null,
            syncStoppedAt: STOPPED_AT,
            slug: 'ethernal', name: 'Ethernal Explorer',
            token: 'KES', totalSupply: '1000',
            workspace: PUBLIC_WORKSPACE,
            themes: { light: { primary: '#ff0000' }, banner: 'my banner' },
            ...overrides
        });

        it('Should serve it at its Ethernal address with the Starter limits and the date it stopped', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(notSyncingExplorer());
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(starterPlan);

            const { body } = await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(200);

            expect(db.getStripePlan).toHaveBeenCalledWith('free');
            expect(body.explorer).toMatchObject({
                slug: 'ethernal',
                syncStoppedAt: STOPPED_AT,
                token: 'ether',
                totalSupply: null,
                themes: { light: {}},
                adsEnabled: true
            });
        });

        it('Should serve it on its custom domain too, with the Starter limits and the date it stopped', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsByDomain').mockResolvedValueOnce(notSyncingExplorer());
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(starterPlan);

            const { body } = await request.get(`${BASE_URL}/search?domain=explorer.domain.com`).expect(200);

            expect(db.getStripePlan).toHaveBeenCalledWith('free');
            expect(body.explorer).toMatchObject({
                slug: 'ethernal',
                syncStoppedAt: STOPPED_AT,
                token: 'ether',
                totalSupply: null,
                themes: { light: {}},
                adsEnabled: true
            });
        });

        it('Should keep answering "not active" on a custom domain for an explorer that is switched off without the marker', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsByDomain').mockResolvedValueOnce(notSyncingExplorer({ syncStoppedAt: null }));

            const { body } = await request.get(`${BASE_URL}/search?domain=explorer.domain.com`).expect(400);

            expect(body).toEqual({ error: 'This explorer is not active.', mainDomain: 'ethernal.com' });
        });

        it('Should keep answering "not active" for an explorer that is switched off without the marker', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(notSyncingExplorer({ syncStoppedAt: null }));

            const { body } = await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(400);

            expect(body).toEqual({ error: 'This explorer is not active.', mainDomain: 'ethernal.com' });
        });

        it('Should still serve it, without the admin user id nor the workspace name', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(notSyncingExplorer({
                admin: { firebaseUserId: 'secret-firebase-id' },
                workspace: { ...PUBLIC_WORKSPACE, name: 'secret-workspace-name' }
            }));
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(starterPlan);

            const { body, text } = await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(200);

            expect(body.explorer.syncStoppedAt).toEqual(STOPPED_AT);
            expect(body.explorer.workspace).toEqual(PUBLIC_WORKSPACE);
            expect(text).not.toContain('secret-firebase-id');
            expect(text).not.toContain('secret-workspace-name');
        });

        it('Should return no notice for an explorer with a subscription, even if a marker is left over', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(notSyncingExplorer({
                stripeSubscription: { stripePlan: { capabilities: {}}}
            }));

            const { body } = await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(200);

            expect(body.explorer.syncStoppedAt).toBeNull();
            expect(db.getStripePlan).not.toHaveBeenCalled();
        });

        it('Should fail loudly when the Starter plan cannot be found', async () => {
            jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(notSyncingExplorer());
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null);

            await request.get(`${BASE_URL}/search?domain=ethernal.ethernal.com`).expect(500);
        });
    });

    it('Should return 400 with missing parameters if domain is an array', (done) => {
        request.get(`${BASE_URL}/search?domain=a&domain=b`)
            .expect(400)
            .then(() => done());
    });
});

describe(`GET ${BASE_URL}/:id`, () => {
    it('Should return the explorer', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, toJSON: jest.fn().mockReturnValue({ id: 1 }) });
        request.get(`${BASE_URL}/123`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ id: 1 });
                done();
            });
    });

    it('Should return an error if explorer does not exist', (done) => {
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);
        request.get(`${BASE_URL}/123`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Could not find explorer.`);
                done();
            });
    });
});

describe(`GET ${BASE_URL}`, () => {
    it('Should return user explorers', (done) => {
        jest.spyOn(db, 'getUserExplorers').mockResolvedValueOnce([{ id: 1 }]);
        request.get(BASE_URL)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual([{ id: 1 }]);
                done();
            });
    });
});

describe(`GET ${BASE_URL}/:id/orbitConfig`, () => {
    it('Should return orbit config', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce({ 
            id: 1, 
            parentChainRpcServer: 'https://rpc.example.com',
            rollupContract: '0x123'
        });

        request.get(`${BASE_URL}/1/orbitConfig`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ 
                    orbitConfig: { 
                        id: 1, 
                        parentChainRpcServer: 'https://rpc.example.com',
                        rollupContract: '0x123'
                    }
                });
                expect(db.getOrbitConfig).toHaveBeenCalledWith(1, '1');
                done();
            });
    });

    it('Should return an error if orbit config not found', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce(null);

        request.get(`${BASE_URL}/1/orbitConfig`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ orbitConfig: null });
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:id/orbitConfig`, () => {
    it('Should create orbit config with existing custom L1 parent', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce(null);
        ProviderConnector.mockImplementation(() => ({
            fetchNetworkId: jest.fn().mockResolvedValue(1)
        }));
        jest.spyOn(db, 'createOrbitConfig').mockResolvedValueOnce({
            id: 1,
            parentChainRpcServer: 'https://frontend-rpc.example.com',
            parentChainId: 1,
            parentWorkspaceId: 10,
            rollupContract: '0x123'
        });

        request.post(`${BASE_URL}/1/orbitConfig`)
            .send({
                params: {
                    config: {
                        parentWorkspaceId: 10,
                        parentChainRpcServer: 'https://frontend-rpc.example.com',
                        rollupContract: '0x123'
                    }
                }
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    config: {
                        id: 1,
                        parentChainRpcServer: 'https://frontend-rpc.example.com',
                        parentChainId: 1,
                        parentWorkspaceId: 10,
                        rollupContract: '0x123'
                    }
                });
                expect(db.createOrbitConfig).toHaveBeenCalledWith(1, '1', {
                    parentWorkspaceId: 10,
                    parentChainRpcServer: 'https://frontend-rpc.example.com',
                    rollupContract: '0x123',
                    parentChainId: 1
                });
                done();
            });
    });

    it('Should return an error if orbit config already exists', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce({ id: 1 });

        request.post(`${BASE_URL}/1/orbitConfig`)
            .send({
                params: {
                    config: {
                        parentWorkspaceId: 10,
                        parentChainRpcServer: 'https://rpc.example.com'
                    }
                }
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('There is already an orbit config for this explorer.');
                done();
            });
    });

    it('Should return an error if parent chain selection is missing', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/1/orbitConfig`)
            .send({
                params: {
                    config: {
                        parentChainRpcServer: 'https://rpc.example.com',
                        rollupContract: '0x123'
                    }
                }
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Parent chain selection is required. Provide parentWorkspaceId or customL1 details.');
                done();
            });
    });

    it('Should return an error if parent chain rpc server is missing', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/1/orbitConfig`)
            .send({
                params: {
                    config: {
                        parentWorkspaceId: 10,
                        rollupContract: '0x123'
                    }
                }
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Parent chain RPC server is required (for browser-based withdrawal claims).');
                done();
            });
    });

    it('Should return an error if rpc is not reachable', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce(null);
        ProviderConnector.mockImplementation(() => ({
            fetchNetworkId: jest.fn().mockRejectedValue('Error')
        }));

        request.post(`${BASE_URL}/1/orbitConfig`)
            .send({
                params: {
                    config: {
                        parentWorkspaceId: 10,
                        parentChainRpcServer: 'https://invalid-rpc.example.com'
                    }
                }
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Our servers can't query this RPC, please use an RPC that is reachable from the internet.`);
                done();
            });
    });
});

describe(`PUT ${BASE_URL}/:id/orbitConfig`, () => {
    it('Should update orbit config', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce({ 
            id: 1, 
            parentChainRpcServer: 'https://old-rpc.example.com'
        });
        ProviderConnector.mockImplementation(() => ({
            fetchNetworkId: jest.fn().mockResolvedValue(1)
        }));
        jest.spyOn(db, 'updateOrbitConfig').mockResolvedValueOnce({ 
            id: 1, 
            parentChainRpcServer: 'https://new-rpc.example.com',
            parentChainId: 1,
            rollupContract: '0x456'
        });

        request.put(`${BASE_URL}/1/orbitConfig`)
            .send({ 
                params: { 
                    config: { 
                        parentChainRpcServer: 'https://new-rpc.example.com',
                        rollupContract: '0x456'
                    }
                }
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ 
                    config: { 
                        id: 1, 
                        parentChainRpcServer: 'https://new-rpc.example.com',
                        parentChainId: 1,
                        rollupContract: '0x456'
                    }
                });
                expect(db.updateOrbitConfig).toHaveBeenCalledWith(1, '1', {
                    parentChainRpcServer: 'https://new-rpc.example.com',
                    rollupContract: '0x456',
                    parentChainId: 1
                });
                done();
            });
    });

    it('Should update orbit config with new parent chain rpc and fetch network id', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce({ 
            id: 1, 
            parentChainRpcServer: 'https://old-rpc.example.com'
        });
        ProviderConnector.mockImplementation(() => ({
            fetchNetworkId: jest.fn().mockResolvedValue(42)
        }));
        jest.spyOn(db, 'updateOrbitConfig').mockResolvedValueOnce({ 
            id: 1, 
            parentChainRpcServer: 'https://new-rpc.example.com',
            parentChainId: 42,
            rollupContract: '0x456'
        });

        request.put(`${BASE_URL}/1/orbitConfig`)
            .send({ 
                params: { 
                    config: { 
                        parentChainRpcServer: 'https://new-rpc.example.com',
                        rollupContract: '0x456'
                    }
                }
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ 
                    config: { 
                        id: 1, 
                        parentChainRpcServer: 'https://new-rpc.example.com',
                        parentChainId: 42,
                        rollupContract: '0x456'
                    }
                });
                expect(db.updateOrbitConfig).toHaveBeenCalledWith(1, '1', {
                    parentChainRpcServer: 'https://new-rpc.example.com',
                    rollupContract: '0x456',
                    parentChainId: 42
                });
                done();
            });
    });

    it('Should return an error if orbit config does not exist', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce(null);

        request.put(`${BASE_URL}/1/orbitConfig`)
            .send({ 
                params: { 
                    config: { 
                        rollupContract: '0x456'
                    }
                }
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('There is no orbit config for this explorer.');
                done();
            });
    });

    it('Should return an error if rpc is not reachable when updating parent chain rpc', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce({ 
            id: 1, 
            parentChainRpcServer: 'https://old-rpc.example.com'
        });
        ProviderConnector.mockImplementation(() => ({
            fetchNetworkId: jest.fn().mockRejectedValue('Error')
        }));

        request.put(`${BASE_URL}/1/orbitConfig`)
            .send({ 
                params: { 
                    config: { 
                        parentChainRpcServer: 'https://invalid-rpc.example.com'
                    }
                }
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Our servers can\'t query this rpc, please use a rpc that is reachable from the internet.');
                done();
            });
    });

    it('Should update config without parent chain rpc server', (done) => {
        authMiddleware.mockImplementation((req, res, next) => {
            req.body.data = Object.assign({}, req.body.data || {}, {
                user: { id: 1 }
            });
            next();
        });
        jest.spyOn(db, 'getOrbitConfig').mockResolvedValueOnce({ 
            id: 1, 
            parentChainRpcServer: 'https://old-rpc.example.com'
        });
        jest.spyOn(db, 'updateOrbitConfig').mockResolvedValueOnce({ 
            id: 1, 
            parentChainRpcServer: 'https://old-rpc.example.com',
            rollupContract: '0x456'
        });

        request.put(`${BASE_URL}/1/orbitConfig`)
            .send({ 
                params: { 
                    config: { 
                        rollupContract: '0x456'
                    }
                }
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ 
                    config: { 
                        id: 1, 
                        parentChainRpcServer: 'https://old-rpc.example.com',
                        rollupContract: '0x456'
                    }
                });
                expect(db.updateOrbitConfig).toHaveBeenCalledWith(1, '1', {
                    rollupContract: '0x456'
                });
                done();
            });
    });
});

// An owner can only pick Starter, Team or App Chain. Partner and custom plans are assigned by us.
describe('Self-serve plan allowlist', () => {
    const REFUSAL = `This plan isn't available for self-serve. Reach out to contact@tryethernal.com to get it set up.`;
    const partnerPlan = (slug, extra = {}) => ({ id: 9, slug, price: 0, public: true, stripePriceId: 'priceId', capabilities: { skipBilling: true }, ...extra });

    describe(`POST ${BASE_URL}/:id/subscription`, () => {
        it('Should refuse a partner plan with a 403 and create no subscription', async () => {
            jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(partnerPlan('demo-permanent'));

            const { status, text } = await request.post(`${BASE_URL}/1/subscription`).send({ data: { planSlug: 'demo-permanent' }});

            expect(status).toEqual(403);
            expect(text).toEqual(REFUSAL);
            expect(db.createExplorerSubscription).not.toHaveBeenCalled();
        });
    });

    describe(`POST ${BASE_URL}/:id/startTrial`, () => {
        beforeEach(() => {
            jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, canTrial: true });
            jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        });

        it.each(['magma-600', 'quicknode-production', 'explorer-50', 'transaction-quota', 'free'])('Should refuse %s with a 403, call no Stripe and keep the trial', async (slug) => {
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(partnerPlan(slug));

            const { status, text } = await request.post(`${BASE_URL}/1/startTrial`).send({ data: { stripePlanSlug: slug }});

            expect(status).toEqual(403);
            expect(text).toEqual(REFUSAL);
            expect(mockSubscriptionCreate).not.toHaveBeenCalled();
            expect(db.createExplorerSubscription).not.toHaveBeenCalled();
            expect(db.updateExplorerSubscription).not.toHaveBeenCalled();
            expect(db.disableUserTrial).not.toHaveBeenCalled();
        });

        it('Should start a trial on explorer-500', async () => {
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 4, slug: 'explorer-500', stripePriceId: 'id' });
            mockCustomersRetrieve.mockReset(); // an earlier test leaves an unused queued value
            mockSubscriptionCreate.mockResolvedValueOnce({ id: 'subscription' });
            mockCustomersRetrieve.mockResolvedValueOnce({ id: 'customer' });

            await request.post(`${BASE_URL}/1/startTrial`).send({ data: { stripePlanSlug: 'explorer-500' }}).expect(200);

            expect(db.createExplorerSubscription).toHaveBeenCalledWith(1, 1, 4, { id: 'subscription', customer: { id: 'customer' }});
            expect(db.disableUserTrial).toHaveBeenCalledWith(1);
        });
    });

    describe(`PUT ${BASE_URL}/:id/subscription`, () => {
        it.each(['uzh', 'enterprise'])('Should refuse %s even though it is public, and call no Stripe', async (slug) => {
            jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { slug: 'explorer-150' }, stripeId: 'subscriptionId' }});
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(partnerPlan(slug, { price: 100 }));

            const { status, text } = await request.put(`${BASE_URL}/1/subscription`).send({ data: { newStripePlanSlug: slug }});

            expect(status).toEqual(403);
            expect(text).toEqual(REFUSAL);
            expect(mockSubscriptionRetrieve).not.toHaveBeenCalled();
            expect(mockSubscriptionUpdate).not.toHaveBeenCalled();
            expect(mockSubscriptionCancel).not.toHaveBeenCalled();
            expect(db.updateExplorerSubscription).not.toHaveBeenCalled();
            expect(db.deleteExplorerSubscription).not.toHaveBeenCalled();
        });

        it('Should still say "Can\'t find plan." for a slug that does not exist', async () => {
            jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripePlan: { slug: 'explorer-150' }, stripeId: 'subscriptionId' }});
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(null);

            const { status, text } = await request.put(`${BASE_URL}/1/subscription`).send({ data: { newStripePlanSlug: 'nope' }});

            expect(status).toEqual(400);
            expect(text).toEqual(`Can't find plan.`);
        });
    });

    describe(`POST ${BASE_URL}/:id/cryptoSubscription`, () => {
        beforeEach(() => {
            authMiddleware.mockImplementation((req, res, next) => {
                req.body.data = Object.assign({}, req.body.data || {}, {
                    uid: '123',
                    user: { id: 1, cryptoPaymentEnabled: true, stripeCustomerId: 'customerId' }
                });
                next();
            });
            jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        });

        it.each(['uzh', 'enterprise'])('Should refuse %s even though it is public, and call no Stripe', async (slug) => {
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(partnerPlan(slug, { price: 100 }));

            const { status, text } = await request.post(`${BASE_URL}/1/cryptoSubscription`).send({ data: { stripePlanSlug: slug }});

            expect(status).toEqual(403);
            expect(text).toEqual(REFUSAL);
            expect(mockSubscriptionCreate).not.toHaveBeenCalled();
        });
    });

    describe(`POST ${BASE_URL}`, () => {
        it('Should refuse a partner plan with a 403 and create no explorer nor Stripe subscription', async () => {
            jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, stripeCustomerId: 'customerId' });
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(partnerPlan('buildbear-live'));

            const { status, text } = await request.post(`${BASE_URL}?startSubscription=true`).send({ data: { rpcServer: 'test.rpc', name: 'explorer', plan: 'buildbear-live' }});

            expect(status).toEqual(403);
            expect(text).toEqual(REFUSAL);
            expect(db.createExplorerFromOptions).not.toHaveBeenCalled();
            expect(mockSubscriptionCreate).not.toHaveBeenCalled();
            expect(mockSubscriptionItemUpdate).not.toHaveBeenCalled();
        });

        it('Should create an explorer on the free plan', async () => {
            jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce({ id: 47, slug: 'free', public: true, capabilities: {} });
            jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });

            await request.post(BASE_URL).send({ data: { rpcServer: 'test.rpc', name: 'explorer', plan: 'free' }}).expect(200);

            expect(db.createExplorerFromOptions).toHaveBeenCalled();
        });

        it('Should keep the plan as named when Stripe is disabled (self-hosted)', async () => {
            jest.spyOn(flags, 'isStripeEnabled').mockReturnValueOnce(false);
            jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1 });
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(partnerPlan('selfhosted-custom'));
            jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });

            await request.post(BASE_URL).send({ data: { rpcServer: 'test.rpc', name: 'explorer', plan: 'selfhosted-custom' }}).expect(200);

            expect(db.createExplorerFromOptions).toHaveBeenCalledWith(1, expect.objectContaining({
                subscription: expect.objectContaining({ stripePlanId: 9 })
            }));
        });

        it('Should still give the default plan to an account flagged for demo plans that names none', async () => {
            jest.spyOn(db, 'getUser').mockResolvedValueOnce({ id: 1, canUseDemoPlan: true });
            jest.spyOn(db, 'getStripePlan').mockResolvedValueOnce(partnerPlan('demo'));
            jest.spyOn(db, 'createExplorerFromOptions').mockResolvedValueOnce({ id: 1 });

            await request.post(BASE_URL).send({ data: { rpcServer: 'test.rpc', name: 'explorer' }}).expect(200);

            expect(db.getStripePlan).toHaveBeenCalledWith('selfhosted');
            expect(db.createExplorerFromOptions).toHaveBeenCalled();
        });
    });
});
