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
const { parseChannel } = require('../lib/pusherChannels');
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
