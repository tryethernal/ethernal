/**
 * @fileoverview Accounts API endpoints.
 * Manages imported accounts with private keys and native token balances.
 * @module api/accounts
 *
 * @route GET / - Get filtered native token balances (paginated)
 * @route GET /imported - Get imported accounts for current user
 * @route POST /:address/syncBalance - Update account balance
 * @route POST /:address/privateKey - Store encrypted private key for account
 */

const express = require('express');
const router = express.Router();
const logger = require('../lib/logger');
const db = require('../lib/firebase');
const { encrypt } = require('../lib/crypto');
const authMiddleware = require('../middlewares/auth');
const workspaceAuthMiddleware = require('../middlewares/workspaceAuth');
const { managedError, unmanagedError } = require('../lib/errors');

/**
 * Get filtered native token balances of all active addresses (paginated)
 * with share % and transaction count
 * @param {integer} workspaceId
 * @param {integer} page
 * @param {integer} itemsPerPage
 * @returns {Promise<Array>} - A list of native token balances
 */
router.get('/', workspaceAuthMiddleware, async (req, res, next) => {
    const data = req.query;
    try {
        const result = await db.getFilteredNativeAccounts(data.workspace.id, data.page, data.itemsPerPage)

        res.status(200).json({ items: result });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

/**
 * Get the imported accounts of a workspace (paginated). Owner only: the workspace
 * and user come from the workspace middleware, never from the request body.
 * @param {integer} page
 * @param {integer} itemsPerPage
 * @param {string} orderBy
 * @param {string} order
 * @returns {Promise<Object>} - The imported accounts and their total count
 */
router.get('/imported', workspaceAuthMiddleware, async (req, res, next) => {
    const data = req.query;
    try {
        if (!data.authenticated)
            return res.sendStatus(404);

        const result = await db.getImportedAccounts(data.firebaseUserId, data.workspace.name, data.page, data.itemsPerPage, data.orderBy, data.order)

        res.status(200).json(result);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/:address/syncBalance', authMiddleware, async (req, res, next) => {
    const data = { ...req.params, ...req.body.data };
    try {
        if (!data.uid || !data.workspace || !data.balance)
            return managedError(new Error(`Missing parameters.`), req, res);

        await db.updateAccountBalance(data.uid, data.workspace, req.params.address.toLowerCase(), data.balance);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
})

router.post('/:address/privateKey', authMiddleware, async (req, res, next) => {
    const data = req.body.data;
    try {
        if (!data.uid || !data.workspace || !data.privateKey)
            return managedError(new Error(`Missing parameters`), req, res);

        const encryptedPk = encrypt(data.privateKey);
        await db.storeAccountPrivateKey(data.uid, data.workspace, req.params.address.toLowerCase(), encryptedPk);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

module.exports = router;
