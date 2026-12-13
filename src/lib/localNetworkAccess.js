/**
 * @fileoverview Helpers for Chrome's Local Network Access (LNA) permission.
 * A public site (app.tryethernal.com) that talks to a node on the visitor's machine (localhost, 127.0.0.1)
 * or LAN triggers a browser permission prompt. While the prompt is open the request stays pending, and if it is
 * dismissed or blocked the request fails with a generic network error, the same one you get for a stopped node.
 * These helpers let the UI tell the two apart.
 * @module lib/localNetworkAccess
 */

import ipaddr from 'ipaddr.js';

const LOCAL_RANGES = ['private', 'linkLocal', 'uniqueLocal', 'carrierGradeNat'];

/**
 * Classifies the host of an RPC URL into the address space the browser uses for LNA checks.
 *
 * @param {string} url - RPC URL (http, https, ws or wss)
 * @returns {'loopback'|'local'|'public'|null} null if the URL cannot be parsed
 */
export function getAddressSpace(url) {
    let hostname;
    try {
        hostname = new URL(url).hostname.toLowerCase();
    } catch {
        return null;
    }

    if (hostname === 'localhost' || hostname.endsWith('.localhost')) return 'loopback';
    if (hostname.endsWith('.local')) return 'local';

    const bare = hostname.replace(/^\[|\]$/g, '');
    if (!ipaddr.isValid(bare)) return 'public';

    const range = ipaddr.parse(bare).range();
    if (range === 'loopback') return 'loopback';
    return LOCAL_RANGES.includes(range) ? 'local' : 'public';
}

/**
 * Reads the LNA permission that applies to an address space.
 * Never queries the legacy combined 'local-network-access' name (it crashes older Chrome versions).
 *
 * @param {'loopback'|'local'|'public'|null} space - Result of getAddressSpace
 * @returns {Promise<'granted'|'prompt'|'denied'|'unsupported'>} 'unsupported' when the browser has no such
 *   permission (Firefox, Safari, older Chrome), the target is not on the local network, or the page itself is
 *   served from a loopback or local origin (self-hosted and dev installs): then a failed request is a node
 *   problem, not a permission problem.
 */
export async function queryLnaPermission(space) {
    const status = await getLnaPermissionStatus(space);
    return status ? status.state : 'unsupported';
}

/**
 * Makes one request to the local RPC so the browser shows its Local Network Access prompt, then reads the
 * permission again. Must be called from a user gesture (a click handler): Chrome only shows the prompt for a
 * request made by the page itself, in response to a gesture, not for one made by a background worker.
 * The response is irrelevant: the request is sent without CORS (no preflight, opaque response) and its outcome is
 * read from the permission, not from the request. A request that fails (prompt refused or dismissed, node not
 * running) is therefore expected, and the new permission state is what tells the caller what happened.
 * A ws:// or wss:// RPC URL is requested over http(s): the permission is per address space, not per protocol.
 *
 * @param {string} url - RPC URL (http, https, ws or wss) of a node on the loopback or local network
 * @returns {Promise<'granted'|'prompt'|'denied'|'unsupported'>} The permission state after the request
 */
export async function requestLnaPermission(url) {
    const space = getAddressSpace(url);
    const target = new URL(url);
    if (target.protocol === 'ws:') target.protocol = 'http:';
    if (target.protocol === 'wss:') target.protocol = 'https:';
    // fetch() refuses a URL with credentials, and they are irrelevant to the permission
    target.username = '';
    target.password = '';

    // Done as soon as the prompt is answered: a node (or local proxy) that is slow to answer once access is allowed
    // must not hold up the caller. The request is then cancelled.
    const controller = new AbortController();
    const status = await getLnaPermissionStatus(space);
    let stopWaiting = () => {};
    const answered = new Promise(resolve => {
        if (!status) return;
        const listener = () => { if (status.state !== 'prompt') resolve(); };
        status.addEventListener('change', listener);
        stopWaiting = () => status.removeEventListener('change', listener);
    });
    const request = fetch(target.href, { mode: 'no-cors', targetAddressSpace: space, signal: controller.signal })
        // Expected to fail when the prompt is refused or dismissed, or the node is down: see above
        .catch(() => {});

    try {
        await Promise.race([request, answered]);
    } finally {
        stopWaiting();
        controller.abort();
    }
    return queryLnaPermission(space);
}

/**
 * Keeps a callback in sync with the LNA permission that applies to an address space: it is called with the
 * current state, then again whenever the user changes the permission (prompt answered, site settings edited).
 *
 * @param {'loopback'|'local'|'public'|null} space - Result of getAddressSpace
 * @param {function('granted'|'prompt'|'denied'|'unsupported'): void} onChange - Called with the permission state
 *   ('unsupported' under the same conditions as queryLnaPermission)
 * @returns {Promise<function(): void>} Stops the watching
 */
export async function watchLnaPermission(space, onChange) {
    const status = await getLnaPermissionStatus(space);
    if (!status) {
        onChange('unsupported');
        return () => {};
    }

    const listener = () => onChange(status.state);
    status.addEventListener('change', listener);
    onChange(status.state);
    return () => status.removeEventListener('change', listener);
}

/**
 * Opens the PermissionStatus of the LNA permission that applies to an address space.
 *
 * @param {'loopback'|'local'|'public'|null} space - Result of getAddressSpace
 * @returns {Promise<PermissionStatus|null>} null under the conditions where queryLnaPermission reports 'unsupported'
 */
async function getLnaPermissionStatus(space) {
    const name = space === 'loopback' ? 'loopback-network' : space === 'local' ? 'local-network' : null;
    if (!name || !navigator.permissions?.query) return null;
    if (getAddressSpace(window.location.href) !== 'public') return null;

    try {
        return await navigator.permissions.query({ name });
    } catch {
        // Unknown permission name: the browser has no LNA permission.
        return null;
    }
}

/**
 * Explains why an RPC check failed, using the permission state read after the failure.
 *
 * @param {'loopback'|'local'|'public'|null} space - Address space of the RPC URL
 * @param {'granted'|'prompt'|'denied'|'unsupported'} permissionAfter - Permission state after the failed request
 * @returns {'permission_denied'|'permission_not_granted'|'unreachable'|'rpc_error'}
 *   permission_denied: the browser is blocking local network access for this site.
 *   permission_not_granted: the browser asked and the prompt was dismissed or ignored.
 *   unreachable: local target, access allowed (or no LNA), but the node did not answer (not running, wrong port, CORS).
 *   rpc_error: remote target did not answer.
 */
export function classifyRpcFailure(space, permissionAfter) {
    if (space === 'public') return 'rpc_error';
    if (permissionAfter === 'denied') return 'permission_denied';
    if (permissionAfter === 'prompt') return 'permission_not_granted';
    return 'unreachable';
}
