/**
 * @fileoverview The connection opened to validate a websocket RPC is closed once validation ends.
 * Runs against a real websocket server on localhost.
 */
process.env.SELF_HOSTED = 'true';

jest.mock('@sentry/node');
require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/flags');
require('../mocks/lib/crypto');
require('../mocks/lib/env');
require('../mocks/lib/firebase');

const { WebSocketServer } = require('ws');
const supertest = require('supertest');
const app = require('../../app');
const { ProviderConnector, getProvider } = require('../../lib/rpc');

const request = supertest(app);
const FAILURE = "Our servers can't query this RPC. Please use an RPC that is reachable from the internet.";

let server, url, connections, reply;

beforeEach(async () => {
    connections = [];
    server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    server.on('connection', (socket) => {
        connections.push({ socket, closed: new Promise((resolve) => socket.on('close', resolve)) });
        socket.on('message', (data) => {
            const { id, method } = JSON.parse(data);
            const answer = reply(method);
            if (answer)
                socket.send(JSON.stringify({ jsonrpc: '2.0', id, ...answer }));
        });
    });
    await new Promise((resolve) => server.on('listening', resolve));
    url = `ws://127.0.0.1:${server.address().port}`;
});

afterEach((done) => {
    server.clients.forEach((socket) => socket.terminate());
    server.close(done);
});

const validate = () => request.post('/api/rpc/validate').send({ rpcServer: url });

describe('POST /api/rpc/validate with a websocket RPC', () => {
    it('returns the network ID and closes the connection', async () => {
        reply = () => ({ result: '0x7a69' });

        const { body } = await validate().expect(200);

        expect(body).toEqual({ chainId: 31337, networkId: 31337 });
        expect(connections).toHaveLength(1);
        await connections[0].closed;
    });

    it('falls back to net_version', async () => {
        reply = (method) => method === 'net_version' ? { result: '1337' } : { error: { code: -32601, message: 'Method not found' } };

        const { body } = await validate().expect(200);

        expect(body.networkId).toEqual(1337);
        await connections[0].closed;
    });

    it('ignores a message sent before the answer', async () => {
        reply = () => ({ result: '0x7a69' });
        server.on('connection', (socket) => socket.send(JSON.stringify({ jsonrpc: '2.0', method: 'welcome', params: {} })));

        const { body } = await validate().expect(200);

        expect(body.networkId).toEqual(31337);
        await connections[0].closed;
    });

    it('closes the connection when the RPC answers with errors', async () => {
        reply = () => ({ error: { code: -32000, message: 'Nope' } });

        const { text } = await validate().expect(400);

        expect(text).toEqual(FAILURE);
        await connections[0].closed;
    });

    it('closes the connection when the RPC does not answer in time', async () => {
        reply = () => null;

        const { text } = await validate().expect(400);

        expect(text).toEqual(FAILURE);
        await connections[0].closed;
    }, 20000);

    it('leaves the cached connection to the same URL open', async () => {
        reply = (method) => ({ result: method === 'eth_blockNumber' ? '0x10' : '0x7a69' });
        const connector = new ProviderConnector(url);
        await connector.fetchNetworkId();

        await validate().expect(200);

        expect(connections).toHaveLength(2);
        await connections[1].closed;
        expect(getProvider(url)).toBe(connector.provider);
        await expect(connector.provider.send('eth_blockNumber', [])).resolves.toEqual('0x10');
        connector.provider.websocket.terminate();
    });
});
