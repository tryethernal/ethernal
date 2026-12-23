/**
 * @fileoverview Resolution of redirect targets taken from the address.
 * @module lib/sameOriginUrl
 */

/**
 * Resolves a redirect target taken from the address against the current origin.
 * @param {string} path - Requested destination
 * @param {string} [explorerToken] - Demo explorer token to carry over
 * @returns {string} Absolute URL on the current origin, the overview page if the target is elsewhere or invalid
 */
export const sameOriginUrl = (path, explorerToken) => {
    const { origin } = window.location;
    let url = new URL('/overview', origin);

    // Not URL.canParse: the jsdom version the tests run on lacks it
    try {
        const target = new URL(path, origin);
        // The protocol check covers blob: URLs, whose origin is the one of the URL they wrap
        if (target.origin === origin && ['http:', 'https:'].includes(target.protocol))
            url = target;
    } catch (error) {
        if (!(error instanceof TypeError)) throw error;
    }

    if (explorerToken)
        url.searchParams.set('explorerToken', explorerToken);
    return url.href;
};
