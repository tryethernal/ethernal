/**
 * @fileoverview Tests for GET and POST /api/demo/unsubscribe: the unsubscribe link in the drip emails
 * and the one-click List-Unsubscribe POST (RFC 8058) both skip every pending drip email for the
 * address in the token, and an invalid token unsubscribes nobody.
 * @module tests/api/demoUnsubscribe
 */

require('../mocks/lib/logger');
require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/flags');
require('../mocks/lib/env');
require('../mocks/lib/firebase');

const crypto = require('crypto');
const supertest = require('supertest');
const db = require('../../lib/firebase');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/demo/unsubscribe';

// Token format documented in .claude/references/MARKETING.md: base64url(IV) + '.' + base64url(AES-256-CBC(email)),
// key = scrypt(DRIP_UNSUBSCRIBE_SECRET, 'ethernal-drip', 32).
/**
 * Builds a valid unsubscribe token for an email, the way sendDripEmail does.
 * @param {string} email - Address to put in the token
 * @returns {string} Token: base64url(IV) + '.' + base64url(ciphertext)
 */
const tokenFor = (email) => {
    const key = crypto.scryptSync('test-drip-secret-32-bytes-long!!', 'ethernal-drip', 32);
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    return iv.toString('base64url') + '.' + cipher.update(email, 'utf8', 'base64url') + cipher.final('base64url');
};

beforeEach(() => jest.clearAllMocks());

describe(`GET ${BASE_URL}`, () => {
    it('Should unsubscribe the email in the token', async () => {
        await request.get(`${BASE_URL}?token=${tokenFor('dev@example.com')}`).expect(200);

        expect(db.skipDripEmailsForEmail).toHaveBeenCalledWith('dev@example.com');
    });
});

describe(`POST ${BASE_URL} (one-click unsubscribe, RFC 8058)`, () => {
    it('Should unsubscribe the email in the token when the mail client posts List-Unsubscribe=One-Click', async () => {
        await request.post(`${BASE_URL}?token=${tokenFor('dev@example.com')}`)
            .type('form')
            .send({ 'List-Unsubscribe': 'One-Click' })
            .expect(200);

        expect(db.skipDripEmailsForEmail).toHaveBeenCalledWith('dev@example.com');
    });

    it('Should reject an invalid token without unsubscribing anyone', async () => {
        await request.post(`${BASE_URL}?token=not-a-token`).expect(400);

        expect(db.skipDripEmailsForEmail).not.toHaveBeenCalled();
    });
});
