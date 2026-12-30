/**
 * @fileoverview Demo explorer API endpoints.
 * Creates and manages demo explorers for trial users.
 * @module api/demo
 *
 * @route POST /explorers/:id/v2_dexes - Create V2 DEX for demo explorer
 * @route GET /explorers - Get demo explorer by token
 * @route POST /migrateExplorer - Migrate demo explorer to user account with a trial on Team or App Chain
 * @route POST /migrateExplorerToFreePlan - Migrate demo explorer to user account on the free plan
 * @route POST /explorers - Create new demo explorer
 */

const express = require('express');
const axios = require('axios');
const { getDemoUserId, getDefaultPlanSlug, getAppDomain, getDemoTrialSlug, getStripeSecretKey, getDefaultExplorerTrialDays, whitelistedNetworkIdsForDemo, maxDemoExplorersForNetwork, getDiscordDemoExplorerChannelWebhook, getDemoExplorerSender } = require('../lib/env');
const stripe = require('stripe')(getStripeSecretKey());
const { generateSlug } = require('random-word-slugs');
const router = express.Router();
const { countUp } = require('../lib/counter');
const { ProviderConnector, DexConnector } = require('../lib/rpc');
const { readDemoClaim, matchesDemoClaim } = require('../lib/demoClaim');
const { enqueue } = require('../lib/queue');
const { withTimeout, sanitize } = require('../lib/utils');
const authMiddleware = require('../middlewares/auth');
const ipRateLimit = require('../middlewares/ipRateLimit');
const db = require('../lib/firebase');
const { managedError, unmanagedError } = require('../lib/errors');
const { isChainAllowed } = require('../lib/chains');
const logger = require('../lib/logger');
const { DEMO_ALREADY_CLAIMED } = require('../lib/demoLifecycle');
const { isSelfHosted, isMailjetEnabled, isDripEmailEnabled, isProspectingEnabled } = require('../lib/flags');
const Analytics = require('../lib/analytics');
const analytics = new Analytics();

/** Plans a demo explorer can start its trial on. Prices and limits come from the stored plans. */
const DEMO_TRIAL_PLAN_SLUGS = ['explorer-150', 'explorer-500'];

const FREE_PLAN_SLUG = 'free';

/*
    Per-IP limits on demo creation. Each demo starts a long-lived sync, so bulk creation is what costs us.
    Generous on purpose: a developer trying a few RPCs, or a few colleagues behind one office IP, stay well under.
*/
const demoCreateHourlyLimit = ipRateLimit({
    name: 'demo-create-hour',
    windowMs: 60 * 60 * 1000,
    max: 10,
    message: 'Too many demo explorers created from your network. Please try again in a little while, or reach out to contact@tryethernal.com.'
});
const demoCreateDailyLimit = ipRateLimit({
    name: 'demo-create-day',
    windowMs: 24 * 60 * 60 * 1000,
    max: 30,
    message: 'Too many demo explorers created from your network today. Please try again tomorrow, or reach out to contact@tryethernal.com.'
});

/*
    Creates a uniswap v2 dex for a demo explorer
    The created dex will be limited as it will only have access to tokens
    from liquidity pools deployed after the explorer setup.
    This is good enough for now to show what the dex looks like.
    @param {string} routerAddress - The router address to use for the dex
    @param {string} wrappedNativeTokenAddress - The wrapped native token address to use for the dex
    @returns {object} - The v2 dex object
*/
router.post('/explorers/:id/v2_dexes', async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!data.routerAddress || !data.wrappedNativeTokenAddress)
            return managedError(new Error('Missing parameters'), req, res);

        const user = await db.getUserById(getDemoUserId());
        if (!user)
            return managedError(new Error('Could not find demo account.'), req, res);

        const explorer = await db.getExplorerById(user.id, req.params.id);
        if (!explorer || !explorer.workspace || !explorer.isDemo)
            return managedError(new Error('Could not find explorer.'), req, res);

        let routerFactoryAddress;
        try {
            const dexConnector = new DexConnector(explorer.workspace.rpcServer, data.routerAddress);
            routerFactoryAddress = await dexConnector.getFactory();
        } catch(error) {
            return managedError(new Error(`Couldn't get factory address for router. Check that the factory method is present and returns an address.`), req, res);
        }

        if (!routerFactoryAddress || typeof routerFactoryAddress != 'string' || routerFactoryAddress.length != 42 || !routerFactoryAddress.startsWith('0x'))
            return managedError(new Error(`Invalid factory address.`), req, res);

        const v2Dex = await db.createExplorerV2Dex(user.firebaseUserId, req.params.id, data.routerAddress, routerFactoryAddress, data.wrappedNativeTokenAddress);

        res.status(200).json({ v2Dex });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/explorers', authMiddleware, async (req, res, next) => {
    const data = { ...req.query, ...req.body.data };

    try {
        if (!data.token)
            return managedError(new Error('Missing parameter.'), req, res);

        const decodedToken = readDemoClaim(data.token);
        if (!decodedToken || !decodedToken.explorerId)
            return managedError(new Error('Invalid token.'), req, res);

        const explorer = await db.getExplorerById(getDemoUserId(), decodedToken.explorerId);
        if (!explorer)
            return managedError(new Error('Could not find explorer.'), req, res);
        if (!matchesDemoClaim(explorer, decodedToken))
            return managedError(new Error('Invalid token.'), req, res);

        const user = await db.getUser(data.uid);
        if (!user)
            return managedError(new Error('Could not find user.'), req, res);

        if (!explorer.isDemo)
            return managedError(new Error('This token has already been used. Please create another demo explorer and try again.'), req, res);

        res.status(200).send({ id: explorer.id, name: explorer.name, rpcServer: explorer.rpcServer, canTrial: user.canTrial });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/migrateExplorer', authMiddleware, async (req, res, next) => {
    const data = req.body.data;
    try {
        if (!data.token)
            return managedError(new Error('Missing parameter.'), req, res);

        const decodedToken = readDemoClaim(data.token);
        if (!decodedToken || !decodedToken.explorerId)
            return managedError(new Error('Invalid token.'), req, res);

        // Without a plan the trial starts on the DEMO_TRIAL_SLUG plan, so a modal opened before this change keeps working
        if (data.stripePlanSlug && DEMO_TRIAL_PLAN_SLUGS.indexOf(data.stripePlanSlug) === -1)
            return managedError(new Error('Invalid plan.'), req, res);

        const explorer = await db.getExplorerById(getDemoUserId(), decodedToken.explorerId);
        if (!explorer)
            return managedError(new Error('Could not find explorer.'), req, res);
        if (!matchesDemoClaim(explorer, decodedToken))
            return managedError(new Error('Invalid token.'), req, res);

        if (!explorer.isDemo)
            return managedError(new Error('This token has already been used. Please create another demo explorer and try again.'), req, res);

        const user = await db.getUser(data.uid, ['stripeCustomerId', 'canTrial']);
        if (!user)
            return managedError(new Error('Could not find user.'), req, res);

        if (!user.canTrial)
            return managedError(new Error(`You've already used your trial.`), req, res);

        const plan = await db.getStripePlan(data.stripePlanSlug || getDemoTrialSlug());
        if (!plan)
            return managedError(new Error('Could not find plan.'), req, res);

        const subscription = await stripe.subscriptions.create({
            customer: user.stripeCustomerId,
            items: [{ price: plan.stripePriceId }],
            trial_period_days: getDefaultExplorerTrialDays(),
            trial_settings: {
                end_behavior: { missing_payment_method: 'cancel' }
            },
            metadata: { explorerId: explorer.id }
        });

        if (!subscription)
            return managedError(new Error('Error while starting trial. Please try again.'), req, res);

        // Clear grace-period flags set by removeExpiredExplorers
        const workspace = await db.getWorkspaceById(explorer.workspaceId);
        if (workspace && (workspace.pendingDeletion || workspace.deleteAfter))
            await workspace.update({ pendingDeletion: false, public: true, deleteAfter: null });

        // Cancel any pending drip emails now that the user has upgraded
        await db.skipDripEmailsForExplorer(explorer.id);

        const response = { explorerId: explorer.id };
        if (subscription.trial_end)
            response.trialEndsAt = new Date(subscription.trial_end * 1000).toISOString();

        res.status(200).send(response);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

/*
    Moves a demo explorer to the signed-in user on the free plan (no Stripe), for users who can't start a trial.
    Same authorization as /migrateExplorer: a valid demo token and a signed-in user.
    Puts the explorer on the free plan, makes it public again, clears the demo/deletion flags and stops the drip emails.

    @param {string} token - The demo explorer token
    @returns {object} - { explorerId }
*/
router.post('/migrateExplorerToFreePlan', authMiddleware, async (req, res, next) => {
    const data = req.body.data;
    try {
        if (!data.token)
            return managedError(new Error('Missing parameter.'), req, res);

        const decodedToken = readDemoClaim(data.token);
        if (!decodedToken || !decodedToken.explorerId)
            return managedError(new Error('Invalid token.'), req, res);

        const explorer = await db.getExplorerById(getDemoUserId(), decodedToken.explorerId);
        if (!explorer)
            return managedError(new Error('Could not find explorer.'), req, res);
        if (!matchesDemoClaim(explorer, decodedToken))
            return managedError(new Error('Invalid token.'), req, res);

        if (!explorer.isDemo)
            return managedError(new Error('This token has already been used. Please create another demo explorer and try again.'), req, res);

        const user = await db.getUser(data.uid);
        if (!user)
            return managedError(new Error('Could not find user.'), req, res);

        const plan = await db.getStripePlan(FREE_PLAN_SLUG);
        if (!plan || plan.price !== 0)
            return managedError(new Error('Could not find plan.'), req, res);

        try {
            await db.migrateDemoExplorerToFreePlan(explorer.id, user.id, plan);
        } catch(error) {
            // Someone else claimed the explorer between the check above and the claim
            if (error.code === DEMO_ALREADY_CLAIMED)
                return managedError(new Error('This token has already been used. Please create another demo explorer and try again.'), req, res);
            throw error;
        }

        analytics.track(user.id, 'explorer:demo_migrate', { is_trial: false, plan_slug: plan.slug });

        // Cancel any pending drip emails now that the explorer is kept
        await db.skipDripEmailsForExplorer(explorer.id);

        // The explorer changed owner: restart its sync process, like the paid migration does
        await enqueue('updateExplorerSyncingProcess', `updateExplorerSyncingProcess-${explorer.id}`, {
            explorerSlug: explorer.slug, reset: true
        });

        res.status(200).send({ explorerId: explorer.id });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

/*
    Creates a free demo explorer from a RPC server
    Demo explorers go offline after 7 days and are deleted 48 hours later (see removeExpiredExplorers).
    The link to keep a demo is delivered by email.
    Some chainIds are blocked from being used for demo explorers. Those are the ones that have a
    high volume of transactions, already have an explorer, and are likely to be rate limited causing
    the explorer to not function properly.

    @param {string} rpcServer - The RPC server to use for the explorer
    @param {string} email - The email of the user, we'll send them a link to the explorer
    @param {string} name (optional) - The name of the explorer
    @param {string} token (optional) - The native token to use for the explorer
    @returns {object} - The explorer object
*/
router.post('/explorers', demoCreateHourlyLimit, demoCreateDailyLimit, async (req, res, next) => {
    const data = req.body;
    try {
        if (!data.rpcServer || !data.email)
            return managedError(new Error('Missing parameters.'), req, res);

        if (isSelfHosted() || !isMailjetEnabled() || !getDemoExplorerSender())
            return managedError(new Error('Demo explorers require email delivery.'), req, res);

        let name = data.name;
        if (!name) {
            name = generateSlug();
        }

        let networkId;
        try {
            const provider = new ProviderConnector(data.rpcServer);
            networkId = await withTimeout(provider.fetchNetworkId());
        } catch(error) {
            networkId = null;
        }

        if (!networkId)
            return managedError(new Error('Our servers can\'t query this rpc, please use a rpc that is reachable from the internet.'), req, res);

        const allowed = await isChainAllowed(networkId);
        if (!allowed)
            return managedError(new Error('You can\'t create a demo with this network id (' + networkId + '). If you\'d still like an explorer for this chain. Please reach out to contact@tryethernal.com, and we\'ll set one up for you.'), req, res);

        const user = await db.getUserById(getDemoUserId());

        const stripePlan = await db.getStripePlan(getDefaultPlanSlug());
        if (!stripePlan)
            return managedError(new Error('Error setting up the explorer. Please retry.'), req, res);

        const options = {
            name, networkId,
            backendRpcServer: data.rpcServer,
            dataRetentionLimit: 1,
            token: data.nativeToken,
            isDemo: true,
            subscription: {
                stripePlanId: stripePlan.id,
                stripeId: null,
                cycleEndsAt: new Date(0),
                status: 'active'
            },
            faucet: {
                amount: 10000000000000000,
                interval: 10
            }
        };

        let explorer;
        try {
            explorer = await db.createExplorerFromOptions(user.id, sanitize(options));
        } catch(error) {
            const err = new Error(error);
            if (err.message.includes('workspace with this name'))
                return managedError(new Error('This explorer name is already taken. Please choose a different name.'), req, res);
            return managedError(new Error(error), req, res);
        }

        if (!explorer)
            return managedError(new Error('Could not create explorer. Please retry.'), req, res);

        analytics.track(`demo:${explorer.id}`, 'explorer:demo_create', { explorer_id: explorer.id, chain_id: networkId });

        // Create drip email schedule (steps 1, 4, 5, 6) and send step 1 immediately,
        // or fall back to the legacy welcome email when drip is not configured
        if (isDripEmailEnabled()) {
            const schedules = await db.createDripSchedule(explorer.id, data.email);
            const step1 = schedules.find(s => s.step === 1);
            await enqueue('sendDripEmail', `sendDripEmail-step1-${explorer.id}`, {
                scheduleId: step1.id,
                email: data.email,
                explorerSlug: explorer.slug,
                step: 1,
                expiresAfterDays: stripePlan.capabilities?.expiresAfter ?? null
            }, 1);

            // Capture demo profile for prospecting pipeline
            if (isProspectingEnabled()) try {
                await enqueue('createDemoProfile', `createDemoProfile-${explorer.id}`, {
                    email: data.email,
                    rpcServer: data.rpcServer,
                    chainName: explorer.name,
                    networkId: networkId ? String(networkId) : null,
                    explorerCreatedAt: explorer.createdAt
                });
            } catch (error) {
                logger.error(error.message, { location: 'api.demo.createDemoProfile', explorerId: explorer.id, error });
            }
        } else {
            await enqueue('sendDemoExplorerLink', `sendDemoExplorerLink-${explorer.id}`, { email: data.email, explorerSlug: explorer.slug, explorerId: explorer.id });
        }

        const discordNotification = '\n**New Demo Explorer**\n\n**User Email:** ' + data.email + '\n**Explorer Name:** ' + (explorer.name || 'N/A') + '\n**Explorer Link:** https://' + explorer.slug + '.' + getAppDomain() + '\n**Explorer RPC:** ' + (data.rpcServer || 'N/A') + '\n';
        await enqueue('sendDiscordMessage', 'sendDiscordMessage-' + explorer.id, { content: discordNotification, channel: getDiscordDemoExplorerChannelWebhook() });

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

module.exports = router;
