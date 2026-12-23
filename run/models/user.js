/**
 * @fileoverview User model - represents authenticated users.
 * Handles authentication, workspaces, API keys, and subscription management.
 *
 * @module models/User
 *
 * @property {number} id - Primary key
 * @property {string} firebaseUserId - Firebase auth UID
 * @property {string} email - User email address
 * @property {string} plan - Subscription plan (free, premium)
 * @property {string} apiKey - API key for programmatic access
 * @property {number} currentWorkspaceId - Currently selected workspace
 * @property {boolean} canTrial - Whether user can start a trial
 */

'use strict';
const {
  Model, Sequelize
} = require('sequelize');
const { randomUUID } = require('crypto');
const uuidAPIKey = require('uuid-apikey');
const { isSelfHosted } = require('../lib/flags');
const { getFreeTierDefaultRetentionDays } = require('../lib/env');
const { sanitize, slugify, validateBNString } = require('../lib/utils');
const { enqueue } = require('../lib/queue');
const { GRACE_PERIOD_HOURS } = require('../lib/demoLifecycle');
const { trigger } = require('../lib/pusher');
const { encode, decrypt, encrypt, firebaseHash } = require('../lib/crypto');

const Op = Sequelize.Op;
const SYNC_RATE_LIMIT_INTERVAL = 5000
const SYNC_RATE_LIMIT_MAX_IN_INTERVAL = 25;

module.exports = (sequelize, DataTypes) => {
  class User extends Model {
    /**
     * Helper method for defining associations.
     * This method is not a part of Sequelize lifecycle.
     * The `models/index` file will call this method automatically.
     */
    static associate(models) {
      User.hasMany(models.Workspace, { foreignKey: 'userId', as: 'workspaces' });
      User.hasOne(models.Workspace, { foreignKey: 'id', sourceKey: 'currentWorkspaceId', as: 'currentWorkspace' });
      User.hasMany(models.Explorer, { foreignKey: 'userId', as: 'explorers' });
      User.hasOne(models.StripeSubscription, { foreignKey: 'userId', as: 'stripeSubscription' });
    }

    /**
     * Finds a user by Firebase auth ID with workspaces and current explorer.
     * @param {string} firebaseUserId - Firebase authentication UID
     * @param {Array<string>} [extraFields=[]] - Additional user fields to include
     * @returns {Promise<User|null>} User with workspaces and explorer data
     */
    static async findByAuthId(firebaseUserId, extraFields = []) {
        const currentExplorerAttributes = ['id', 'chainId', 'domain', 'isDemo', 'name', 'rpcServer', 'shouldSync', 'slug', 'themes', 'userId', 'workspaceId', 'gasAnalyticsEnabled', 'displayTopAccounts'];
        const user = await User.findOne({ where: { firebaseUserId }, include: 'currentWorkspace' })
        if (!user)
            return null;
        if (user.currentWorkspace) {
            const currentExplorer = await user.currentWorkspace.getExplorer({
                include: {
                    model: sequelize.models.StripeSubscription,
                    as: 'stripeSubscription',
                    include: 'stripePlan'
                }
            });
            if (currentExplorer && (currentExplorer.isDemo || currentExplorer.stripeSubscription && currentExplorer.stripeSubscription.stripePlan.capabilities.nativeToken))
                currentExplorerAttributes.push('token');
            if (currentExplorer && (currentExplorer.isDemo || currentExplorer.stripeSubscription && currentExplorer.stripeSubscription.stripePlan.capabilities.totalSupply))
                currentExplorerAttributes.push('totalSupply');
        }
        return  User.findOne({
            where: {
                firebaseUserId: firebaseUserId
            },
            attributes: ['email', 'firebaseUserId', 'id', 'isPremium', 'plan', 'cryptoPaymentEnabled', ...extraFields],
            include: [
                {
                    model: sequelize.models.Workspace,
                    as: 'workspaces',
                    include: 'explorer',
                    where: {
                        pendingDeletion: false
                    },
                    required: false
                },
                {
                    model: sequelize.models.Workspace,
                    as: 'currentWorkspace',
                    include: [
                        {
                            model: sequelize.models.OrbitChainConfig,
                            as: 'orbitConfig',
                        },
                        {
                            model: sequelize.models.Explorer,
                            as: 'explorer',
                            attributes: currentExplorerAttributes,
                            include: [
                                {
                                    model: sequelize.models.ExplorerDomain,
                                    as: 'domains',
                                    attributes: ['domain']
                                },
                                {
                                    model: sequelize.models.ExplorerFaucet,
                                    as: 'faucet',
                                    attributes: ['id', 'address', 'interval', 'amount', 'active']
                                },
                                {
                                    model: sequelize.models.ExplorerV2Dex,
                                    as: 'v2Dex',
                                    attributes: ['id', 'routerAddress', 'active']
                                }
                            ]
                        },
                        {
                            model: sequelize.models.CustomField,
                            as: 'packages',
                            attributes: ['function']
                        },
                        {
                            model: sequelize.models.CustomField,
                            as: 'functions',
                            attributes: ['function']
                        }
                    ]
                },
            ]
        });
    }

    /**
     * Subset of the user that is safe to publish on the real-time channel.
     * Credentials (api key and token, password hash and salt), billing and integration ids are never part of it.
     * @returns {Object} Public fields of the user
     */
    toBroadcastJSON() {
        return {
            id: this.id,
            email: this.email,
            plan: this.plan,
            isPremium: this.isPremium,
            currentWorkspaceId: this.currentWorkspaceId,
            canTrial: this.canTrial,
            cryptoPaymentEnabled: this.cryptoPaymentEnabled
        };
    }

    /**
     * Finds a user by Stripe customer ID.
     * @param {string} stripeCustomerId - Stripe customer identifier
     * @returns {Promise<User|null>} User with workspaces
     */
    static findByStripeCustomerId(stripeCustomerId) {
        return User.findOne({
            where: {
                stripeCustomerId: stripeCustomerId
            },
            attributes: ['email', 'firebaseUserId', 'id', 'isPremium', 'plan'],
            include: ['workspaces', 'currentWorkspace']
        });
    }

    /**
     * Finds a user by auth ID with minimal workspace data for authentication.
     * Only loads basic workspace info needed for authorization, not complex associations.
     * @param {string} firebaseUserId - Firebase authentication UID
     * @param {string} workspaceName - Name of workspace to include
     * @returns {Promise<User|null>} User with minimal workspace data
     */
    static findByAuthIdWithWorkspaceAuth(firebaseUserId, workspaceName) {
        const Workspace = sequelize.models.Workspace;
        return User.findOne({
            where: {
                firebaseUserId: firebaseUserId
            },
            attributes: ['id', 'firebaseUserId', 'isPremium'],
            include: [
                {
                    model: Workspace,
                    as: 'workspaces',
                    attributes: ['id', 'name', 'public', 'userId', 'networkId', 'rpcServer', 'statusPageEnabled', 'rpcHealthCheckEnabled', 'integrityCheckStartBlockNumber', 'tracing', 'isRemote'],
                    where: {
                        name: workspaceName,
                        pendingDeletion: false
                    }
                }
            ]
        });
    }

    /**
     * Finds a user by auth ID with a lightweight workspace load.
     * Only includes explorer (for slug/shouldSync), no deep associations.
     * @param {string} firebaseUserId - Firebase authentication UID
     * @param {string} workspaceName - Name of workspace to include
     * @returns {Promise<User|null>} User with specified workspace
     */
    static findByAuthIdWithWorkspaceLight(firebaseUserId, workspaceName) {
        const Workspace = sequelize.models.Workspace;
        return User.findOne({
            where: {
                firebaseUserId: firebaseUserId
            },
            attributes: ['id', 'firebaseUserId', 'isPremium'],
            include: [
                {
                    model: Workspace,
                    as: 'workspaces',
                    where: {
                        name: workspaceName,
                        pendingDeletion: false
                    },
                    include: [
                        {
                            model: sequelize.models.Explorer,
                            as: 'explorer',
                            attributes: ['id', 'slug', 'shouldSync']
                        }
                    ]
                }
            ]
        });
    }

    /**
     * Finds a user by auth ID with a specific workspace loaded.
     * @param {string} firebaseUserId - Firebase authentication UID
     * @param {string} workspaceName - Name of workspace to include
     * @returns {Promise<User|null>} User with specified workspace
     */
    static findByAuthIdWithWorkspace(firebaseUserId, workspaceName) {
        const Workspace = sequelize.models.Workspace;
        return User.findOne({
            where: {
                firebaseUserId: firebaseUserId
            },
            attributes: ['email', 'firebaseUserId', 'id', 'isPremium', 'plan'],
            include: [
                {
                    model: Workspace,
                    as: 'workspaces',
                    where: {
                        name: workspaceName,
                        pendingDeletion: false
                    },
                    include: [
                        {
                            model: sequelize.models.Explorer,
                            as: 'explorer',
                            include: {
                                model: sequelize.models.StripeSubscription,
                                as: 'stripeSubscription',
                                include: {
                                    model: sequelize.models.StripePlan,
                                    as: 'stripePlan'
                                }
                            }
                        },
                        {
                            model: sequelize.models.IntegrityCheck,
                            as: 'integrityCheck',
                            include: 'block'
                        },
                        {
                            model: sequelize.models.RpcHealthCheck,
                            as: 'rpcHealthCheck'
                        },
                        {
                            model: sequelize.models.OrbitChainConfig,
                            as: 'orbitConfig'
                        },
                        {
                            model: sequelize.models.OpChainConfig,
                            as: 'opConfig'
                        }
                    ]
                },
                'currentWorkspace'
            ]
        });
    }

    /**
     * Creates an admin user for self-hosted instances.
     * @param {string} email - Admin email address
     * @param {string} password - Admin password
     * @returns {Promise<User>} Created admin user
     * @throws {Error} If not self-hosted or email exists
     */
    static async createAdmin(email, password) {
        if (!isSelfHosted())
            throw new Error('This feature is only available on self-hosted instances');

        const existingUser = await User.findOne({ where: { email } });
        if (existingUser)
            throw new Error('This email address is already registered.');

        const apiKey = uuidAPIKey.create().apiKey;
        const encryptedKey = encrypt(apiKey);

        let uid, passwordSalt, passwordHash;
        ({ uid, passwordSalt, passwordHash } = { uid: randomUUID(), ...(await firebaseHash(password)) });

        return User.create({
            firebaseUserId: uid,
            email,
            apiKey: encryptedKey,
            stripeCustomerId: 'dummy',
            plan: 'premium',
            passwordHash,
            passwordSalt,
            canUseDemoPlan: true,
            canTrial: false
        });
    }

    /**
     * Creates a new user with all required data.
     * @param {string} firebaseUserId - Firebase authentication UID
     * @param {string} email - User email address
     * @param {string} apiKey - Encrypted API key
     * @param {string} stripeCustomerId - Stripe customer ID
     * @param {string} plan - Subscription plan
     * @param {number} [explorerSubscriptionId] - Explorer subscription ID
     * @param {string} [passwordHash] - Hashed password for self-hosted
     * @param {string} [passwordSalt] - Password salt for self-hosted
     * @param {string} [qnId] - QuickNode ID
     * @param {Object} [signupContext] - Signup context forwarded to the processUser job (source, flow, chain)
     * @returns {Promise<User>} Created user
     * @throws {Error} If email already registered
     */
    static async safeCreate(firebaseUserId, email, apiKey, stripeCustomerId, plan, explorerSubscriptionId, passwordHash, passwordSalt, qnId, signupContext) {
        if (!firebaseUserId || !email || !apiKey || !stripeCustomerId || !plan) throw new Error('[User.createUser] Missing parameter');

        const existingUser = await User.findOne({
            where: {
                [Op.or]: [
                    { firebaseUserId: firebaseUserId },
                    { email: email }
                ]
            }
        })

        if (existingUser)
            throw new Error('This email address is already registered.');

        return User.create(sanitize({
            firebaseUserId: firebaseUserId,
            email: email,
            apiKey: apiKey,
            stripeCustomerId: stripeCustomerId,
            plan: plan,
            explorerSubscriptionId: explorerSubscriptionId,
            passwordHash: passwordHash,
            passwordSalt: passwordSalt,
            qnId
        }), { signupContext });
    }

    /**
     * Creates an explorer with workspace from configuration options.
     * @param {Object} options - Explorer configuration
     * @param {string} options.backendRpcServer - Backend RPC URL
     * @param {string} [options.frontendRpcServer] - Frontend RPC URL
     * @param {string} options.name - Explorer name
     * @param {number} options.networkId - Chain ID
     * @param {string} [options.chain='ethereum'] - Chain type. Also reported (null when absent) on the explorer_create analytics event
     * @param {string} [options.onboarding_source] - Where the explorer was created from, reported on the explorer_create analytics event
     * @param {string} [options.tracing='other'] - Tracing type
     * @param {Object} [options.faucet] - Faucet configuration
     * @param {string} [options.token] - Native token symbol
     * @param {string} [options.slug] - URL slug
     * @param {string} [options.totalSupply] - Total supply (wei string)
     * @param {boolean} [options.isDemo=false] - Whether demo explorer
     * @param {Object} [options.subscription] - Stripe subscription data
     * @returns {Promise<Explorer>} Created explorer
     */
    createExplorerFromOptions({ backendRpcServer, frontendRpcServer, name, networkId, chain, onboarding_source, tracing = 'other', faucet, token, slug, totalSupply, branding, qnEndpointId, domains = [], isDemo = false, subscription, integrityCheckStartBlockNumber }) {
        if (!backendRpcServer || !name || !networkId)
            throw new Error('Missing parameters');

        return sequelize.transaction(async transaction => {
            const existingWorkspace = await sequelize.models.Workspace.findOne({ where: { name, userId: this.id }});
            if (existingWorkspace)
                throw new Error('You already have a workspace with this name');

            const workspace = await this.createWorkspace(sanitize({
                name: name,
                public: true,
                chain: chain === undefined ? 'ethereum' : chain,
                networkId: networkId,
                rpcServer: backendRpcServer,
                tracing: tracing,
                dataRetentionLimit: this.defaultDataRetentionLimit,
                integrityCheckStartBlockNumber: integrityCheckStartBlockNumber,
                browserSyncEnabled: false,
                storageEnabled: false,
                erc721LoadingEnabled: false,
                rpcHealthCheckEnabled: true,
                rateLimitInterval: SYNC_RATE_LIMIT_INTERVAL,
                rateLimitMaxInInterval: SYNC_RATE_LIMIT_MAX_IN_INTERVAL,
                qnEndpointId
            }), { transaction });

            if (!workspace)
                throw new Error('Could not create workspace');

            if (!this.currentWorkspaceId)
                await this.update({ currentWorkspaceId: workspace.id }, { transaction });

            const tentativeSlug = slug || slugify(workspace.name);
            const existingExplorer = await sequelize.models.Explorer.findOne({ where: { slug: tentativeSlug }});
            const explorerSlug = existingExplorer ?
                `${tentativeSlug}-${Math.floor(Math.random() * 100)}` :
                tentativeSlug;

            if (totalSupply && !validateBNString(totalSupply))
                throw new Error('Invalid total supply. It needs to be a string representing a positive wei amount.');

            const explorer = await workspace.createExplorer(sanitize({
                token, totalSupply, isDemo,
                userId: this.id,
                chainId: workspace.networkId,
                slug: explorerSlug,
                name: workspace.name,
                rpcServer: frontendRpcServer || backendRpcServer,
                themes: { 'default': {}},
                domain: `${explorerSlug}.${process.env.APP_DOMAIN}`
            }), { transaction, onboarding_source, chain: chain || null });

            let updatedBranding = branding;
            if (isDemo) {
                const jwtToken = encode({ explorerId: explorer.id });
                // The lifetime is the demo plan's, as enforced by removeExpiredExplorers
                const demoPlan = subscription && await sequelize.models.StripePlan.findByPk(subscription.stripePlanId, { transaction });
                const expiresAfterDays = demoPlan && demoPlan.capabilities && demoPlan.capabilities.expiresAfter;
                const lifetime = expiresAfterDays ?
                    ` that will expire after ${expiresAfterDays} ${expiresAfterDays == 1 ? 'day' : 'days'} (deleted ${GRACE_PERIOD_HOURS} hours later)` :
                    '';
                updatedBranding = {
                    banner: `This is a demo explorer${lifetime} and is limited to 5,000 txs. To remove the limit & set it up permanently,&nbsp;<a data-vue-action="openMigrationModal" data-jwt="${jwtToken}" href="#">click here</a>.`
                };
            }

            if (updatedBranding)
                await explorer.safeUpdateBranding(updatedBranding, transaction);

            if (faucet)
                await explorer.safeCreateFaucet(faucet.amount, faucet.interval, transaction);

            if (domains && domains.length) {
                if (domains.length > 10)
                    throw new Error(`Can't set more than 10 domains on creation. Use the domain creation endpoint to add more.`);
                for (let i = 0; i < domains.length; i++)
                    await explorer.safeCreateDomain(domains[i], transaction);
            }

            if (subscription)
                await explorer.safeCreateSubscription(subscription.stripePlanId, subscription.stripeId, subscription.cycleEndsAt, subscription.status);

            return explorer;
        });
    }

    /**
     * Generates a JWT API token for the user.
     * @returns {string} Encoded JWT token with API key and user ID
     */
    getApiToken() {
        return encode({
            apiKey: decrypt(this.apiKey),
            firebaseUserId: this.firebaseUserId
        });
    }

    /**
     * Disables trial mode for the user.
     * @returns {Promise<User>} Updated user
     */
    disableTrialMode() {
        return this.update({ canTrial: false });
    }

    /**
     * Data retention, in days, that the plan gives to a private workspace. 0 means unlimited.
     * Free plan: the free-tier default (7 days). Premium: unlimited.
     * @param {string} [plan=this.plan] - Plan to compute the limit for
     * @returns {number} Retention in days
     */
    getPlanDataRetentionLimit(plan = this.plan) {
        return plan == 'premium' ? 0 : getFreeTierDefaultRetentionDays();
    }

    /**
     * Changes the user's plan and keeps the retention limit of their private workspaces in step:
     * upgrading to premium clears it (unlimited), downgrading to free restores the free-tier limit.
     * Does nothing when the plan is unchanged, so a free user's workspaces are never rewritten by an unrelated
     * billing event.
     * @param {string} plan - 'free' or 'premium'
     * @returns {Promise<User>} The user
     */
    safeUpdatePlan(plan) {
        if (this.plan == plan)
            return Promise.resolve(this);

        return sequelize.transaction(async transaction => {
            await this.update({ plan }, { transaction });
            await sequelize.models.Workspace.update(
                { dataRetentionLimit: this.getPlanDataRetentionLimit(plan) },
                { where: { userId: this.id, public: false }, transaction }
            );
            return this;
        });
    }

    async safeCreateWorkspaceWithExplorer(data) {
        const existingWorkspace = await sequelize.models.Workspace.findOne({
            where: {
                userId: this.id,
                name: data.name
            }
        });

        if (existingWorkspace)
            throw new Error('An explorer with this name already exists.');

        return sequelize.transaction(async transaction => {
            const workspace = await this.createWorkspace(sanitize({
                name: data.name,
                public: true,
                chain: 'ethereum',
                networkId: data.networkId,
                rpcServer: data.rpcServer,
                tracing: data.tracing,
                dataRetentionLimit: data.dataRetentionLimit || this.defaultDataRetentionLimit,
                browserSyncEnabled: false,
                storageEnabled: false,
                erc721LoadingEnabled: false,
                rateLimitInterval: SYNC_RATE_LIMIT_INTERVAL,
                rateLimitMaxInInterval: SYNC_RATE_LIMIT_MAX_IN_INTERVAL,
                qnEndpointId: data.qnEndpointId
            }), { transaction });

            if (!workspace)
                throw new Error('Could not create explorer.');

            return workspace.safeCreateExplorer(transaction);
        });
    };

    async safeCreateWorkspace(data, transaction) {
        const fn = async transaction => {
            const existingWorkspace = await sequelize.models.Workspace.findOne({
                where: {
                    userId: this.id,
                    name: data.name,
                    pendingDeletion: false
                }
            });

            if (existingWorkspace)
                throw new Error('A workspace with this name already exists.');

            const workspace = await this.createWorkspace(sanitize({
                name: data.name,
                public: data.public,
                chain: data.chain,
                networkId: data.networkId,
                rpcServer: data.rpcServer,
                defaultAccount: data.settings && data.settings.defaultAccount,
                gasLimit: data.settings && data.settings.gasLimit,
                gasPrice: data.settings && data.settings.gasPrice,
                tracing: data.tracing,
                dataRetentionLimit: data.dataRetentionLimit === undefined && !data.public ? this.getPlanDataRetentionLimit() : data.dataRetentionLimit,
                qnEndpointId: data.qnEndpointId
            }), { transaction });

            return sequelize.models.Workspace.findOne({
                where: { id: workspace.id },
                include: {
                    model: sequelize.models.Explorer,
                    as: 'explorer',
                    attributes: ['id']
                }
            });
        };

        return transaction ? fn(transaction) : sequelize.transaction(fn);
    }
  }
  User.init({
    apiToken: {
        type: DataTypes.VIRTUAL,
        get() {
            return this.getDataValue('apiKey') ?
                encode({
                    firebaseUserId: this.getDataValue('firebaseUserId'),
                    apiKey: decrypt(this.getDataValue('apiKey'))
                }) :
                null;
        }
    },
    defaultDataRetentionLimit: DataTypes.INTEGER,
    canUseDemoPlan: DataTypes.BOOLEAN,
    apiKey: DataTypes.STRING,
    firebaseUserId: DataTypes.STRING,
    email: DataTypes.STRING,
    currentWorkspaceId: DataTypes.INTEGER,
    plan: DataTypes.STRING,
    stripeCustomerId: DataTypes.STRING,
    cryptoPaymentEnabled: DataTypes.BOOLEAN,
    explorerSubscriptionId: DataTypes.STRING,
    passwordHash: DataTypes.STRING,
    passwordSalt: DataTypes.STRING,
    canTrial: DataTypes.BOOLEAN,
    qnId: DataTypes.STRING,
    isPremium: {
        type: DataTypes.VIRTUAL,
        get() {
            return this.getDataValue('plan') == 'premium';
        }
    }
  }, {
    hooks: {
        afterCreate(user, options) {
            // The only place that enqueues processUser, so a signup emits a single auth:user_signup event.
            // Callers give the signup context (source, flow, chain) through the create options.
            return enqueue('processUser', `processUser-${user.id}`, { id: user.id, ...options.signupContext });
        },
        afterUpdate(user, options) {
            trigger(`private-cache-users;id=${user.id}`, 'updated', user.toBroadcastJSON());
        }
    },
    sequelize,
    modelName: 'User',
    tableName: 'users'
  });
  return User;
};