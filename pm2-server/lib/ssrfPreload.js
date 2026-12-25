/**
 * @fileoverview Outbound address guard for the PM2 machine, loaded into every Node process that runs on it
 * (`NODE_OPTIONS=--require /app/lib/ssrfPreload.js`, see Dockerfile.pm2): the PM2 daemon, this server, the
 * per-explorer sync process (ethernal-light) and the Orbit/OP log listeners.
 *
 * Those processes connect to RPC URLs stored by customers. Without a check, a URL that points (or later resolves, or
 * redirects) to loopback, the Fly private network (fdaa::/16, `.internal`, `.flycast`), RFC 1918 ranges or cloud metadata
 * would be connected to from inside the private network.
 *
 * What it does, with the address policy of the backend (lib/ssrfPolicy.js, an identical copy):
 * - `dns.lookup` refuses any answer that is not a public address, and any name that can only be internal. Connection
 *   and check use the same lookup result, so DNS rebinding is covered. Every client (fetch, ws, http, https) resolves
 *   names through it.
 * - `net.Socket#connect` refuses IP literals that are not public (a literal never goes through a lookup).
 *   Unix sockets (the PM2 daemon) are not touched.
 * - global `fetch` never follows a redirect, and stops reading a reply past a size limit (lib/replyLimit.js).
 *
 * The hosts this machine legitimately talks to (the backend, ETHERNAL_HOST, and Redis, ETHERNAL_REDIS_URL) are exempt:
 * they live on the private network.
 *
 * Like the backend guard, it is off on self-hosted and development installs, where the RPC often sits on a private address.
 *
 * @module pm2-server/lib/ssrfPreload
 */

const dns = require('dns');
const net = require('net');
const { isPublicIp, isInternalName } = require('./ssrfPolicy');
const { limitReply } = require('./replyLimit');

const INSTALLED = Symbol.for('ethernal.pm2.ssrfPreload');
const SERVICE_URL_VARIABLES = ['ETHERNAL_HOST', 'ETHERNAL_REDIS_URL'];

/**
 * Error given to the caller of a refused connection. Same code as the backend guard, so logs can be searched alike.
 */
class BlockedDestinationError extends Error {
    /**
     * @param {string} destination - Host or address that was refused
     */
    constructor(destination) {
        super(`Connection refused: ${destination} is not a public address (private, loopback and internal destinations are blocked).`);
        this.name = 'BlockedDestinationError';
        this.code = 'RPC_URL_BLOCKED';
    }
}

/**
 * Lowercase host without brackets nor trailing dot.
 * @param {string} host
 * @returns {string}
 */
const normalizeHost = (host) => host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

/**
 * Hosts of the services this machine talks to (the backend and Redis).
 * @param {Object} env - Process environment
 * @returns {Set<string>} Normalized hostnames
 */
const serviceHosts = (env) => {
    const hosts = new Set();
    for (const variable of SERVICE_URL_VARIABLES) {
        if (!env[variable])
            continue;
        try {
            hosts.add(normalizeHost(new URL(env[variable]).hostname));
        } catch (_) {
            console.warn(`[ssrfPreload] ${variable} is not a valid URL, its host is not exempted.`);
        }
    }
    return hosts;
};

/**
 * Whether the guard applies to this process.
 * The same image is published for self-hosted installs, whose PM2 service usually syncs from a node on their own
 * network and gets no SELF_HOSTED flag from the installer. So the guard is opt-in by platform: it only runs on the
 * hosted service (Fly sets FLY_APP_NAME on every machine), and never on self-hosted or development installs.
 * @param {Object} env - Process environment
 * @returns {boolean} True only on the hosted service
 */
const isEnabled = (env) => !!env.FLY_APP_NAME && !env.SELF_HOSTED && env.NODE_ENV != 'development';

/**
 * Host a `net.Socket#connect` call is about to dial, if it is given as an IP literal.
 * Handles the forms net accepts: (options[, cb]), (port[, host][, cb]), (path[, cb]) and the normalized array
 * that net.createConnection and tls.connect pass internally.
 * @param {Array} args - Arguments of `connect`
 * @returns {string|null} The host, or null for unix sockets and when no host is given
 */
const connectHost = (args) => {
    let options = args[0];
    if (Array.isArray(options))
        options = options[0];

    if (options && typeof options == 'object')
        return options.path ? null : (typeof options.host == 'string' ? options.host : null);

    const isPort = typeof options == 'number' || (typeof options == 'string' && /^\d+$/.test(options));
    return isPort && typeof args[1] == 'string' ? args[1] : null;
};

/**
 * Wraps dns.lookup, net.Socket#connect and fetch. Idempotent.
 * @param {Object} env - Process environment
 */
const install = (env) => {
    if (globalThis[INSTALLED] || !isEnabled(env))
        return;
    globalThis[INSTALLED] = true;

    const exempt = serviceHosts(env);

    const originalLookup = dns.lookup;
    dns.lookup = function guardedLookup(hostname, options, callback) {
        if (typeof options == 'function') {
            callback = options;
            options = {};
        }
        else if (typeof options == 'number')
            options = { family: options };
        else if (!options)
            options = {};

        if (typeof hostname != 'string' || !hostname)
            return originalLookup.call(dns, hostname, options, callback);

        // IP literals need no resolution: connecting to one is checked by the connect wrapper below, and net also
        // looks them up when listening on an address, which must keep working
        const name = normalizeHost(hostname);
        if (exempt.has(name) || net.isIP(name))
            return originalLookup.call(dns, hostname, options, callback);

        if (isInternalName(name))
            return process.nextTick(callback, new BlockedDestinationError(hostname));

        return originalLookup.call(dns, hostname, { ...options, all: true }, (error, addresses) => {
            if (error)
                return callback(error);

            if (addresses.some(({ address }) => !isPublicIp(address)))
                return callback(new BlockedDestinationError(`${hostname} (resolves to a non-public address)`));

            if (options.all)
                return callback(null, addresses);
            callback(null, addresses[0].address, addresses[0].family);
        });
    };

    const originalConnect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function guardedConnect(...args) {
        const host = connectHost(args);
        if (host) {
            const name = normalizeHost(host);
            if (net.isIP(name) && !exempt.has(name) && !isPublicIp(name)) {
                const error = new BlockedDestinationError(host);
                process.nextTick(() => this.destroy(error));
                return this;
            }
        }
        return originalConnect.apply(this, args);
    };

    // A redirect would open a connection the caller never asked for; replies are size limited.
    // Exempt hosts (the backend) are left alone.
    const originalFetch = globalThis.fetch;
    if (typeof originalFetch == 'function') {
        globalThis.fetch = function guardedFetch(input, init) {
            let host = null;
            try {
                host = normalizeHost(new URL(typeof input == 'object' && input.url ? input.url : String(input)).hostname);
            } catch (_) {
                // Not a valid URL: fetch itself rejects it below
            }
            if (host && exempt.has(host))
                return originalFetch.call(this, input, init);
            return originalFetch.call(this, input, { ...init, redirect: 'error' }).then(limitReply);
        };
    }
};

install(process.env);

module.exports = { BlockedDestinationError };
