/**
 * @fileoverview Cleans the HTML of an explorer banner down to text, links, images and basic
 * formatting. src/lib/sanitizeBanner.js applies the same rules before display: both are
 * checked against tests/fixtures/bannerCases.json.
 *
 * @module lib/sanitizeBanner
 */

const ALLOWED_TAGS = ['a', 'span', 'img', 'b', 'strong', 'i', 'em', 'br', '#text'];

/**
 * Reads the protocol of an address.
 * @param {string} value - Address to read
 * @returns {string|null} Protocol with its colon, null if the address isn't absolute
 */
const protocolOf = (value) => {
    try {
        return new URL(value).protocol;
    } catch (error) {
        return null;
    }
};

/**
 * Checks that a value only holds digits.
 * @param {string} value - Value to check
 * @returns {boolean} Whether it does
 */
const isNumber = (value) => /^\d+$/.test(value);

/** Attributes each element may carry, with the test their value must pass */
const ATTRIBUTE_RULES = {
    a: {
        href: value => value === '#' || ['http:', 'https:', 'mailto:'].includes(protocolOf(value)),
        target: value => value.toLowerCase() === '_blank'
    },
    img: {
        src: value => protocolOf(value) === 'https:',
        alt: () => true,
        width: isNumber,
        height: isNumber,
        style: () => true
    }
};

/** Used by the demo banner to open the migration window: only demo explorers may carry them */
const MIGRATION_LINK_RULES = {
    'data-vue-action': value => value === 'openMigrationModal',
    'data-jwt': () => true
};

const ALLOWED_ATTR = [
    ...Object.keys(ATTRIBUTE_RULES.a),
    ...Object.keys(ATTRIBUTE_RULES.img),
    ...Object.keys(MIGRATION_LINK_RULES)
];

const MAX_BANNER_LENGTH = 2000;

/** Thrown for a banner over the length limit. The message is shown to the explorer owner. */
class BannerTooLongError extends Error {
    constructor() {
        super(`The banner can't be longer than ${MAX_BANNER_LENGTH.toLocaleString('en-US')} characters.`);
        this.name = 'BannerTooLongError';
    }
}

let purifier;
let migrationLinkAllowed = false;

/**
 * Keeps only the pixel width and height of an inline style.
 * @param {CSSStyleDeclaration} style - Parsed style of the element
 * @returns {string} Style attribute value, empty if nothing is kept
 */
const pixelDimensions = (style) => ['width', 'height']
    .filter(property => /^\d+(\.\d+)?px$/.test(style[property]))
    .map(property => `${property}:${style[property]}`)
    .join(';');

/**
 * Builds the purifier on first use, so that only processes saving a banner load a DOM.
 * @returns {Object} DOMPurify instance
 */
const getPurifier = () => {
    if (purifier)
        return purifier;

    const { JSDOM } = require('jsdom');
    const instance = require('dompurify')(new JSDOM('').window);
    // An unsupported DOM would return the input untouched
    if (!instance.isSupported)
        throw new Error('Cannot clean the explorer banner: DOMPurify is not supported.');

    instance.addHook('uponSanitizeAttribute', (node, data) => {
        const tag = node.nodeName.toLowerCase();
        const rules = tag === 'a' && migrationLinkAllowed ?
            { ...ATTRIBUTE_RULES.a, ...MIGRATION_LINK_RULES } :
            ATTRIBUTE_RULES[tag] || {};

        data.keepAttr = Object.prototype.hasOwnProperty.call(rules, data.attrName) && rules[data.attrName](data.attrValue);

        if (data.keepAttr && data.attrName === 'target')
            data.attrValue = '_blank';
        if (data.keepAttr && data.attrName === 'style') {
            data.attrValue = pixelDimensions(node.style);
            data.keepAttr = !!data.attrValue;
        }
    });
    instance.addHook('afterSanitizeAttributes', node => {
        if (node.nodeName === 'A' && node.getAttribute('target'))
            node.setAttribute('rel', 'noopener noreferrer');
    });

    purifier = instance;
    return purifier;
};

/**
 * Cleans an explorer banner.
 * @param {*} banner - Banner as submitted or stored
 * @param {Object} [options]
 * @param {boolean} [options.allowMigrationLink=false] - Keep the demo banner's migration link attributes
 * @returns {string} Safe HTML, empty if the banner isn't a string
 * @throws {BannerTooLongError} If the banner is over the length limit, before or after cleaning
 */
const sanitizeBanner = (banner, { allowMigrationLink = false } = {}) => {
    if (typeof banner !== 'string')
        return '';

    // Checked before parsing, which takes much longer as the banner grows
    if (banner.length > MAX_BANNER_LENGTH)
        throw new BannerTooLongError();

    const purify = getPurifier();
    migrationLinkAllowed = !!allowMigrationLink;
    // Unpaired surrogates become U+FFFD first: the parser behind jsdom throws on some of them
    const cleaned = purify.sanitize(Buffer.from(banner, 'utf8').toString('utf8'), {
        ALLOWED_TAGS,
        ALLOWED_ATTR,
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false
    });

    // Cleaning can lengthen a banner (& becomes &amp;): what is stored must pass this check when saved again
    if (cleaned.length > MAX_BANNER_LENGTH)
        throw new BannerTooLongError();

    return cleaned;
};

module.exports = { sanitizeBanner, BannerTooLongError };
