/**
 * @fileoverview Balance lookups against a limiting or unreachable RPC. Real rpc module and ethers against a local server.
 */
// The server listens on localhost, which only self-hosted installs accept. The guard stays on
process.env.SELF_HOSTED = 'true';

const http = require('http');
const { TokenTransfer } = require('../mocks/models');
require('../mocks/lib/queue');

const processTokenTransfer = require('../../jobs/processTokenTransfer');

const A = '0x' + '11'.repeat(20), B = '0x' + '33'.repeat(20);
const save = jest.fn();
let server, answer, calls;

beforeEach(async () => {
    jest.clearAllMocks();
    calls = 0;
    server = http.createServer((req, res) => {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            const { id, method, params } = JSON.parse(body);
            const reply = fields => res.end(JSON.stringify({ jsonrpc: '2.0', id, ...fields }));
            if (method !== 'eth_call')
                return reply({ result: '0x1' });
            calls++;
            // Balance of 5 at block 10, of 2 before
            const result = '0x' + (params[1] === '0xa' ? '5' : '2').padStart(64, '0');
            answer({ res, reply, result, holder: '0x' + params[0].data.slice(-40) });
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
});

afterEach(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
}));

const tooMany = ({ res }) => { res.statusCode = 429; res.end(); };
const ok = ({ reply, result }) => reply({ result });

const run = (attemptsMade, src = '0x' + '0'.repeat(40)) => {
    jest.spyOn(TokenTransfer, 'findByPk').mockResolvedValueOnce({
        src,
        dst: A,
        token: '0x' + '22'.repeat(20),
        workspace: { public: true, rpcServer: `http://127.0.0.1:${server.address().port}` },
        transaction: { blockNumber: 10 },
        safeCreateBalanceChanges: save
    });
    return processTokenTransfer({ attemptsMade, data: { tokenTransferId: 1 } });
};

it('saves the change on the retry after a 429', async () => {
    answer = tooMany;
    await expect(run(0)).rejects.toMatchObject({ name: 'Error' });
    answer = ok;
    await run(1);

    expect(save.mock.calls).toEqual([[[expect.objectContaining({ address: A, diff: '3' })]]]);
});

it('retries a refused or dropped connection', async () => {
    answer = ({ res }) => res.socket.destroy();

    await expect(run(0)).rejects.toMatchObject({ name: 'Error' });
});

it('stops at the fifth attempt of a permanent 429', async () => {
    answer = tooMany;

    await expect(run(3)).rejects.toMatchObject({ name: 'Error' });
    await expect(run(4)).rejects.toMatchObject({ name: 'UnrecoverableError' });
    // Two calls per attempt, none repeated
    expect(calls).toEqual(4);
});

it('does not retry a revert', async () => {
    answer = ({ reply }) => reply({ error: { code: -32000, message: 'execution reverted' } });

    await expect(run(0)).resolves.toEqual(true);
    expect(save).not.toHaveBeenCalled();
});

it('saves both changes once after one of them failed temporarily', async () => {
    answer = request => request.holder === B ? tooMany(request) : ok(request);
    await expect(run(0, B)).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
    answer = ok;
    await run(1, B);

    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].map(change => change.address)).toEqual([B, A]);
});
