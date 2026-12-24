/**
 * @fileoverview Caddy reverse proxy API endpoints.
 * Used by Caddy for on-demand TLS certificate provisioning.
 * @module api/caddy
 *
 * @route GET /validDomain - Check if domain should get SSL certificate
 */

const express = require('express');
const router = express.Router();
const db = require('../lib/firebase');
const { getAppDomain } = require('../lib/env');
const { isSelfHosted } = require('../lib/flags');
const { unmanagedError } = require('../lib/errors');

/**
 * Returns the part of a hostname in front of the app domain, for the app domain itself and names
 * exactly one label below it (not `a.b.example.com` nor `eviltryethernal.com`).
 * Case-insensitive, tolerates a trailing dot.
 * @param {string} domain - The hostname Caddy asks about
 * @param {string} [appDomain] - The configured app domain (e.g. `tryethernal.com`)
 * @returns {string|null} - '' for the app domain, the lowercased label for a direct subdomain, null otherwise
 */
const getAppDomainLabel = (domain, appDomain) => {
    if (!appDomain || typeof domain !== 'string')
        return null;

    /**
     * @param {string} host - Hostname to normalize
     * @returns {string} Trimmed, lowercased hostname without a trailing dot
     */
    const normalize = (host) => host.trim().toLowerCase().replace(/\.$/, '');
    const host = normalize(domain);
    const root = normalize(appDomain);
    if (!root)
        return null;

    if (host === root)
        return '';

    const suffix = `.${root}`;
    if (!host.endsWith(suffix))
        return null;

    const label = host.slice(0, -suffix.length);
    return label.length > 0 && !label.includes('.') ? label : null;
};

// Not explorers on a self-hosted install, but the app links to `app.` and both lead to the main domain
const SELF_HOSTED_APP_LABELS = ['', 'app', 'www'];

/**
 * Tells whether a name on the app domain can get a certificate. The hosted service accepts all of
 * them; a self-hosted install only the app's own names and the subdomains of existing explorers.
 * @param {string} label - As returned by getAppDomainLabel
 * @returns {Promise<boolean>} - True if a certificate can be issued
 */
const isAllowedAppDomainLabel = async (label) => {
    if (!isSelfHosted() || SELF_HOSTED_APP_LABELS.includes(label))
        return true;

    return !!await db.getPublicExplorerParamsBySlug(label);
};

/**
 * Checks if a domain has been registered.
 * This endpoint is used by Caddy to check if it should issue a SSL certificate.
 * @param {string} domain - The domain to check
 * @returns {Promise<boolean>} - True if the domain is registered, false otherwise
 */
router.get('/validDomain', async (req, res, next) => {
    try {
        const { domain } = req.query;
        if (!domain)
            throw new Error('Missing domain');

        // Self-hosted installs on a custom port have it in their app domain, but Caddy asks without it
        const label = getAppDomainLabel(domain, getAppDomain()?.split(':')[0]);
        if (label !== null && await isAllowedAppDomainLabel(label))
            return res.sendStatus(200);

        const isValid = await db.isValidExplorerDomain(domain);

        return isValid ? res.sendStatus(200) : res.sendStatus(400);
    } catch (error) {
        unmanagedError(error, req, next);
    }
});

module.exports = router;
