/**
 * @fileoverview Tests for the PM2 viem client factory (lib/client).
 */
const { getClient } = require('../../lib/client');

/**
 * Builds the workspace object getClient expects.
 * @param {string} rpcServer - RPC URL
 * @returns {Object} Workspace
 */
const workspace = (rpcServer) => ({ networkId: 1, name: 'test', rpcServer });

describe('getClient', () => {
    it('Should never follow a redirect from an RPC URL (the hop would not be checked)', () => {
        const client = getClient(workspace('https://rpc.example.com/key'));

        expect(client.transport.fetchOptions).toEqual({ redirect: 'error' });
    });

    it('Should keep the basic-auth header when the URL carries credentials', () => {
        const client = getClient(workspace('https://user:pass@rpc.example.com'));

        expect(client.transport.fetchOptions).toEqual({
            redirect: 'error',
            headers: { Authorization: `Basic ${btoa('user:pass')}` }
        });
    });
});
