/**
 * @fileoverview The API and the workers stop reading an RPC reply past a size limit. Real ethers and fetch against a
 * local server.
 */
require('../mocks/lib/queue');

jest.mock('node-fetch');

const http = require('http');
const zlib = require('zlib');
const nodeFetch = require('node-fetch');
const { ProviderConnector } = require('../../lib/rpc');
const { limitedFetch, webSocketOptions } = require('../../lib/rpcReplyLimit');
const { fetchBlobsFromBeacon } = require('../../lib/opBatches');
const logger = require('../../lib/logger');
const { Sequelize, DataTypes } = require('sequelize');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Workspace = require('../../models/workspace')(sequelize, DataTypes);

jest.setTimeout(30000);

const MB = 1024 * 1024;
const chunk = Buffer.alloc(MB, 'a');
// The "long" reply stops growing here and stays open
const SERVER_CEILING = 150 * MB;
// Far more than any error or log line should carry of a reply
const MAX_ERROR_TEXT = 512 * 1024;

const originalEnv = { SELF_HOSTED: process.env.SELF_HOSTED, NODE_ENV: process.env.NODE_ENV };
let server, url;

const stream = (res, out) => {
    let sent = 0;
    const write = () => {
        while (sent < SERVER_CEILING && !res.destroyed) {
            sent += chunk.length;
            if (!out.write(chunk))
                return out.once('drain', write);
        }
    };
    write();
};

const block = { number: '0x1', hash: '0xabc', transactions: [] };

beforeAll((done) => {
    server = http.createServer((req, res) => {
        let body = '';
        req.on('data', data => body += data);
        req.on('end', () => {
            if (req.url == '/long')
                return stream(res, res);
            if (req.url == '/batch-error')
                return res.end(JSON.stringify([{ jsonrpc: '2.0', id: 0, error: { code: -32000, message: 'e'.repeat(2 * MB) } }]));

            if (req.url == '/long-gzip') {
                res.setHeader('content-encoding', 'gzip');
                return res.end(zlib.gzipSync(Buffer.alloc(150 * MB, ' ')));
            }
            const { id, method } = JSON.parse(body);
            // Replies that end under the size limit, but are of no use
            if (method != 'eth_chainId' && req.url == '/not-json')
                return res.end('x\n'.repeat(MB));
            if (method != 'eth_chainId' && req.url == '/long-error')
                return res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'e'.repeat(2 * MB), data: 'd'.repeat(2 * MB) } }));
            if (method != 'eth_chainId' && req.url == '/bad-status') {
                res.statusCode = 500;
                res.setHeader('content-type', 'text/plain');
                return res.end('x\n'.repeat(MB));
            }
            if (method != 'eth_chainId' && req.url == '/oversized')
                return res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { ...block, extraData: 'a'.repeat(11 * MB) } }));
            const reply = JSON.stringify({ jsonrpc: '2.0', id, result: method == 'eth_chainId' ? '0x1' : block });
            if (req.url == '/gzip') {
                res.setHeader('content-encoding', 'gzip');
                return res.end(zlib.gzipSync(reply));
            }
            res.end(reply);
        });
    });
    server.listen(0, '127.0.0.1', () => {
        url = `http://127.0.0.1:${server.address().port}`;
        done();
    });
});
afterAll((done) => {
    process.env.NODE_ENV = originalEnv.NODE_ENV;
    if (originalEnv.SELF_HOSTED !== undefined) process.env.SELF_HOSTED = originalEnv.SELF_HOSTED;
    server.closeAllConnections();
    server.close(done);
});
beforeEach(() => {
    delete process.env.SELF_HOSTED;
    // Lets the local server through the address guard, which is not what is tested here
    process.env.NODE_ENV = 'development';
});

describe('RPC reply size limit', () => {
    afterEach(() => jest.restoreAllMocks());

    it.each(['/long', '/long-gzip'])('Should fail a block fetch on %s', async (path) => {
        const connector = new ProviderConnector(url + path);

        await expect(connector.fetchRawBlockWithTransactions(1)).rejects.toMatchObject({
            serverError: { code: 'RPC_REPLY_TOO_LARGE' }
        });
    });

    it.each(['/', '/gzip'])('Should still read an ordinary reply on %s', async (path) => {
        const connector = new ProviderConnector(url + path);

        await expect(connector.fetchRawBlockWithTransactions(1)).resolves.toEqual({ number: 1, hash: '0xabc', transactions: [] });
    });

    it('Should fail a block fetch on a complete reply past the limit', async () => {
        const connector = new ProviderConnector(url + '/oversized');

        await expect(connector.fetchRawBlockWithTransactions(1)).rejects.toMatchObject({
            serverError: { code: 'RPC_REPLY_TOO_LARGE' }
        });
    });

    // ethers copies the reply into the message of its errors, which gets logged and stored with failed jobs
    it.each(['/not-json', '/long-error', '/bad-status'])('Should keep the reply out of the error text on %s', async (path) => {
        const connector = new ProviderConnector(url + path);
        const warn = jest.spyOn(logger, 'warn');
        const errors = [];

        // Some of these are turned into a "no block" result and a log line
        await connector.fetchRawBlockWithTransactions(1).catch(error => errors.push(error));

        const texts = [
            ...errors.flatMap(error => [error.message, error.stack, error.error && error.error.message]),
            ...warn.mock.calls.map(call => JSON.stringify(call))
        ].filter(Boolean);
        expect(texts.length).toBeGreaterThan(0);
        for (const text of texts)
            expect(text.length).toBeLessThan(MAX_ERROR_TEXT);
    });

    it('Should cut structured data of a node error', () => {
        const { Logger } = require('@ethersproject/logger');
        const data = Array.from({ length: 100000 }, () => ({ a: 1 }));

        const error = new Logger('test').makeError('failed', 'SERVER_ERROR', { error: Object.assign(new Error('node'), { data }) });

        expect(JSON.stringify(error.error.data).length).toBeLessThan(MAX_ERROR_TEXT);
        expect(error.error.message).toBe('node');
    });

    it('Should keep the node error of a batch receipt request short in the log', async () => {
        const connector = new ProviderConnector(url + '/batch-error');
        const warn = jest.spyOn(logger, 'warn');

        await expect(connector.fetchTransactionReceiptsBatch(['0x1'])).resolves.toEqual([null]);

        expect(warn).toHaveBeenCalled();
        expect(JSON.stringify(warn.mock.calls).length).toBeLessThan(MAX_ERROR_TEXT);
    });

    describe('over a websocket', () => {
        let wsServer, wsUrl;
        const { WebSocketServer } = require('ws');

        beforeAll((done) => {
            wsServer = new WebSocketServer({ port: 0, host: '127.0.0.1' }, () => {
                wsUrl = `ws://127.0.0.1:${wsServer.address().port}`;
                done();
            });
            wsServer.on('connection', (socket, request) => {
                socket.on('error', () => {});
                socket.on('message', data => {
                    const { id, method } = JSON.parse(data);
                    if (method == 'eth_chainId')
                        return socket.send(JSON.stringify({ jsonrpc: '2.0', id, result: '0x1' }));
                    if (request.url == '/ordinary')
                        return socket.send(JSON.stringify({ jsonrpc: '2.0', id, result: block }));
                    if (request.url == '/no-method')
                        return socket.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } }));
                    if (request.url == '/oversized')
                        return socket.send(JSON.stringify({ jsonrpc: '2.0', id, result: 'a'.repeat(11 * MB) }));
                    // A long text, or a structure made of many small values
                    const error = request.url == '/long-data' ?
                        { code: -32000, message: 'reverted', data: Array.from({ length: 100000 }, () => ({ a: 1 })) } :
                        { code: -32000, message: 'e'.repeat(2 * MB) };
                    socket.send(JSON.stringify({ jsonrpc: '2.0', id, error }));
                });
            });
        });
        afterAll((done) => {
            wsServer.clients.forEach(client => client.terminate());
            wsServer.close(done);
        });

        it('Should fail the call on a message past the limit', async () => {
            const connector = new ProviderConnector(wsUrl + '/oversized');

            await expect(connector.fetchRawBlockWithTransactions(1)).rejects.toMatchObject({ code: 'TRANSIENT_RPC_ERROR' });
        });

        it('Should keep a long node error short', async () => {
            const connector = new ProviderConnector(wsUrl + '/long-error');

            const error = await connector.fetchRawBlockWithTransactions(1).catch(error => error);

            expect(error.code).toBe(-32000);
            expect(error.message.length).toBeLessThan(MAX_ERROR_TEXT);
            expect(error.stack.length).toBeLessThan(MAX_ERROR_TEXT);
            // ethers keeps the whole reply on the error, in a read-only property
            expect(JSON.stringify(error).length).toBeLessThan(MAX_ERROR_TEXT);
        });

        it('Should cut a node error carrying a large structure', async () => {
            const connector = new ProviderConnector(wsUrl + '/long-data');

            const error = await connector.fetchRawBlockWithTransactions(1).catch(error => error);

            expect(error).toMatchObject({ code: -32000, message: 'reverted' });
            expect(JSON.stringify(error).length).toBeLessThan(MAX_ERROR_TEXT);
        });

        // The block and batch jobs read through viem
        describe('by the jobs\' viem client', () => {
            const viemClient = (path) => Workspace.build({ id: 1, name: 'ws', networkId: 1, rpcServer: wsUrl + path })
                .getViemPublicClient();

            it('Should fail the call on a message past the limit', async () => {
                await expect(viemClient('/oversized').request({ method: 'eth_blockNumber' })).rejects.toThrow('WebSocket connection closed');
            });

            it('Should still read an ordinary reply', async () => {
                await expect(viemClient('/ordinary').request({ method: 'eth_getBlockByNumber', params: ['0x1', false] })).resolves.toEqual(block);
            });

            // processBlock turns gas analytics off on this code
            it('Should keep the code of a node error', async () => {
                await expect(viemClient('/no-method').getFeeHistory({ blockCount: 1, rewardPercentiles: [50] })).rejects.toMatchObject({
                    cause: { code: -32601 }
                });
            });
        });
    });

    describe('on a self-hosted install, which talks to its own node', () => {
        beforeEach(() => { process.env.SELF_HOSTED = 'true'; });

        it('Should leave ethers requests to ethers\' own transport', async () => {
            const ownTransport = jest.fn().mockResolvedValue('reply');
            let geturl;
            jest.isolateModules(() => {
                jest.doMock('@ethersproject/web/lib/geturl', () => ({ getUrl: ownTransport }));
                require('../../lib/rpcReplyLimit');
                geturl = require('@ethersproject/web/lib/geturl');
            });
            jest.dontMock('@ethersproject/web/lib/geturl');

            await expect(geturl.getUrl(url, { method: 'POST' })).resolves.toEqual('reply');
            expect(ownTransport).toHaveBeenCalledWith(url, { method: 'POST' });
        });

        it('Should leave websockets and ethers errors as they are', () => {
            const { Logger } = require('@ethersproject/logger');
            const body = 'a'.repeat(MB);

            expect(webSocketOptions()).toEqual({});
            expect(new Logger('test').makeError('failed', 'SERVER_ERROR', { body }).body).toBe(body);
        });

        it('Should hand fetch replies back untouched', async () => {
            const reply = new Response('reply');
            jest.spyOn(global, 'fetch').mockResolvedValue(reply);

            await expect(limitedFetch(url, { method: 'POST' })).resolves.toBe(reply);
        });
    });

    it('Should fail a batch receipt request on an long reply', async () => {
        const connector = new ProviderConnector(url + '/long');
        const fallback = jest.spyOn(connector, 'fetchTransactionReceipt').mockRejectedValue(new Error('not tested here'));

        // The batch gives up and takes its sequential fallback
        await expect(connector.fetchTransactionReceiptsBatch(['0x1'])).resolves.toEqual([null]);
        expect(fallback).toHaveBeenCalledWith('0x1');
    });

    it('Should limit what is read from a beacon node', async () => {
        nodeFetch.mockResolvedValue({ ok: true, json: async () => ({ data: [] }) });

        await fetchBlobsFromBeacon('https://beacon.example.com', '1', []);

        expect(nodeFetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ size: 10 * MB }));
    });
});
