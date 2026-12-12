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

module.exports = { parseChannel };
