/**
 * @fileoverview Credentials of the requests made from a public explorer page.
 * A public explorer is read anonymously: the API resolves it from the request host (or, for live updates,
 * from the workspace id). A visitor may still hold an `apiToken` in this origin's local storage (for example
 * after signing in through the demo migration modal); sending it without a workspace name makes the API refuse
 * the request, so credentials are chosen from the page being viewed, not from the presence of a token.
 * @module lib/publicExplorer
 */

/**
 * Tells whether the page being viewed is a public explorer.
 * This is the flag set by the public explorer setup (explorer found for the page host through
 * `/api/explorers/search`, public workspaces only), not something read from the explorer data: owner screens
 * (faucet settings...) also fill the explorer store with an explorer and its public workspace.
 * @param {Object} explorerStore - The explorer Pinia store
 * @returns {boolean} True if the public explorer setup has run for this page
 */
export const isPublicExplorerPage = (explorerStore) => !!explorerStore && explorerStore.isPublicPage === true;

/**
 * Turns a workspace-scoped request into its anonymous form, in place: removes the Bearer token, the user id
 * and the workspace name. A request is workspace-scoped when it carries a `workspace` or `firebaseUserId`
 * key in its params or in its `data` payload. Other requests (sign in, demo migration...) are left untouched.
 * @param {Object} config - Axios request config
 * @returns {boolean} True if the request was workspace-scoped and has been made anonymous
 */
export const anonymizeWorkspaceRequest = (config) => {
    const scopeKeys = ['workspace', 'firebaseUserId'];
    const isObject = (value) => !!value && typeof value === 'object';
    const holders = [config.params, isObject(config.data) ? config.data.data : null].filter(isObject);
    const scoped = holders.filter(holder => scopeKeys.some(key => key in holder));

    if (!scoped.length)
        return false;

    scoped.forEach(holder => scopeKeys.forEach(key => delete holder[key]));
    if (config.headers)
        delete config.headers['Authorization'];

    return true;
};
