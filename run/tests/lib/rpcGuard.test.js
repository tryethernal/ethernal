/**
 * @fileoverview The RPC connectors refuse private and internal URLs before anything connects.
 * ethers is mocked, so a connector that gets past the guard would "work" and these tests would fail.
 */
require('../mocks/lib/trace');
require('../mocks/lib/ethers');
require('../mocks/lib/queue');

jest.mock('../../lib/rpcCapabilityCache', () => ({
    isTraceDisabled: jest.fn().mockResolvedValue(false)
}));

const ethers = require('ethers');
const { BlockedRpcUrlError } = require('../../lib/ssrfGuard');
const { ProviderConnector, ContractConnector, ERC721Connector, Tracer, DexConnector, WalletConnector, fetchWebSocketNetworkId } = require('../../lib/rpc');

const originalEnv = { SELF_HOSTED: process.env.SELF_HOSTED, NODE_ENV: process.env.NODE_ENV };
beforeEach(() => {
    delete process.env.SELF_HOSTED;
    process.env.NODE_ENV = 'test';
    jest.clearAllMocks();
});
afterAll(() => {
    if (originalEnv.SELF_HOSTED === undefined) delete process.env.SELF_HOSTED; else process.env.SELF_HOSTED = originalEnv.SELF_HOSTED;
    process.env.NODE_ENV = originalEnv.NODE_ENV;
});

const blockedUrls = [
    'http://localhost:8545',
    'http://127.0.0.1:8545',
    'http://ethernal.internal:8080',
    'http://[fdaa:0:1234:a7b:1::3]:8080',
    'http://10.1.2.3:8545',
    'http://172.20.0.2:8545',
    'http://192.168.0.5:8545',
    'http://169.254.169.254/latest/meta-data/'
];

describe.each(blockedUrls)('RPC URL %s', (url) => {
    it('is refused by every connector', () => {
        expect(() => new ProviderConnector(url)).toThrow(BlockedRpcUrlError);
        expect(() => new ContractConnector(url, '0x123', [])).toThrow(BlockedRpcUrlError);
        expect(() => new ERC721Connector(url, '0x123')).toThrow(BlockedRpcUrlError);
        expect(() => new Tracer(url, {})).toThrow(BlockedRpcUrlError);
        expect(() => new DexConnector(url, '0x123')).toThrow(BlockedRpcUrlError);
        expect(() => new WalletConnector(url, '0x' + '1'.repeat(64))).toThrow(BlockedRpcUrlError);
        expect(ethers.providers.JsonRpcProvider).not.toHaveBeenCalled();
        expect(ethers.providers.WebSocketProvider).not.toHaveBeenCalled();
    });
});

describe.each(blockedUrls.map(url => url.replace('http:', 'ws:')))('Websocket RPC URL %s', (url) => {
    it('is refused by the network ID check', async () => {
        await expect(fetchWebSocketNetworkId(url)).rejects.toThrow(BlockedRpcUrlError);
    });
});

describe('RPC URLs that are allowed', () => {
    it('gets a provider for a public RPC', () => {
        expect(() => new ProviderConnector('https://rpc.example.com')).not.toThrow();
        expect(ethers.providers.JsonRpcProvider).toHaveBeenCalled();
    });

    it('still reaches a private RPC on self-hosted installs', () => {
        process.env.SELF_HOSTED = 'true';
        expect(() => new ProviderConnector('http://hardhat:8545')).not.toThrow();
        expect(() => new ProviderConnector('http://localhost:8545')).not.toThrow();
    });

    it('does not use a provider cached before the URL was guarded', () => {
        process.env.SELF_HOSTED = 'true';
        new ProviderConnector('http://localhost:8599');
        delete process.env.SELF_HOSTED;

        expect(() => new ProviderConnector('http://localhost:8599')).toThrow(BlockedRpcUrlError);
    });
});

describe('batch receipt fetch', () => {
    const originalFetch = global.fetch;
    afterEach(() => { global.fetch = originalFetch; });

    it('does not follow redirects, since the target host would never have been checked', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [{ id: 0, result: { status: '0x1' } }] });

        await new ProviderConnector('https://rpc.example.com/key').fetchTransactionReceiptsBatch(['0xabc']);

        expect(global.fetch).toHaveBeenCalledWith('https://rpc.example.com/key', expect.objectContaining({ redirect: 'error' }));
    });
});
