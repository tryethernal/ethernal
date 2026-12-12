/**
 * @fileoverview Address policy shared by every server-side fetch of a URL that someone else controls
 * (RPC URLs, NFT metadata URLs...): which addresses and names are public, and which are not.
 * Dependency free (Node core only). Enforcement lives with the callers: see lib/ssrfGuard.js (RPC URLs)
 * and lib/safeFetch.js (metadata URLs), and pm2-server/lib/ssrfPreload.js (the PM2 machine).
 *
 * pm2-server/lib/ssrfPolicy.js is a byte-identical copy of this file (the PM2 image is built from pm2-server/ only).
 * Change both together: tests/lib/ssrfPolicyCopy.test.js fails when they differ.
 *
 * @module lib/ssrfPolicy
 */

const net = require('net');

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

/**
 * Static check of a URL: protocol, IP literal, internal hostname. Does not resolve DNS.
 * @param {string} url - URL to check
 * @param {Array<string>} allowedProtocols - Protocols the caller accepts, e.g. ['http:', 'https:']
 * @returns {{ hostname: string }|{ reason: string }} The lowercase hostname (no brackets, no trailing dot) of an
 *   acceptable URL whose name still has to be checked when it is resolved, or the reason the URL is refused
 */
const checkUrl = (url, allowedProtocols) => {
    let parsed;
    try {
        parsed = new URL(url);
    } catch (_) {
        return { reason: 'invalid URL' };
    }

    if (!allowedProtocols.includes(parsed.protocol))
        return { reason: 'unsupported protocol' };

    // The URL parser already turns decimal/hex/octal IPv4 notations (2130706433, 0x7f.1...) into dotted form
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

    if (net.isIP(hostname))
        return isPublicIp(hostname) ? { hostname } : { reason: 'non-public IP address' };

    if (isInternalName(hostname))
        return { reason: 'internal hostname' };

    return { hostname: hostname.replace(/\.$/, '') };
};

module.exports = { isPublicIp, isInternalName, checkUrl };
