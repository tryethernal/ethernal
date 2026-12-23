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
 * On self-hosted installs the RPC (hardhat, anvil...) often legitimately lives on a private address next
 * to the backend, so private addresses are accepted there and only link-local ones (169.254.0.0/16,
 * fe80::/10) are refused, by the same two layers. The guard is off in development. The browser-to-localhost
 * flow of private explorers never goes through the backend and is not affected.
 *
 * @module lib/ssrfGuard
 */

const dns = require('dns');
const net = require('net');
const { isSelfHosted, isDevelopmentEnvironment } = require('./flags');
const { isPublicIp, isInternalName, checkUrl } = require('./ssrfPolicy');

const ALLOWED_PROTOCOLS = ['http:', 'https:', 'ws:', 'wss:'];

const linkLocalRanges = new net.BlockList();
linkLocalRanges.addSubnet('169.254.0.0', 16, 'ipv4'); // Also matches the IPv4-mapped IPv6 form
linkLocalRanges.addSubnet('fe80::', 10, 'ipv6');
linkLocalRanges.addSubnet('64:ff9b::a9fe:0', 112, 'ipv6'); // NAT64 form of 169.254.0.0/16

/**
 * Whether an IP address is link-local.
 * @param {string} ip - IPv4 or IPv6 address (no brackets)
 * @returns {boolean} True for a link-local address
 */
const isLinkLocalIp = (ip) => {
    const family = net.isIP(ip);
    return !!family && linkLocalRanges.check(ip, `ipv${family}`);
};

/**
 * Whether a guarded hostname may not resolve to this address.
 * @param {string} ip - IPv4 or IPv6 address
 * @returns {boolean} True if the connection must be refused
 */
const isRefusedAddress = (ip) => isSelfHosted() ? isLinkLocalIp(ip) : !isPublicIp(ip);

/**
 * Error thrown when an RPC URL targets an address that this install does not accept.
 * The message is safe to show to the user.
 */
class BlockedRpcUrlError extends Error {
    /**
     * @param {string} [detail] - Why the URL was refused
     */
    constructor(detail) {
        const rule = isSelfHosted() ?
            'link-local addresses (169.254.0.0/16, fe80::/10) are blocked' :
            'it must be a publicly reachable address (private, loopback and internal addresses are blocked)';
        super(`This RPC URL is not allowed: ${rule}.${detail ? ` (${detail})` : ''}`);
        this.name = 'BlockedRpcUrlError';
        this.code = 'RPC_URL_BLOCKED';
    }
}

/**
 * Whether only public addresses are accepted on this deployment.
 * @returns {boolean} False on self-hosted and development installs
 */
const isGuardEnabled = () => !isSelfHosted() && !isDevelopmentEnvironment();

/** Hostnames whose DNS answers are checked at connection time. */
const guardedHostnames = new Set();
let lookupInstalled = false;

/**
 * Replaces `dns.lookup` with a version that refuses to resolve guarded hostnames to refused addresses
 * (see isRefusedAddress).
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

            const blocked = addresses.find(({ address }) => isRefusedAddress(address));
            if (blocked)
                return callback(new BlockedRpcUrlError(`host resolves to a ${isSelfHosted() ? 'link-local' : 'non-public'} address`));

            if (options.all)
                return callback(null, addresses);
            callback(null, addresses[0].address, addresses[0].family);
        });
    };
};

/**
 * @param {string} url - URL to read
 * @returns {string} Lowercase hostname without brackets or trailing dot, '' if the string has none
 */
const hostnameOf = (url) => {
    try {
        return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    } catch (_) {
        return ''; // Not a URL: there is no host to check, and the connecting side reports the error
    }
};

/**
 * Checks a user-supplied RPC URL against the address rules of this install, and arms the
 * connection-time DNS check for its hostname. Call it before any server-side fetch of the URL.
 * On self-hosted installs only link-local targets are refused. Does nothing in development.
 *
 * @param {string} url - RPC URL (http, https, ws or wss)
 * @throws {BlockedRpcUrlError} If the URL targets a refused address; unless self-hosted, also if it is
 *   malformed or uses another protocol
 */
const guardRpcUrl = (url) => {
    if (isDevelopmentEnvironment())
        return;

    if (isGuardEnabled()) {
        const { reason } = checkUrl(url, ALLOWED_PROTOCOLS);
        if (reason)
            throw new BlockedRpcUrlError(reason);
    }

    const hostname = hostnameOf(url);
    if (!hostname)
        return;

    // There is no DNS answer to watch for an IP literal
    if (net.isIP(hostname)) {
        if (isRefusedAddress(hostname))
            throw new BlockedRpcUrlError('link-local IP address');
        return;
    }

    installLookupGuard();
    guardedHostnames.add(hostname);
};

/**
 * Same as `guardRpcUrl`, and also resolves the hostname once now, so a name that currently points at a refused
 * address is refused before the URL is handed to another machine (the PM2 machine connects on its own).
 * A name that does not resolve is not refused here: nothing can connect to it, and the connecting side checks again.
 *
 * @param {string} url - RPC URL (http, https, ws or wss)
 * @returns {Promise<void>}
 * @throws {BlockedRpcUrlError} In the same cases as `guardRpcUrl`, or if the name resolves to a refused address
 */
const guardRpcUrlResolved = async (url) => {
    guardRpcUrl(url);

    if (isDevelopmentEnvironment())
        return;

    const hostname = hostnameOf(url);
    if (!hostname || net.isIP(hostname))
        return;

    // dns.lookup is the guarded one for this hostname, since guardRpcUrl registered it
    await new Promise((resolve, reject) => {
        dns.lookup(hostname, { all: true }, (error) => error instanceof BlockedRpcUrlError ? reject(error) : resolve());
    });
};

module.exports = { guardRpcUrl, guardRpcUrlResolved, isPublicIp, isInternalName, isGuardEnabled, BlockedRpcUrlError };
