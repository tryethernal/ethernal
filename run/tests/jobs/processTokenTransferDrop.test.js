/**
 * @fileoverview The token transfer job keeps the balance change when a websocket drops during the call.
 * Real rpc module and ethers against a local server.
 */
// The server listens on localhost, which only self-hosted installs accept. The guard stays on
process.env.SELF_HOSTED = 'true';

const { once } = require('events');
const { WebSocketServer } = require('ws');
const { TokenTransfer } = require('../mocks/models');
require('../mocks/lib/queue');

const processTokenTransfer = require('../../jobs/processTokenTransfer');

let server;

afterEach(() => new Promise(resolve => {
    server.clients.forEach(client => client.terminate());
    server.close(resolve);
}));

it('retries a balance change cut by a websocket drop, and stores it', async () => {
    let connections = 0;
    server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(server, 'listening');
    server.on('connection', socket => {
        const connection = ++connections;
        socket.on('message', data => {
            const { id, method, params } = JSON.parse(data);
            if (method === 'eth_call' && connection === 1)
                return socket.terminate();
            // Balance of 5 at block 10, of 2 before
            const balance = params[1] === '0xa' ? '5' : '2';
            socket.send(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'eth_call' ? '0x' + balance.padStart(64, '0') : '0x1' }));
        });
    });
    const safeCreateBalanceChanges = jest.fn();
    jest.spyOn(TokenTransfer, 'findByPk').mockResolvedValueOnce({
        src: '0x0000000000000000000000000000000000000000',
        dst: '0x' + '11'.repeat(20),
        token: '0x' + '22'.repeat(20),
        workspace: { public: true, rpcServer: `ws://127.0.0.1:${server.address().port}` },
        transaction: { blockNumber: 10 },
        safeCreateBalanceChanges
    });

    await processTokenTransfer({ data: { tokenTransferId: 1 } });

    expect(safeCreateBalanceChanges).toHaveBeenCalledWith([expect.objectContaining({ diff: '3' })]);
});
