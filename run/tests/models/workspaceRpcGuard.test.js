/**
 * @fileoverview Workspace#getViemPublicClient (used by the block and batch jobs) refuses private RPC URLs.
 * The model is built against an unconnected Sequelize instance: nothing here runs a query.
 */

jest.mock('../../lib/logger');
jest.mock('../../lib/analytics');
jest.mock('../../lib/queue', () => ({
    enqueue: jest.fn().mockResolvedValue(),
    bulkEnqueue: jest.fn().mockResolvedValue()
}));

const { Sequelize, DataTypes } = require('sequelize');
const { BlockedRpcUrlError } = require('../../lib/ssrfGuard');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Workspace = require('../../models/workspace')(sequelize, DataTypes);

const originalEnv = { SELF_HOSTED: process.env.SELF_HOSTED, NODE_ENV: process.env.NODE_ENV };
beforeEach(() => {
    delete process.env.SELF_HOSTED;
    process.env.NODE_ENV = 'test';
});
afterAll(() => {
    if (originalEnv.SELF_HOSTED === undefined) delete process.env.SELF_HOSTED; else process.env.SELF_HOSTED = originalEnv.SELF_HOSTED;
    process.env.NODE_ENV = originalEnv.NODE_ENV;
});

const build = (rpcServer) => Workspace.build({ id: 1, name: 'ws', networkId: 1, rpcServer });

describe('Workspace#getViemPublicClient', () => {
    it.each([
        'http://localhost:8545',
        'http://10.0.0.4:8545',
        'http://ethernal.internal:8080',
        'ws://[fdaa:0:1234:a7b:1::3]:8546'
    ])('refuses %s', (rpcServer) => {
        expect(() => build(rpcServer).getViemPublicClient()).toThrow(BlockedRpcUrlError);
    });

    it('builds a client for a public RPC that never follows redirects', () => {
        const client = build('https://rpc.example.com/v1/key').getViemPublicClient();

        expect(client.transport.fetchOptions).toEqual(expect.objectContaining({ redirect: 'error' }));
    });

    it('keeps the basic-auth header when the URL carries credentials', () => {
        const client = build('https://user:pass@rpc.example.com').getViemPublicClient();

        expect(client.transport.fetchOptions).toEqual({
            redirect: 'error',
            headers: { Authorization: `Basic ${Buffer.from('user:pass').toString('base64')}` }
        });
    });
});
