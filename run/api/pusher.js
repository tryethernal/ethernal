/**
 * @fileoverview Pusher/Soketi WebSocket API endpoints.
 * Handles channel authorization for real-time updates.
 * @module api/pusher
 *
 * @route POST /authorization - Authorize WebSocket channel subscription
 */

const express = require('express');
const { pusher } = require('../lib/pusher');
const { managedError, unmanagedError } = require('../lib/errors');
const { isPusherEnabled, isSentryPipelineEnabled } = require('../lib/flags');
const router = express.Router();
const workspaceAuthMiddleware = require('../middlewares/workspaceAuth');
const authMiddleware = require('../middlewares/auth');
const { parseChannel, isAnonymousChannel } = require('../lib/pusherChannels');
const db = require('../lib/firebase');
const sentryDashboardAuth = require('../middlewares/sentryDashboardAuth');

const presenceMiddleware = async (req, res, next) => {
    try {
        if (isPusherEnabled())
            next();
        else
            return managedError(new Error('Pusher is not enabled'), req, res);
    } catch(error) {
        unmanagedError(error, req, next);
    }
};

/**
 * Signs the channel for the client, after checking that the caller is entitled to it.
 * @param {Object} req - Express request
 * @param {Object} res - Express response
 * @param {Function} next - Express next callback
 * @param {string} socketId - Socket id sent by the client
 * @param {string} channel - Channel name, already validated against the allow-list
 */
const sendAuthorization = (req, res, next, socketId, channel) => {
    try {
        res.status(200).send(pusher.authorizeChannel(socketId, channel));
    } catch(error) {
        unmanagedError(error, req, next);
    }
};

/**
 * Authorizes a caller that sent no credential, on the workspace id the browser sent.
 * The channel must be in the anonymous allow-list and belong to that workspace, and the workspace is
 * read from the database and must be public. The request host is never used to find the workspace.
 * @param {Object} req - Express request
 * @param {Object} res - Express response
 * @param {Function} next - Express next callback
 * @param {string} socketId - Socket id sent by the client
 * @param {string} channel - Channel name
 * @param {Object} parsed - Result of parseChannel for the channel
 * @returns {Promise<void>}
 */
const authorizeAnonymous = async (req, res, next, socketId, channel, parsed) => {
    if (!isAnonymousChannel(parsed))
        return res.status(403).send('Channel not allowed');

    const workspaceId = req.body.workspaceId;
    if ((typeof workspaceId !== 'string' && typeof workspaceId !== 'number') || String(workspaceId) !== parsed.workspaceId)
        return res.status(403).send('Channel not allowed');

    // workspaces.id is a Postgres INTEGER: a larger id can't exist and would make the lookup throw
    if (Number(parsed.workspaceId) > 2147483647)
        return res.status(403).send('Channel not allowed');

    if (!(await db.isWorkspacePublic(parsed.workspaceId)))
        return res.status(403).send('Channel not allowed');

    sendAuthorization(req, res, next, socketId, channel);
};

router.post('/authorization', [presenceMiddleware], async (req, res, next) => {
    const socketId = req.body.socket_id;
    const channel = req.body.channel_name;

    try {
        const parsed = parseChannel(channel);
        if (!parsed)
            return res.status(403).send('Channel not allowed');

        // Sentry pipeline channel only requires auth (no workspace needed)
        if (parsed.kind == 'sentry-pipeline') {
            if (!isSentryPipelineEnabled())
                return managedError(new Error('Sentry pipeline is not enabled'), req, res);

            return sentryDashboardAuth(req, res, () => sendAuthorization(req, res, next, socketId, channel));
        }

        // Personal channels need a verified credential of the user the channel belongs to
        if (parsed.kind == 'user') {
            const authorizationHeader = req.headers['authorization'];
            if (!authorizationHeader && !req.body.firebaseAuthToken)
                return res.status(403).send('Authentication required');

            return authMiddleware(req, res, () => {
                const user = req.body.data && req.body.data.user;
                if (!user || String(user.id) !== parsed.userId)
                    return res.status(403).send('Channel not allowed');

                sendAuthorization(req, res, next, socketId, channel);
            });
        }

        // Anonymous visitors of a public explorer: only public-page channels of a workspace that is public right now
        if (!req.headers['authorization'] && !req.body.firebaseAuthToken)
            return await authorizeAnonymous(req, res, next, socketId, channel, parsed);

        // Workspace channels: the channel must belong to the workspace the caller was authorized for
        workspaceAuthMiddleware(req, res, () => {
            const workspace = req.query.workspace;
            if (!workspace || String(workspace.id) !== parsed.workspaceId)
                return res.status(403).send('Channel not allowed');

            // Non public workspaces are only open to their owner
            if (!workspace.public && !req.query.authenticated)
                return res.status(403).send('Channel not allowed');

            sendAuthorization(req, res, next, socketId, channel);
        });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

module.exports = router;
