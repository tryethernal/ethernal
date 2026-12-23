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
    // An address starting with `//` has no protocol of its own, load it over https
    const resolved = address.startsWith('//') ? `https:${address}` : address;
    if (resolved.startsWith('data:image/') || ['http:', 'https:'].includes(protocolOf(resolved)))
        return resolved;
    return null;
};

/**
 * @param {Element} element - Element using the prefix
 * @param {string} prefix - Namespace prefix
 * @returns {boolean} Whether the element or one of its ancestors declares the prefix
 */
const isDeclared = (element, prefix) => {
    if (prefix === 'xml' || prefix === 'xmlns')
        return true;
    for (let node = element; node; node = node.parentElement)
        if (node.getAttribute(`xmlns:${prefix}`))
            return true;
    return false;
};

/**
 * @param {string} name - Qualified name
 * @returns {string|null} The namespace prefix of the name, or null
 */
const prefixOf = (name) => name.includes(':') ? name.split(':')[0] : null;

/**
 * Removes what the HTML parser accepts but an SVG document does not allow: comments
 * (which may contain `--`), and elements or attributes with an undeclared prefix.
 *
 * @param {Element} svg - Root of the parsed SVG, modified in place
 */
const prepareForXml = (svg) => {
    const comments = svg.ownerDocument.createNodeIterator(svg, NodeFilter.SHOW_COMMENT);
    for (let comment = comments.nextNode(); comment; comment = comments.nextNode())
        comment.remove();

    for (const element of [svg, ...svg.querySelectorAll('*')]) {
        const elementPrefix = prefixOf(element.localName);
        if (elementPrefix && !isDeclared(element, elementPrefix)) {
            element.remove();
            continue;
        }
        // The HTML parser ignores a default namespace, even a wrong one: the serializer adds the right one
        if (element.getAttribute('xmlns') !== element.namespaceURI)
            element.removeAttribute('xmlns');
        // Attributes the HTML parser already gave a namespace (xlink:href, xml:space) are fine
        for (const { name, value, namespaceURI } of [...element.attributes]) {
            const prefix = prefixOf(name);
            if (!namespaceURI && prefix && (!isDeclared(element, prefix) || (prefix === 'xmlns' && !value)))
                element.removeAttribute(name);
        }
    }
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
        prepareForXml(element);
        const svg = new XMLSerializer().serializeToString(element);
        // encodeURIComponent throws on unpaired surrogates, the encoder round trip replaces them
        const wellFormed = new TextDecoder().decode(new TextEncoder().encode(svg));
        // An <img> would show a broken icon for a document that is not valid XML
        if (new DOMParser().parseFromString(wellFormed, 'image/svg+xml').getElementsByTagName('parsererror').length)
            return null;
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
 * @returns {string|null} The value as a string if it is 3 to 8 hex digits, otherwise null
 */
export const toHexColor = (value) => {
    // Token metadata may hold the digits as a number (112233)
    const color = typeof value === 'number' ? String(value) : value;
    return typeof color === 'string' && /^[0-9a-f]{3,8}$/i.test(color) ? color : null;
};
