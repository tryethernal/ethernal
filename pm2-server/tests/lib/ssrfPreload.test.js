/**
 * @fileoverview The PM2 machine connects to RPC URLs stored by customers (sync process, log listeners). lib/ssrfPreload.js,
 * loaded into every Node process there, must refuse private, loopback, link-local and internal destinations.
 *
 * Each case runs in a child Node process started like production starts them (`node --require lib/ssrfPreload.js`).
 * The servers the children try to reach live in this process on 127.0.0.1 and count the requests that arrive:
 * a refusal means the count stays at 0.
 */

const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

jest.setTimeout(60000);

const root = path.join(__dirname, '../..');
const preload = path.join(root, 'lib/ssrfPreload.js');
const stubs = path.join(root, 'tests/fixtures/stubNetwork.js');

let server, port, hits;

beforeAll((done) => {
    server = http.createServer((req, res) => {
        hits++;
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ jsonrpc: '2.0', id: body ? JSON.parse(body).id : 1, result: '0x1' }));
        });
    });
    server.on('upgrade', (req, socket) => {
        hits++;
        socket.destroy();
    });
    server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        done();
    });
});
afterAll((done) => { server.close(done); });
beforeEach(() => { hits = 0; });

/**
 * Runs a script in a child Node process with the preload loaded after the network stubs.
 * The script prints its result as JSON on its last stdout line.
 */
const run = (script, env = {}) => new Promise((resolve, reject) => {
    const childEnv = { ...process.env, SELF_HOSTED: undefined, NODE_ENV: 'test', FLY_APP_NAME: 'ethernal-pm2', ETHERNAL_HOST: 'http://backend.test:8888', ETHERNAL_REDIS_URL: 'redis://cache.test:6379', ...env };
    for (const key of Object.keys(childEnv))
        if (childEnv[key] === undefined) delete childEnv[key];

    const child = spawn(process.execPath, ['--require', stubs, '--require', preload, '-e', script], { cwd: root, env: childEnv });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => stdout += chunk);
    child.stderr.on('data', chunk => stderr += chunk);
    child.on('error', reject);
    child.on('close', (code) => {
        const last = stdout.trim().split('\n').pop();
        try {
            resolve(JSON.parse(last));
        } catch (_) {
            reject(new Error(`Child exited with ${code}, no JSON result.\nstdout: ${stdout}\nstderr: ${stderr}`));
        }
    });
});

// Helpers shared by the child scripts
const helpers = `
const blocked = (error) => { while (error) { if (error.code === 'RPC_URL_BLOCKED') return true; error = error.cause; } return false; };
const attempt = async (fn) => { try { return { ok: true, value: await fn() }; } catch (error) { return { ok: false, blocked: blocked(error), message: String(error && error.message) }; } };
`;

const privateName = { TEST_DNS: JSON.stringify({ 'rebind.test': ['127.0.0.1'], 'backend.test': ['127.0.0.1'], 'cache.test': ['127.0.0.1'] }) };

describe('fetch', () => {
    it.each([
        ['an IP literal on loopback', () => `http://127.0.0.1:${port}/`],
        ['an IPv6 loopback literal', () => `http://[::1]:${port}/`],
        ['an RFC 1918 literal', () => 'http://10.0.0.8:8545/'],
        ['the cloud metadata address', () => 'http://169.254.169.254/latest/meta-data/'],
        ['a Fly 6PN literal', () => 'http://[fdaa:0:1234:a7b:1::3]:8545/'],
        ['a name that resolves to loopback', () => `http://rebind.test:${port}/`],
        ['a .internal name', () => 'http://ethernal-db.internal:5432/'],
        ['a .flycast name', () => 'http://ethernal-db.flycast:5432/']
    ])('Should refuse %s', async (_, url) => {
        const result = await run(`${helpers}
            attempt(() => fetch(${JSON.stringify(url())}, { signal: AbortSignal.timeout(5000) })).then(r => console.log(JSON.stringify(r)));`,
            privateName);

        expect(result).toMatchObject({ ok: false, blocked: true });
        expect(hits).toBe(0);
    });

    it('Should let an allowlisted service host through, even though it resolves privately (the backend)', async () => {
        const result = await run(`${helpers}
            attempt(async () => (await fetch('http://backend.test:${port}/')).status).then(r => console.log(JSON.stringify(r)));`,
            privateName);

        expect(result).toEqual({ ok: true, value: 200 });
        expect(hits).toBe(1);
    });

    it('Should never follow a redirect to an RPC URL, and leave the allowlisted backend alone', async () => {
        const result = await run(`${helpers}
            Promise.all([fetch('https://rpc.example.com/key'), fetch('http://backend.test:8888/api/x')])
                .then(() => console.log(JSON.stringify(globalThis.__calls.fetch)));`,
            { TEST_STUB_FETCH: '1' });

        expect(result).toEqual([
            { url: 'https://rpc.example.com/key', redirect: 'error' },
            { url: 'http://backend.test:8888/api/x' }
        ]);
    });
});

describe('dns and sockets', () => {
    it('Should resolve a name that has a public address', async () => {
        const result = await run(`${helpers}
            const dns = require('dns');
            attempt(() => new Promise((resolve, reject) => dns.lookup('rpc.test', { all: true }, (e, a) => e ? reject(e) : resolve(a.map(x => x.address)))))
                .then(r => console.log(JSON.stringify(r)));`,
            { TEST_DNS: JSON.stringify({ 'rpc.test': ['93.184.216.34'] }) });

        expect(result).toEqual({ ok: true, value: ['93.184.216.34'] });
    });

    it('Should refuse a name as soon as one of its addresses is private', async () => {
        const result = await run(`${helpers}
            const dns = require('dns');
            attempt(() => new Promise((resolve, reject) => dns.lookup('mixed.test', (e, a) => e ? reject(e) : resolve(a))))
                .then(r => console.log(JSON.stringify(r)));`,
            { TEST_DNS: JSON.stringify({ 'mixed.test': ['93.184.216.34', '10.0.0.8'] }) });

        expect(result).toMatchObject({ ok: false, blocked: true });
    });

    it('Should open a socket to a public IP literal, and refuse a private one before dialing', async () => {
        const result = await run(`${helpers}
            const net = require('net');
            const refused = new Promise(resolve => net.connect(8545, '10.0.0.1').on('error', e => resolve(blocked(e))));
            net.connect({ host: '93.184.216.34', port: 443 });
            refused.then(blockedPrivate => console.log(JSON.stringify({ blockedPrivate, dialed: globalThis.__calls.connect.length })));`,
            { TEST_STUB_CONNECT: '1' });

        expect(result).toEqual({ blockedPrivate: true, dialed: 1 });
    });

    it('Should leave listening on an address alone (net looks the address up too)', async () => {
        const result = await run(`${helpers}
            attempt(() => new Promise((resolve, reject) => {
                const listener = require('net').createServer().listen(0, '127.0.0.1', () => { listener.close(); resolve(true); });
                listener.on('error', reject);
            })).then(r => console.log(JSON.stringify(r)));`);

        expect(result).toEqual({ ok: true, value: true });
    });

    it('Should leave unix sockets alone (the PM2 daemon is reached that way)', async () => {
        const result = await run(`${helpers}
            const net = require('net');
            net.connect('/tmp/does-not-matter.sock');
            console.log(JSON.stringify({ dialed: globalThis.__calls.connect.length }));`,
            { TEST_STUB_CONNECT: '1' });

        expect(result).toEqual({ dialed: 1 });
    });
});

describe('websocket', () => {
    it.each([
        ['a name that resolves to loopback', () => `ws://rebind.test:${port}/`],
        ['an IP literal on loopback', () => `ws://127.0.0.1:${port}/`]
    ])('Should refuse %s', async (_, url) => {
        const result = await run(`${helpers}
            const WebSocket = require('ws');
            attempt(() => new Promise((resolve, reject) => {
                const socket = new WebSocket(${JSON.stringify(url())});
                socket.on('open', resolve);
                socket.on('error', reject);
            })).then(r => console.log(JSON.stringify(r)));`,
            privateName);

        expect(result).toMatchObject({ ok: false, blocked: true });
        expect(hits).toBe(0);
    });
});

describe('viem client (lib/client.js, what the sync listeners use)', () => {
    const blockNumber = (rpcServer) => `${helpers}
        const { getClient } = require('./lib/client');
        const client = getClient({ networkId: 1, name: 'test', rpcServer: ${JSON.stringify(rpcServer)} });
        attempt(async () => String(await client.getBlockNumber())).then(r => console.log(JSON.stringify(r)));`;

    it.each([
        ['an http RPC that resolves to loopback', () => `http://rebind.test:${port}/key`],
        ['an http RPC on a loopback literal', () => `http://127.0.0.1:${port}/`]
    ])('Should refuse %s', async (_, url) => {
        const result = await run(blockNumber(url()), privateName);

        expect(result).toMatchObject({ ok: false, blocked: true });
        expect(hits).toBe(0);
    });

    it('Should refuse a ws RPC that resolves to loopback (viem reports a bare socket error, so the control below proves it is the guard)', async () => {
        const result = await run(blockNumber(`ws://rebind.test:${port}/`), privateName);

        expect(result.ok).toBe(false);
        expect(hits).toBe(0);
    });

    it('Should reach the same ws RPC where the guard is off (control)', async () => {
        const result = await run(blockNumber(`ws://rebind.test:${port}/`), { ...privateName, SELF_HOSTED: 'true' });

        expect(result.ok).toBe(false);
        expect(hits).toBeGreaterThan(0);
    });

    it('Should reach the same RPC where the guard is off (self-hosted installs)', async () => {
        const result = await run(blockNumber(`http://rebind.test:${port}/key`), { ...privateName, SELF_HOSTED: 'true' });

        expect(result).toEqual({ ok: true, value: '1' });
        expect(hits).toBeGreaterThan(0);
    });
});

describe('where the guard is off', () => {
    it.each([
        ['self-hosted installs', { SELF_HOSTED: 'true' }],
        ['installs outside the hosted platform (no FLY_APP_NAME)', { FLY_APP_NAME: '' }],
        ['development', { NODE_ENV: 'development' }]
    ])('Should do nothing on %s', async (_, env) => {
        const result = await run(`${helpers}
            attempt(async () => (await fetch('http://127.0.0.1:${port}/')).status).then(r => console.log(JSON.stringify(r)));`,
            env);

        expect(result).toEqual({ ok: true, value: 200 });
        expect(hits).toBe(1);
    });
});
