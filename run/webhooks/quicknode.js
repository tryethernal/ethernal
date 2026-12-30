const express = require('express');
const { getStripeSecretKey, getAppUrl, getQuicknodeSsoSecret, getEncryptionJwtSecret } = require('../lib/env');
const jwt = require('jsonwebtoken');
const stripe = require('stripe')(getStripeSecretKey());
const { randomUUID } = require('crypto');
const uuidAPIKey = require('uuid-apikey');
const { generateSlug } = require('random-word-slugs');
const { ProviderConnector } = require('../lib/rpc');
const { firebaseHash, encrypt } = require('../lib/crypto');
const { withTimeout } = require('../lib/utils');
const { enqueue } = require('../lib/queue');
const logger = require('../lib/logger');
const db = require('../lib/firebase');
const quicknodeMiddleware = require('../middlewares/quicknode');

const router = express.Router();

/**
 * Handles deprovision and deactivate: deletes the explorer (if any) of the endpoint's workspace, marks the
 * workspace for deletion and enqueues the jobs that delete it. Every step can run again, so a retry after a
 * failure finishes the removal.
 * @param {Object} req - Express request, with `quicknode-id` and `endpoint-id` in the body
 * @param {Object} res - Express response
 * @returns {Promise<void>}
 */
const removeWorkspaceAndExplorer = async (req, res) => {
    try {
        const data = req.body;
        const { 'quicknode-id': quicknodeId, 'endpoint-id': quicknodeEndpointId } = data;

        // A list or object would widen the lookup to more than one endpoint
        if (!quicknodeId || !quicknodeEndpointId || typeof quicknodeId === 'object' || typeof quicknodeEndpointId === 'object')
            throw new Error('Missing parameters.');

        const user = await db.findQuicknodeUser(quicknodeId);
        if (!user)
            return res.status(200).send({ status: 'success' });

        const workspaces = await db.findQuicknodeWorkspaces(quicknodeId, quicknodeEndpointId);

        for (const { id: workspaceId, userId, explorer } of workspaces) {
            if (explorer) {
                await db.deleteExplorerSubscription(userId, explorer.id);
                await db.deleteExplorer(userId, explorer.id);
            }
            await db.markWorkspaceForDeletion(userId, workspaceId);
            await enqueue('workspaceReset', `workspaceReset-${workspaceId}`, {
                workspaceId,
                from: new Date(0),
                to: new Date()
            });
            await enqueue('deleteWorkspace', `deleteWorkspace-${workspaceId}`, { workspaceId });
        }

        res.status(200).send({ status: 'success' });
    } catch(error) {
        logger.error(error.message, { location: 'webhooks.quicknode.deprovision', error: error });
        res.status(401).send(error.message);
    }
};

router.delete('/deprovision', quicknodeMiddleware, removeWorkspaceAndExplorer);
router.delete('/deactivate', quicknodeMiddleware, removeWorkspaceAndExplorer);

router.get('/sso', async (req, res) => {
    try {
        const data = req.query;
        if (!data.jwt)
            throw new Error('Missing parameters.');

        const secret = getQuicknodeSsoSecret();
        if (!secret || secret === getEncryptionJwtSecret())
            throw new Error('QuickNode sign-in requires a dedicated key.');

        const jwtData = jwt.verify(data.jwt, secret);
        const user = await db.findQuicknodeUser(jwtData.quicknode_id);
        if (!user)
            throw new Error('Could not find user.');

        res.redirect(`${getAppUrl()}/auth`);
    } catch(error) {
        logger.error(error.message, { location: 'webhooks.quicknode.sso', error: error });
        res.status(401).send(error.message);
    }
});

router.put('/update', quicknodeMiddleware, async (req, res) => {
    try {
        const data = req.body;
        const { 'quicknode-id': quicknodeId, 'endpoint-id': quicknodeEndpointId, plan } = data;

        if (!quicknodeId || !quicknodeEndpointId || !plan)
            throw new Error('Missing parameters.');

        const explorer = await db.findQuicknodeExplorer(quicknodeId, quicknodeEndpointId);
        if (!explorer)
            throw new Error('Cannot find explorer.');

        const stripePlan = await db.getStripePlan(plan);
        if (!stripePlan)
            throw new Error('Cannot find plan.');

        if (explorer.stripeSubscription.stripePlan.slug == stripePlan.slug)
            return res.status(200).send({ status: 'success' });

        await db.updateQuicknodeSubscription(quicknodeId, quicknodeEndpointId, stripePlan.id);

        res.status(200).send({ status: 'success' });
    } catch(error) {
        logger.error(error.message, { location: 'webhooks.quicknode.update', error: error });
        res.status(401).send(error.message);
    }
});

router.post('/provision', quicknodeMiddleware, async (req, res) => {
    try {
        const data = req.body;

        const rpcServer = data['wss-url'] || data['http-url'];
        const { 'quicknode-id': quicknodeId, 'endpoint-id': quicknodeEndpointId, plan } = data;

        if (!rpcServer || !quicknodeId || !quicknodeEndpointId)
            throw new Error('Missing parameters.');

        const provider = new ProviderConnector(rpcServer);
        let networkId;
        try {
            networkId = await withTimeout(provider.fetchNetworkId());
        } catch(error) {
            networkId = 1; // We do this because Quicknode is sending test requests with invalid rpc
        }

        const stripePlan = await db.getStripePlan(plan);
        if (!stripePlan)
            return res.sendStatus(401);

        let user = await db.findQuicknodeUser(quicknodeId);

        if (!user) {
            const { passwordHash, passwordSalt } = await firebaseHash(randomUUID());
            const email = `quicknode+${quicknodeId}@tryethernal.com`;
            const clearApiKey = uuidAPIKey.create().apiKey;
            const apiKey = encrypt(clearApiKey);
            const customer = await stripe.customers.create({ email });

            await db.createUser(randomUUID(), { email, apiKey, plan: 'free', stripeCustomerId: customer.id, passwordHash, passwordSalt, qnId: quicknodeId }, { source: 'quicknode', flow: 'public' });
            user = await db.findQuicknodeUser(quicknodeId);
        }

        const existingWorkspace = await db.findQuicknodeWorkspace(quicknodeId, quicknodeEndpointId);

        if (existingWorkspace)
            return res.status(200).send({ status: 'success' });
 
        const workspace = await db.createQuicknodeWorkspace(quicknodeId, quicknodeEndpointId, generateSlug(), rpcServer, networkId);

        if (user.explorers.length)
            return res.status(200).send({ status: 'success' });
    
        const explorer = await db.createExplorerFromWorkspace(user.id, workspace.id);
        await db.createExplorerSubscription(user.id, explorer.id, stripePlan.id, {
            status: 'active',
            current_period_end: new Date().setDate(new Date().getDate() + 30) / 1000
        });

        res.status(200).send({ status: 'success', 'access-url': explorer.domain, 'dashboard-url': `${getAppUrl()}/webhooks/quicknode/sso` });
    } catch(error) {
        logger.error(error.message, { location: 'webhooks.quicknode.provision', error: error });
        res.status(401).send(error.message);
    }
});

module.exports = router;
