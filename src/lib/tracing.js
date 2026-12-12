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
