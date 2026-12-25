/**
 * @fileoverview Test fixture, loaded with `node --require` BEFORE lib/ssrfPreload.js so the preload wraps these stand-ins:
 * - dns.lookup answers from the TEST_DNS env variable (JSON: { hostname: [addresses] }), else the real resolver;
 * - when TEST_STUB_CONNECT is set, net.Socket#connect only records its arguments (nothing is ever dialed), which lets a
 *   test check that a "public" destination goes through without touching the internet;
 * - when TEST_STUB_FETCH is set, global fetch only records the options it receives;
 * - when TEST_FETCH_ALIAS is set ("name=address"), global fetch dials the address for URLs with that host name, so a
 *   local server can stand for a public one.
 * Records are exposed on globalThis.__calls.
 */

const dns = require('dns');
const net = require('net');

globalThis.__calls = { connect: [], fetch: [] };

const answers = JSON.parse(process.env.TEST_DNS || '{}');
const realLookup = dns.lookup;
dns.lookup = (hostname, options, callback) => {
    if (typeof options === 'function') {
        callback = options;
        options = {};
    }
    const answer = answers[hostname];
    if (!answer)
        return realLookup.call(dns, hostname, options, callback);
    const addresses = answer.map(address => ({ address, family: address.includes(':') ? 6 : 4 }));
    if (options.all)
        return process.nextTick(callback, null, addresses);
    process.nextTick(callback, null, addresses[0].address, addresses[0].family);
};

if (process.env.TEST_STUB_CONNECT) {
    net.Socket.prototype.connect = function (...args) {
        globalThis.__calls.connect.push(args.map(arg => typeof arg === 'function' ? 'cb' : arg));
        return this;
    };
}

if (process.env.TEST_STUB_FETCH) {
    globalThis.fetch = async (input, init) => {
        globalThis.__calls.fetch.push({ url: String(input), redirect: init && init.redirect });
        return new Response('{}');
    };
}

if (process.env.TEST_FETCH_ALIAS) {
    const [name, address] = process.env.TEST_FETCH_ALIAS.split('=');
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => realFetch(String(input).replace(`//${name}:`, `//${address}:`), init);
}
