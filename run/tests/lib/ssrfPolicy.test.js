/**
 * @fileoverview Tests for the shared outbound address policy (lib/ssrfPolicy).
 */

const { checkUrl } = require('../../lib/ssrfPolicy');

describe('checkUrl', () => {
    const protocols = ['http:', 'https:'];

    it('Should return the normalized hostname of a public URL', () => {
        expect(checkUrl('https://Meta.Example.com./1.json', protocols)).toEqual({ hostname: 'meta.example.com' });
        expect(checkUrl('http://8.8.8.8/1.json', protocols)).toEqual({ hostname: '8.8.8.8' });
    });

    it.each([
        ['not a url', 'invalid URL'],
        ['ftp://meta.example.com/', 'unsupported protocol'],
        ['ws://meta.example.com/', 'unsupported protocol'],
        ['http://127.0.0.1/', 'non-public IP address'],
        ['http://2130706433/', 'non-public IP address'],
        ['http://[::ffff:169.254.169.254]/', 'non-public IP address'],
        ['http://[fdaa::3]/', 'non-public IP address'],
        ['http://app.internal/', 'internal hostname'],
        ['http://app.flycast/', 'internal hostname'],
        ['http://redis/', 'internal hostname']
    ])('Should refuse %s', (url, reason) => {
        expect(checkUrl(url, protocols)).toEqual({ reason });
    });
});
