/** @fileoverview Links from demo emails to the existing claim flow. */
const { encode, decode } = require('./crypto');
const { getAppDomain } = require('./env');

/**
 * @param {number} explorerId - Demo being kept
 * @returns {string} Link for the demo recipient
 * @throws {Error} If the email has no demo to link to
 */
const demoClaimUrl = explorerId => {
    if (!explorerId)
        throw new Error('Cannot build the migration link: no explorer.');
    const token = encode({ explorerId, purpose: 'demo-claim' });
    return `https://app.${getAppDomain()}/?explorerToken=${token}`;
};

/**
 * @param {string} token - Signed link parameter
 * @returns {object|null} Verified claim or null for an invalid link
 * @throws {Error} On unexpected signing configuration errors
 */
const readDemoClaim = token => {
    if (typeof token !== 'string')
        return null;
    try {
        return decode(token);
    } catch (error) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError')
            return null;
        throw error;
    }
};

/**
 * @param {object} explorer - Stored demo including its original branding
 * @param {object|null} claim - Verified link
 * @returns {boolean} Whether the link came from an email for this demo
 */
const matchesDemoClaim = (explorer, claim) => {
    if (!claim || claim.explorerId !== explorer.id)
        return false;
    if (claim.purpose)
        return claim.purpose === 'demo-claim';

    // Older reminders were signed days after the original banner, without a purpose.
    const original = readDemoClaim(explorer.themes?.banner?.match(/data-jwt="([^"]+)"/)?.[1]);
    return original?.explorerId === explorer.id && claim.iat > original.iat;
};

module.exports = { demoClaimUrl, readDemoClaim, matchesDemoClaim };
