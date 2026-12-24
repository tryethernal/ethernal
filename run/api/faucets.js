/**
 * @fileoverview Faucet API endpoints.
 * Manages testnet faucets: configuration, drips, and transaction history.
 * @module api/faucets
 *
 * @route GET /:id/transactionHistory - Get faucet drip history
 * @route GET /:id/tokenVolume - Get token volume over time
 * @route GET /:id/requestVolume - Get request volume over time
 * @route GET /:id/privateKey - Get faucet wallet private key (owner only)
 * @route GET /:id/balance - Get current faucet balance
 * @route POST /:id/drip - Request tokens from faucet
 * @route PUT /:id - Update faucet amount and interval
 * @route PUT /:id/activate - Activate faucet
 * @route PUT /:id/deactivate - Deactivate faucet
 * @route DELETE /:id - Delete faucet
 */

const express = require('express');
const moment = require('moment');
const router = express.Router();
const db = require('../lib/firebase');
const Lock = require('../lib/lock');
const { validateBNString } = require('../lib/utils')
const { ProviderConnector, WalletConnector } = require('../lib/rpc');
const authMiddleware = require('../middlewares/auth');
const workspaceAuth = require('../middlewares/workspaceAuth');
const { managedError, unmanagedError } = require('../lib/errors');
const { dateRange } = require('../lib/dateRange');

/**
 * Tells whether the caller is the owner of a faucet. The owner is decided by who owns the faucet, not by which of
 * their workspaces the request names: the caller must be really authenticated (workspaceAuth only sets
 * `authenticated` when the token user owns the named workspace) and either the named workspace is the faucet's own
 * or the faucet belongs to that same user. A merely claimed workspace never owns anything.
 * @param {Object} req - Express request, after workspaceAuth
 * @param {Object} faucet - Faucet with its explorer and workspace loaded
 * @returns {Promise<boolean>} True if the authenticated caller owns the faucet
 */
const isFaucetOwner = async (req, faucet) => {
    if (!req.query.authenticated || !req.query.firebaseUserId)
        return false;

    const faucetWorkspace = faucet.explorer && faucet.explorer.workspace;
    const workspace = req.query.workspace;
    if (faucetWorkspace && workspace && Number(faucetWorkspace.id) === Number(workspace.id))
        return true;

    return db.ownFaucet(req.query.firebaseUserId, faucet.id);
};

/**
 * Loads a faucet and returns it only when it belongs to the workspace the request was authorized for, or when the
 * authenticated caller owns it (e.g. an owner of several workspaces viewing a faucet of another one of theirs).
 * A faucet that is neither is indistinguishable from an unknown one.
 * @param {Object} req - Express request, after workspaceAuth (`req.query.workspace` is set)
 * @returns {Promise<Object|null>} The faucet, or null if it does not exist or the caller may not see it
 */
const getWorkspaceFaucet = async (req) => {
    const faucet = await db.getFaucet(req.params.id);
    const faucetWorkspace = faucet && faucet.explorer && faucet.explorer.workspace;
    if (!faucetWorkspace)
        return null;

    const workspace = req.query.workspace;
    if (workspace && Number(faucetWorkspace.id) === Number(workspace.id))
        return faucet;

    return await isFaucetOwner(req, faucet) ? faucet : null;
};

router.get('/:id/transactionHistory', workspaceAuth, async (req, res, next) => {
    const data = req.query;

    try {
        const faucet = await getWorkspaceFaucet(req);
        if (!faucet)
            return managedError(new Error('Could not find faucet'), req, res);

        const { rows: transactions, count } = await db.getFaucetTransactionHistory(faucet.id, data.page, data.itemsPerPage, data.order, data.orderBy);

        res.status(200).json({ transactions, count });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/:id/tokenVolume', workspaceAuth, dateRange, async (req, res, next) => {
    const data = req.query;

    try {
        if (!data.from || !data.to)
            return managedError(new Error('Missing parameter'), req, res);

        const faucet = await getWorkspaceFaucet(req);
        if (!faucet)
            return managedError(new Error('Could not find faucet'), req, res);

        const tokens = await db.getFaucetTokenVolume(faucet.id, data.from, data.to);

        res.status(200).json(tokens);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/:id/requestVolume', workspaceAuth, dateRange, async (req, res, next) => {
    const data = req.query;

    try {
        if (!data.from || !data.to)
            return managedError(new Error('Missing parameter'), req, res);

        const faucet = await getWorkspaceFaucet(req);
        if (!faucet)
            return managedError(new Error('Could not find faucet'), req, res);

        const requests = await db.getFaucetRequestVolume(faucet.id, data.from, data.to);

        res.status(200).json(requests);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.delete('/:id', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        await db.deleteFaucet(data.uid, req.params.id);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/:id/privateKey', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        const isAllowed = await db.ownFaucet(data.uid, req.params.id);
        if (!isAllowed)
            return managedError(new Error('Could not find faucet'), req, res);
        const privateKey = await db.getFaucetPrivateKey(req.params.id)
        if (!privateKey)
            return managedError(new Error('Could not get private key. Please retry.'), req, res);

        res.status(200).json({ privateKey });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

/**
 * Tells whether a drip request carries credentials: a Bearer token, a Firebase token, a user id or a workspace name.
 * Those requests are authorized by workspaceAuth, as before. Requests without any are public visitors claiming tokens.
 * @param {Object} req - Express request
 * @returns {boolean} True if the request carries credentials
 */
const hasCredentials = (req) => {
    const data = req.body.data || {};
    return !!(req.headers['authorization'] || req.body.firebaseAuthToken || data.firebaseAuthToken || data.firebaseUserId || data.workspace || req.query.workspace || req.query.firebaseUserId);
};

/**
 * Authorization of the drip route. A request with credentials goes through workspaceAuth (the owner testing
 * their faucet). A request without any is anonymous: it is never trusted to name a workspace, its workspace is
 * resolved from the faucet itself in the handler, and it is never "authenticated".
 * @param {Object} req - Express request
 * @param {Object} res - Express response
 * @param {Function} next - Express next callback
 * @returns {void}
 */
const dripAuth = (req, res, next) => {
    if (hasCredentials(req))
        return workspaceAuth(req, res, next);

    req.query.authenticated = false;
    next();
};

router.post('/:id/drip', dripAuth, async (req, res, next) => {
    const data = req.body.data || {};
    let lock, isLockAcquired;

    try {
        if (!data.address)
            return managedError(new Error('Missing parameters'), req, res);

        const faucet = await db.getFaucet(req.params.id)
        if (!faucet)
            return managedError(new Error('Could not find faucet'), req, res);

        // The RPC always comes from the faucet's own workspace, found through faucet -> explorer -> workspace.
        // The workspace named by the request is never used to pick it. The owner (a really authenticated caller who
        // owns the faucet, whichever of their workspaces the request names) may test it. Any other request is an
        // anonymous claim: only an active faucet of a public workspace.
        const faucetWorkspace = faucet.explorer && faucet.explorer.workspace;
        if (!faucetWorkspace)
            return managedError(new Error('Could not find faucet'), req, res);

        const isOwner = hasCredentials(req) && await isFaucetOwner(req, faucet);
        if (!isOwner && (!faucet.active || faucetWorkspace.public !== true))
            return managedError(new Error('Could not find faucet'), req, res);

        const rpcServer = faucetWorkspace.rpcServer;

        let cooldown = await db.getFaucetCooldown(req.params.id, data.address);
        if (cooldown > 0)
            return managedError(new Error(`Too soon to claim more tokens for this address. Try again in ${moment.duration(cooldown, 'minutes').humanize()}.`), req, res);

        lock = new Lock(`${faucet.id}-${data.address}`, 60000);

        isLockAcquired = await lock.acquire();
        if (!isLockAcquired)
            return managedError(new Error('We are still processing a request for this address. Please try again in a few seconds.'), req, res);

        await lock.acquire();

        const privateKey = await db.getFaucetPrivateKey(req.params.id);
        if (!privateKey)
            return managedError(new Error('Could not obtain faucet private key. Please retry.'), req, res);

        const walletConnector = new WalletConnector(rpcServer, privateKey);

        let tx;
        try {
            tx = await walletConnector.send(data.address, faucet.amount);
        } catch(error) {
            if (error.code === 'INSUFFICIENT_FUNDS')
                return managedError(new Error('Insufficient funds. Refill the faucet and try again.'), req, res);
            else
                return unmanagedError(error, req, next);
        }

        if (!tx || !tx.hash)
            return managedError(new Error("Couldn't create transaction. Please retry."), req, res);

        await db.createFaucetDrip(req.params.id, data.address, faucet.amount, tx.hash);
        cooldown = await db.getFaucetCooldown(req.params.id, data.address);

        await lock.release();

        res.status(200).json({ hash: tx.hash, cooldown });
    } catch(error) {
        if (lock && isLockAcquired)
            await lock.release();
        unmanagedError(error, req, next);
    }
});


router.put('/:id/deactivate', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        await db.deactivateFaucet(data.uid, req.params.id);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.put('/:id/activate', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        await db.activateFaucet(data.uid, req.params.id);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/:id/balance', workspaceAuth, async (req, res, next) => {
    try {
        const faucet = await getWorkspaceFaucet(req);
        if (!faucet)
            return managedError(new Error('Could not find faucet'), req, res);
        if (!faucet.active && !req.query.authenticated)
            return managedError(new Error('Could not find faucet'), req, res);

        const provider = new ProviderConnector(faucet.explorer.workspace.rpcServer);
        const balance = await provider.getBalance(faucet.address);

        res.status(200).json({ balance: balance.toString() });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.put('/:id', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!data.amount && !data.interval)
            return managedError(new Error('Missing parameters'), req, res);
        if (!validateBNString(data.amount))
            return managedError(new Error('Invalid amount.'), req, res);
        if (isNaN(parseFloat(data.interval)) || parseFloat(data.interval) <= 0)
            return managedError(new Error('Interval must be greater than zero.'), req, res);

        await db.updateFaucet(data.uid, req.params.id, data.amount, data.interval);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

module.exports = router;
