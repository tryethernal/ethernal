/**
 * @fileoverview Client IP detection. Production path: client -> Fly proxy (172.16.0.0/12) -> Caddy -> backend over 6PN (fdaa::/16),
 * or client -> Fly proxy -> backend directly. Only those proxies may say who the client is.
 */
const { getClientIp, clientIpMiddleware, getRateLimitKey, isTrustedProxyAddress, isOwnProxyAddress, parseTrustedProxies } = require('../../lib/clientIp');

const originalEnv = { SELF_HOSTED: process.env.SELF_HOSTED, NODE_ENV: process.env.NODE_ENV, TRUSTED_PROXIES: process.env.TRUSTED_PROXIES };
beforeEach(() => {
    delete process.env.SELF_HOSTED;
    delete process.env.TRUSTED_PROXIES;
    process.env.NODE_ENV = 'test';
});
afterAll(() => {
    Object.entries(originalEnv).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
    });
});

const req = (peer, headers = {}) => ({ socket: { remoteAddress: peer }, headers });

const CADDY = 'fdaa:0:1234:a7b:1c3:abcd:1234:2';
const FLY_PROXY = '172.16.1.138';
const CLIENT = '8.8.4.4';

describe('request that reaches the backend through Caddy over 6PN', () => {
    it('Should use the address Caddy reports', () => {
        expect(getClientIp(req(CADDY, { 'x-forwarded-for': CLIENT }))).toEqual(CLIENT);
    });

    it('Should ignore entries to the left of what Caddy appended, which the client wrote', () => {
        expect(getClientIp(req(CADDY, { 'x-forwarded-for': `6.6.6.6, 7.7.7.7, ${CLIENT}` }))).toEqual(CLIENT);
    });

    it('Should read an IPv6 client', () => {
        expect(getClientIp(req(CADDY, { 'x-forwarded-for': '2606:4700:4700::1111' }))).toEqual('2606:4700:4700::1111');
    });

    it('Should fall back to the peer when the header is missing or unusable', () => {
        expect(getClientIp(req(CADDY, {}))).toEqual(CADDY);
        expect(getClientIp(req(CADDY, { 'x-forwarded-for': 'unknown' }))).toEqual(CADDY);
        expect(getClientIp(req(CADDY, { 'x-forwarded-for': `${CLIENT}, not-an-ip` }))).toEqual(CADDY);
    });

    it('Should skip proxies of ours at the end of the chain', () => {
        expect(getClientIp(req(CADDY, { 'x-forwarded-for': `${CLIENT}, ${FLY_PROXY}, ${CADDY}` }))).toEqual(CLIENT);
    });
});

describe('request that comes straight from the Fly proxy', () => {
    it('Should use Fly-Client-IP', () => {
        expect(getClientIp(req(FLY_PROXY, { 'fly-client-ip': CLIENT }))).toEqual(CLIENT);
    });

    it('Should not believe X-Forwarded-For, which the client can write', () => {
        expect(getClientIp(req(FLY_PROXY, { 'fly-client-ip': CLIENT, 'x-forwarded-for': '6.6.6.6' }))).toEqual(CLIENT);
        expect(getClientIp(req(FLY_PROXY, { 'x-forwarded-for': '6.6.6.6' }))).toEqual(FLY_PROXY);
    });

    it('Should handle the IPv4-mapped form of the proxy address', () => {
        expect(getClientIp(req(`::ffff:${FLY_PROXY}`, { 'fly-client-ip': CLIENT }))).toEqual(CLIENT);
    });

    it('Should accept the whole private 172.16.0.0/12 block as Fly proxy, since Fly does not publish a stable range', () => {
        expect(getClientIp(req('172.19.3.7', { 'fly-client-ip': CLIENT }))).toEqual(CLIENT);
        expect(getClientIp(req('172.31.255.254', { 'fly-client-ip': CLIENT }))).toEqual(CLIENT);
        expect(getClientIp(req('172.32.0.1', { 'fly-client-ip': CLIENT }))).toEqual('172.32.0.1');
        expect(getClientIp(req('172.15.255.255', { 'fly-client-ip': CLIENT }))).toEqual('172.15.255.255');
        expect(isTrustedProxyAddress('172.19.3.7')).toBe(true);
    });

    it('Should fall back to the peer if Fly-Client-IP is not an address', () => {
        expect(getClientIp(req(FLY_PROXY, { 'fly-client-ip': 'garbage' }))).toEqual(FLY_PROXY);
    });
});

describe('request from anyone else', () => {
    it('Should use the socket address and ignore every forwarding header', () => {
        const headers = { 'x-forwarded-for': '6.6.6.6', 'fly-client-ip': '7.7.7.7', 'x-real-ip': '9.9.9.9' };
        expect(getClientIp(req('203.0.113.50', headers))).toEqual('203.0.113.50');
        expect(getClientIp(req('::ffff:203.0.113.50', headers))).toEqual('203.0.113.50');
        expect(getClientIp(req('2001:db8::5', headers))).toEqual('2001:db8::5');
    });

    it('Should not treat a private-range peer as a proxy on a hosted install', () => {
        expect(getClientIp(req('10.1.2.3', { 'x-forwarded-for': '6.6.6.6' }))).toEqual('10.1.2.3');
        expect(getClientIp(req('172.20.0.5', { 'x-forwarded-for': '6.6.6.6' }))).toEqual('172.20.0.5');
    });
});

describe('self-hosted and TRUSTED_PROXIES', () => {
    it('Should trust a private-range proxy (Caddy container) on a self-hosted install', () => {
        process.env.SELF_HOSTED = 'true';
        expect(getClientIp(req('172.20.0.5', { 'x-forwarded-for': CLIENT }))).toEqual(CLIENT);
    });

    it('Should trust the proxies listed in TRUSTED_PROXIES, and only them', () => {
        process.env.TRUSTED_PROXIES = '10.0.0.0/8, 192.0.2.7';
        expect(getClientIp(req('10.9.9.9', { 'x-forwarded-for': CLIENT }))).toEqual(CLIENT);
        expect(getClientIp(req('192.0.2.7', { 'x-forwarded-for': CLIENT }))).toEqual(CLIENT);
        expect(getClientIp(req('192.0.2.8', { 'x-forwarded-for': CLIENT }))).toEqual('192.0.2.8');
    });

    it('Should refuse to start with a malformed TRUSTED_PROXIES', () => {
        expect(() => parseTrustedProxies('10.0.0.0/8, nonsense')).toThrow(/Invalid TRUSTED_PROXIES entry: "nonsense"/);
        expect(() => parseTrustedProxies('10.0.0.0/abc')).toThrow(/Invalid TRUSTED_PROXIES/);
    });
});

describe('isTrustedProxyAddress (Express trust proxy)', () => {
    it('Should accept only Fly proxy, 6PN and local peers', () => {
        expect(isTrustedProxyAddress(FLY_PROXY)).toBe(true);
        expect(isTrustedProxyAddress(CADDY)).toBe(true);
        expect(isTrustedProxyAddress('127.0.0.1')).toBe(true);
        expect(isTrustedProxyAddress('::ffff:127.0.0.1')).toBe(true);
        expect(isTrustedProxyAddress('203.0.113.50')).toBe(false);
        expect(isTrustedProxyAddress('10.1.2.3')).toBe(false);
        expect(isTrustedProxyAddress(undefined)).toBe(false);
    });
});

describe('isOwnProxyAddress', () => {
    it('Should recognise Fly proxy (whole /12) and anything on 6PN, such as Caddy', () => {
        expect(isOwnProxyAddress(FLY_PROXY)).toBe(true);
        expect(isOwnProxyAddress('172.19.3.7')).toBe(true);
        expect(isOwnProxyAddress(CADDY)).toBe(true);
        expect(isOwnProxyAddress('::ffff:172.16.20.98')).toBe(true);
    });

    it('Should not flag real clients, localhost, nor private ranges that are only proxies on self-hosted installs', () => {
        process.env.SELF_HOSTED = 'true';
        expect(isOwnProxyAddress('127.0.0.1')).toBe(false);
        expect(isOwnProxyAddress(CLIENT)).toBe(false);
        expect(isOwnProxyAddress('2606:4700:4700::1111')).toBe(false);
        expect(isOwnProxyAddress('192.168.1.20')).toBe(false);
        expect(isOwnProxyAddress(undefined)).toBe(false);
    });

    it('Should recognise TRUSTED_PROXIES entries', () => {
        process.env.TRUSTED_PROXIES = '192.0.2.7';
        expect(isOwnProxyAddress('192.0.2.7')).toBe(true);
    });
});

describe('clientIpMiddleware', () => {
    it('Should set req.ip from the trusted-proxy rules', () => {
        const request = req('203.0.113.50', { 'x-forwarded-for': '6.6.6.6' });
        const next = jest.fn();

        clientIpMiddleware(request, {}, next);

        expect(request.ip).toEqual('203.0.113.50');
        expect(next).toHaveBeenCalled();
    });
});

describe('getRateLimitKey', () => {
    it('Should key IPv4 clients by address', () => {
        expect(getRateLimitKey({ ip: CLIENT })).toEqual(CLIENT);
    });

    it('Should key IPv6 clients by /64, so rotating the lower 64 bits does not buy a new allowance', () => {
        const a = getRateLimitKey({ ip: '2001:db8:aaaa:bbbb::1' });
        const b = getRateLimitKey({ ip: '2001:db8:aaaa:bbbb:1234:5678:9abc:def0' });
        const other = getRateLimitKey({ ip: '2001:db8:aaaa:cccc::1' });

        expect(a).toEqual('2001:db8:aaaa:bbbb::/64');
        expect(b).toEqual(a);
        expect(other).not.toEqual(a);
    });

    it('Should expand a compressed prefix', () => {
        expect(getRateLimitKey({ ip: '2606:4700::1111' })).toEqual('2606:4700:0:0::/64');
        expect(getRateLimitKey({ ip: '::1' })).toEqual('0:0:0:0::/64');
    });
});
