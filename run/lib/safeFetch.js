/**
 * @fileoverview Fetching of metadata documents (NFT token URIs) from URLs that come from the chain.
 * Such URLs are controlled by whoever deployed the contract, so the backend must only talk to public addresses:
 * the address policy is the one of lib/ssrfPolicy (shared with the RPC URL guard), applied by the agents to the
 * address the connection is actually made to (IP literals when the connection is created, names through their
 * DNS lookup, which also covers rebinding), on every redirect hop. Responses are limited in size and time.
 * Proxy environment variables are ignored (except in development).
 *
 * The address checks apply on every install, self-hosted included; only development turns them off.
 * This is independent of the RPC URL rules of lib/ssrfGuard: an RPC may be private, a metadata document may not.
 *
 * @module lib/safeFetch
 */

const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');
const axios = require('axios');
const logger = require('./logger');
const { isDevelopmentEnvironment } = require('./flags');
const { isPublicIp, checkUrl } = require('./ssrfPolicy');

const ALLOWED_PROTOCOLS = ['http:', 'https:'];
const MAX_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const TIMEOUT_MS = 15000;
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

/**
 * Builds a `dns.lookup` replacement that refuses any answer that is not a public address.
 * The returned function is what the connection uses to resolve the name, so the address checked is the address
 * connected to.
 * @returns {Function} Lookup function usable as the `lookup` option of http(s) agents
 */
const createGuardedLookup = () => function guardedLookup(hostname, options, callback) {
    if (typeof options === 'function') {
        callback = options;
        options = {};
    }
    else if (typeof options === 'number')
        options = { family: options };
    else if (!options)
        options = {};

    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error)
            return callback(error);

        if (addresses.some(({ address }) => !isPublicIp(address)))
            return callback(new Error('Metadata URL refused: host resolves to a non-public address'));

        if (options.all)
            return callback(null, addresses);
        callback(null, addresses[0].address, addresses[0].family);
    });
};

/**
 * Builds an agent that only connects to public addresses, whatever the request was made from: the check is done on
 * the host the agent is about to connect to, not on a reading of the URL.
 * @param {typeof http.Agent} Agent - http.Agent or https.Agent
 * @param {Function} lookup - Guarded lookup, for hosts that are names (IP literals are never looked up)
 * @returns {http.Agent} The agent
 */
const createGuardedAgent = (Agent, lookup) => new class extends Agent {
    createConnection(options, callback) {
        if (net.isIP(options.host) && !isPublicIp(options.host))
            return callback(new Error('Metadata URL refused: non-public IP address'));

        return super.createConnection(options, callback);
    }
}({ lookup });

let guardedAgents;

/**
 * @returns {{ httpAgent: http.Agent, httpsAgent: https.Agent }} Agents that only connect to public addresses
 */
const getGuardedAgents = () => {
    if (!guardedAgents) {
        const lookup = createGuardedLookup();
        guardedAgents = { httpAgent: createGuardedAgent(http.Agent, lookup), httpsAgent: createGuardedAgent(https.Agent, lookup) };
    }
    return guardedAgents;
};

/**
 * Fetches a metadata document from a URL supplied by the chain.
 * Only http(s). Redirects are followed manually, up to 5, and each hop goes through the same checks.
 * Never throws: a refused, failed, slow or oversized fetch gives `{}` and a warning in the logs.
 *
 * @param {string} url - http(s) URL of the document (ipfs:// is rewritten to a gateway URL by the caller)
 * @param {Object} [options]
 * @param {number} [options.timeout=15000] - Time limit for the whole fetch, redirects included, in milliseconds
 * @returns {Promise<Object|string>} The parsed document, or `{}` if it could not be fetched
 */
const fetchMetadata = async (url, { timeout = TIMEOUT_MS } = {}) => {
    const guardEnabled = !isDevelopmentEnvironment();
    const signal = AbortSignal.timeout(timeout);
    let current = url;

    try {
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            const check = checkUrl(current, ALLOWED_PROTOCOLS);
            if (check.reason && (guardEnabled || check.reason == 'invalid URL' || check.reason == 'unsupported protocol'))
                throw new Error(`Metadata URL refused: ${check.reason}`);

            const response = await axios.get(current, {
                maxRedirects: 0,
                timeout,
                signal,
                maxContentLength: MAX_RESPONSE_BYTES,
                maxBodyLength: MAX_RESPONSE_BYTES,
                validateStatus: status => status >= 200 && status < 400,
                // Direct connection: through a proxy, the proxy and not these agents would pick the address
                ...(guardEnabled ? { ...getGuardedAgents(), proxy: false } : {})
            });

            if (!REDIRECT_STATUSES.includes(response.status))
                return response.data;

            const location = response.headers && response.headers.location;
            if (!location)
                throw new Error('Redirect without a location');
            current = new URL(location, current).toString();
        }

        throw new Error('Too many redirects');
    } catch(error) {
        logger.warn('Metadata fetch failed', { location: 'lib.safeFetch.fetchMetadata', error: error.message });
        return {};
    }
};

module.exports = { fetchMetadata, createGuardedLookup };
