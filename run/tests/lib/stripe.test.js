const mockCustomerRetrieve = jest.fn();
const mockSubscriptionUpdate = jest.fn();
const mockSubscriptionRetrieve = jest.fn();
const mockSubscriptionList = jest.fn();
const mockTrack = jest.fn();
jest.mock('../../lib/analytics', () => jest.fn().mockImplementation(() => ({ track: mockTrack, shutdown: jest.fn() })));
jest.mock('stripe', () => {
    return jest.fn().mockImplementation(() => {
        return {
            customers: {
                retrieve: mockCustomerRetrieve
            },
            paymentIntents: {
                retrieve: jest.fn().mockResolvedValue({ payment_method: true })
            },
            subscriptions: {
                update: mockSubscriptionUpdate,
                retrieve: mockSubscriptionRetrieve,
                list: mockSubscriptionList
            }
        }
    });
});
require('../mocks/lib/firebase');
require('../mocks/lib/queue');
const { StripePlan, Explorer } = require('../mocks/models');
const db = require('../../lib/firebase');
const { enqueue } = require('../../lib/queue');
const { handleStripePaymentSucceeded, handleStripeSubscriptionUpdate, handleStripeSubscriptionDeletion, handleStripeTrialWillEnd } = require('../../lib/stripe');
const StripePaymentSucceededWebhookBody = require('../fixtures/StripePaymentSucceededWebhookBody');

beforeEach(() => jest.clearAllMocks());

describe('renewSubscriptionCycle', () => {
    it('Should return if cannot find user', (done) => {
        const data = {
            billing_reason: 'subscription_cycle',
            customer: 'cus_123',
            subscription_details: {
                metadata: { explorerId: 1 }
            }
        };

        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce(null);
        handleStripePaymentSucceeded(data)
            .then(res => {
                expect(res).toEqual('Cannot find user');
                done();
            });
    });

    it('Should return if cannot find explorer', (done) => {
        const data = {
            billing_reason: 'subscription_cycle',
            customer: 'cus_123',
            subscription_details: {
                metadata: { explorerId: 1 }
            }
        };

        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce(null);
        handleStripePaymentSucceeded(data)
            .then(res => {
                expect(res).toEqual('Cannot find explorer');
                done();
            });
    });

    it('Should return if no active subscription', (done) => {
        const data = {
            billing_reason: 'subscription_cycle',
            customer: 'cus_123',
            subscription_details: {
                metadata: { explorerId: 1 }
            }
        };

        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({});
        handleStripePaymentSucceeded(data)
            .then(res => {
                expect(res).toEqual('No active subscription');
                done();
            });
    });

    it('Should reset transaction quota if subscription has been created', (done) => {
        const data = {
            billing_reason: 'subscription_create',
            customer: 'cus_123',
            subscription_details: {
                metadata: { explorerId: 1 }
            }
        };

        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1, stripeSubscription: {} });
        mockSubscriptionRetrieve.mockResolvedValueOnce({ metadata: { explorerId: 1 }});
        handleStripePaymentSucceeded(data)
            .then(() => {
                expect(db.resetExplorerTransactionQuota).toHaveBeenCalledWith(1, 1);
                done();
            });
    });

    it('Should reset transaction quota if subscription is renewing', (done) => {
        const data = {
            billing_reason: 'subscription_cycle',
            customer: 'cus_123',
            subscription_details: {
                metadata: { explorerId: 1 }
            }
        };

        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1, stripeSubscription: {} });
        handleStripePaymentSucceeded(data)
            .then(() => {
                expect(db.resetExplorerTransactionQuota).toHaveBeenCalledWith(1, 1);
                done();
            });
    });
});

describe('handleStripeSubscriptionDeletion', () => {
    it('Should return if subscription is not canceled', (done) => {
        handleStripeSubscriptionDeletion({ metadata: { explorerId: 1 }, status: 'active' })
            .then(res => {
                expect(res).toEqual('Subscription is not canceled');
                expect(db.getUserbyStripeCustomerId).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should return if user does not exist', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce(null);

        handleStripeSubscriptionDeletion({ metadata: { explorerId: 1 }, status: 'canceled' })
            .then(res => {
                expect(res).toEqual('Cannot find user');
                expect(db.getExplorerById).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should return if explorer does not exist', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        handleStripeSubscriptionDeletion({ metadata: { explorerId: 1 }, status: 'canceled' })
            .then(res => {
                expect(res).toEqual('Cannot find explorer');
                done();
            });
    });

    // The unpaid end of a trial keeps the explorer online but not syncing, and remembers that it was the trial
    it('Should end a trial that was never paid and mark the explorer as not syncing because the trial ended', async () => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripeId: 'sub_1', status: 'trial', stripePlan: { slug: 'explorer-150', name: 'Team' }}});
        db.endExplorerSubscription.mockResolvedValueOnce({ id: 7 });

        await handleStripeSubscriptionDeletion({ id: 'sub_1', metadata: { explorerId: 1 }, status: 'canceled' });

        expect(db.endExplorerSubscription).toHaveBeenCalledWith(1, 1, 'trial_ended');
        expect(db.deleteExplorerSubscription).not.toHaveBeenCalled();
    });

    it('Should mark the explorer as not syncing because the plan ended when a paid plan is cancelled', async () => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripeId: 'sub_1', status: 'pending_cancelation', stripePlan: { slug: 'explorer-150', name: 'Team' }}});
        db.endExplorerSubscription.mockResolvedValueOnce({ id: 7 });

        // The trial ended a month before the subscription was cancelled
        await handleStripeSubscriptionDeletion({ id: 'sub_1', metadata: { explorerId: 1 }, status: 'canceled', trial_end: 1000, ended_at: 1000 + 30 * 86400 });

        expect(db.endExplorerSubscription).toHaveBeenCalledWith(1, 1, 'plan_ended');
    });

    it('Should treat a trial cancelled at the end of its period (record shows pending cancelation) as a trial that ended', async () => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripeId: 'sub_1', status: 'pending_cancelation', stripePlan: { slug: 'explorer-150', name: 'Team' }}});
        db.endExplorerSubscription.mockResolvedValueOnce({ id: 7 });

        await handleStripeSubscriptionDeletion({ id: 'sub_1', metadata: { explorerId: 1 }, status: 'canceled', trial_end: 1000, ended_at: 1000 });

        expect(db.endExplorerSubscription).toHaveBeenCalledWith(1, 1, 'trial_ended');
    });

    it('Should not touch an explorer when the notice is for another Stripe subscription than its current one', async () => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: { stripeId: 'sub_new', status: 'active', stripePlan: { slug: 'explorer-150' }}});

        const res = await handleStripeSubscriptionDeletion({ id: 'sub_old', metadata: { explorerId: 1 }, status: 'canceled' });

        expect(res).toEqual('Cannot find explorer');
        expect(db.endExplorerSubscription).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should do nothing when the explorer was already ended (repeated notice)', async () => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1, stripeSubscription: null });

        const res = await handleStripeSubscriptionDeletion({ id: 'sub_1', metadata: { explorerId: 1 }, status: 'canceled' });

        expect(res).toEqual('Cannot find explorer');
        expect(db.endExplorerSubscription).not.toHaveBeenCalled();
        expect(mockTrack).not.toHaveBeenCalled();
    });

    it('Should send the trial_ended_unsynced event, with whether a card was added', async () => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 5, stripeSubscription: { stripeId: 'sub_1', status: 'trial_with_card', stripePlan: { slug: 'explorer-500', name: 'App Chain' }}});
        db.endExplorerSubscription.mockResolvedValueOnce({ id: 7 });

        await handleStripeSubscriptionDeletion({ id: 'sub_1', metadata: { explorerId: 5 }, status: 'canceled' });

        expect(mockTrack).toHaveBeenCalledWith(1, 'explorer:trial_ended_unsynced', { explorer_id: 5, previous_plan_slug: 'explorer-500', had_card: true });
    });

    it('Should not send the trial_ended_unsynced event when a paid plan ended', async () => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 5, stripeSubscription: { stripeId: 'sub_1', status: 'active', stripePlan: { slug: 'explorer-500', name: 'App Chain' }}});
        db.endExplorerSubscription.mockResolvedValueOnce({ id: 7 });

        await handleStripeSubscriptionDeletion({ id: 'sub_1', metadata: { explorerId: 5 }, status: 'canceled' });

        expect(mockTrack).not.toHaveBeenCalledWith(1, 'explorer:trial_ended_unsynced', expect.anything());
    });

    it('Should queue the "syncing stopped" email once per ended Stripe subscription', async () => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 5, stripeSubscription: { stripeId: 'sub_1', status: 'trial', stripePlan: { slug: 'explorer-150', name: 'Team' }}});
        db.endExplorerSubscription.mockResolvedValueOnce({ id: 7 });

        await handleStripeSubscriptionDeletion({ id: 'sub_1', metadata: { explorerId: 5 }, status: 'canceled' });

        expect(enqueue).toHaveBeenCalledWith(
            'sendTrialEmail',
            'sendTrialEmail-sync_stopped-5-sub_1',
            { type: 'sync_stopped', explorerId: 5, planName: 'Team' },
            1, undefined, undefined, true
        );
    });

    it('Should not queue the email when the subscription was already gone', async () => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 5, stripeSubscription: { stripeId: 'sub_1', status: 'trial', stripePlan: { slug: 'explorer-150', name: 'Team' }}});
        db.endExplorerSubscription.mockResolvedValueOnce(null);

        await handleStripeSubscriptionDeletion({ id: 'sub_1', metadata: { explorerId: 5 }, status: 'canceled' });

        expect(enqueue).not.toHaveBeenCalled();
        expect(mockTrack).not.toHaveBeenCalled();
    });
});

describe('handleStripeTrialWillEnd', () => {
    const trialingSubscription = (overrides = {}) => ({ id: 'sub_1', customer: 'cus_1', metadata: { explorerId: 5 }, status: 'trialing', default_payment_method: null, ...overrides });

    beforeEach(() => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 5, stripeSubscription: { stripeId: 'sub_1', status: 'trial' }});
    });

    it('Should queue the reminder for a trial without a payment method', async () => {
        mockCustomerRetrieve.mockResolvedValueOnce({ id: 'cus_1', default_source: null, invoice_settings: { default_payment_method: null }});

        await handleStripeTrialWillEnd(trialingSubscription());

        expect(enqueue).toHaveBeenCalledWith(
            'sendTrialEmail',
            'sendTrialEmail-trial_ending-5-sub_1',
            { type: 'trial_ending', explorerId: 5 },
            1, undefined, undefined, true
        );
    });

    it('Should not queue the reminder when the subscription has a payment method', async () => {
        mockCustomerRetrieve.mockResolvedValueOnce({ id: 'cus_1', default_source: null, invoice_settings: { default_payment_method: null }});

        const res = await handleStripeTrialWillEnd(trialingSubscription({ default_payment_method: 'pm_1' }));

        expect(res).toEqual('Trial has a payment method');
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should not queue the reminder when the customer has a default payment method', async () => {
        mockCustomerRetrieve.mockResolvedValueOnce({ id: 'cus_1', default_source: null, invoice_settings: { default_payment_method: 'pm_1' }});

        await handleStripeTrialWillEnd(trialingSubscription());

        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should not queue the reminder for another Stripe subscription than the explorer current one', async () => {
        const res = await handleStripeTrialWillEnd(trialingSubscription({ id: 'sub_other' }));

        expect(res).toEqual('Cannot find explorer');
        expect(enqueue).not.toHaveBeenCalled();
    });
});

describe('handleStripeSubscriptionUpdate', () => {
    it('Should return if subscription is not active', (done) => {
        handleStripeSubscriptionUpdate({ metadata: { explorerId: 1 }, status: 'canceled' })
            .then(res => {
                expect(res).toEqual('Inactive subscription');
                expect(db.getUserbyStripeCustomerId).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should return if user does not exist', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce(null);

        handleStripeSubscriptionUpdate({ metadata: { explorerId: 1 }, status: 'active' })
            .then(res => {
                expect(res).toEqual('Cannot find user');
                expect(db.getExplorerById).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should return if explorer does not exist', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce(null);

        handleStripeSubscriptionUpdate({ metadata: { explorerId: 1 }, status: 'active' })
            .then(res => {
                expect(res).toEqual('Cannot find explorer');
                done();
            });
    });

    it('Should cancel & return', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(db, 'getExplorerById').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({});

        handleStripeSubscriptionUpdate({ metadata: { explorerId: 1 }, status: 'active', cancel_at_period_end: true })
            .then(res => {
                expect(res).toEqual('Subscription canceled');
                expect(db.cancelExplorerSubscription).toHaveBeenCalledWith(1, 1);
                done();
            });
    });

    it('Should revert the cancelation', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1, stripeSubscription: { isPendingCancelation: true }});
        jest.spyOn(StripePlan, 'findOne').mockResolvedValueOnce({ id: 1 });

        const data = {
            metadata: { explorerId: 1 },
            status: 'active',
            cancel_at_period_end: false,
            items: {
                data: [{ price: { id: '1234' }}]
            }
        };

        handleStripeSubscriptionUpdate(data)
            .then(res => {
                expect(db.revertExplorerSubscriptionCancelation).toHaveBeenCalledWith(1, 1);
                done();
            });
    });

    it('Should update the subscription plan', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1, stripeSubscription: { isPendingCancelation: false }});
        jest.spyOn(StripePlan, 'findOne').mockResolvedValueOnce({ id: 1 });
        mockCustomerRetrieve.mockResolvedValueOnce({ id: 1 });

        const data = {
            metadata: { explorerId: 1 },
            status: 'active',
            cancel_at_period_end: false,
            current_period_end: 0,
            items: {
                data: [{ price: { id: '1234' }}]
            }
        };

        handleStripeSubscriptionUpdate(data)
            .then(() => {
                expect(db.updateExplorerSubscription).toHaveBeenCalledWith(1, 1, 1, { ...data, customer: { id: 1 }});
                done();
            });
    });

    it('Should create the subscription', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(StripePlan, 'findOne').mockResolvedValueOnce({ id: 1 });
        mockCustomerRetrieve.mockResolvedValueOnce({ id: 1 });

        const data = {
            current_period_end: 1,
            id: 1,
            metadata: { explorerId: 1 },
            status: 'active',
            cancel_at_period_end: false,
            items: {
                data: [{ price: { id: '1234' }}]
            }
        };

        handleStripeSubscriptionUpdate(data)
            .then(res => {
                expect(db.createExplorerSubscription).toHaveBeenCalledWith(1, 1, 1, { ...data, customer: { id: 1 }});
                done();
            });
    });

    it('Should disable trials for user', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(StripePlan, 'findOne').mockResolvedValueOnce({ id: 1 });
        mockCustomerRetrieve.mockResolvedValueOnce({ id: 1 });

        const data = {
            current_period_end: 1,
            id: 1,
            metadata: { explorerId: 1 },
            status: 'trialing',
            cancel_at_period_end: false,
            items: {
                data: [{ price: { id: '1234' }}]
            }
        };

        handleStripeSubscriptionUpdate(data)
            .then(() => {
                expect(db.disableUserTrial).toHaveBeenCalledWith(1);
                done();
            });
    });

    describe('funnel events', () => {
        const subscriptionData = (status) => ({
            current_period_end: 1,
            id: 'sub_1',
            metadata: { explorerId: 1 },
            status,
            cancel_at_period_end: false,
            items: { data: [{ price: { id: '1234' }}] }
        });

        beforeEach(() => {
            jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 9 });
            jest.spyOn(StripePlan, 'findOne').mockResolvedValueOnce({ id: 1, slug: 'explorer-150' });
            mockCustomerRetrieve.mockResolvedValueOnce({ id: 1 });
        });

        it('Should send trial_start when a trial subscription is recorded for an explorer without one', async () => {
            jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1 });

            await handleStripeSubscriptionUpdate(subscriptionData('trialing'));

            expect(mockTrack).toHaveBeenCalledWith(9, 'explorer:trial_start', { explorer_id: 1, plan_slug: 'explorer-150', source: 'dashboard' });
        });

        it('Should send trial_start with the demo source when a demo explorer is migrated to a trial', async () => {
            jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1, slug: 'demo-1', isDemo: true, stripeSubscription: { stripeId: null, status: 'active' }});

            await handleStripeSubscriptionUpdate(subscriptionData('trialing'));

            expect(mockTrack).toHaveBeenCalledWith(9, 'explorer:trial_start', { explorer_id: 1, plan_slug: 'explorer-150', source: 'demo' });
        });

        it('Should not send trial_start again for a later update of a trial that is already recorded', async () => {
            jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1, isDemo: false, stripeSubscription: { stripeId: 'sub_1', status: 'trial' }});

            await handleStripeSubscriptionUpdate(subscriptionData('trialing'));

            expect(mockTrack).not.toHaveBeenCalledWith(9, 'explorer:trial_start', expect.anything());
        });

        it('Should send trial_converted when a trial subscription becomes active', async () => {
            jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1, isDemo: false, stripeSubscription: { stripeId: 'sub_1', status: 'trial_with_card' }});

            await handleStripeSubscriptionUpdate(subscriptionData('active'));

            expect(mockTrack).toHaveBeenCalledWith(9, 'explorer:trial_converted', { explorer_id: 1, plan_slug: 'explorer-150' });
        });

        it('Should not send trial_converted for a subscription that was already paid', async () => {
            jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1, isDemo: false, stripeSubscription: { stripeId: 'sub_1', status: 'active' }});

            await handleStripeSubscriptionUpdate(subscriptionData('active'));

            expect(mockTrack).not.toHaveBeenCalledWith(9, 'explorer:trial_converted', expect.anything());
        });
    });

    it('Should enqueue dex processing', (done) => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({ id: 1 });
        jest.spyOn(Explorer, 'findByPk').mockResolvedValueOnce({ id: 1, v2Dex: { id: 1 }, stripeSubscription: {} });
        jest.spyOn(StripePlan, 'findOne').mockResolvedValueOnce({ id: 1 });
        mockCustomerRetrieve.mockResolvedValueOnce({ id: 1 });

        const data = {
            current_period_end: 1,
            id: 1,
            metadata: { explorerId: 1 },
            status: 'active',
            cancel_at_period_end: false,
            items: {
                data: [{ price: { id: '1234' }}]
            }
        };

        handleStripeSubscriptionUpdate(data)
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('processExplorerV2Dex', 'processExplorerV2Dex-1', { explorerDexId: 1 });
                done();
            });
    });
});

describe('handleStripePaymentSucceeded', () => {
    it('Should return true when event has payment intent', async () => {
        mockSubscriptionUpdate.mockResolvedValueOnce({ status: 'active' });
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({
            id: 1,
            firebaseUserId: 'abcd'
        });

        const data = {
            billing_reason: 'subscription_create',
            subscription: '1',
            payment_intent: '1',
            metadata: {}
        };

        const result = await handleStripePaymentSucceeded(data);

        expect(result).toBe(true);
    });

    it('Should return true when event has no payment intent', async () => {
        mockSubscriptionRetrieve.mockResolvedValue({ status: 'active' });
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValueOnce({
            id: 1,
            firebaseUserId: 'abcd'
        });
        const data = {
            ...StripePaymentSucceededWebhookBody.data.object,
            metadata: {},
            payment_intent: null
        };

        const result = await handleStripePaymentSucceeded(data);

        expect(result).toBe(true);
    })
});

describe('User plan from subscription status', () => {
    const user = { id: 1, firebaseUserId: 'abcd' };

    beforeEach(() => {
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValue(user);
        db.updateUserPlan.mockClear();
        mockSubscriptionList.mockResolvedValue({ data: [] });
    });

    it.each(['active', 'past_due', 'trialing'])('Should keep the plan premium when status is %s', async (status) => {
        await handleStripeSubscriptionUpdate({ id: 'sub_1', customer: 'cus_1', metadata: {}, status });

        expect(db.updateUserPlan).toHaveBeenCalledTimes(1);
        expect(db.updateUserPlan).toHaveBeenCalledWith('abcd', 'premium');
    });

    it.each(['canceled', 'unpaid', 'incomplete_expired'])('Should downgrade to free when status is %s', async (status) => {
        await handleStripeSubscriptionUpdate({ id: 'sub_1', customer: 'cus_1', metadata: {}, status });

        expect(db.updateUserPlan).toHaveBeenCalledTimes(1);
        expect(db.updateUserPlan).toHaveBeenCalledWith('abcd', 'free');
    });

    it('Should downgrade to free when the subscription is deleted', async () => {
        await handleStripeSubscriptionDeletion({ id: 'sub_1', customer: 'cus_1', metadata: {}, status: 'canceled' });

        expect(db.updateUserPlan).toHaveBeenCalledWith('abcd', 'free');
    });

    it.each(['paused', 'incomplete'])('Should not change the plan when status is %s', async (status) => {
        await handleStripeSubscriptionUpdate({ id: 'sub_1', customer: 'cus_1', metadata: {}, status });

        expect(db.updateUserPlan).not.toHaveBeenCalled();
    });

    it('Should not downgrade when another plan subscription of the customer is still live', async () => {
        mockSubscriptionList.mockResolvedValue({ data: [
            { id: 'sub_1', metadata: {}, status: 'canceled' },
            { id: 'sub_2', metadata: {}, status: 'active' }
        ]});

        await handleStripeSubscriptionDeletion({ id: 'sub_1', customer: 'cus_1', metadata: {}, status: 'canceled' });

        expect(mockSubscriptionList).toHaveBeenCalledWith({ customer: 'cus_1', status: 'all', limit: 100 });
        expect(db.updateUserPlan).not.toHaveBeenCalled();
    });

    it('Should still downgrade when the only other live subscription is an explorer subscription', async () => {
        mockSubscriptionList.mockResolvedValue({ data: [
            { id: 'sub_1', metadata: {}, status: 'canceled' },
            { id: 'sub_3', metadata: { explorerId: '4' }, status: 'active' }
        ]});

        await handleStripeSubscriptionDeletion({ id: 'sub_1', customer: 'cus_1', metadata: {}, status: 'canceled' });

        expect(db.updateUserPlan).toHaveBeenCalledWith('abcd', 'free');
    });
});
