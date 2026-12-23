/**
 * @fileoverview Turns values read from a chain or from token metadata into typed values
 * (image address, link address, hex color) that templates can bind to attributes.
 * @module lib/safeMedia
 */

const IPFS_GATEWAY = 'https://ipfs.io/ipfs/';

/**
 * @param {string} value - Candidate address
 * @returns {string|null} The protocol of the address, or null if it does not parse
 */
const protocolOf = (value) => {
    try {
        return new URL(value).protocol;
    } catch (_) {
        return null;
    }
};

/**
 * @param {string} address - Image address, not markup
 * @param {string} ipfsGateway - Gateway prefix for ipfs:// addresses
 * @returns {string|null} A loadable image address, or null
 */
const fromAddress = (address, ipfsGateway) => {
    if (address.startsWith('ipfs://'))
        return `${ipfsGateway}${address.slice(7)}`;
    if (address.startsWith('data:image/') || ['http:', 'https:'].includes(protocolOf(address)))
        return address;
    return null;
};

/**
 * Builds the source of an `<img>` from an image value. SVG markup becomes a data address,
 * `<img>` markup is reduced to its source. Markup is parsed in a detached document.
 *
 * @param {*} value - Address, SVG markup or `<img>` markup
 * @param {string} [ipfsGateway] - Gateway prefix for ipfs:// addresses
 * @returns {string|null} Image source, or null if the value is not a displayable image
 */
export const toImageUrl = (value, ipfsGateway = IPFS_GATEWAY) => {
    if (typeof value !== 'string')
        return null;

    const source = value.trim();
    if (!source.startsWith('<'))
        return fromAddress(source, ipfsGateway);

    const element = new DOMParser().parseFromString(source, 'text/html').body.firstElementChild;

    if (element?.localName === 'img')
        return fromAddress((element.getAttribute('src') || '').trim(), ipfsGateway);

    if (element?.localName === 'svg') {
        const svg = new XMLSerializer().serializeToString(element);
        // encodeURIComponent throws on unpaired surrogates, the encoder round trip replaces them
        const wellFormed = new TextDecoder().decode(new TextEncoder().encode(svg));
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(wellFormed)}`;
    }

    return null;
};

/**
 * @param {*} value - Candidate link
 * @returns {string|null} The value if it is an http, https or ipfs address, otherwise null
 */
export const toLinkUrl = (value) => {
    if (typeof value !== 'string')
        return null;
    return ['http:', 'https:', 'ipfs:'].includes(protocolOf(value)) ? value : null;
};

/**
 * @param {*} value - Candidate color, without the leading `#`
 * @returns {string|null} The value if it is 3 to 8 hex digits, otherwise null
 */
export const toHexColor = (value) => {
    return typeof value === 'string' && /^[0-9a-f]{3,8}$/i.test(value) ? value : null;
};
