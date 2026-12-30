/**
 * @fileoverview User API endpoints.
 * Handles authentication, profile management, API keys, and subscriptions.
 * @module api/users
 *
 * @route POST /signup - Create new user account
 * @route POST /signin - Authenticate user
 * @route POST /signinHandoff - Start a sign-in hand-off to the app
 * @route POST /signinHandoff/exchange - Complete a sign-in hand-off
 * @route GET /me - Get current user profile
 * @route PUT /me - Update user settings
 * @route POST /apiToken - Generate API token
 * @route POST /resetPassword - Send password reset email
 */

const { getStripeSecretKey, getAppDomain, getAppUrl } = require('../lib/env');
const stripe = require('stripe')(getStripeSecretKey());
const Analytics = require('../lib/analytics');
const { isStripeEnabled, isMailjetEnabled, isFirebaseAuthEnabled } = require('../lib/flags');
const { getAuth } = require('firebase-admin/auth');
const uuidAPIKey = require('uuid-apikey');
const express = require('express');
const cookie = require('cookie');
const router = express.Router();
const db = require('../lib/firebase');
const { enqueue } = require('../lib/queue');
const { randomUUID } = require('crypto');
const authMiddleware = require('../middlewares/auth');
const { encrypt, decrypt, decode, encode, firebaseHash } = require('../lib/crypto');
const localAuth = require('../middlewares/passportLocalStrategy');
const { managedError, unmanagedError } = require('../lib/errors');

const analytics = new Analytics();

const CLIENT_SIGNUP_SOURCES = ['demo_migration'];
const CLIENT_SIGNUP_FLOWS = ['public', 'private'];

/**
 * Builds the signup context reported on the auth:user_signup event from what the client sent.
 * The route is public, so only known values are forwarded; anything else leaves the defaults in place.
 * @param {Object} body - Request body
 * @param {string} [body.source] - Where the signup comes from
 * @param {string} [body.flow] - Signup flow (public or private)
 * @returns {{ source: string, flow?: string }|undefined} The signup context, or undefined if the client sent no known source
 */
const getSignupContext = ({ source, flow }) => {
    if (!CLIENT_SIGNUP_SOURCES.includes(source))
        return undefined;

    return CLIENT_SIGNUP_FLOWS.includes(flow) ? { source, flow } : { source };
};

const SIGNIN_HANDOFF_COOKIE = 'signin_handoff';
const SIGNIN_HANDOFF_PURPOSE = 'signin-handoff';
const SIGNIN_HANDOFF_TTL_SECONDS = 60;

/**
 * Attributes of the sign-in hand-off cookie, shared by the calls that set and clear it.
 * @returns {Object} Express cookie options
 */
const getSigninHandoffCookieOptions = () => ({
    httpOnly: true,
    sameSite: 'strict',
    path: '/api/users/signinHandoff',
    domain: getAppDomain()?.split(':')[0],
    secure: new URL(getAppUrl()).protocol === 'https:'
});

/**
 * Reads the pending sign-in hand-off sent with a request.
 * @param {Object} req - Express request
 * @returns {string|null} The user's auth id, or null if there is no valid hand-off
 */
const readSigninHandoff = (req) => {
    const value = cookie.parse(req.headers.cookie || '')[SIGNIN_HANDOFF_COOKIE];
    if (!value)
        return null;

    try {
        const { purpose, firebaseUserId } = decode(value);
        return purpose === SIGNIN_HANDOFF_PURPOSE && firebaseUserId || null;
    } catch(error) {
        // Expired and badly signed values are both JsonWebTokenError
        if (error.name !== 'JsonWebTokenError' && error.name !== 'TokenExpiredError') throw error;
        return null;
    }
};

const findUser = async (email, nextPageToken) => {
    const listUsersResult = await getAuth().listUsers(500, nextPageToken);
    let result = null;
    listUsersResult.users.forEach(async userRecord => {
        if (userRecord.email == email)
            result = userRecord;
    });

    if (listUsersResult.pageToken && !result) {
        return await findUser(email, listUsersResult.pageToken);
    }

    return result;    
};

/*
    This endpoint is used to check if an email is present.
    We use it during the demo explorer migration process
    to either ask the user to sign in or to ask them to sign up.
    @param email: the email to check
    @returns 200 if the user exists, 404 if the user does not exist
*/
router.get('/checkEmail', async (req, res, next) => {
    const data = req.query;

    try {
        const user = await db.getUserByEmail(data.email);
        if (!user)
            return res.sendStatus(404);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/resetPassword', async (req, res, next) => {
    const data = req.body;

    try {
        if (!data.token || !data.password)
            return managedError(new Error('Missing parameter.'), req, res);

        const tokenData = decode(data.token);

        if (!tokenData.expiresAt || !tokenData.email)
            return managedError(new Error('Invalid link, please send another password reset request.'), req, res);

        if (parseInt(tokenData.expiresAt) < Date.now())
            return managedError(new Error('This password reset link has expired.'), req, res);

        if (isFirebaseAuthEnabled()) {
            const user = await db.getUserByEmail(tokenData.email);
            if (!user)
                throw new Error('Could not find user with this email address.');
            await getAuth().updateUser(user.firebaseUserId, { password: data.password });
            const firebaseUser = await findUser(tokenData.email);
            const { passwordSalt, passwordHash } = firebaseUser;
            await db.updateUserFirebaseHash(tokenData.email, passwordSalt, passwordHash);
        }
        else
            await db.setUserPassword(tokenData.email, data.password);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/sendResetPasswordEmail', async (req, res, next) => {
    const data = req.body;

    try {
        if (!isMailjetEnabled())
            return managedError(new Error('Mailjet has not been enabled.'), req, res);

        if (!data.email)
            return managedError(new Error('Missing parameter.'), req, res);

        await enqueue('sendResetPasswordEmail', `sendResetPasswordEmail-${Date.now()}`, { email: data.email.toLowerCase() });

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/getFirebaseHashes', async (req, res, next) => {
    const data = req.query;
    try {
        if (data.secret != process.env.SECRET)
            return managedError(new Error(`Auth error`), req, res);

        await enqueue('batchInsertFirebasePasswordHashes', `batchInsertFirebasePasswordHashes-${Date.now()}`, { secret: data.secret });

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/signin', localAuth, async (req, res, next) => {
    try {
        analytics.track(req.user.id, 'auth:user_signin');
        analytics.shutdown();

        const token = encode({ firebaseUserId: req.user.firebaseUserId, apiKey: decrypt(req.user.apiKey) });

        res.status(200).json({ user: req.user, token });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/signinHandoff', authMiddleware, async (req, res, next) => {
    try {
        // Only a session sent in the header can start a hand-off
        if (!req.headers['authorization'])
            return res.status(401).send('You must be signed in to do this.');

        const exp = Math.floor(Date.now() / 1000) + SIGNIN_HANDOFF_TTL_SECONDS;
        const handoff = encode({ firebaseUserId: req.body.data.uid, purpose: SIGNIN_HANDOFF_PURPOSE, exp });

        res.cookie(SIGNIN_HANDOFF_COOKIE, handoff, { ...getSigninHandoffCookieOptions(), maxAge: SIGNIN_HANDOFF_TTL_SECONDS * 1000 });
        res.sendStatus(204);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/signinHandoff/exchange', async (req, res, next) => {
    try {
        if (req.headers.host !== new URL(getAppUrl()).host)
            return res.status(403).send('Forbidden.');

        res.clearCookie(SIGNIN_HANDOFF_COOKIE, getSigninHandoffCookieOptions());
        res.set('Cache-Control', 'no-store');

        const firebaseUserId = readSigninHandoff(req);
        const user = firebaseUserId && await db.getUser(firebaseUserId, ['apiKey']);
        if (!user)
            return res.status(401).send('Please sign in again.');

        const token = encode({ firebaseUserId, apiKey: decrypt(user.apiKey) });

        res.status(200).json({ token, firebaseUserId });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/signup', async (req, res, next) => {
    const data = req.body;

    try {
        if (!data.email || !data.password)
            return managedError(new Error('Missing parameter.'), req, res);

        const existingUser = await db.getUserByEmail(data.email);
        if (existingUser)
            return managedError(new Error('This email is already in use.'), req, res);

        const apiKey = uuidAPIKey.create().apiKey;
        const encryptedKey = encrypt(apiKey);

        let uid, passwordSalt, passwordHash;
        if (isFirebaseAuthEnabled()) {
            await getAuth().createUser({ email: data.email, password: data.password });
            const firebaseUser = await findUser(data.email);
            ({ uid, passwordSalt, passwordHash } = firebaseUser);
        }
        else
            ({ uid, passwordSalt, passwordHash } = { uid: randomUUID(), ...(await firebaseHash(data.password)) });

        // Workaround until we make the stripeCustomerId column nullable
        const customer = isStripeEnabled() ? await stripe.customers.create({
            email: data.email
        }) : { id: 'dummy' };

        // If Stripe isn't setup we assume all users are premium
        const plan = isStripeEnabled() ? 'free' : 'premium';

        const user = await db.createUser(uid, {
            email: data.email,
            apiKey: encryptedKey,
            stripeCustomerId: customer.id,
            plan: plan,
            passwordSalt,
            passwordHash
        }, getSignupContext(data));

        res.status(200).json({ user });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/me/apiToken', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        const user = await db.getUser(data.uid, ['apiKey', 'apiToken']);

        res.status(200).json({ apiToken: user.apiToken });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/me/setCurrentWorkspace', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        await db.setCurrentWorkspace(data.uid, data.workspace);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/me', authMiddleware, async (req, res, next) => {
    const data = req.body.data;
    try {
        const user = await db.getUser(data.uid, ['apiToken', 'apiKey', 'canTrial', 'canUseDemoPlan']);

        res.status(200).json(user);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/', async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!isFirebaseAuthEnabled() || !data?.firebaseAuthToken || !data.firebaseUserId)
            return res.sendStatus(401);

        // This is the first local account record, so normal session lookup cannot run yet.
        let identity;
        try {
            identity = await getAuth().verifyIdToken(data.firebaseAuthToken);
        } catch(error) {
            if (error.code?.startsWith('auth/'))
                return res.sendStatus(401);
            throw error;
        }
        if (identity?.user_id !== data.firebaseUserId)
            return res.sendStatus(401);

        const apiKey = uuidAPIKey.create().apiKey;
        const encryptedKey = encrypt(apiKey);

        const authUser = await getAuth().getUser(identity.user_id);

        // Workaround until we make the stripeCustomerId column nullable
        const customer = isStripeEnabled() ? await stripe.customers.create({
            email: authUser.email
        }) : { id: 'dummy' };

        // If Stripe isn't setup we assume all users are premium
        const plan = isStripeEnabled() ? 'free' : 'premium';

        const user = await db.createUser(identity.user_id, {
            email: authUser.email,
            apiKey: encryptedKey,
            stripeCustomerId: customer.id,
            plan: plan,
            passwordHash: authUser.passwordHash,
            passwordSalt: authUser.passwordSalt,
        });

        res.status(200).json(user);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

module.exports = router;
