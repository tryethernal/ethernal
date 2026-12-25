/**
 * @fileoverview Size limit for the HTTP replies read from RPC nodes: clients buffer a whole reply before parsing it,
 * so its size has to be bounded.
 * Applied by lib/ssrfPreload.js to global `fetch`, which is how the sync process and the log listeners call an RPC.
 * WebSocket RPCs are limited by their library, and each process has a heap limit (lib/pm2.js).
 *
 * @module pm2-server/lib/replyLimit
 */

// Far above what sync reads: blocks with transaction hashes only, and filtered logs
const MAX_REPLY_BYTES = 32 * 1024 * 1024;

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
 * Same response, whose body fails (and drops the connection) once more than the limit has been received.
 * Bytes are counted after decompression.
 * @param {Response} response - Response of `fetch`
 * @returns {Response}
 */
const limitReply = (response) => {
    if (!response.body)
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

module.exports = { limitReply };
