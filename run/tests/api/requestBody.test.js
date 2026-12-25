/**
 * @fileoverview Request body size and encoding limits of the API.
 */

require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/lock');
require('../mocks/lib/firebase');
require('../mocks/lib/crypto');
require('../mocks/lib/processContractVerification');
require('../mocks/lib/utils');
require('../mocks/middlewares/workspaceAuth');
require('../mocks/middlewares/auth');

const { gzipSync } = require('zlib');
const supertest = require('supertest');
const db = require('../../lib/firebase');
const logger = require('../../lib/logger');
const app = require('../../app');

const request = supertest(app);

const MB = 1024 * 1024;
const TOO_LARGE = 'Request too large (5 MB maximum).';
const COMPRESSED = 'Compressed requests are not supported.';
const FORM = 'application/x-www-form-urlencoded';
const VERIFY_ROUTE = '/api/contracts/0x123/verify';
const UNKNOWN_ROUTE = '/api/doesNotExist';

const sendJson = (url, body) => request.post(url).set('Content-Type', 'application/json').send(body);
const sendForm = (url, body) => request.post(url).set('Content-Type', FORM).send(body);
const sendGzip = (url, type, body) => request.post(url)
    .set('Content-Type', type)
    .set('Content-Encoding', 'gzip')
    .serialize(data => data)
    .send(gzipSync(body));

const jsonOfSize = size => `{"a":"${'a'.repeat(size - 8)}"}`;
const formOfSize = size => `a=${'a'.repeat(size - 2)}`;

let warn;
beforeEach(() => {
    jest.clearAllMocks();
    warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    jest.spyOn(logger, 'error').mockImplementation(() => {});
});

describe('Request body size', () => {
    it.each([VERIFY_ROUTE, UNKNOWN_ROUTE])('Should refuse a JSON body over 5 MB on %s', async (url) => {
        const res = await sendJson(url, jsonOfSize(5 * MB + 1));

        expect(res.status).toEqual(413);
        expect(res.type).toEqual('text/plain');
        expect(res.text).toEqual(TOO_LARGE);
    });

    it.each(['/api?module=contract&action=verifysourcecode', UNKNOWN_ROUTE])('Should refuse a form body over 5 MB on %s', async (url) => {
        const res = await sendForm(url, formOfSize(5 * MB + 1));

        expect(res.status).toEqual(413);
        expect(res.text).toEqual(TOO_LARGE);
    });

    it('Should let a 4 MB verification form reach its route', async () => {
        const res = await sendForm('/api', new URLSearchParams({
            module: 'contract',
            action: 'verifysourcecode',
            apikey: 'key',
            contractaddress: '0x123',
            compilerversion: 'v0.8.20',
            contractname: 'Token',
            sourceCode: 'a'.repeat(4 * MB)
        }).toString());

        expect(res.status).toEqual(200);
        expect(res.body.result).toEqual('Contract verification failed: Could not find explorer. If you are using the apiKey param, make sure it is correct.');
    });

    it('Should let a 4 MB verification JSON reach its route', async () => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(null);

        const res = await sendJson(VERIFY_ROUTE, {
            explorerSlug: 'explorer',
            compilerVersion: 'v0.8.20',
            contractName: 'Token',
            code: { sources: 'a'.repeat(4 * MB) }
        });

        expect(res.status).toEqual(400);
        expect(db.getPublicExplorerParamsBySlug).toHaveBeenCalledWith('explorer');
    });

    it('Should still answer 400 to malformed JSON', async () => {
        const res = await sendJson(UNKNOWN_ROUTE, '{"a":');

        expect(res.status).toEqual(400);
    });
});

describe('Compressed request body', () => {
    it.each([
        ['JSON', 'application/json', '{"a":1}'],
        ['form', FORM, 'a=1']
    ])('Should be refused for %s', async (_, type, body) => {
        const res = await sendGzip(UNKNOWN_ROUTE, type, body);

        expect(res.status).toEqual(415);
        expect(res.type).toEqual('text/plain');
        expect(res.text).toEqual(COMPRESSED);
    });

    it('Should be refused without being unpacked, whatever its unpacked size', async () => {
        const res = await sendGzip(UNKNOWN_ROUTE, 'application/json', jsonOfSize(20 * MB));

        expect(res.status).toEqual(415);
        expect(res.text).toEqual(COMPRESSED);
    });
});

describe('Refused request log', () => {
    it('Should record the request without its body or query string', async () => {
        await sendGzip(`${UNKNOWN_ROUTE}?apikey=key`, 'application/json', '{"a":1}');

        expect(warn).toHaveBeenCalledWith(COMPRESSED, {
            method: 'POST',
            path: UNKNOWN_ROUTE,
            contentLength: String(gzipSync('{"a":1}').length),
            contentEncoding: 'gzip'
        });
    });
});
