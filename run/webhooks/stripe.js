const { getStripeSecretKey, getStripeWebhookSecret } = require('../lib/env');
const stripe = require('stripe')(getStripeSecretKey());
const express = require('express');
const router = express.Router();
const stripeLib = require('../lib/stripe');
const stripeMiddleware = require('../middlewares/stripe');
const logger = require('../lib/logger');

/**
 * Subscription events whose handlers must act on the subscription as it is now, not on the copy
 * carried by the event. Stripe does not deliver events in order, so that copy can be stale.
 */
const SUBSCRIPTION_EVENTS = [
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted',
    'customer.subscription.trial_will_end'
];

router.post('/', stripeMiddleware, async (req, res) => {
    try {
        const sig = req.headers['stripe-signature'];
        let event, response, subscription;

        try {
            event = stripe.webhooks.constructEvent(req.rawBody, sig, getStripeWebhookSecret());
        } catch (err) {
            throw err.message;
        }

        if (SUBSCRIPTION_EVENTS.includes(event.type)) {
            try {
                subscription = await stripe.subscriptions.retrieve(event.data.object.id);
            } catch (err) {
                // A retry would never succeed: answer 200. Any other Stripe error is rethrown (non-2xx), so Stripe retries.
                if (err.code !== 'resource_missing')
                    throw err;

                logger.warn(`Stripe subscription ${event.data.object.id} not found, ignoring ${event.type}`, { location: 'webhooks.stripe', error: err });
                return res.status(200).send('Subscription not found');
            }
        }

        switch (event.type) {
            case 'invoice.payment_succeeded':
                response = await stripeLib.handleStripePaymentSucceeded(event.data.object)
                break;

            case 'customer.subscription.updated':
            case 'customer.subscription.created':
                response = await stripeLib.handleStripeSubscriptionUpdate(subscription);
                break;

            case 'customer.subscription.deleted':
                response = await stripeLib.handleStripeSubscriptionDeletion(subscription);
                break;

            case 'customer.subscription.trial_will_end':
                response = await stripeLib.handleStripeTrialWillEnd(subscription);
                break;
        }

        res.status(200).send(response);
    } catch(error) {
        logger.error(error.message, { location: 'webhooks.stripe', error: error });
        res.status(401).json({ message: error });
    }
});

module.exports = router;
