/**
 * @fileoverview Single rule for "is transaction tracing on" for a workspace (mirror of run/lib/tracing.js).
 * Pure ES module (no dependency) so it can be bundled into the block syncer web worker.
 * Stored values: 'hardhat' (traces pushed by the client), 'other' (traces fetched by the server),
 * 'geth' (legacy public value), 'disabled', or null/undefined (never set). Only the first three mean "on".
 * The explorer endpoint sends public workspaces' tracing as a boolean (already applying this rule).
 * @module lib/tracing
 */

const TRACING_ENABLED_VALUES = ['hardhat', 'other', 'geth'];

/**
 * @param {string|boolean|null|undefined} tracing - Workspace tracing value
 * @returns {boolean} True when tracing is on ('disabled' and unset are off)
 */
export const isTracingEnabled = tracing => tracing === true || TRACING_ENABLED_VALUES.includes(tracing);

/**
 * Browser sync pushes traces of a private workspace when tracing is 'hardhat' or 'other'.
 * ('other' means the server fetches traces, which it only does for public explorers, so for a private workspace the client has to.)
 *
 * @param {string|null|undefined} tracing - Workspace tracing value
 * @returns {boolean} True when browser sync should push traces
 */
export const shouldPushTraces = tracing => tracing === 'hardhat' || tracing === 'other';

const UNSUPPORTED_MESSAGE = /debug_traceTransaction.*(does not exist|not (supported|enabled|available|found))|tracer.*(not (found|supported|available)|unsupported)|unknown tracer/i;
const METHOD_NOT_FOUND = -32601;

/**
 * Tells a node that can't trace at all (method or callTracer missing) from a temporary failure (timeout, dropped
 * connection, transaction not known yet). Asking such a node again can't succeed.
 * Handles ethers' wrapped JSON-RPC errors, which carry the node's own error in `error`.
 *
 * @param {Error} error - Error thrown by the debug_traceTransaction call
 * @returns {boolean} True when the node definitively doesn't support the call
 */
export const isTraceUnsupportedError = error => {
    if (!error)
        return false;

    const inner = error.error || {};
    if (error.code === METHOD_NOT_FOUND || inner.code === METHOD_NOT_FOUND)
        return true;

    return UNSUPPORTED_MESSAGE.test(`${error.message || ''} ${inner.message || ''}`);
};
