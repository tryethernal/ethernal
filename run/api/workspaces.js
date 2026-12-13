/**
 * @fileoverview Workspace API endpoints.
 * Manages workspaces including token transfers, settings, and sync configuration.
 * @module api/workspaces
 *
 * @route GET /:id/tokenTransfers - Get workspace token transfers
 * @route PUT /:id - Update workspace settings
 * @route PUT /:id/rpcServer - Update RPC server
 * @route POST /:id/reset - Reset workspace data
 * @route DELETE /:id - Delete workspace
 */

const express = require('express');
const workspaceAuthMiddleware = require('../middlewares/workspaceAuth');
const authMiddleware = require('../middlewares/auth');
const secretMiddleware = require('../middlewares/secret');
const { sanitize, stringifyBns, withTimeout } = require('../lib/utils');
const db = require('../lib/firebase');
const { enqueue } = require('../lib/queue');
const { ProviderConnector } = require('../lib/rpc');
const PM2 = require('../lib/pm2');
const { guardRpcUrlResolved, BlockedRpcUrlError } = require('../lib/ssrfGuard');
const { getPm2Host, getPm2Secret } = require('../lib/env');
const router = express.Router();
const { managedError, unmanagedError } = require('../lib/errors');
const { DEFAULT_PRIVATE_TRACING } = require('../lib/tracing');
const { parseClientNetworkId } = require('../lib/networkId');

/**
 * Retrieves the list of token transfers for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} orderBy - The field to order by
 * @param {string} order - The order to sort by
 * @param {Array} tokenTypes - The types of tokens to return
 * @returns {Promise<Array>} - A list of token transfers
**/
router.get('/:id/tokenTransfers', workspaceAuthMiddleware, async (req, res, next) => {
    const data = req.query;

    try {
        const tokenTransfers = await db.getWorkspaceTokenTransfers(data.workspace.id, data.page, data.itemsPerPage, data.orderBy, data.order, data.tokenTypes);

        res.status(200).json({ items: tokenTransfers });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/reprocessTransactionErrors', [secretMiddleware], async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!data.workspaceId)
            return managedError(new Error('Missing parameters.'), req, res);

        await enqueue('reprocessWorkspaceTransactionErrors', `reprocessWorkspaceTransactionErrors-${data.workspaceId}`, { workspaceId: data.workspaceId });

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/reprocessTransactionTraces', [secretMiddleware], async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!data.workspaceId)
            return managedError(new Error('Missing parameters.'), req, res);

        await enqueue('reprocessWorkspaceTransactionTraces', `reprocessWorkspaceTransactionTraces-${data.workspaceId}`, { workspaceId: data.workspaceId });

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.delete('/:id', [authMiddleware], async (req, res, next) => {
    const data = req.body.data;

    try {
        await db.deleteWorkspace(data.user.id, req.params.id);
        res.sendStatus(200);
    } catch(error) {
        if (error.message.startsWith('Please reset'))
            return managedError(error, req, res);
        unmanagedError(error, req, next);
    }
});

router.get('/', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        const workspaces = await db.getUserWorkspaces(data.uid);

        res.status(200).json(workspaces);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

// Read by the PM2 machine (sync process, log listeners), which then connects to the RPC URL on its own:
// a private or internal URL must never be handed over
router.get('/:id', secretMiddleware, async (req, res, next) => {
    try {
        const workspace = await db.getWorkspaceById(req.params.id);

        if (workspace.rpcServer)
            await guardRpcUrlResolved(workspace.rpcServer);

        res.status(200).json(workspace);
    } catch(error) {
        if (error instanceof BlockedRpcUrlError)
            return managedError(error, req, res);
        unmanagedError(error, req, next);
    }
});

router.post('/', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!data.uid || !data.workspaceData || !data.name)
            return managedError(new Error('Missing parameters.'), req, res);

        const user = await db.getUser(data.uid);
        if (!user)
            return managedError(new Error('Could not find user.'), req, res);

        let networkId;
        if (data.workspaceData.public) {
            try {
                const provider = new ProviderConnector(data.workspaceData.rpcServer);
                networkId = await withTimeout(provider.fetchNetworkId());
            } catch(error) {
                return managedError(new Error(`Our servers can't query this rpc, please use a rpc that is reachable from the internet.`), req, res);
            }
            if (!networkId)
                return managedError(new Error(`Our servers can't query this rpc, please use a rpc that is reachable from the internet.`), req, res);
        }
        else {
            // Left empty when missing or invalid: the browser fills it in when it reaches the node
            networkId = parseClientNetworkId(data.workspaceData.networkId);
        }

        const filteredWorkspaceData = stringifyBns(sanitize({
            name: data.name,
            chain: data.workspaceData.chain,
            networkId: networkId,
            rpcServer: data.workspaceData.rpcServer,
            settings: data.workspaceData.settings,
            public: data.workspaceData.public,
            // Private workspaces trace by default (client-pushed traces); public explorers keep their own default
            tracing: data.workspaceData.tracing || (data.workspaceData.public ? undefined : DEFAULT_PRIVATE_TRACING),
            erc721LoadingEnabled: false
        }));

        const workspace = await db.createWorkspace(data.uid, filteredWorkspaceData);

        if (!workspace)
            return managedError(new Error(`Couldn't create workspace`), req, res);

        if (!user.currentWorkspace)
            await db.setCurrentWorkspace(user.firebaseUserId, filteredWorkspaceData.name);

        res.status(200).json(workspace);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/settings', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!data.uid || !data.workspace || !data.settings)
            return managedError(new Error('Missing parameter.'), req, res);

        const workspace = await db.getWorkspaceByNameLight(data.uid, data.workspace);

        // The browser reads a private workspace's network id from its node. A public explorer's id is only ever
        // read by our servers (below), so one sent by the client is dropped.
        if (workspace.public)
            delete data.settings.networkId;
        else if (data.settings.networkId !== undefined) {
            const networkId = parseClientNetworkId(data.settings.networkId);
            if (!networkId)
                return managedError(new Error('Invalid network id.'), req, res);
            data.settings.networkId = networkId;
        }

        if (workspace.public && data.settings.rpcServer && data.settings.rpcServer !== workspace.rpcServer) {
            try {
                const provider = new ProviderConnector(data.settings.rpcServer);
                const networkId = await withTimeout(provider.fetchNetworkId());
                data.settings.networkId = networkId;
            } catch(error) {
                return managedError(new Error(`Our servers can't query this rpc, please use a rpc that is reachable from the internet.`), req, res);
            }
            if (workspace.explorer && workspace.explorer.shouldSync) {
                const pm2 = new PM2(getPm2Host(), getPm2Secret());
                const { data: pm2Process } = await pm2.find(workspace.explorer.slug);
                if (pm2Process)
                    await pm2.restart(workspace.explorer.slug);
                else
                    await pm2.start(workspace.explorer.slug, workspace.id);
            }
        }

        try {
            await db.updateWorkspaceSettings(data.uid, data.workspace, data.settings);
        } catch(error) {
            return managedError(new Error(error), req, res);
        }

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/setCurrent', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!data.uid || !data.workspace)
            return managedError(new Error('Missing parameter.'), req, res);

        await db.setCurrentWorkspace(data.uid, data.workspace);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

/*
    This endpoint is used to reset a workspace.
    If the workspace doesn't have to much data, it will be reset synchronously.
    Otherwise, it will be marked for deletion, and a new empty workspace will be created in its place.
    The old workspace will be deleted in the background.
*/
router.post('/reset', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!data.uid || !data.workspace)
            return managedError(new Error('Missing parameter.'), req, res);

        const workspace = await db.getWorkspaceByNameAuth(data.uid, data.workspace);

        if (!workspace)
            return managedError(new Error('Could not find workspace.'), req, res);

        const needsBatchReset = await db.workspaceNeedsBatchReset(data.uid, workspace.id);
        if (needsBatchReset) {
            await db.markWorkspaceForDeletion(data.user.id, workspace.id);
            await db.replaceWorkspace(data.user.id, workspace.id);
            await enqueue('workspaceReset', `workspaceReset-${workspace.id}`, {
                workspaceId: workspace.id,
                from: new Date(0),
                to: new Date()
            });
            await enqueue('deleteWorkspace', `deleteWorkspace-${workspace.id}`, { workspaceId: workspace.id });
        }
        else
            await db.resetWorkspace(data.uid, data.workspace);

        res.status(200).json({ needsBatchReset });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

module.exports = router;
