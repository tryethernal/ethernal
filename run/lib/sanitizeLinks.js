/**
 * @fileoverview Limits the addresses of an explorer's custom links to web and email addresses.
 * src/lib/customLinkHref.js applies the same rule before display: both are checked against
 * tests/fixtures/linkUrlCases.json.
 *
 * @module lib/sanitizeLinks
 */

const ALLOWED_PROTOCOLS = ['http:', 'https:', 'mailto:'];

/**
 * Checks that an address leads to a web page or an email. One without a scheme counts as https.
 * @param {*} url - Address to check
 * @returns {boolean} Whether it does
 */
const isAllowedUrl = (url) => {
    if (typeof url !== 'string')
        return false;
    try {
        return ALLOWED_PROTOCOLS.includes(new URL(url, 'https://example.invalid').protocol);
    } catch (error) {
        if (error.code !== 'ERR_INVALID_URL')
            throw error;
        return false;
    }
};

/**
 * Empties the address of every link that isn't allowed, keeping the rest of the link.
 * @param {Array} links - Custom links as submitted or stored
 * @returns {Array} The links, those without an address and non-object entries untouched
 */
const sanitizeLinks = (links) => links.map(link => {
    // A new link row has no address yet
    if (!link || link.url === undefined || link.url === null || link.url === '' || isAllowedUrl(link.url))
        return link;
    return { ...link, url: '' };
});

module.exports = { sanitizeLinks };
