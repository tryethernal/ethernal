/**
 * @fileoverview Tests of the sign-in hand-off endpoints, with the real crypto and auth middleware.
 */
process.env.APP_URL = 'https://app.ethernal.test';
process.env.APP_DOMAIN = 'ethernal.test:443';
process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
process.env.ENCRYPTION_JWT_SECRET = 'test-jwt-secret';

require('../mocks/models');
require('../mocks/lib/analytics');
require('../mocks/lib/firebase');
require('../mocks/lib/firebase-admin');
require('../mocks/lib/queue');
require('../mocks/lib/flags');
require('../mocks/middlewares/passportLocalStrategy');
const db = require('../../lib/firebase');
const { encode, decode, encrypt } = require('../../lib/crypto');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const START = '/api/users/signinHandoff';
const EXCHANGE = '/api/users/signinHandoff/exchange';
const APP_HOST = 'app.ethernal.test';

const user = { id: 1, firebaseUserId: 'uid-1', apiKey: encrypt('api-key') };
const sessionToken = () => encode({ firebaseUserId: 'uid-1', apiKey: 'api-key' });
const now = () => Math.floor(Date.now() / 1000);
const handoff = (overrides = {}) => encode({ firebaseUserId: 'uid-1', purpose: 'signin-handoff', exp: now() + 60, ...overrides });

/**
 * Sends an exchange request as the browser would from the app.
 * @param {string} [value] - Value of the hand-off cookie
 * @param {string} [host] - Host header
 * @returns {Object} Pending supertest request
 */
const exchange = (value, host = APP_HOST) => {
    const pending = request.post(EXCHANGE).set('Host', host);
    return value ? pending.set('Cookie', `other=1; signin_handoff=${value}`) : pending;
};

beforeEach(() => {
    jest.clearAllMocks();
    db.getUser.mockImplementation(async id => id === 'uid-1' ? { ...user } : null);
});

describe(`POST ${START}`, () => {
    it('Should set a short-lived cookie for the signed-in user', async () => {
        const res = await request.post(START).set('Authorization', `Bearer ${sessionToken()}`).expect(204);

        const [header] = res.headers['set-cookie'];
        const attributes = header.split('; ');
        const value = decodeURIComponent(attributes[0].replace('signin_handoff=', ''));
        const payload = decode(value);
        expect(payload).toEqual({ firebaseUserId: 'uid-1', purpose: 'signin-handoff', exp: expect.any(Number), iat: expect.any(Number) });
        expect(payload.exp - payload.iat).toBeGreaterThanOrEqual(59);
        expect(payload.exp - payload.iat).toBeLessThanOrEqual(60);
        expect(attributes).toEqual(expect.arrayContaining([
            'Max-Age=60', 'Domain=ethernal.test', 'Path=/api/users/signinHandoff', 'HttpOnly', 'Secure', 'SameSite=Strict'
        ]));
    });

    it('Should not mark the cookie Secure when the app is served over http', async () => {
        process.env.APP_URL = 'http://app.ethernal.test';

        const res = await request.post(START).set('Authorization', `Bearer ${sessionToken()}`).expect(204);
        process.env.APP_URL = 'https://app.ethernal.test';

        expect(res.headers['set-cookie'][0]).not.toContain('Secure');
    });

    it('Should use the signed-in user, not an id sent in the request', async () => {
        const res = await request.post(`${START}?firebaseUserId=uid-2`)
            .set('Authorization', `Bearer ${sessionToken()}`)
            .send({ firebaseUserId: 'uid-2', data: { uid: 'uid-2' } })
            .expect(204);

        const value = decodeURIComponent(res.headers['set-cookie'][0].split('; ')[0].replace('signin_handoff=', ''));
        expect(decode(value).firebaseUserId).toEqual('uid-1');
    });

    it('Should refuse a request without an Authorization header', async () => {
        const { getAuth } = require('firebase-admin/auth');
        getAuth.mockReturnValueOnce({ verifyIdToken: jest.fn().mockResolvedValue({ user_id: 'uid-1' }) });

        const res = await request.post(START).send({ firebaseAuthToken: 'a-token' }).expect(401);

        expect(res.headers['set-cookie']).toBeUndefined();
    });
});

describe(`POST ${EXCHANGE}`, () => {
    it('Should return a session for a valid hand-off and clear the cookie', async () => {
        const res = await exchange(handoff()).expect(200);

        expect(res.body.firebaseUserId).toEqual('uid-1');
        expect(decode(res.body.token)).toEqual({ firebaseUserId: 'uid-1', apiKey: 'api-key', iat: expect.any(Number) });
        expect(res.headers['cache-control']).toEqual('no-store');
        expect(res.headers['set-cookie'][0]).toMatch(/^signin_handoff=; Domain=ethernal\.test; Path=\/api\/users\/signinHandoff; Expires=Thu, 01 Jan 1970/);
    });

    it.each([
        ['there is no cookie', () => undefined],
        ['it has expired', () => handoff({ exp: now() - 1 })],
        ['it has another purpose', () => handoff({ purpose: 'something-else' })],
        ['it names no user', () => handoff({ firebaseUserId: undefined })],
        ['the user does not exist', () => handoff({ firebaseUserId: 'unknown' })],
        ['it is not signed by us', () => 'not-a-token'],
        ['it is a session token', sessionToken],
        ['it is a password reset token', () => encode({ email: 'a@b.c', expiresAt: Date.now() + 60000 })],
        ['it is a demo token', () => encode({ explorerId: 1 })]
    ])('Should refuse with 401 when %s', async (_, value) => {
        const res = await exchange(value()).expect(401);

        expect(res.body.token).toBeUndefined();
        expect(res.headers['cache-control']).toEqual('no-store');
        expect(res.headers['set-cookie'][0]).toContain('signin_handoff=;');
    });

    it('Should refuse with 403 on another host and leave the cookie alone', async () => {
        const res = await exchange(handoff(), 'demo.ethernal.test').expect(403);

        expect(res.headers['set-cookie']).toBeUndefined();
        expect(db.getUser).not.toHaveBeenCalled();
    });
});

describe('A hand-off value', () => {
    it('Should not be accepted as a session', async () => {
        await request.get('/api/users/me').set('Authorization', `Bearer ${handoff()}`).expect(401);
    });
});
