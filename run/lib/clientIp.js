/**
 * @fileoverview Client IP detection that trusts only the proxies actually in front of the app.
 *
 * Production topology (Fly.io):
 *   client -> Fly proxy -> Caddy (ethernal-caddy) -> backend over 6PN (fdaa::/16)
 *   client -> Fly proxy -> backend                 (ethernal.fly.dev, reachable without Caddy)
 *
 * - Caddy receives the real client address through the PROXY protocol (see Caddyfile and fly.caddy.toml)
 *   and sends it to the backend as a single-entry X-Forwarded-For. Caddy discards any X-Forwarded-For
 *   the client sent, because it has no trusted_proxies configured.
 * - Connections that come straight from the Fly proxy (172.16.0.0/12) carry the client address in
 *   Fly-Client-IP, which the Fly proxy sets itself.
 * - Anyone else connecting to the backend directly is not a proxy: their forwarded headers are ignored
 *   and the socket address is the client. `app.set('trust proxy', true)` used to take the left-most
 *   X-Forwarded-For entry from anyone, so a client could pick its own rate-limit key.
 *
 * Self-hosted and development installs put their own proxy (Caddy container, Docker bridge) in front,
 * so private-range peers are trusted there. `TRUSTED_PROXIES` (comma-separated IPs/CIDRs) adds more.
 *
 * @module lib/clientIp
 */

const net = require('net');
const { isSelfHosted, isDevelopmentEnvironment } = require('./flags');
const { getTrustedProxies } = require('./env');

/**
 * Source range Fly's proxy uses when it connects to a machine. Today that is 172.16.x.x, but Fly does not publish
 * it as stable (another team has seen 172.19.x), so trust the whole private 172.16.0.0/12 block: machines reach
 * each other over IPv6 (6PN) only, so any IPv4 peer in it can only be Fly's proxy.
 */
const FLY_PROXY_RANGES = [['172.16.0.0', 12, 'ipv4']];

/** Fly's private network (6PN), where Caddy and the backend machines talk to each other. */
const SIX_PN_RANGES = [['fdaa::', 16, 'ipv6']];

/** Peers that are always a proxy of ours: Caddy over 6PN, and the local machine. */
const INTERNAL_PROXY_RANGES = [...SIX_PN_RANGES, ['127.0.0.0', 8, 'ipv4'], ['::1', 128, 'ipv6']];

/** Private ranges, trusted as proxies on self-hosted and development installs only. */
const PRIVATE_RANGES = [
    ['10.0.0.0', 8, 'ipv4'], ['172.16.0.0', 12, 'ipv4'], ['192.168.0.0', 16, 'ipv4'], ['fc00::', 7, 'ipv6']
];

/**
 * Builds a block list from address ranges.
 * @param {Array<[string, number, string]>} ranges - [address, prefix length, 'ipv4' | 'ipv6'] tuples
 * @returns {net.BlockList} Block list containing every range
 */
const buildList = (ranges) => {
    const list = new net.BlockList();
    ranges.forEach(([address, prefix, family]) => list.addSubnet(address, prefix, family));
    return list;
};

const flyProxies = buildList(FLY_PROXY_RANGES);
const internalProxies = buildList(INTERNAL_PROXY_RANGES);
const sixPn = buildList(SIX_PN_RANGES);
const privateProxies = buildList(PRIVATE_RANGES);

/**
 * Parses TRUSTED_PROXIES into a block list.
 * @param {string} [value] - Comma-separated IPs or CIDRs
 * @returns {net.BlockList} List of extra trusted proxies
 * @throws {Error} If an entry is not an IP or CIDR (refusing to start beats silently trusting nobody or everybody)
 */
const parseTrustedProxies = (value) => {
    const list = new net.BlockList();
    (value || '').split(',').map(entry => entry.trim()).filter(Boolean).forEach(entry => {
        const [address, prefix] = entry.split('/');
        const family = net.isIP(address);
        if (!family || (prefix !== undefined && !/^\d+$/.test(prefix)))
            throw new Error(`Invalid TRUSTED_PROXIES entry: "${entry}". Use an IP address or a CIDR such as 10.0.0.0/8.`);
        if (prefix === undefined)
            list.addAddress(address, family === 4 ? 'ipv4' : 'ipv6');
        else
            list.addSubnet(address, parseInt(prefix, 10), family === 4 ? 'ipv4' : 'ipv6');
    });
    return list;
};

let extraProxiesSource;
let extraProxies = new net.BlockList();

/**
 * @returns {net.BlockList} Extra trusted proxies from TRUSTED_PROXIES (re-parsed when the variable changes)
 */
const getExtraProxies = () => {
    const source = getTrustedProxies() || '';
    if (source !== extraProxiesSource) {
        extraProxies = parseTrustedProxies(source);
        extraProxiesSource = source;
    }
    return extraProxies;
};

/**
 * Normalizes a socket or header address: trims, drops IPv4-mapped IPv6 prefix and brackets.
 * @param {string} [address] - Raw address
 * @returns {string|null} A valid IP address, or null
 */
const normalize = (address) => {
    if (!address || typeof address !== 'string')
        return null;
    let ip = address.trim().replace(/^\[|\]$/g, '');
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mapped)
        ip = mapped[1];
    return net.isIP(ip) ? ip : null;
};

/**
 * Checks whether an address belongs to a block list.
 * @param {net.BlockList} list - Block list to check against
 * @param {string} address - IPv4 or IPv6 address
 * @returns {boolean} True if the address is in the list
 */
const inList = (list, ip) => list.check(ip, net.isIPv4(ip) ? 'ipv4' : 'ipv6');

/**
 * @param {string} ip - Normalized IP address
 * @returns {boolean} True if the address is Fly's edge proxy
 */
const isFlyProxy = (ip) => inList(flyProxies, ip);

/**
 * Whether a connecting peer is a proxy whose X-Forwarded-For can be believed.
 * @param {string} ip - Normalized IP address
 * @returns {boolean} True for Caddy over 6PN, local machine, TRUSTED_PROXIES, and (self-hosted/dev) private ranges
 */
const isTrustedProxy = (ip) => {
    if (inList(internalProxies, ip) || inList(getExtraProxies(), ip))
        return true;
    return (isSelfHosted() || isDevelopmentEnvironment()) && inList(privateProxies, ip);
};

/**
 * Finds the address of the client behind a trusted proxy: the right-most X-Forwarded-For entry
 * that is not itself a trusted proxy. Entries further left are supplied by the client and ignored.
 * @param {string|string[]} header - X-Forwarded-For header value
 * @returns {string|null} The client address, or null if the header holds none
 */
const clientFromForwardedFor = (header) => {
    const entries = (Array.isArray(header) ? header.join(',') : header || '').split(',');
    for (let i = entries.length - 1; i >= 0; i--) {
        const ip = normalize(entries[i]);
        if (!ip)
            return null; // garbage in the part we rely on: do not guess
        if (!isTrustedProxy(ip) && !isFlyProxy(ip))
            return ip;
    }
    return null;
};

/**
 * Determines the client IP of a request, trusting forwarded headers only from known proxies.
 * @param {import('http').IncomingMessage} req - Incoming request
 * @returns {string} The client IP, or the socket address if no trusted proxy vouches for another
 */
const getClientIp = (req) => {
    const peer = normalize(req.socket && req.socket.remoteAddress);
    if (!peer)
        return req.socket && req.socket.remoteAddress;

    // Checked first: on self-hosted and development installs the Docker bridge (172.16.0.0/12) is also inside
    // Fly's proxy range, and there the proxy in front is Caddy, which speaks X-Forwarded-For, not Fly-Client-IP.
    if (isTrustedProxy(peer))
        return clientFromForwardedFor(req.headers['x-forwarded-for']) || peer;

    if (isFlyProxy(peer))
        return normalize(req.headers['fly-client-ip']) || peer;

    return peer;
};

/**
 * Trust function for Express's `trust proxy` setting: only Fly's proxy and our own proxies count as hops.
 * @param {string} address - Peer address as Express passes it
 * @returns {boolean} True if the address is a proxy we trust
 */
const isTrustedProxyAddress = (address) => {
    const ip = normalize(address);
    return !!ip && (isFlyProxy(ip) || isTrustedProxy(ip));
};

/**
 * Whether an address belongs to one of our own proxies: Fly's edge proxy, anything on Fly's private network
 * (6PN, where Caddy lives), or an entry of TRUSTED_PROXIES. A client key that lands here means the real address was lost on the way
 * (proxy misconfiguration), so the address identifies everybody at once and must not be used to count one client.
 * The local machine and the private ranges trusted on self-hosted installs are not included: those are real
 * clients when they show up as the client address (a developer on localhost, a visitor on the LAN).
 * @param {string} address - IP address as found in req.ip
 * @returns {boolean} True if the address is one of our proxies
 */
const isOwnProxyAddress = (address) => {
    const ip = normalize(address);
    return !!ip && (isFlyProxy(ip) || inList(sixPn, ip) || inList(getExtraProxies(), ip));
};

/**
 * Express middleware: makes `req.ip` the address from getClientIp. Mount before anything reads `req.ip`.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const clientIpMiddleware = (req, res, next) => {
    Object.defineProperty(req, 'ip', { value: getClientIp(req), configurable: true, enumerable: true });
    next();
};

/**
 * Expands a compressed IPv6 address (as produced by the URL parser) into 8 groups.
 * @param {string} address - Compressed IPv6 address
 * @returns {string[]} Eight groups
 */
const expandIPv6 = (address) => {
    const head = [];
    const tail = [];
    let seenGap = false;
    address.split(':').forEach(group => {
        if (group === '') {
            seenGap = true;
            return;
        }
        (seenGap ? tail : head).push(group);
    });
    return [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
};

/**
 * Key to count a client by in a rate limit. IPv6 clients are counted per /64: a single subscriber
 * usually holds a whole /64, and counting full addresses would let them rotate through billions of keys.
 * @param {import('http').IncomingMessage} req - Incoming request
 * @returns {string} Rate-limit key
 */
const getRateLimitKey = (req) => {
    const ip = req.ip || getClientIp(req);
    if (!net.isIPv6(ip))
        return ip;
    const groups = expandIPv6(new URL(`http://[${ip}]/`).hostname.slice(1, -1));
    return `${groups.slice(0, 4).join(':')}::/64`;
};

module.exports = { getClientIp, clientIpMiddleware, getRateLimitKey, isTrustedProxyAddress, isOwnProxyAddress, parseTrustedProxies };
