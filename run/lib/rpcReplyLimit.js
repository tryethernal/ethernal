/**
 * @fileoverview Size limit for the replies of RPC and beacon nodes: clients buffer a whole reply before parsing it,
 * so its size has to be bounded.
 *
 * - ethers: requiring this module replaces the HTTP transport of ethers, which has no limit of its own.
 * - our own `fetch` calls use `limitedFetch`; `node-fetch` calls pass `size: MAX_REPLY_BYTES`.
 * - our own WebSockets are opened with `webSocketOptions()`. viem goes through them too (models/workspace), as its
 *   websocket transport takes no limit; its HTTP transport has its own (10 MB).
 * - ethers copies replies into the message of its errors, which gets logged and stored: long values are cut.
 *
 * All of this is off on self-hosted installs, which talk to their owner's node (beacon nodes excepted).
 *
 * @module lib/rpcReplyLimit
 */

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { parse } = require('url');
const geturl = require('@ethersproject/web/lib/geturl');
const { Logger } = require('@ethersproject/logger');
const { isSelfHosted } = require('./flags');

// Same limit as viem's HTTP transport. Full blocks and traces are a few MB, and the smallest workers have 1 GB of memory
const MAX_REPLY_BYTES = 10 * 1024 * 1024;

// Longest string (or byte array) kept in an ethers error
const MAX_ERROR_TEXT = 16 * 1024;

/**
 * Error given to the reader of an oversized reply.
 */
class ReplyTooLargeError extends Error {
    constructor() {
        super(`RPC reply is larger than ${MAX_REPLY_BYTES / 1024 / 1024} MB, reading stopped.`);
        this.name = 'ReplyTooLargeError';
        this.code = 'RPC_REPLY_TOO_LARGE';
    }
}

/**
 * @param {*} value
 * @returns {*} The value, cut if it is a too long string or byte array
 */
const cut = (value) => {
    if (typeof value == 'string' && value.length > MAX_ERROR_TEXT)
        return `${value.slice(0, MAX_ERROR_TEXT)}... (${value.length} characters)`;
    if (value instanceof Uint8Array && value.length > MAX_ERROR_TEXT)
        return value.slice(0, MAX_ERROR_TEXT);
    return value;
};

/**
 * @param {Error} error
 * @returns {Error} Same error, with properties that can all be written
 */
const writableCopy = (error) => {
    const copy = Object.create(Object.getPrototypeOf(error));
    for (const key of Object.getOwnPropertyNames(error))
        Object.defineProperty(copy, key, {
            value: error[key], writable: true, configurable: true,
            enumerable: Object.prototype.propertyIsEnumerable.call(error, key)
        });
    return copy;
};

/**
 * Cuts what an error carries of a reply.
 * @param {*} error
 * @returns {*} The same error, or a copy of it if it had a read-only value to cut (ethers' websocket errors)
 */
const shortenError = (error) => {
    if (isSelfHosted() || !(error instanceof Error))
        return error;

    let short = error;
    for (const key of new Set([...Object.keys(error), 'message', 'stack'])) {
        let value = short[key];
        if (value instanceof Error)
            value = shortenError(value);
        else {
            // A JSON-RPC error can carry any structure as `data`
            if (key == 'data' && value && typeof value == 'object') {
                const text = JSON.stringify(value);
                if (text.length > MAX_ERROR_TEXT)
                    value = text;
            }
            value = cut(value);
        }
        if (value !== short[key]) {
            if (Object.getOwnPropertyDescriptor(short, key)?.writable === false)
                short = writableCopy(short);
            short[key] = value;
        }
    }
    return short;
};

// Every ethers error is built here, its message from these parameters
const makeError = Logger.prototype.makeError;
Logger.prototype.makeError = function(message, code, params) {
    if (isSelfHosted() || !params)
        return makeError.call(this, message, code, params);

    const short = {};
    for (const [key, value] of Object.entries(params))
        short[key] = value instanceof Error ? shortenError(value) : cut(value);
    return makeError.call(this, message, code, short);
};

/**
 * @returns {Object} Options of `new WebSocket()` for an RPC: a longer message closes the connection
 */
const webSocketOptions = () => isSelfHosted() ? {} : { maxPayload: MAX_REPLY_BYTES };

/**
 * `fetch` whose response body fails (and drops the connection) once more than the limit has been received.
 * Bytes are counted after decompression.
 * @param {string} url
 * @param {Object} init - Options of `fetch`
 * @returns {Promise<Response>}
 */
const limitedFetch = async (url, init) => {
    const response = await fetch(url, init);
    if (isSelfHosted() || !response.body)
        return response;

    let received = 0;
    const counter = new TransformStream({
        transform(chunk, controller) {
            received += chunk.byteLength;
            if (received > MAX_REPLY_BYTES)
                controller.error(new ReplyTooLargeError());
            else
                controller.enqueue(chunk);
        }
    });

    return new Response(response.body.pipeThrough(counter), {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
    });
};

const unlimitedGetUrl = geturl.getUrl;

/**
 * Replacement of ethers' `getUrl`: same request and same result, with a limited body.
 * The URL is read with `url.parse` like ethers does (lib/ssrfGuard checks that reading).
 * @param {string} href
 * @param {Object} [options] - `method`, `headers`, `body`, `allowGzip`
 * @returns {Promise<{statusCode: number, statusMessage: string, headers: Object, body: Uint8Array|null}>}
 */
const limitedGetUrl = (href, options = {}) => {
    if (isSelfHosted())
        return unlimitedGetUrl(href, options);

    return new Promise((resolve, reject) => {
        const { protocol, hostname, port, pathname, search } = parse(href);
        const client = { 'http:': http, 'https:': https }[protocol];
        if (!client)
            return reject(new Error(`Unsupported protocol ${protocol}`));

        const headers = Object.assign({}, options.headers);
        if (options.allowGzip)
            headers['accept-encoding'] = 'gzip';

        const request = client.request({
            protocol,
            hostname: hostname || '',
            port: port || '',
            path: (pathname || '') + (search || ''),
            method: options.method || 'GET',
            headers
        });
        request.on('error', reject);
        request.on('response', (response) => {
            const chunks = [];
            let received = 0;

            response.on('error', reject);
            response.on('data', (chunk) => {
                received += chunk.length;
                if (received <= MAX_REPLY_BYTES)
                    return chunks.push(chunk);
                chunks.length = 0;
                reject(new ReplyTooLargeError());
                request.destroy();
            });
            response.on('end', () => {
                const flatHeaders = {};
                for (const [name, value] of Object.entries(response.headers))
                    flatHeaders[name] = Array.isArray(value) ? value.join(', ') : value;

                let body = chunks.length ? Buffer.concat(chunks) : null;
                try {
                    if (body && flatHeaders['content-encoding'] === 'gzip')
                        body = zlib.gunzipSync(body, { maxOutputLength: MAX_REPLY_BYTES });
                } catch (error) {
                    return reject(error.code == 'ERR_BUFFER_TOO_LARGE' ? new ReplyTooLargeError() : error);
                }

                resolve({
                    statusCode: response.statusCode,
                    statusMessage: response.statusMessage,
                    headers: flatHeaders,
                    body: body && new Uint8Array(body)
                });
            });
        });

        if (options.body)
            request.write(Buffer.from(options.body));
        request.end();
    });
};

geturl.getUrl = limitedGetUrl;

module.exports = { MAX_REPLY_BYTES, limitedFetch, shortenError, webSocketOptions };
