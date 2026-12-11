/**
 * @fileoverview Guard against server-side request forgery through user-supplied RPC URLs.
 *
 * Users give us RPC URLs and the backend then fetches them (ethers, viem, fetch).
 * Without a guard a user can point the backend at loopback, the Fly private network
 * (6PN, `.internal`, `fdaa::/16`), RFC 1918 ranges or cloud metadata (169.254.0.0/16).
 *
 * Two layers:
 * 1. `guardRpcUrl` rejects, synchronously, URLs whose host is an IP literal in a blocked range
 *    or a name that can only be internal (`localhost`, `*.internal`, single-label names...).
 *    It also registers the hostname for layer 2.
 * 2. For every registered hostname, `dns.lookup` is wrapped so the addresses that the connection is
 *    actually made to are checked. The check and the connection use the same lookup result,
 *    so a DNS-rebinding host (public at check time, private at connect time) cannot slip through.
 *    This covers ethers HTTP, ws WebSockets and fetch alike, since they all resolve through `dns.lookup`.
 *
 * The guard is off on self-hosted and development installs: there the RPC (hardhat, anvil...) often
 * legitimately lives on a private address next to the backend. The browser-to-localhost flow of
 * private explorers never goes through the backend and is not affected.
 *
 * @module lib/ssrfGuard
 */

const dns = require('dns');
const net = require('net');
const { isSelfHosted, isDevelopmentEnvironment } = require('./flags');

const ALLOWED_PROTOCOLS = ['http:', 'https:', 'ws:', 'wss:'];

/** Name suffixes that are never public DNS (Fly 6PN, Fly flycast, mDNS, LAN conventions). */
const INTERNAL_SUFFIXES = ['.localhost', '.internal', '.flycast', '.local', '.localdomain', '.lan', '.home.arpa'];

const IPV4_RANGES = [
    ['0.0.0.0', 8],         // "this" network
    ['10.0.0.0', 8],        // RFC 1918
    ['100.64.0.0', 10],     // carrier-grade NAT
    ['127.0.0.0', 8],       // loopback
    ['169.254.0.0', 16],    // link-local, cloud metadata
    ['172.16.0.0', 12],     // RFC 1918 (also the Fly proxy range)
    ['192.0.0.0', 24],      // IETF protocol assignments
    ['192.0.2.0', 24],      // documentation
    ['192.168.0.0', 16],    // RFC 1918
    ['198.18.0.0', 15],     // benchmarking
    ['198.51.100.0', 24],   // documentation
    ['203.0.113.0', 24],    // documentation
    ['224.0.0.0', 4],       // multicast
    ['240.0.0.0', 4]        // reserved, includes broadcast
];

const IPV6_RANGES = [
    ['::', 128],            // unspecified
    ['::1', 128],           // loopback
    ['100::', 64],          // discard-only
    ['2001::', 32],         // Teredo (embeds an IPv4 address)
    ['2001:db8::', 32],     // documentation
    ['2002::', 16],         // 6to4 (embeds an IPv4 address)
    ['fc00::', 7],          // unique local, includes Fly 6PN fdaa::/16
    ['fe80::', 10],         // link-local
    ['fec0::', 10],         // site-local (deprecated)
    ['ff00::', 8]           // multicast
];

const blockedRanges = new net.BlockList();
IPV4_RANGES.forEach(([address, prefix]) => blockedRanges.addSubnet(address, prefix, 'ipv4'));
IPV6_RANGES.forEach(([address, prefix]) => blockedRanges.addSubnet(address, prefix, 'ipv6'));

/**
 * Error thrown when an RPC URL targets a private, internal or otherwise non-public address.
 * The message is safe to show to the user.
 */
class BlockedRpcUrlError extends Error {
    /**
     * @param {string} [detail] - Why the URL was refused
     */
    constructor(detail) {
        super(`This RPC URL is not allowed: it must be a publicly reachable address (private, loopback and internal addresses are blocked).${detail ? ` (${detail})` : ''}`);
        this.name = 'BlockedRpcUrlError';
        this.code = 'RPC_URL_BLOCKED';
    }
}

/**
 * Whether the guard applies to this deployment.
 * @returns {boolean} False on self-hosted and development installs
 */
const isGuardEnabled = () => !isSelfHosted() && !isDevelopmentEnvironment();

/**
 * Extracts the IPv4 address embedded in an IPv4-mapped (::ffff:a.b.c.d) or NAT64 (64:ff9b::a.b.c.d) IPv6 address.
 * @param {string} ip - Normalized (as produced by the URL parser) IPv6 address
 * @returns {string|null} Dotted IPv4 address, or null if the address embeds none
 */
const embeddedIPv4 = (ip) => {
    const match = ip.match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (!match)
        return null;
    const high = parseInt(match[1], 16);
    const low = parseInt(match[2], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
};

/**
 * Whether an IP address is publicly routable.
 * @param {string} ip - IPv4 or IPv6 address (no brackets)
 * @returns {boolean} True only for a valid, public address
 */
const isPublicIp = (ip) => {
    const family = net.isIP(ip);
    if (!family)
        return false;

    if (family === 4)
        return !blockedRanges.check(ip, 'ipv4');

    // Normalize forms like ::ffff:127.0.0.1 to ::ffff:7f00:1 so the embedded address can be extracted
    let normalized;
    try {
        normalized = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    } catch (_) {
        return false;
    }

    const embedded = embeddedIPv4(normalized);
    if (embedded)
        return isPublicIp(embedded);

    return !blockedRanges.check(normalized, 'ipv6');
};

/**
 * Whether a hostname can only ever be internal, judging by its name alone.
 * @param {string} hostname - Lowercase hostname, no brackets
 * @returns {boolean} True if the name is internal
 */
const isInternalName = (hostname) => {
    const name = hostname.replace(/\.$/, '');
    if (name === 'localhost' || name === 'local' || name === 'internal')
        return true;
    if (INTERNAL_SUFFIXES.some(suffix => name.endsWith(suffix)))
        return true;
    // Single-label names only resolve through search domains or container DNS (e.g. `redis`, `soketi`)
    return !name.includes('.');
};

/** Hostnames whose DNS answers are checked at connection time. */
const guardedHostnames = new Set();
let lookupInstalled = false;

/**
 * Replaces `dns.lookup` with a version that refuses to resolve guarded hostnames to non-public addresses.
 * All other hostnames (Redis, Soketi, Stripe, ...) go through the original function untouched.
 * Idempotent.
 */
const installLookupGuard = () => {
    if (lookupInstalled)
        return;
    lookupInstalled = true;

    const originalLookup = dns.lookup;

    dns.lookup = function guardedLookup(hostname, options, callback) {
        if (typeof options === 'function') {
            callback = options;
            options = {};
        }
        else if (typeof options === 'number')
            options = { family: options };
        else if (!options)
            options = {};

        if (typeof hostname !== 'string' || !guardedHostnames.has(hostname.toLowerCase().replace(/\.$/, '')))
            return originalLookup.call(dns, hostname, options, callback);

        return originalLookup.call(dns, hostname, { ...options, all: true }, (error, addresses) => {
            if (error)
                return callback(error);

            const blocked = addresses.find(({ address }) => !isPublicIp(address));
            if (blocked)
                return callback(new BlockedRpcUrlError('host resolves to a non-public address'));

            if (options.all)
                return callback(null, addresses);
            callback(null, addresses[0].address, addresses[0].family);
        });
    };
};

/**
 * Checks that a user-supplied RPC URL does not target a private or internal address, and arms the
 * connection-time DNS check for its hostname. Call it before any server-side fetch of the URL.
 * Does nothing on self-hosted and development installs.
 *
 * @param {string} url - RPC URL (http, https, ws or wss)
 * @throws {BlockedRpcUrlError} If the URL is malformed, uses another protocol, or targets a non-public host
 */
const guardRpcUrl = (url) => {
    if (!isGuardEnabled())
        return;

    let parsed;
    try {
        parsed = new URL(url);
    } catch (_) {
        throw new BlockedRpcUrlError('invalid URL');
    }

    if (!ALLOWED_PROTOCOLS.includes(parsed.protocol))
        throw new BlockedRpcUrlError('unsupported protocol');

    // The URL parser already turns decimal/hex/octal IPv4 notations (2130706433, 0x7f.1...) into dotted form
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

    if (net.isIP(hostname)) {
        if (!isPublicIp(hostname))
            throw new BlockedRpcUrlError('non-public IP address');
        return;
    }

    if (isInternalName(hostname))
        throw new BlockedRpcUrlError('internal hostname');

    installLookupGuard();
    guardedHostnames.add(hostname.replace(/\.$/, ''));
};

module.exports = { guardRpcUrl, isPublicIp, isInternalName, isGuardEnabled, BlockedRpcUrlError };
