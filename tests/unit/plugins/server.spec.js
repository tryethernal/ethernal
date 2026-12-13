/**
 * @fileoverview Tests for the RPC check of the $server plugin. web3, which reads the chain id, talks to a real local
 * HTTP node that answers like Ganache (net_version 5777, eth_chainId 0x539). The ethers provider, which only reads the
 * latest block, is replaced: it never answers under jsdom.
 */
import http from 'http';
import { createPinia, setActivePinia } from 'pinia';
import serverPlugin from '@/plugins/server';

vi.mock('ethers', async (importOriginal) => {
    const actual = await importOriginal();
    class FakeJsonRpcProvider {
        getBlockNumber() { return Promise.resolve(1); }
        getBlock() { return Promise.resolve({ gasLimit: { toString: () => '30000000' }}); }
    }
    return { ...actual, ethers: { ...actual.ethers, providers: { ...actual.ethers.providers, JsonRpcProvider: FakeJsonRpcProvider }}};
});

/**
 * Starts a JSON-RPC node that answers the calls of the RPC check.
 * @param {{ netVersion: string, chainId: number }} node - Values the node reports
 * @returns {Promise<{ url: string, close: function }>} The node's url and a way to stop it
 */
const startNode = ({ netVersion, chainId }) => new Promise(resolve => {
    const results = {
        net_version: netVersion,
        eth_chainId: '0x' + chainId.toString(16)
    };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            const { id, method } = JSON.parse(body);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(method in results ?
                { jsonrpc: '2.0', id, result: results[method] } :
                { jsonrpc: '2.0', id, error: { code: -32601, message: `Method ${method} not found` }}
            ));
        });
    });
    server.listen(0, '127.0.0.1', () => resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => server.close()
    }));
});

describe('$server.initRpcServer', () => {
    let $server;
    let node;

    beforeEach(() => {
        setActivePinia(createPinia());
        const app = { config: { globalProperties: {} }, provide: vi.fn() };
        serverPlugin.install(app);
        $server = app.config.globalProperties.$server;
    });

    afterEach(() => node && node.close());

    it('Should return the chain id (1337) of a Ganache node, not its net_version (5777)', async () => {
        node = await startNode({ netVersion: '5777', chainId: 1337 });

        const workspace = await $server.initRpcServer(node.url);

        expect(workspace.networkId).toBe(1337);
        expect(workspace.rpcServer).toBe(node.url);
        expect(workspace.settings.gasLimit).toBe('30000000');
    });

    it('Should return the chain id of an Anvil node (31337)', async () => {
        node = await startNode({ netVersion: '31337', chainId: 31337 });

        const workspace = await $server.initRpcServer(node.url);

        expect(workspace.networkId).toBe(31337);
    });
});
