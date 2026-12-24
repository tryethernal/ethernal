/**
 * @fileoverview Links to the hosts of the running install.
 * @module lib/installUrl
 */

/**
 * Builds the address of an explorer with the protocol the app itself is served on: an install without SSL only
 * serves http.
 * @param {string} host - Explorer domain, with its port if any
 * @returns {string} The address
 */
export const installUrl = (host) => `${window.location.protocol}//${host}`;
