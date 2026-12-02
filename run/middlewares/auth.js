/**
 * @fileoverview Authentication middleware.
 * Validates Firebase tokens or API keys from Authorization header.
 * @module middlewares/auth
 */

const { getAuth } = require('firebase-admin/auth');
const Sentry = require('@sentry/node');
const db = require('../lib/firebase');
const { sanitize }  = require('../lib/utils');
const { decode, decrypt } = require('../lib/crypto');
const logger = require('../lib/logger');

const identifySentryUser = (user) => {
    Sentry.setUser({ id, email } = user);
};

module.exports = async (req, res, next) => {
    req.body = req.body || {};

    // Set by the passport local strategy from a verified credential, never from request input.
    if (req.user) {
        req.body.data = req.body.data || {};
        req.body.data.user = req.user;
        req.body.data.uid = req.user.firebaseUserId;
        return next();
    }

    const pusherData =  sanitize({ socket_id: req.body.socket_id, channel_name: req.body.channel_name, firebaseAuthToken: req.body.firebaseAuthToken, firebaseUserId: req.body.firebaseUserId });
    const authorizationHeader = req.headers['authorization'];
    const data = { ...req.body.data, ...req.query, ...pusherData };

    try {
        let firebaseUser;

        req.body.data = req.body.data || {};

        if (authorizationHeader) {
            const headerSplit = authorizationHeader.split('Bearer ');
            if (headerSplit.length > 1) {
                const jwtData = decode(headerSplit[1]);

                const user = await db.getUser(jwtData.firebaseUserId, ['apiKey', 'stripeCustomerId']);

                if (!user)
                    throw new Error(`Invalid firebaseUserId`);

                if (decrypt(user.apiKey) !== jwtData.apiKey)
                    throw new Error(`Invalid authorization header`);

                if (!user)
                    throw new Error(`Invalid authorization header`);

                req.body.data.user = user;
                req.body.data.uid = jwtData.firebaseUserId;
                req.query.firebaseUserId = jwtData.firebaseUserId;
                identifySentryUser(req.body.data.user);
                next();
            }
            else
                throw new Error(`Invalid authorization header`);
        }
        else if (data.firebaseAuthToken) {
            firebaseUser = await getAuth().verifyIdToken(data.firebaseAuthToken);

            if (!firebaseUser)
                throw new Error('You must be signed in to do this.');
            req.body.data.user = await db.getUser(firebaseUser.user_id, ['apiKey', 'stripeCustomerId']);
            req.body.data.uid = firebaseUser.user_id;
            identifySentryUser(req.body.data.user);
            next();
        }
        else
            throw new Error('You must be signed in to do this.');
    } catch(error) {
        logger.error(error.message, { location: 'middleware.auth', error: error, data: data });
        res.status(401).send(error.message);
    }
};
