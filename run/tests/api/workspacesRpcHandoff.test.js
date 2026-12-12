/**
 * @fileoverview GET /api/workspaces/:id is where the PM2 machine (sync process, log listeners) reads the RPC URL
 * it then connects to. The URL must be checked there, so no PM2 process is ever handed a private or internal address.
 */

const dns = require('dns');

// What the machine's resolver would answer, set per test. Installed BEFORE the guard so the guard wraps it.
const realLookup = dns.lookup;
let dnsAnswers = {};
dns.lookup = (hostname, options, callback) => {
    if (typeof options === 'function') {
        callback = options;
        options = {};
    }
    const answer = dnsAnswers[hostname];
    if (!answer)
        return realLookup.call(dns, hostname, options, callback);
    const addresses = answer.map(address => ({ address, family: address.includes(':') ? 6 : 4 }));
    if (options.all)
        return process.nextTick(callback, null, addresses);
    process.nextTick(callback, null, addresses[0].address, addresses[0].family);
};
afterAll(() => { dns.lookup = realLookup; });

require('../mocks/lib/rpc');
require('../mocks/models');
require('../mocks/lib/firebase');
require('../mocks/lib/crypto');
require('../mocks/middlewares/auth');
require('../mocks/middlewares/workspaceAuth');
require('../mocks/middlewares/secret');
require('../mocks/lib/queue');
const db = require('../../lib/firebase');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const originalEnv = { SELF_HOSTED: process.env.SELF_HOSTED, NODE_ENV: process.env.NODE_ENV };
beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.SELF_HOSTED;
    process.env.NODE_ENV = 'test';
    dnsAnswers = {};
});
afterAll(() => {
    if (originalEnv.SELF_HOSTED === undefined) delete process.env.SELF_HOSTED; else process.env.SELF_HOSTED = originalEnv.SELF_HOSTED;
    process.env.NODE_ENV = originalEnv.NODE_ENV;
});

const withRpc = (rpcServer) => jest.spyOn(db, 'getWorkspaceById').mockResolvedValueOnce({ id: 1, name: 'ws', rpcServer });

describe('GET /api/workspaces/:id (read by the PM2 machine)', () => {
    it.each([
        'http://10.0.0.1:8545',
        'http://localhost:8545',
        'ws://[fdaa:0:1234:a7b:1::3]:8546',
        'http://ethernal.internal:8080',
        'http://169.254.169.254/latest/meta-data/'
    ])('Should refuse a stored private URL: %s', async (rpcServer) => {
        withRpc(rpcServer);

        const { status, text, body } = await request.get('/api/workspaces/1');

        expect(status).toBe(400);
        expect(text).toMatch(/publicly reachable address/);
        expect(body.rpcServer).toBeUndefined();
    });

    it('Should refuse a public-looking name that resolves to a private address', async () => {
        dnsAnswers['rpc.example.test'] = ['10.0.0.8'];
        withRpc('https://rpc.example.test/key');

        const { status, text } = await request.get('/api/workspaces/1');

        expect(status).toBe(400);
        expect(text).toMatch(/publicly reachable address/);
    });

    it('Should hand a public RPC URL over', async () => {
        dnsAnswers['rpc.example.test'] = ['93.184.216.34'];
        withRpc('https://rpc.example.test/key');

        const { status, body } = await request.get('/api/workspaces/1');

        expect(status).toBe(200);
        expect(body.rpcServer).toBe('https://rpc.example.test/key');
    });

    it('Should hand a public wss URL over', async () => {
        dnsAnswers['ws.example.test'] = ['93.184.216.34'];
        withRpc('wss://ws.example.test/');

        const { status } = await request.get('/api/workspaces/1');

        expect(status).toBe(200);
    });

    it('Should not block a public name that does not resolve right now (the connection itself will fail)', async () => {
        withRpc('https://does-not-exist.example.invalid/');

        const { status } = await request.get('/api/workspaces/1');

        expect(status).toBe(200);
    });

    it('Should hand a workspace without an RPC URL over untouched', async () => {
        withRpc(null);

        const { status } = await request.get('/api/workspaces/1');

        expect(status).toBe(200);
    });

    it('Should hand a private URL over on self-hosted installs', async () => {
        process.env.SELF_HOSTED = 'true';
        withRpc('http://10.0.0.1:8545');

        const { status, body } = await request.get('/api/workspaces/1');

        expect(status).toBe(200);
        expect(body.rpcServer).toBe('http://10.0.0.1:8545');
    });
});
