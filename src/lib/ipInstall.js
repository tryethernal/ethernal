/**
 * @fileoverview Detection of explorer links that can't work on installs without a domain.
 * @module lib/ipInstall
 */

/**
 * Tells whether an explorer link is a subdomain of an IP address.
 * Explorers are served on a subdomain of the install's address, which an IP address can't have.
 * @param {string} url - Explorer URL
 * @returns {boolean} True if the link can't be opened
 */
export const isIpSubdomainUrl = (url) =>
    /^https?:\/\/[^.:/]+\.(\d{1,3}(\.\d{1,3}){3}(:\d+)?|[\da-f]*:[\da-f]*:[\da-f:.]*)$/i.test(url);
