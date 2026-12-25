/**
 * @fileoverview lib/ssrfPreload.js, loaded into every Node process of the PM2 machine, stops reading an RPC reply past a
 * size limit.
 *
 * Each case runs in a child Node process started like production starts them. The fixture makes `rpc.test` stand for a
 * public RPC served by this process.
 */

const http = require('http');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');

jest.setTimeout(60000);

const root = path.join(__dirname, '../..');
const preload = path.join(root, 'lib/ssrfPreload.js');
const stubs = path.join(root, 'tests/fixtures/stubNetwork.js');

const MB = 1024 * 1024;
const chunk = Buffer.alloc(MB, 'a');

let server, port, sent, dropped;

// Writes `size` bytes (forever when Infinity) as fast as the client reads them
const stream = (res, out, size) => {
    let remaining = size;
    const write = () => {
        while (remaining > 0 && !res.destroyed) {
            const piece = chunk.subarray(0, Math.min(remaining, chunk.length));
            remaining -= piece.length;
            sent += piece.length;
            if (!out.write(piece))
                return out.once('drain', write);
        }
        if (!res.destroyed)
            out.end();
    };
    write();
};

beforeAll((done) => {
    server = http.createServer((req, res) => {
        res.on('close', () => { if (!res.writableFinished) dropped = true; });
        if (req.url == '/long')
            stream(res, res, Infinity);
        else if (req.url == '/long-gzip') {
            res.setHeader('content-encoding', 'gzip');
            const gzip = zlib.createGzip();
            gzip.pipe(res);
            stream(res, gzip, Infinity);
        }
        else if (req.url == '/large')
            stream(res, res, 20 * MB);
        else
            res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x1' }));
    });
    server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        done();
    });
});
afterAll((done) => { server.closeAllConnections(); server.close(done); });
beforeEach(() => { sent = 0; dropped = false; });

const run = (script) => new Promise((resolve, reject) => {
    const env = {
        ...process.env,
        NODE_ENV: 'test',
        FLY_APP_NAME: 'ethernal-pm2',
        ETHERNAL_HOST: 'http://backend.test:8888',
        // Exempts 127.0.0.1 from the address guard, so the stand-in for the public RPC can be dialed
        ETHERNAL_REDIS_URL: 'redis://127.0.0.1:6379',
        TEST_FETCH_ALIAS: 'rpc.test=127.0.0.1'
    };
    delete env.SELF_HOSTED;

    // A small heap keeps the child's memory use bounded
    const child = spawn(process.execPath, ['--max-old-space-size=256', '--require', stubs, '--require', preload, '-e', script], { cwd: root, env });
    let stdout = '', stderr = '';
    child.stdout.on('data', data => stdout += data);
    child.stderr.on('data', data => stderr += data);
    child.on('error', reject);
    child.on('close', (code) => {
        try {
            resolve(JSON.parse(stdout.trim().split('\n').pop()));
        } catch (_) {
            reject(new Error(`Child exited with ${code}, no JSON result.\nstderr: ${stderr.slice(-2000)}`));
        }
    });
});

// Reads the reply, giving up after 10s
const read = (pathname) => `
const chain = (error) => { const messages = []; while (error) { messages.push(error.code || error.message); error = error.cause; } return messages; };
fetch('http://rpc.test:${port}${pathname}', { signal: AbortSignal.timeout(10000) })
    .then(async response => { const text = await response.text(); console.log(JSON.stringify({ status: response.status, length: text.length })); })
    .catch(error => console.log(JSON.stringify({ errors: chain(error) })));`;

describe('reply size limit', () => {
    it.each([
        ['that is long', '/long'],
        ['that is long once decompressed', '/long-gzip']
    ])('Should stop reading a reply %s, and drop the connection', async (_, pathname) => {
        const result = await run(`${read(pathname)}`);

        expect(result.errors).toContain('RPC_REPLY_TOO_LARGE');
        await new Promise(resolve => setTimeout(resolve, 200));
        expect(dropped).toBe(true);
    });

    it('Should deliver a large legitimate reply whole', async () => {
        const result = await run(read('/large'));

        expect(result).toEqual({ status: 200, length: 20 * MB });
    });

    it('Should stop the sync client (viem) with an error', async () => {
        const result = await run(`
            const { getClient } = require('./lib/client');
            const client = getClient({ networkId: 1, name: 'test', rpcServer: 'http://rpc.test:${port}/long' });
            client.getBlockNumber()
                .then(() => console.log(JSON.stringify({ ok: true })))
                .catch(error => { console.log(JSON.stringify({ ok: false, message: error.message })); process.exit(0); });`);

        expect(result.ok).toBe(false);
        expect(result.message).toContain('RPC reply is larger than 32 MB');
    });
});
