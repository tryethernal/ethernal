/**
 * @fileoverview A cached websocket provider that can't be used anymore is replaced on the next call.
 * These tests use real ethers against real local servers.
 */
// The servers listen on localhost, which only self-hosted installs accept. The guard stays on
process.env.SELF_HOSTED = 'true';

const net = require('net');
const { once } = require('events');
const { WebSocketServer } = require('ws');
const { getProvider, ProviderConnector, getBalanceChange } = require('../../lib/rpc');
const { BlockedRpcUrlError } = require('../../lib/ssrfGuard');

jest.setTimeout(10000);

/** Leaves setTimeout real, so that only the intervals (the heartbeat) are driven by the test */
const fakeIntervals = () => jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'Date', 'hrtime', 'performance'] });

const cleanups = [];

/**
 * @param {number} ms - Real time to let pass for network IO
 * @returns {Promise<void>}
 */
const letIoHappen = async (ms = 100) => {
    const end = process.hrtime.bigint() + BigInt(ms) * 1000000n;
    while (process.hrtime.bigint() < end)
        await new Promise(resolve => setImmediate(resolve));
};

/**
 * Starts a websocket JSON-RPC server.
 * @param {Object} [options]
 * @param {number} [options.port] - Port to listen on, random by default
 * @param {boolean} [options.autoPong] - Whether pings are answered
 * @param {Function} [options.reply] - (method, connectionNumber) => response body, or undefined to stay silent
 * @returns {Promise<Object>} url, port, server, count of connections, stop()
 */
const startRpc = async ({ port = 0, autoPong = true, reply } = {}) => {
    const server = new WebSocketServer({ port, host: '127.0.0.1', autoPong });
    await once(server, 'listening');
    const rpc = { server, port: server.address().port, connections: 0, requests: [] };
    rpc.url = `ws://127.0.0.1:${rpc.port}`;
    server.on('connection', socket => {
        const connection = ++rpc.connections;
        socket.on('error', () => {});
        socket.on('message', data => {
            const { id, method } = JSON.parse(data);
            rpc.requests.push(method);
            const body = reply ? reply(method, connection) : defaultReply(method);
            if (body !== undefined)
                socket.send(JSON.stringify({ jsonrpc: '2.0', id, ...body }));
        });
    });
    rpc.stop = () => new Promise(resolve => {
        server.clients.forEach(client => client.terminate());
        server.close(() => resolve());
    });
    cleanups.push(rpc.stop);
    return rpc;
};

const defaultReply = method => ({ result: method === 'eth_getBlockByNumber' ? { miner: 'someone' } : '0x1' });

/**
 * Starts a TCP server.
 * @param {Function} onSocket - Connection handler
 * @param {number} [port] - Port to listen on
 * @returns {Promise<Object>} url, port, count of connections, sockets, stop()
 */
const startTcp = async (onSocket, port = 0) => {
    const tcp = { connections: 0, sockets: new Set() };
    const server = net.createServer(socket => {
        tcp.connections++;
        tcp.sockets.add(socket);
        socket.on('error', () => {});
        socket.on('close', () => tcp.sockets.delete(socket));
        onSocket(socket);
    });
    await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
    tcp.port = server.address().port;
    tcp.url = `ws://127.0.0.1:${tcp.port}`;
    tcp.stop = () => new Promise(resolve => {
        tcp.sockets.forEach(socket => socket.destroy());
        server.close(() => resolve());
    });
    cleanups.push(tcp.stop);
    return tcp;
};

/** A proxy whose current connections can be frozen: nothing goes through anymore, and nothing is closed */
const startProxy = async (targetPort) => {
    const links = [];
    const proxy = await startTcp(client => {
        const upstream = net.connect(targetPort, '127.0.0.1');
        const link = { frozen: false };
        links.push(link);
        upstream.on('error', () => {});
        client.on('data', data => link.frozen || upstream.write(data));
        upstream.on('data', data => link.frozen || client.write(data));
        client.on('close', () => upstream.destroy());
    });
    proxy.freeze = () => links.forEach(link => link.frozen = true);
    return proxy;
};

/**
 * Runs event loop turns until the condition holds. Works with a faked clock.
 * @param {Function} condition - Returns true when done
 * @returns {Promise<void>}
 */
const turnsUntil = async (condition) => {
    for (let i = 0; i < 100000 && !condition(); i++)
        await new Promise(resolve => setImmediate(resolve));
};

const fetchBlock = url => new ProviderConnector(url).fetchRawBlockWithTransactions(1);

afterEach(async () => {
    jest.useRealTimers();
    process.env.SELF_HOSTED = 'true';
    for (const cleanup of cleanups.splice(0))
        await cleanup();
});

describe('Websocket provider', () => {
    it('opens a new connection for the call following a close by the server', async () => {
        const rpc = await startRpc();
        await fetchBlock(rpc.url);
        const first = getProvider(rpc.url);
        expect(getProvider(rpc.url, 30000)).toBe(first);

        const closed = once(first.websocket, 'close');
        rpc.server.clients.forEach(client => client.close());
        await closed;

        await expect(fetchBlock(rpc.url)).resolves.toEqual({ miner: 'someone' });
        expect(getProvider(rpc.url)).not.toBe(first);
        expect(getProvider(rpc.url, 30000)).toBe(getProvider(rpc.url));
        expect(rpc.connections).toBe(2);
    });

    it('keeps the newer provider when the replaced one emits its events late', async () => {
        const rpc = await startRpc();
        await fetchBlock(rpc.url);
        const first = getProvider(rpc.url);

        const closed = once(first.websocket, 'close');
        first.websocket.close(); // Closing, 'close' not emitted yet
        const second = getProvider(rpc.url, 30000);
        expect(second).not.toBe(first);
        await closed;
        first.websocket.emit('error', new Error('late'));

        expect(getProvider(rpc.url)).toBe(second);
        expect(getProvider(rpc.url, 30000)).toBe(second);
    });

    it('drops a connection that stopped answering without closing, and fails its pending calls', async () => {
        fakeIntervals();
        const rpc = await startRpc();
        const proxy = await startProxy(rpc.port);
        await fetchBlock(proxy.url);
        const first = getProvider(proxy.url);

        proxy.freeze();
        const pending = expect(first.send('eth_blockNumber', [])).rejects.toMatchObject({ code: 'TRANSIENT_RPC_ERROR' });
        jest.advanceTimersByTime(30000);
        await letIoHappen();
        jest.advanceTimersByTime(30000);
        await pending;

        await expect(fetchBlock(proxy.url)).resolves.toEqual({ miner: 'someone' });
        expect(proxy.connections).toBe(2);
    });

    it('keeps the connection of a slow RPC that answers pings', async () => {
        fakeIntervals();
        const rpc = await startRpc({ reply: method => method === 'eth_blockNumber' ? undefined : defaultReply(method) });
        await fetchBlock(rpc.url);
        const provider = getProvider(rpc.url);
        let id;
        rpc.server.clients.forEach(client => client.on('message', data => id = JSON.parse(data).id));
        const slow = provider.send('eth_blockNumber', []);

        for (let i = 0; i < 4; i++) {
            jest.advanceTimersByTime(30000);
            await letIoHappen();
        }
        rpc.server.clients.forEach(client => client.send(JSON.stringify({ jsonrpc: '2.0', id, result: '0x2' })));

        await expect(slow).resolves.toBe('0x2');
        expect(getProvider(rpc.url)).toBe(provider);
        expect(rpc.connections).toBe(1);
    });

    it('keeps a server ignoring pings while it answers calls, drops it once silent, and the next call works', async () => {
        fakeIntervals();
        const rpc = await startRpc({ autoPong: false });
        await fetchBlock(rpc.url);
        const first = getProvider(rpc.url);

        jest.advanceTimersByTime(30000);
        await fetchBlock(rpc.url);
        jest.advanceTimersByTime(30000);
        await letIoHappen();
        expect(getProvider(rpc.url)).toBe(first);

        const closed = once(first.websocket, 'close');
        jest.advanceTimersByTime(30000);
        await closed;

        await expect(fetchBlock(rpc.url)).resolves.toEqual({ miner: 'someone' });
        expect(rpc.connections).toBe(2);
    });

    it('makes one connection attempt per call while the RPC is down, and works once it is back', async () => {
        const down = await startTcp(socket => socket.destroy());

        await expect(fetchBlock(down.url)).rejects.toMatchObject({ code: 'TRANSIENT_RPC_ERROR' });
        await expect(fetchBlock(down.url)).rejects.toMatchObject({ code: 'TRANSIENT_RPC_ERROR' });
        await letIoHappen(1500);
        expect(down.connections).toBe(2);

        await down.stop();
        await expect(fetchBlock(down.url)).rejects.toMatchObject({ code: 'TRANSIENT_RPC_ERROR' }); // Refused
        const rpc = await startRpc({ port: down.port });
        await expect(fetchBlock(rpc.url)).resolves.toEqual({ miner: 'someone' });
    });

    it('gives up on a connection that never completes', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask'] });
        const mute = await startTcp(() => {});
        const pending = expect(getProvider(mute.url).send('eth_blockNumber', [])).rejects.toMatchObject({ code: 'TRANSIENT_RPC_ERROR' });
        await turnsUntil(() => mute.connections === 1);

        await jest.advanceTimersByTimeAsync(30000);
        await pending;

        getProvider(mute.url);
        await turnsUntil(() => mute.connections === 2);
        expect(mute.connections).toBe(2);
    });

    it('replaces a provider whose network detection failed', async () => {
        const rpc = await startRpc({ reply: (method, connection) => connection === 1 ? { error: { code: -32000, message: 'starting' } } : defaultReply(method) });
        const first = getProvider(rpc.url);
        const closed = once(first.websocket, 'close');

        await expect(new ProviderConnector(rpc.url).fetchNetworkId()).rejects.toThrow('could not detect network');
        await closed;

        await expect(new ProviderConnector(rpc.url).fetchNetworkId()).resolves.toBe(1);
    });

    it('fails a lookup that ethers was still retrying when the connection closes', async () => {
        const rpc = await startRpc({ reply: method => method === 'eth_getBlockByNumber' ? { result: null } : defaultReply(method) });
        const provider = getProvider(rpc.url);
        await provider.getNetwork();
        provider._emitted.block = 10; // A block ethers knows exists, so it asks again until it gets it
        const lookup = expect(provider.getBlock(5)).rejects.toMatchObject({ code: 'TRANSIENT_RPC_ERROR' });
        await letIoHappen();

        rpc.server.clients.forEach(client => client.close());

        await lookup;
    });

    it('leaves no timer and no socket behind once the connection is gone', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask'] });
        const rpc = await startRpc();
        const provider = getProvider(rpc.url);
        let network;
        provider.getNetwork().then(result => network = result);
        for (let i = 0; i < 200 && !network; i++) {
            await jest.advanceTimersByTimeAsync(1);
            await new Promise(resolve => setImmediate(resolve));
        }
        expect(network.chainId).toBe(1);

        const closed = once(provider.websocket, 'close');
        rpc.server.clients.forEach(client => client.close());
        await closed;
        await jest.advanceTimersByTimeAsync(10);

        expect(jest.getTimerCount()).toBe(0);
        expect(rpc.server.clients.size).toBe(0);
    });

    it('leaves no timer behind when the connection is lost before it was ever ready', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask'] });
        const down = await startTcp(socket => socket.destroy());
        const closed = once(getProvider(down.url).websocket, 'error').catch(() => {});

        await closed;
        for (let i = 0; i < 20; i++) {
            await jest.advanceTimersByTimeAsync(1);
            await new Promise(resolve => setImmediate(resolve));
        }

        expect(jest.getTimerCount()).toBe(0);
    });

    /** A server closing its first connection when it gets a contract call, and answering the calls of the next ones */
    const startDroppingRpc = async () => {
        const rpc = await startRpc({
            reply: (method, connection) => {
                if (method !== 'eth_call')
                    return defaultReply(method);
                if (connection === 1)
                    return rpc.server.clients.forEach(client => client.terminate());
                return { result: '0x' + '2'.padStart(64, '0') };
            }
        });
        return rpc;
    };
    const ADDRESS = '0x' + '11'.repeat(20);
    const TOKEN = '0x' + '22'.repeat(20);

    it('fails a contract call cut by a drop with the transient error, not with a revert', async () => {
        const rpc = await startDroppingRpc();

        await expect(getProvider(rpc.url).call({ to: TOKEN, data: '0x' }))
            .rejects.toMatchObject({ code: 'TRANSIENT_RPC_ERROR', message: 'WebSocket connection closed' });
    });

    it('fails a balance change cut by a drop with the drop, and works on the next try', async () => {
        const rpc = await startDroppingRpc();

        await expect(getBalanceChange(ADDRESS, TOKEN, 1, rpc.url))
            .rejects.toMatchObject({ code: 'TRANSIENT_RPC_ERROR', message: 'WebSocket connection closed' });
        await expect(getBalanceChange(ADDRESS, TOKEN, 1, rpc.url)).resolves.toMatchObject({ currentBalance: '2' });
    });

    it('still reports a revert of a contract call as such', async () => {
        const rpc = await startRpc({ reply: method => method === 'eth_call' ? { error: { code: -32000, message: 'execution reverted' } } : defaultReply(method) });

        await expect(getProvider(rpc.url).call({ to: TOKEN, data: '0x' })).rejects.toMatchObject({ code: 'CALL_EXCEPTION' });
    });

    it('still checks the address before opening a new connection', async () => {
        const rpc = await startRpc();
        await fetchBlock(rpc.url);
        const closed = once(getProvider(rpc.url).websocket, 'close');
        rpc.server.clients.forEach(client => client.close());
        await closed;
        delete process.env.SELF_HOSTED;

        expect(() => getProvider(rpc.url)).toThrow(BlockedRpcUrlError);
        await letIoHappen();
        expect(rpc.connections).toBe(1);
    });
});
