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
    const name = space === 'loopback' ? 'loopback-network' : space === 'local' ? 'local-network' : null;
    if (!name || !navigator.permissions?.query) return 'unsupported';
    if (getAddressSpace(window.location.href) !== 'public') return 'unsupported';

    try {
        const status = await navigator.permissions.query({ name });
        return status.state;
    } catch {
        // Unknown permission name: the browser has no LNA permission.
        return 'unsupported';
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
