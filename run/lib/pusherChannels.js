/**
 * @fileoverview Allow-list of real-time channel names that clients may subscribe to.
 * Every channel the backend publishes on (see lib/pusher.js callers) and the frontend
 * subscribes to (src/plugins/pusher.js) must be described here, anything else is refused.
 * @module lib/pusherChannels
 */

const NUMERIC_ID = /^\d{1,18}$/;
const TOKEN = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Channel types the application uses.
 * `scope` says what the channel is bound to; `params` lists the extra `key=value` segments
 * (besides the scope one) and whether they are required.
 */
const CHANNEL_TYPES = {
    'private-blocks': { scope: 'workspace', params: {} },
    'private-transactions': { scope: 'workspace', params: { address: false } },
    'private-processableTransactions': { scope: 'workspace', params: {} },
    'private-failedTransactions': { scope: 'workspace', params: {} },
    'private-contracts': { scope: 'workspace', params: { address: false } },
    'private-contractLog': { scope: 'workspace', params: { contract: true } },
    'private-accounts': { scope: 'workspace', params: {} },
    'private-tokens': { scope: 'workspace', params: {} },
    'private-nft': { scope: 'workspace', params: {} },
    'private-cache-block-events': { scope: 'workspace', params: {} },
    'private-cache-users': { scope: 'user', params: {} }
};

const SENTRY_PIPELINE_CHANNEL = 'private-sentry-pipeline';

/**
 * Channel types an anonymous visitor of a public explorer may subscribe to: the ones whose payload
 * (block numbers, transaction hashes/states/addresses, gas price, empty "something changed" signals)
 * is already shown by the public explorer pages. Explicit list: a new channel type is refused for
 * anonymous callers until it is added here.
 * Left out on purpose: private-accounts (imported accounts), private-processableTransactions and
 * private-failedTransactions (only used by the owner's browser sync, the latter carries a full receipt),
 * private-cache-users (user and billing data), private-sentry-pipeline.
 */
const ANONYMOUS_CHANNEL_TYPES = [
    'private-blocks',
    'private-transactions',
    'private-contracts',
    'private-contractLog',
    'private-tokens',
    'private-nft',
    'private-cache-block-events'
];

/**
 * Parses a channel name against the allow-list.
 * @param {*} channelName - Channel name sent by the client
 * @returns {{ kind: 'workspace', type: string, workspaceId: string }
 *   | { kind: 'user', type: string, userId: string }
 *   | { kind: 'sentry-pipeline', type: string }
 *   | null} The parsed channel, or null if the name is not an allowed channel
 */
const parseChannel = (channelName) => {
    if (typeof channelName !== 'string' || channelName.length > 512)
        return null;

    if (channelName === SENTRY_PIPELINE_CHANNEL)
        return { kind: 'sentry-pipeline', type: SENTRY_PIPELINE_CHANNEL };

    const [type, ...segments] = channelName.split(';');
    if (!Object.prototype.hasOwnProperty.call(CHANNEL_TYPES, type))
        return null;

    const definition = CHANNEL_TYPES[type];
    const values = {};
    for (const segment of segments) {
        const separator = segment.indexOf('=');
        if (separator < 1)
            return null;
        const key = segment.slice(0, separator);
        const value = segment.slice(separator + 1);
        if (Object.prototype.hasOwnProperty.call(values, key))
            return null;
        values[key] = value;
    }

    const scopeKey = definition.scope == 'workspace' ? 'workspace' : 'id';
    if (!NUMERIC_ID.test(values[scopeKey]))
        return null;

    for (const key of Object.keys(values)) {
        if (key == scopeKey)
            continue;
        if (!Object.prototype.hasOwnProperty.call(definition.params, key) || !TOKEN.test(values[key]))
            return null;
    }

    for (const [key, required] of Object.entries(definition.params)) {
        if (required && values[key] === undefined)
            return null;
    }

    return definition.scope == 'workspace' ?
        { kind: 'workspace', type, workspaceId: values.workspace } :
        { kind: 'user', type, userId: values.id };
};

/**
 * Tells whether an anonymous caller may be authorized for a parsed channel (before the workspace is checked).
 * @param {{ kind: string, type: string }|null} parsed - Result of parseChannel
 * @returns {boolean} True only for workspace channels of a type in the anonymous allow-list
 */
const isAnonymousChannel = (parsed) => !!parsed && parsed.kind == 'workspace' && ANONYMOUS_CHANNEL_TYPES.includes(parsed.type);

module.exports = { parseChannel, isAnonymousChannel };
