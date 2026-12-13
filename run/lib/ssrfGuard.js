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
const { isPublicIp, isInternalName, checkUrl } = require('./ssrfPolicy');

const ALLOWED_PROTOCOLS = ['http:', 'https:', 'ws:', 'wss:'];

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

    const result = checkUrl(url, ALLOWED_PROTOCOLS);
    if (result.reason)
        throw new BlockedRpcUrlError(result.reason);

    // IP literals are fully checked by the static check, there is no DNS answer to watch for them
    if (net.isIP(result.hostname))
        return;

    installLookupGuard();
    guardedHostnames.add(result.hostname);
};

/**
 * Same as `guardRpcUrl`, and also resolves the hostname once now, so a name that currently points at a private
 * address is refused before the URL is handed to another machine (the PM2 machine connects on its own).
 * A name that does not resolve is not refused here: nothing can connect to it, and the connecting side checks again.
 *
 * @param {string} url - RPC URL (http, https, ws or wss)
 * @returns {Promise<void>}
 * @throws {BlockedRpcUrlError} If the URL is malformed, uses another protocol, or targets a non-public host
 */
const guardRpcUrlResolved = async (url) => {
    guardRpcUrl(url);

    if (!isGuardEnabled())
        return;

    const { hostname } = checkUrl(url, ALLOWED_PROTOCOLS);
    if (net.isIP(hostname))
        return;

    // dns.lookup is the guarded one for this hostname, since guardRpcUrl registered it
    await new Promise((resolve, reject) => {
        dns.lookup(hostname, { all: true }, (error) => error instanceof BlockedRpcUrlError ? reject(error) : resolve());
    });
};

module.exports = { guardRpcUrl, guardRpcUrlResolved, isPublicIp, isInternalName, isGuardEnabled, BlockedRpcUrlError };
