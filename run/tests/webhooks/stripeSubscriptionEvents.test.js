/**
 * @fileoverview Tests that the Stripe webhook router acts on the CURRENT state of a subscription,
 * not on the (possibly stale) copy carried by the event. The real handlers in lib/stripe.js run;
 * Stripe, the database and the queue are mocked.
 */
const mockConstructEvent = jest.fn();
const mockSubscriptionRetrieve = jest.fn();
const mockCustomerRetrieve = jest.fn();
const mockTrack = jest.fn();

jest.mock('stripe', () => jest.fn(() => ({
    webhooks: { constructEvent: mockConstructEvent },
    customers: { retrieve: mockCustomerRetrieve },
    subscriptions: { retrieve: mockSubscriptionRetrieve, list: jest.fn() },
    paymentIntents: { retrieve: jest.fn() }
})));
jest.mock('../../lib/analytics', () => jest.fn().mockImplementation(() => ({ track: mockTrack, shutdown: jest.fn() })));

require('../mocks/lib/queue');
require('../mocks/lib/env');
require('../mocks/lib/flags');
require('../mocks/lib/logger');
require('../mocks/lib/firebase');
const { StripePlan, Explorer } = require('../mocks/models');

const db = require('../../lib/firebase');
const { enqueue } = require('../../lib/queue');
const logger = require('../../lib/logger');
const stripeLib = require('../../lib/stripe');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/webhooks/stripe';

/**
 * Builds a Stripe subscription object for the tests.
 * @param {Object} [overrides] - Fields to override on the default trialing subscription
 * @returns {Object} The subscription object
 */
const subscription = (overrides = {}) => ({
    id: 'sub_1',
    customer: 'cus_1',
    status: 'trialing',
    cancel_at_period_end: false,
    metadata: { explorerId: '1' },
    items: { data: [{ price: { id: 'price_1' }}] },
    ...overrides
});

/**
 * Posts a signed Stripe webhook event carrying the given subscription copy.
 * @param {string} type - The Stripe event type
 * @param {Object} snapshot - The subscription copy carried by the event
 * @returns {Object} The pending supertest request
 */
const send = (type, snapshot) => {
    mockConstructEvent.mockReturnValue({ type, data: { object: snapshot }});
    return request.post(BASE_URL).set('stripe-signature', '123');
};

/**
 * Builds an error shaped like the ones the Stripe library throws.
 * @param {string} code - The Stripe error code (e.g. resource_missing)
 * @returns {Error} The error
 */
const stripeError = (code) => Object.assign(new Error(`stripe error ${code}`), { type: 'StripeInvalidRequestError', code });

describe(`POST ${BASE_URL} subscription events`, () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(db, 'getUserbyStripeCustomerId').mockResolvedValue({ id: 1 });
        jest.spyOn(StripePlan, 'findOne').mockResolvedValue({ id: 2, slug: 'explorer-150' });
        mockCustomerRetrieve.mockResolvedValue({ id: 'cus_1' });
    });

    it('Should not create a subscription when a late "created" event arrives after the cancel', async () => {
        jest.spyOn(Explorer, 'findByPk').mockResolvedValue({ id: 1, stripeSubscription: null });
        mockSubscriptionRetrieve.mockResolvedValue(subscription({ status: 'canceled' }));

        const res = await send('customer.subscription.created', subscription({ status: 'trialing' }));

        expect(res.status).toBe(200);
        expect(mockSubscriptionRetrieve).toHaveBeenCalledWith('sub_1');
        expect(db.createExplorerSubscription).not.toHaveBeenCalled();
        expect(mockTrack).not.toHaveBeenCalled();
    });

    it('Should not recreate a cancelled subscription on a late "updated" event', async () => {
        jest.spyOn(Explorer, 'findByPk').mockResolvedValue({ id: 1, stripeSubscription: null });
        mockSubscriptionRetrieve.mockResolvedValue(subscription({ status: 'canceled' }));

        const res = await send('customer.subscription.updated', subscription({ status: 'active' }));

        expect(res.status).toBe(200);
        expect(db.createExplorerSubscription).not.toHaveBeenCalled();
        expect(db.updateExplorerSubscription).not.toHaveBeenCalled();
    });

    it('Should revert, not apply, a pending cancelation that Stripe has already reverted', async () => {
        jest.spyOn(Explorer, 'findByPk').mockResolvedValue({ id: 1, stripeSubscription: { isPendingCancelation: true }});
        mockSubscriptionRetrieve.mockResolvedValue(subscription({ status: 'active', cancel_at_period_end: false }));

        const res = await send('customer.subscription.updated', subscription({ status: 'active', cancel_at_period_end: true }));

        expect(res.status).toBe(200);
        expect(db.cancelExplorerSubscription).not.toHaveBeenCalled();
        expect(db.revertExplorerSubscriptionCancelation).toHaveBeenCalledWith(1, 1);
    });

    it('Should not queue the trial ending email when the subscription is no longer trialing', async () => {
        // A trial without a card: the email WOULD be queued if the handler acted on the stale "trialing" copy.
        jest.spyOn(db, 'getExplorerById').mockResolvedValue({ id: 1, stripeSubscription: { stripeId: 'sub_1' }});
        mockSubscriptionRetrieve.mockResolvedValue(subscription({ status: 'active' }));

        const res = await send('customer.subscription.trial_will_end', subscription({ status: 'trialing' }));

        expect(res.status).toBe(200);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should create the subscription when the event and Stripe agree (normal path)', async () => {
        jest.spyOn(Explorer, 'findByPk').mockResolvedValue({ id: 1, stripeSubscription: null });
        mockSubscriptionRetrieve.mockResolvedValue(subscription({ status: 'trialing' }));

        const res = await send('customer.subscription.created', subscription({ status: 'trialing' }));

        expect(res.status).toBe(200);
        expect(db.createExplorerSubscription).toHaveBeenCalledTimes(1);
    });

    it('Should pass the fetched subscription, not the event copy, to the deletion handler', async () => {
        const handler = jest.spyOn(stripeLib, 'handleStripeSubscriptionDeletion').mockResolvedValue('ok');
        const fetched = subscription({ status: 'canceled', ended_at: 123 });
        mockSubscriptionRetrieve.mockResolvedValue(fetched);

        const res = await send('customer.subscription.deleted', subscription({ status: 'active' }));

        expect(res.status).toBe(200);
        expect(handler).toHaveBeenCalledWith(fetched);
        handler.mockRestore();
    });

    it('Should answer 200 with a warning and call no handler when Stripe says the subscription does not exist', async () => {
        const update = jest.spyOn(stripeLib, 'handleStripeSubscriptionUpdate');
        mockSubscriptionRetrieve.mockRejectedValue(stripeError('resource_missing'));

        const res = await send('customer.subscription.updated', subscription());

        expect(res.status).toBe(200);
        expect(update).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalled();
        update.mockRestore();
    });

    it('Should answer a non-2xx status and call no handler on any other Stripe error, so Stripe retries', async () => {
        const update = jest.spyOn(stripeLib, 'handleStripeSubscriptionUpdate');
        mockSubscriptionRetrieve.mockRejectedValue(Object.assign(new Error('down'), { type: 'StripeConnectionError' }));

        const res = await send('customer.subscription.updated', subscription());

        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(update).not.toHaveBeenCalled();
        update.mockRestore();
    });

    it('Should not fetch the subscription for invoice.payment_succeeded', async () => {
        const handler = jest.spyOn(stripeLib, 'handleStripePaymentSucceeded').mockResolvedValue(undefined);

        const res = await send('invoice.payment_succeeded', { id: 'in_1', billing_reason: 'manual' });

        expect(res.status).toBe(200);
        expect(handler).toHaveBeenCalledWith({ id: 'in_1', billing_reason: 'manual' });
        expect(mockSubscriptionRetrieve).not.toHaveBeenCalled();
        handler.mockRestore();
    });
});
