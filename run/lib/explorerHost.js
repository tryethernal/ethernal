/**
 * @fileoverview Resolves a public explorer from the host a request was made on.
 * Used so public explorers are identified by the domain they are served on,
 * instead of the browser being handed the admin user id and workspace name.
 * @module lib/explorerHost
 */

const { getAppDomain } = require('./env');
const db = require('./firebase');

/**
 * Finds the explorer served on a domain: first as a `<slug>.<app domain>` subdomain, then as a custom domain.
 * Returns null for the app domain itself.
 *
 * @param {string} domain - Host name (and port, if any) as seen by the browser
 * @returns {Promise<Object|null>} The explorer (with admin, workspace and subscription) or null
 */
const findExplorerByDomain = async (domain) => {
    const appDomain = getAppDomain();
    if (!domain || domain === appDomain)
        return null;

    let explorer;
    if (domain.endsWith(appDomain)) {
        const slug = domain.split(`.${appDomain}`)[0];
        explorer = await db.getPublicExplorerParamsBySlug(slug);
    }

    if (!explorer)
        explorer = await db.getPublicExplorerParamsByDomain(domain); // Returns null if the explorer plan doesn't have the "customDomain" capability

    return explorer;
};

/**
 * Reads the host a request was originally made to.
 * Prefers the headers set by the reverse proxy (same ones used for the etherscan-compatible endpoints), then falls back to Host.
 *
 * @param {Object} req - Express request
 * @returns {string|null} The first host found, or null
 */
const getRequestHost = (req) => {
    const host = req.headers['apx-incoming-host'] || req.headers['x-forwarded-host'] || req.headers['host'];
    return host ? String(host).split(',')[0].trim() : null;
};

module.exports = { findExplorerByDomain, getRequestHost };
