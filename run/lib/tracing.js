/**
 * @fileoverview Single rule for "is transaction tracing on" for a workspace.
 * Stored values: 'hardhat' (traces pushed by the client), 'other' (traces fetched by the server),
 * 'geth' (legacy public value), 'disabled', or null/undefined (never set). Only the first three mean "on".
 * @module lib/tracing
 */

const TRACING_ENABLED_VALUES = ['hardhat', 'other', 'geth'];

/**
 * Tracing mode given to new private workspaces: the browser/CLI pushes traces.
 */
const DEFAULT_PRIVATE_TRACING = 'hardhat';

/**
 * @param {string|null|undefined} tracing - Workspace tracing value
 * @returns {boolean} True when tracing is on ('disabled' and unset are off)
 */
const isTracingEnabled = tracing => TRACING_ENABLED_VALUES.includes(tracing);

/**
 * SQL expression (for Sequelize literals) that is true when the `tracing` column is on. Same rule as isTracingEnabled.
 */
const TRACING_ENABLED_SQL = `CASE WHEN tracing IN (${TRACING_ENABLED_VALUES.map(v => `'${v}'`).join(', ')}) THEN true ELSE false END`;

module.exports = { isTracingEnabled, DEFAULT_PRIVATE_TRACING, TRACING_ENABLED_SQL, TRACING_ENABLED_VALUES };
