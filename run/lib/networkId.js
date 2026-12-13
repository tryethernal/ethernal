/**
 * @fileoverview Validation of network ids (chain ids) sent by a browser for a private workspace.
 * @module lib/networkId
 */

/**
 * Normalizes a client-sent network id to the string stored on a workspace.
 * Only a positive integer is accepted, given as a number or as a string of digits without a leading zero.
 *
 * @param {*} value - Value sent by the client
 * @returns {string|null} The id as a string, or null if it isn't a positive integer (missing, 0, negative, decimal, hex, garbage)
 */
const parseClientNetworkId = (value) => {
    if (typeof value === 'number')
        return Number.isSafeInteger(value) && value > 0 ? String(value) : null;

    if (typeof value === 'string' && /^[1-9]\d{0,17}$/.test(value))
        return value;

    return null;
};

module.exports = { parseClientNetworkId };
