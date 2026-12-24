/**
 * @fileoverview Keeps an explorer's custom links to web and email addresses before display.
 * run/lib/sanitizeLinks.js applies the same rule on save.
 * @module lib/customLinkHref
 */

const ALLOWED_PROTOCOLS = ['http:', 'https:', 'mailto:'];

/**
 * Reads the address a custom link may point to. One without a scheme counts as https.
 * @param {*} url - Stored address
 * @returns {string|null} The address unchanged if it is allowed, otherwise null
 */
export const customLinkHref = (url) => {
    if (typeof url !== 'string')
        return null;
    // Not URL.canParse: the jsdom version the tests run on lacks it
    try {
        return ALLOWED_PROTOCOLS.includes(new URL(url, 'https://example.invalid').protocol) ? url : null;
    } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        return null;
    }
};
