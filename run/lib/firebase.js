/**
 * @fileoverview Database access layer for API endpoints.
 * Provides methods to interact with Sequelize models from the API.
 * Handles parameter validation, resource access control, and user authorization.
 *
 * APIs should use methods from this file and not interact with models directly.
 * Background jobs can interact with models directly as they are not user-exposed.
 *
 * @module lib/firebase
 */
const Sequelize = require('sequelize');
const { getDemoUserId, getMaxBlockForSyncReset } = require('./env');
const models = require('../models');
const redis = require('./redis');
const logger = require('./logger');
const { firebaseHash }  = require('./crypto');
const { ORBIT_L2_TO_L1_LOG_TOPIC } = require('../constants/orbit');
const { sanitize, withTimeout } = require('./utils');
const { isTracingEnabled } = require('./tracing');
const etherscanQueries = require('./etherscanQueries');
const { PublicReadTimeoutError } = require('./errors');
const { SEND_OFFSET_HOURS: DRIP_SEND_OFFSET_HOURS } = require('../emails/drip-content');

const ACTIVE_WALLET_COUNT_CACHE_TTL_SECONDS = 300;
// Postgres statement_timeout (ms) applied to every Etherscan query; for getClosestBlockNumber it covers the whole search
const ETHERSCAN_QUERY_TIMEOUT_MS = 5000;
// Postgres statement_timeout (ms) applied to each statement of the public lists, and of the date charts,
// whose "all time" range is legitimately slower
const PUBLIC_READ_TIMEOUT_MS = 15000;
const PUBLIC_CHART_TIMEOUT_MS = 30000;
const STATEMENT_TIMEOUT_SQLSTATE = '57014';
// Shared Redis client uses maxRetriesPerRequest: null, so commands queue indefinitely
// during a connection outage instead of rejecting. Cap each cache op so the DB fallback
// stays reachable.
const ACTIVE_WALLET_COUNT_CACHE_TIMEOUT_MS = 500;

const Op = Sequelize.Op;
const User = models.User;
const TokenTransfer = models.TokenTransfer;
const Transaction = models.Transaction;
const Workspace = models.Workspace;
const TransactionReceipt = models.TransactionReceipt;
const Explorer = models.Explorer;
const Contract = models.Contract;
const ContractVerification = models.ContractVerification;
const Block = models.Block;
const StripeSubscription = models.StripeSubscription;
const StripePlan = models.StripePlan;
const ExplorerDomain = models.ExplorerDomain;
const RpcHealthCheck = models.RpcHealthCheck;
const StripeQuotaExtension = models.StripeQuotaExtension;
const ExplorerFaucet = models.ExplorerFaucet;
const ExplorerV2Dex = models.ExplorerV2Dex;
const V2DexPair = models.V2DexPair;
const OrbitBatch = models.OrbitBatch;
const OrbitChainConfig = models.OrbitChainConfig;
const OrbitWithdrawal = models.OrbitWithdrawal;
const OrbitDeposit = models.OrbitDeposit;
const OpBatch = models.OpBatch;
const OpChainConfig = models.OpChainConfig;
const OpOutput = models.OpOutput;
const OpDeposit = models.OpDeposit;
const OpWithdrawal = models.OpWithdrawal;
const SentryPipelineRun = models.SentryPipelineRun;
const DemoDripSchedule = models.DemoDripSchedule;

/**
 * Creates an orbit config for an explorer
 * @param {string} userId - The user id
 * @param {string} explorerId - The explorer id
 * @param {Object} params - The parameters to create
 * @returns {Promise<Object>} - The created orbit config
 */
const createOrbitConfig = async (userId, explorerId, params) => {
    if (!userId || !explorerId || !params)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            '$workspace.userId$': userId
        },
        include: {
            model: Workspace,
            as: 'workspace',
            include: {
                model: OrbitChainConfig,
                as: 'orbitConfig'
            }
        }
    });

    if (!explorer)
        throw new Error('Could not find explorer');

    if (explorer.workspace.orbitConfig)
        throw new Error('Orbit config already exists');
    
    return explorer.workspace.safeCreateOrbitConfig(params, userId);
}

/**
 * Updates an existing orbit config for an explorer
 * @param {string} userId - The user id
 * @param {string} explorerId - The explorer id
 * @param {Object} params - The parameters to update
 * @returns {Promise<Object>} - The updated orbit config
 */
const updateOrbitConfig = async (userId, explorerId, params) => {
    if (!userId || !explorerId || !params)
        throw new Error('Missing parameter');

    const config = await OrbitChainConfig.findOne({
        where: {
            '$workspace.userId$': userId,
            '$workspace.explorer.id$': explorerId
        },
        include: {
            model: Workspace,
            as: 'workspace',
            include: {
                model: Explorer,
                as: 'explorer'
            }
        }
    });

    if (!config)
        throw new Error('Could not find orbit config');

    return config.safeUpdate(params);
};

/**
 * Retrieves an orbit config for an explorer
 * @param {string} userId - The user id
 * @param {string} explorerId - The explorer id
 * @returns {Promise<Object>} - The orbit config
 */
const getOrbitConfig = async (userId, explorerId) => {
    if (!userId || !explorerId)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            '$workspace.userId$': userId
        },
        include: {
            model: Workspace,
            as: 'workspace',
            include: {
                model: OrbitChainConfig,
                as: 'orbitConfig'
            }
        }
    });

    if (!explorer || !explorer.workspace.orbitConfig)
        return null

    return explorer.workspace.orbitConfig;
}

/**
 * Creates an OP Stack config for an explorer
 * @param {string} userId - The user id
 * @param {string} explorerId - The explorer id
 * @param {Object} params - The parameters to create
 * @returns {Promise<Object>} - The created OP config
 */
const createOpConfig = async (userId, explorerId, params) => {
    if (!userId || !explorerId || !params)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            '$workspace.userId$': userId
        },
        include: {
            model: Workspace,
            as: 'workspace',
            include: {
                model: OpChainConfig,
                as: 'opConfig'
            }
        }
    });

    if (!explorer)
        throw new Error('Could not find explorer');

    if (explorer.workspace.opConfig)
        throw new Error('OP config already exists');

    return explorer.workspace.safeCreateOpConfig(params, userId);
}

/**
 * Updates an existing OP Stack config for an explorer
 * @param {string} userId - The user id
 * @param {string} explorerId - The explorer id
 * @param {Object} params - The parameters to update
 * @returns {Promise<Object>} - The updated OP config
 */
const updateOpConfig = async (userId, explorerId, params) => {
    if (!userId || !explorerId || !params)
        throw new Error('Missing parameter');

    const config = await OpChainConfig.findOne({
        where: {
            '$workspace.userId$': userId,
            '$workspace.explorer.id$': explorerId
        },
        include: {
            model: Workspace,
            as: 'workspace',
            include: {
                model: Explorer,
                as: 'explorer'
            }
        }
    });

    if (!config)
        throw new Error('Could not find OP config');

    return config.safeUpdate(params);
};

/**
 * Retrieves an OP Stack config for an explorer
 * @param {string} userId - The user id
 * @param {string} explorerId - The explorer id
 * @returns {Promise<Object>} - The OP config
 */
const getOpConfig = async (userId, explorerId) => {
    if (!userId || !explorerId)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            '$workspace.userId$': userId
        },
        include: {
            model: Workspace,
            as: 'workspace',
            include: {
                model: OpChainConfig,
                as: 'opConfig'
            }
        }
    });

    if (!explorer || !explorer.workspace.opConfig)
        return null

    return explorer.workspace.opConfig;
}

/**
 * Retrieves available L1 parent workspaces for OP Stack configuration
 * @returns {Promise<Array>} - List of available parent workspaces with id, name, and networkId
 */
const getAvailableOpParents = async () => {
    const workspaces = await Workspace.getAvailableTopOpParent();
    return workspaces.map(w => ({
        id: w.id,
        name: w.name,
        networkId: w.networkId
    }));
}

/**
 * Retrieves a list of orbit deposits for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Array>} - A list of orbit deposits
 */
const getWorkspaceOrbitDeposits = async (workspaceId, page, itemsPerPage, order) => {
    if (!workspaceId)
        throw new Error('Missing parameter');
    
    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return OrbitDeposit.findAndCountAll({
        where: { workspaceId },
        order: [['messageIndex', order]],
        limit: parseInt(itemsPerPage),
        offset: (parseInt(page) - 1) * parseInt(itemsPerPage)
    });
}

/**
 * Retrieves the l2 transaction containing an orbit withdrawal
 * Data will be used to build claim calldata
 * @param {string} workspaceId - The workspace id
 * @param {string} hash - The hash of the transaction
 * @param {number} messsageNumber - The message number of the withdrawal
 * @returns {Promise<Object>} - The orbit withdrawal
 */
const getL2TransactionForOrbitWithdrawalClaim = async (workspaceId, hash, messsageNumber) => {
    if (!workspaceId || !hash)
        throw new Error('Missing parameter');

    const withdrawal = await OrbitWithdrawal.findOne({
        where: {
            workspaceId,
            l2TransactionHash: hash,
            messageNumber: messsageNumber
        },
        include: [
            {
                model: Transaction,
                as: 'l2Transaction',
                include: [
                    {
                        model: TransactionReceipt,
                        as: 'receipt',
                    },
                    {
                        model: Workspace,
                        as: 'workspace',
                        include: {
                            model: OrbitChainConfig,
                            as: 'orbitConfig',
                            attributes: ['outboxContract', 'parentChainRpcServer', 'parentChainId']
                        }
                    }
                ]
            },
        ]
    });

    const logs = await withdrawal.l2Transaction.receipt.getLogs();

    const log = logs.find(log => log.topics[0] === ORBIT_L2_TO_L1_LOG_TOPIC);

    return { log, transaction: withdrawal.l2Transaction };
};

/**
 * Retrieves an orbit withdrawal l2 transactionfor a workspace
 * @param {string} workspaceId - The workspace id
 * @param {string} hash - The hash of the transaction
 * @returns {Promise<Object>} - The orbit withdrawal
 */
const getL2TransactionOrbitWithdrawals = (workspaceId, hash) => {
    if (!workspaceId || !hash)
        throw new Error('Missing parameter');

    return OrbitWithdrawal.findAndCountAll({
        where: {
            workspaceId,
            l2TransactionHash: hash
        },
        attributes: ['messageNumber', 'status', 'to', 'amount', 'l1TokenAddress', 'tokenSymbol', 'tokenDecimals'],
    });
};

/**
 * Retrieves a list of orbit withdrawals for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Array>} - A list of orbit withdrawals
 */
const getWorkspaceOrbitWithdrawals = (workspaceId, page, itemsPerPage, order) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const sanitizedOrder = order === 'ASC' ? 'ASC' : 'DESC';
    return OrbitWithdrawal.findAndCountAll({
        where: {
            workspaceId
        },
        attributes: ['to', 'amount', 'messageNumber', 'status', 'l1TokenAddress', 'tokenSymbol', 'tokenDecimals', 'timestamp', 'from', 'l2TransactionHash', 'l1TransactionHash'],
        order: [['messageNumber', sanitizedOrder]],
        limit: parseInt(itemsPerPage),
        offset: (parseInt(page) - 1) * parseInt(itemsPerPage)
    });
};

/**
 * Retrieves a list of transactions for a specific batch
 * @param {string} workspaceId - The workspace id
 * @param {number} batchNumber - The batch number
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @param {string} orderBy - The field to order by
 * @returns {Promise<Array>} - A list of orbit batch transactions
 */
const getWorkspaceOrbitBatchTransactions = async (workspaceId, batchNumber, page, itemsPerPage, order, orderBy, address) => {
    if (!workspaceId || !batchNumber)
        throw new Error('Missing parameter');
    
    const batch = await OrbitBatch.findOne({
        where: {
            workspaceId,
            batchSequenceNumber: batchNumber
        }
    });
    
    if (!batch)
        throw new Error('Could not find batch');

    const total = await batch.countTransactions();
    const items = await batch.getFilteredTransactions(page, itemsPerPage, order, orderBy, address);

    return {
        total,
        items
    };
};

/**
 * Retrieves a list of blocks for a specific batch
 * @param {string} workspaceId - The workspace id
 * @param {number} batchNumber - The batch number
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Array>} - A list of orbit batch blocks
 */
const getOrbitBatchBlocks = async (workspaceId, batchNumber, page, itemsPerPage, order) => {
    if (!workspaceId || !batchNumber)
        throw new Error('Missing parameter');

    const batch = await OrbitBatch.findOne({
        where: {
            workspaceId,
            batchSequenceNumber: batchNumber
        }
    });

    if (!batch)
        throw new Error('Could not find batch');

    return batch.getFilteredBlocks(page, itemsPerPage, order);
};

/**
 * Retrieves an orbit batch by its sequence number for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} batchNumber - The batch number
 * @returns {Promise<Object>} - The orbit batch
 */
const getOrbitBatch = async (workspaceId, batchNumber) => {
    if (!workspaceId || !batchNumber)
        throw new Error('Missing parameter');

    const batch = await OrbitBatch.findOne({
        where: {
            workspaceId,
            batchSequenceNumber: batchNumber
        },
        attributes: [
            'id',
            'batchSequenceNumber',
            'postedAt',
            'confirmationStatus',
            'parentChainBlockNumber',
            'parentChainTxHash',
            'beforeAcc',
            'afterAcc',
            [Sequelize.literal(`
                (
                    SELECT COUNT(t.id)
                    FROM orbit_batches ob
                    JOIN blocks b ON b."orbitBatchId" = ob.id
                    JOIN transactions t ON t."blockId" = b.id
                    WHERE ob."batchSequenceNumber" = ${Number(batchNumber)}
                    AND ob."workspaceId" = ${Number(workspaceId)}
                )::int
            `), 'transactionCount'],
            [Sequelize.literal(`
                (
                    SELECT COUNT(*)
                    FROM orbit_batches ob
                    JOIN blocks b ON b."orbitBatchId" = ob.id
                    WHERE ob."batchSequenceNumber" = ${Number(batchNumber)}
                    AND ob."workspaceId" = ${Number(workspaceId)}
                )::int
            `), 'blockCount']
        ]
    });

    if (!batch)
        throw new Error('Could not find batch');

    return batch.toJSON();
};

/**
 * Retrieves a list of orbit batches for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Array>} - A list of orbit batches
 */
const getWorkspaceOrbitBatches = async (workspaceId, page, itemsPerPage, order) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getFilteredOrbitBatches(page, itemsPerPage, order);
};

// OP Stack Functions

/**
 * Retrieves a list of OP batches for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Array>} - A list of OP batches
 */
const getWorkspaceOpBatches = async (workspaceId, page, itemsPerPage, order) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const sanitizedOrder = order === 'ASC' ? 'ASC' : 'DESC';
    return OpBatch.findAndCountAll({
        where: { workspaceId },
        order: [['batchIndex', sanitizedOrder]],
        limit: parseInt(itemsPerPage) || 10,
        offset: ((parseInt(page) || 1) - 1) * (parseInt(itemsPerPage) || 10)
    });
};

/**
 * Retrieves an OP batch by its index for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} batchIndex - The batch index
 * @returns {Promise<Object>} - The OP batch
 */
const getOpBatch = async (workspaceId, batchIndex) => {
    if (!workspaceId || batchIndex === undefined)
        throw new Error('Missing parameter');

    const batch = await OpBatch.findOne({
        where: {
            workspaceId,
            batchIndex: parseInt(batchIndex)
        }
    });

    if (!batch)
        throw new Error('Could not find batch');

    // Get the OpChainConfig to include parentChainExplorer for blob links
    const opConfig = await OpChainConfig.findOne({
        where: { workspaceId },
        attributes: ['parentChainExplorer']
    });

    const result = batch.toJSON();
    result.parentChainExplorer = opConfig?.parentChainExplorer || 'https://eth.blockscout.com';
    return result;
};

/**
 * Retrieves L2 transactions for a specific OP batch
 * @param {string} workspaceId - The workspace id
 * @param {number} batchIndex - The batch index
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Object>} - List of transactions and total count
 */
const getOpBatchTransactions = async (workspaceId, batchIndex, page, itemsPerPage, order) => {
    if (!workspaceId || batchIndex === undefined)
        throw new Error('Missing parameter');

    const batch = await OpBatch.findOne({
        where: {
            workspaceId,
            batchIndex: parseInt(batchIndex)
        }
    });

    if (!batch)
        throw new Error('Could not find batch');

    // If batch has L2 block range, query transactions in that range
    if (batch.l2BlockStart !== null && batch.l2BlockEnd !== null) {
        const sanitizedOrder = order === 'ASC' ? 'ASC' : 'DESC';
        const result = await Transaction.findAndCountAll({
            where: {
                workspaceId,
                blockNumber: {
                    [Op.between]: [batch.l2BlockStart, batch.l2BlockEnd]
                }
            },
            order: [['blockNumber', sanitizedOrder], ['transactionIndex', sanitizedOrder]],
            limit: parseInt(itemsPerPage) || 10,
            offset: ((parseInt(page) || 1) - 1) * (parseInt(itemsPerPage) || 10)
        });
        return { total: result.count, items: result.rows };
    }

    // Otherwise return empty result (batch blocks not yet linked)
    return { total: 0, items: [] };
};

/**
 * Retrieves L2 blocks for a specific OP batch
 * @param {string} workspaceId - The workspace id
 * @param {number} batchIndex - The batch index
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Object>} - List of blocks and total count
 */
const getOpBatchBlocks = async (workspaceId, batchIndex, page, itemsPerPage, order) => {
    if (!workspaceId || batchIndex === undefined)
        throw new Error('Missing parameter');

    const batch = await OpBatch.findOne({
        where: {
            workspaceId,
            batchIndex: parseInt(batchIndex)
        }
    });

    if (!batch)
        throw new Error('Could not find batch');

    // If batch has L2 block range, query blocks in that range
    if (batch.l2BlockStart !== null && batch.l2BlockEnd !== null) {
        const sanitizedOrder = order === 'ASC' ? 'ASC' : 'DESC';
        const result = await Block.findAndCountAll({
            where: {
                workspaceId,
                number: {
                    [Op.between]: [batch.l2BlockStart, batch.l2BlockEnd]
                }
            },
            order: [['number', sanitizedOrder]],
            limit: parseInt(itemsPerPage) || 10,
            offset: ((parseInt(page) || 1) - 1) * (parseInt(itemsPerPage) || 10)
        });
        return { total: result.count, items: result.rows };
    }

    // Otherwise return empty result (batch blocks not yet linked)
    return { total: 0, items: [] };
};

/**
 * Retrieves a list of OP outputs for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Array>} - A list of OP outputs
 */
const getWorkspaceOpOutputs = async (workspaceId, page, itemsPerPage, order) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const sanitizedOrder = order === 'ASC' ? 'ASC' : 'DESC';
    return OpOutput.findAndCountAll({
        where: { workspaceId },
        order: [['outputIndex', sanitizedOrder]],
        limit: parseInt(itemsPerPage) || 10,
        offset: ((parseInt(page) || 1) - 1) * (parseInt(itemsPerPage) || 10)
    });
};

/**
 * Retrieves an OP output by its index for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} outputIndex - The output index
 * @returns {Promise<Object>} - The OP output
 */
const getOpOutput = async (workspaceId, outputIndex) => {
    if (!workspaceId || outputIndex === undefined)
        throw new Error('Missing parameter');

    const output = await OpOutput.findOne({
        where: {
            workspaceId,
            outputIndex: parseInt(outputIndex)
        }
    });

    if (!output)
        throw new Error('Could not find output');

    // Get the OpChainConfig to include parentChainExplorer for L1 links
    const opConfig = await OpChainConfig.findOne({
        where: { workspaceId },
        attributes: ['parentChainExplorer']
    });

    const result = output.toJSON();
    result.parentChainExplorer = opConfig?.parentChainExplorer || 'https://eth.blockscout.com';
    return result;
};

/**
 * Retrieves a list of OP deposits for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Array>} - A list of OP deposits
 */
const getWorkspaceOpDeposits = async (workspaceId, page, itemsPerPage, order) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const sanitizedOrder = order === 'ASC' ? 'ASC' : 'DESC';
    return OpDeposit.findAndCountAll({
        where: { workspaceId },
        order: [['l1BlockNumber', sanitizedOrder]],
        limit: parseInt(itemsPerPage) || 10,
        offset: ((parseInt(page) || 1) - 1) * (parseInt(itemsPerPage) || 10)
    });
};

/**
 * Retrieves an OP deposit by L1 transaction hash
 * @param {string} workspaceId - The workspace id
 * @param {string} hash - The L1 transaction hash
 * @returns {Promise<Object>} - The OP deposit
 */
const getOpDepositByL1Hash = async (workspaceId, hash) => {
    if (!workspaceId || !hash)
        throw new Error('Missing parameter');

    const deposit = await OpDeposit.findOne({
        where: {
            workspaceId,
            l1TransactionHash: hash.toLowerCase()
        }
    });

    if (!deposit)
        throw new Error('Could not find deposit');

    return deposit.toJSON();
};

/**
 * Retrieves a list of OP withdrawals for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} order - The order to sort by
 * @returns {Promise<Array>} - A list of OP withdrawals
 */
const getWorkspaceOpWithdrawals = async (workspaceId, page, itemsPerPage, order) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const sanitizedOrder = order === 'ASC' ? 'ASC' : 'DESC';
    return OpWithdrawal.findAndCountAll({
        where: { workspaceId },
        order: [['l2BlockNumber', sanitizedOrder]],
        limit: parseInt(itemsPerPage) || 10,
        offset: ((parseInt(page) || 1) - 1) * (parseInt(itemsPerPage) || 10)
    });
};

/**
 * Retrieves an OP withdrawal by L2 transaction hash
 * @param {string} workspaceId - The workspace id
 * @param {string} hash - The L2 transaction hash
 * @returns {Promise<Object>} - The OP withdrawal
 */
const getOpWithdrawalByL2Hash = async (workspaceId, hash) => {
    if (!workspaceId || !hash)
        throw new Error('Missing parameter');

    const withdrawal = await OpWithdrawal.findOne({
        where: {
            workspaceId,
            l2TransactionHash: hash.toLowerCase()
        }
    });

    if (!withdrawal)
        throw new Error('Could not find withdrawal');

    return withdrawal.toJSON();
};

/**
 * Retrieves proof data for an OP withdrawal (for proving on L1)
 * @param {string} workspaceId - The workspace id
 * @param {string} hash - The L2 transaction hash
 * @returns {Promise<Object>} - The withdrawal proof data
 */
const getOpWithdrawalProof = async (workspaceId, hash) => {
    if (!workspaceId || !hash)
        throw new Error('Missing parameter');

    const withdrawal = await OpWithdrawal.findOne({
        where: {
            workspaceId,
            l2TransactionHash: hash.toLowerCase()
        },
        include: [
            {
                model: Transaction,
                as: 'l2Transaction',
                include: [
                    {
                        model: TransactionReceipt,
                        as: 'receipt'
                    }
                ]
            }
        ]
    });

    if (!withdrawal)
        throw new Error('Could not find withdrawal');

    // Return withdrawal data needed for proving
    return {
        withdrawalHash: withdrawal.withdrawalHash,
        nonce: withdrawal.nonce,
        sender: withdrawal.sender,
        target: withdrawal.target,
        value: withdrawal.value,
        gasLimit: withdrawal.gasLimit,
        data: withdrawal.data,
        l2BlockNumber: withdrawal.l2BlockNumber,
        status: withdrawal.status
    };
};

/**
 * Return filtered native token balances of all active addresses (paginated)
 * with share % and transaction count
 * @param {integer} workspaceId 
 * @param {integer} page 
 * @param {integer} itemsPerPage 
 * @returns {Promise<Array>} - A list of native token balances
 */
const getFilteredNativeAccounts = async (workspaceId, page, itemsPerPage) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getFilteredNativeAccounts(page, itemsPerPage);
}

/**
 * Checks if a domain is a registered domain.
 * We use on self hosted instances to check if
 * we can issue a SSL certificate for the domain.
 * @param {string} domain - The domain to check
 * @returns {Promise<boolean>} - True if the domain is registered, false otherwise
 */
const isValidExplorerDomain = async (domain) => {
    if (typeof domain !== 'string') return false;
    const explorerDomain = await ExplorerDomain.findOne({
        where: Sequelize.where(Sequelize.fn('lower', Sequelize.col('domain')), domain.trim().toLowerCase().replace(/\.$/, ''))
    });

    return !!explorerDomain;
}

/**
 * Creates an admin user
 * This should only be called on routes that are protected by the self-hosted middleware
 * @param {string} email - The email of the admin user
 * @param {string} password - The password of the admin user
 * @returns {Promise<User>} - The created admin user
 */
const createAdmin = async (email, password) => {
    if (!email || !password)
        throw new Error('Missing parameters');

    return User.createAdmin(email, password);
};

/**
 * Checks if the admin can be setup
 * This should only be called on routes that are protected by the self-hosted middleware
 * This check is to make sure we only create one admin user on self-hosted instances
 * and can't create more later on
 * @returns {Promise<boolean>} - True if the admin can be setup, false otherwise
 */
const canSetupAdmin = async () => {
    const userCount = await User.count();
    return userCount === 0;
}

/**
 * Retrieves a list of token transfers for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string} orderBy - The field to order by
 * @param {string} order - The order to sort by
 * @param {Array} tokenTypes - The types of tokens to return
 * @returns {Promise<Array>} - A list of token transfers
 */
const getWorkspaceTokenTransfers = async (workspaceId, page, itemsPerPage, orderBy, order, tokenTypes) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getFilteredTokenTransfers(page, itemsPerPage, orderBy, order, tokenTypes);
};

/**
 * Retrieves the top tokens by holders for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @param {string[]} patterns - Token patterns to filter by (erc20, erc721, erc1155)
 * @returns {Promise<Array>} - A list of top tokens by holders
 */
const getTopTokensByHolders = async (workspaceId, page, itemsPerPage, patterns = ['erc20']) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getTopTokensByHolders(page, itemsPerPage, patterns);
};

/**
 * Retrieves contract stats for a workspace
 * @param {string} workspaceId - The workspace id
 * @returns {Promise<Object>} - An object containing the contract stats
 * - totalContracts
 * - contractsLast24Hours
 * - verifiedContracts
 * - verifiedContractsLast24Hours
 */
const getWorkspaceContractStats = async (workspaceId) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getContractStats();
};

/**
 * Retrieves a list of verified contracts for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @returns {Promise<Array>} - A list of verified contracts
 */
const getVerifiedContracts = async (workspaceId, page, itemsPerPage) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getVerifiedContracts(page, itemsPerPage);
};

/**
 * Retrieves all trace steps (internal transactions) for a transaction
 * @param {string} workspaceId - The workspace id
 * @param {string} hash - The hash of the transaction
 */
const getTransactionTraceSteps = async (workspaceId, hash) => {
    if (!workspaceId || !hash)
        throw new Error('Missing parameter');

    const transaction = await Transaction.findOne({
        where: {
            hash,
            workspaceId
        }
    });
    if (!transaction)
        throw new Error('Could not find transaction');

    return transaction.getTraceSteps();
};

/**
 * Retrieves all transaction trace steps (internal transactions) for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @returns {Promise<Array>} An array of transaction trace steps
 */
const getWorkspaceTransactionTraceSteps = async (workspaceId, page, itemsPerPage) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getTransactionTraceSteps(page, itemsPerPage);
};

/**
     * Get token balance changes for a transaction
     * @param {number} workspaceId - The ID of the workspace
     * @param {string} hash - The hash of the transaction
     * @param {number} page - The page number
     * @param {number} itemsPerPage - The number of items per page
     * @returns {Promise<Array>} - An array of token balance changes
**/
const getTransactionTokenBalanceChanges = async (workspaceId, hash, page, itemsPerPage) => {
    if (!workspaceId || !hash)
        throw new Error('Missing parameter');

    const transaction = await Transaction.findOne({
        where: {
            hash,
            workspaceId
        }
    });
    if (!transaction)
        throw new Error('Could not find transaction');

    return transaction.getTokenBalanceChanges(page, itemsPerPage);
};

/**
 * Returns the number of token transfers for an address in a given time range.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} address - The address to get the token transfer history for
 * @param {string} from - The start date
 * @param {string} to - The end date
 * @returns {Promise<Array>} The number of token transfers for the address in the given time range
 */
const getAddressTokenTransferHistory = async (workspaceId, address, from, to) => {
    if (!workspaceId || !address || !from || !to)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getAddressTokenTransferHistory(address, from, to);
};

/**
 * Returns the amount of transaction fees spent by an address in a given time range.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} address - The address to get the transaction fees for
 * @param {string} from - The start date
 * @param {string} to - The end date
 * @returns {Promise<Array>} The amount of transaction fees spent by the address in the given time range
 */
const getAddressSpentTransactionFeeHistory = async (workspaceId, address, from, to) => {
    if (!workspaceId || !address || !from || !to)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getAddressSpentTransactionFeeHistory(address, from, to);
};

/**
 * Returns the number of transactions for an address in a given time range.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} address - The address to get the number of transactions for
 * @param {string} from - The start date
 * @param {string} to - The end date
 * @returns {Promise<Array>} The number of transactions for the address in the given time range
 */
const getAddressTransactionHistory = async (workspaceId, address, from, to) => {
    if (!workspaceId || !address || !from || !to)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getAddressTransactionHistory(address, from, to);
};

/**
 * Returns the number of transaction steps for an address.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} address - The address to get the number of transaction steps for
 * @returns {Promise<number>} The number of transaction steps for the address
 */
const countAddressTransactionTraceSteps = async (workspaceId, address) => {
    if (!workspaceId || !address)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.countAddressTransactionTraceSteps(address);
};

/**
 * Returns all internal transactions involving an address.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} address - The address to get the internal transactions for
 * @param {number} [page] - The page number
 * @param {number} [itemsPerPage] - The number of items per page
 * @returns {Promise<Array>} Internal transactions for the address
 */
const getAddressTransactionTraceSteps = async (workspaceId, address, page, itemsPerPage) => {
    if (!workspaceId || !address)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getAddressTransactionTraceSteps(address, page, itemsPerPage);
};

/**
 * Gets the burnt fees for the last 24 hours for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @returns {Promise<number>} The burnt fees for the last 24 hours
 */
const getLast24hBurntFees = async (workspaceId) => {
    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getLast24hBurntFees();
};

/**
 * Gets the total gas used for the last 24 hours for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @returns {Promise<number>} The total gas used for the last 24 hours
 */
const getLast24hTotalGasUsed = async (workspaceId) => {
    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getLast24hTotalGasUsed();
};

/**
 * Gets the gas utilization ratio for the last 24 hours for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @returns {Promise<number>} The gas utilization ratio for the last 24 hours
 */
const getLast24hGasUtilisationRatio = async (workspaceId) => {
    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getLast24hGasUtilisationRatio();
};

/**
 * Gets the average transaction fee for the last 24 hours for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @returns {Promise<number>} The average transaction fee for the last 24 hours
 */
const getLast24hAverageTransactionFee = async (workspaceId) => {
    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getLast24hAverageTransactionFee();
};

/**
 * Gets the total transaction fees for the last 24 hours for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @returns {Promise<number>} The total transaction fees for the last 24 hours
 */
const getLast24hTransactionFees = async (workspaceId) => {
    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getLast24hTransactionFees();
};

/**
 * Gets the transaction fee history for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} from - Start day
 * @param {string} to - End day
 * @returns {Promise<Array>} The transaction fees per day
 */
const getTransactionFeeHistory = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getTransactionFeeHistory(from, to);
};

/**
 * Replaces a workspace with a new one for explorer reset.
 * Deletes the old workspace in the background.
 * @param {number} userId - The ID of the user
 * @param {number} workspaceId - The ID of the workspace
 * @returns {Promise<Object>} The duplicated (new) workspace
 */
const replaceWorkspace = async (userId, workspaceId) => {
    if (!userId || !workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findOne({
        where: {
            id: workspaceId,
            userId
        }
    });

    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.replace();
}

/**
 * Gets the block size history for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} from - The start date
 * @param {string} to - The end date
 * @returns {Promise<Array>} The block size history per day
 */
const getBlockSizeHistory = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getBlockSizeHistory(from, to);
};

/**
 * Gets the block time history for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} from - The start date
 * @param {string} to - The end date
 * @returns {Promise<Array>} The block time history per day
 */
const getBlockTimeHistory = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getBlockTimeHistory(from, to);
};

/**
 * Gets the latest biggest gas spenders for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @param {number} [intervalInHours=24] - The interval in hours
 * @param {number} [limit=50] - The limit of gas spenders to return
 * @returns {Promise<Array>} The gas spenders with gasUsed, gasCost, percentUsed
 */
const getLatestGasSpenders = async (workspaceId, intervalInHours = 24, limit = 50) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getLatestGasSpenders(intervalInHours, limit);
};

/**
 * Gets the latest biggest gas consumers for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @param {number} [intervalInHours=24] - The interval in hours
 * @param {number} [limit=50] - The limit of gas consumers to return
 * @returns {Promise<Array>} The gas consumers with gasUsed, gasCost
 */
const getLatestGasConsumers = async (workspaceId, intervalInHours = 24, limit = 50) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getLatestGasConsumers(intervalInHours, limit);
};

/**
 * Gets the gas utilization ratio history for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} from - The start date
 * @param {string} to - The end date
 * @returns {Promise<Array>} The gas utilization ratio history per day
 */
const getGasUtilizationRatioHistory = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getGasUtilizationRatioHistory(from, to);
};

/**
 * Gets the gas limit history for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} from - The start date
 * @param {string} to - The end date
 * @returns {Promise<Array>} The gas limit history per day
 */
const getGasLimitHistory = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getGasLimitHistory(from, to);
};

/**
 * Gets the gas price history for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @param {string} from - The start date
 * @param {string} to - The end date
 * @returns {Promise<Array>} The gas price history with slow/average/fast levels
 */
const getGasPriceHistory = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getGasPriceHistory(from, to);
};

/**
 * Gets the latest gas stats for a workspace.
 * @param {number} workspaceId - The ID of the workspace
 * @param {number} [intervalInMinutes=1] - The interval in minutes
 * @returns {Promise<Object>} Gas stats with block size, utilization, block time, and fees
 */
const getLatestGasStats = async (workspaceId, intervalInMinutes = 1) => {
    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getLatestGasStats(intervalInMinutes);
};

/**
 * Creates a Stripe subscription for a user.
 * @param {number} userId - The user ID
 * @param {Object} stripeSubscription - Stripe subscription object
 * @param {Object} stripePlan - Stripe plan object
 * @returns {Promise<StripeSubscription>} The created subscription
 */
const createUserStripeSubscription = (userId, stripeSubscription, stripePlan) => {
    if (!userId || !stripeSubscription || !stripePlan)
        throw new Error('Missing parameter');

    return StripeSubscription.create({
        userId,
        stripeId: stripeSubscription.id,
        stripePlanId: stripePlan.id,
        status: stripeSubscription.status
    });
}

/**
 * Gets a user's Stripe subscription.
 * @param {number} userId - The user ID
 * @returns {Promise<StripeSubscription>} The user's subscription
 */
const getUserStripeSubscription = (userId) => {
    if (!userId)
        throw new Error('Missing parameter');

    return StripeSubscription.findOne({
        where: { userId }
    });
};

/**
 * Gets the count of trading pairs for a V2 DEX.
 * @param {number} userId - The user ID
 * @param {number} v2DexId - The DEX ID
 * @returns {Promise<number>} The pair count
 */
const getV2DexPairCount = async (userId, v2DexId) => {
    if (!userId || !v2DexId)
        throw new Error('Missing parameter');

    const dex = await ExplorerV2Dex.findOne({
        where: {
            id: v2DexId,
            '$explorer.admin.id$': userId
        },
        include: {
            model: Explorer,
            as: 'explorer',
            include: 'admin'
        }
    });
    if (!dex)
        throw new Error('Could not find dex');

    return dex.countPairs();
};

/**
 * Deletes a V2 DEX and all its pairs.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} v2DexId - The DEX ID
 * @returns {Promise<void>}
 */
const deleteV2Dex = async (firebaseUserId, v2DexId) => {
    if (!firebaseUserId || !v2DexId)
        throw new Error('Missing parameter');

    const dex = await ExplorerV2Dex.findOne({
        where: {
            id: v2DexId,
            '$explorer.admin.firebaseUserId$': firebaseUserId
        },
        include: {
            model: Explorer,
            as: 'explorer',
            include: 'admin'
        }
    });
    if (!dex)
        throw new Error('Could not find dex');

    return dex.safeDestroy();
};

/**
 * Deactivates a V2 DEX.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} v2DexId - The DEX ID
 * @returns {Promise<ExplorerV2Dex>} The updated DEX
 */
const deactivateV2Dex = async (firebaseUserId, v2DexId) => {
    if (!firebaseUserId || !v2DexId)
        throw new Error('Missing parameter');

    const dex = await ExplorerV2Dex.findOne({
        where: {
            id: v2DexId,
            '$explorer.admin.firebaseUserId$': firebaseUserId
        },
        include: {
            model: Explorer,
            as: 'explorer',
            include: 'admin'
        }
    });
    if (!dex)
        throw new Error('Could not find dex');

    return dex.update({ active: false });
};

/**
 * Activates a V2 DEX.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} v2DexId - The DEX ID
 * @returns {Promise<ExplorerV2Dex>} The updated DEX
 */
const activateV2Dex = async (firebaseUserId, v2DexId) => {
    if (!firebaseUserId || !v2DexId)
        throw new Error('Missing parameter');

    const dex = await ExplorerV2Dex.findOne({
        where: {
            id: v2DexId,
            '$explorer.admin.firebaseUserId$': firebaseUserId
        },
        include: {
            model: Explorer,
            as: 'explorer',
            include: 'admin'
        }
    });
    if (!dex)
        throw new Error('Could not find dex');

    return dex.update({ active: true });
};

/**
 * Gets a swap quote from a V2 DEX.
 * @param {number} v2DexId - The DEX ID
 * @param {string} from - Source token address
 * @param {string} to - Destination token address
 * @param {string} amount - Amount to swap
 * @param {string} direction - Swap direction
 * @param {number} slippageTolerance - Slippage tolerance percentage
 * @returns {Promise<Object>} The swap quote
 */
const getV2DexQuote = async (v2DexId, from, to, amount, direction, slippageTolerance) => {
    if (!v2DexId || !from || !to || !amount)
        throw new Error('Missing parameter');

    const dex = await ExplorerV2Dex.findByPk(v2DexId);
    if (!dex)
        throw new Error('Could not find dex');

    return dex.getQuote(from, to, amount, direction, slippageTolerance);
};

/**
 * Gets a V2 DEX by ID with pairs and explorer.
 * @param {number} v2DexId - The DEX ID
 * @returns {Promise<ExplorerV2Dex>} The DEX with associations
 */
const getExplorerV2Dex = (v2DexId) => {
    if (!v2DexId)
        throw new Error('Missing parameter');

    return ExplorerV2Dex.findByPk(v2DexId, {
        attributes: ['id', 'routerAddress', 'factoryAddress', 'active'],
        include: [
            {
                model: V2DexPair,
                as: 'pairs',
                attributes: ['id'],
                include: [
                    {
                        model: Contract,
                        as: 'token0',
                        attributes: ['address', 'tokenName', 'tokenSymbol']
                    },
                    {
                        model: Contract,
                        as: 'token1',
                        attributes: ['address', 'tokenName', 'tokenSymbol']
                    },
                    {
                        model: Contract,
                        as: 'pair',
                        attributes: ['address']
                    }
                ]
            },
            {
                model: Explorer,
                as: 'explorer',
                attrbutes: ['id', 'isDemo'],
                include: [
                    {
                        model: Workspace,
                        as: 'workspace',
                        attributes: ['rpcServer', 'networkId']
                    }, {
                        model: StripeSubscription,
                        as: 'stripeSubscription',
                        attributes: ['status']
                    }
                ]
            }
        ]
    });
};

/**
 * Creates a trading pair for a V2 DEX.
 * @param {number} dexId - The DEX ID
 * @param {string} token0 - First token address
 * @param {string} token1 - Second token address
 * @param {string} pair - Pair contract address
 * @returns {Promise<V2DexPair>} The created pair
 */
const createV2DexPair = async (dexId, token0, token1, pair) => {
    if (!dexId || !token0 || !token1 ||!pair)
        throw new Error('Missing parameter');
    
    const dex = await ExplorerV2Dex.findByPk(dexId);
    if (!dex)
        throw new Error('Could not find dex');

    return dex.safeCreatePair(token0, token1, pair);
};

/**
 * Creates a V2 DEX for an explorer.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} explorerId - The explorer ID
 * @param {string} routerAddress - Router contract address
 * @param {string} routerFactoryAddress - Factory contract address
 * @param {string} wrappedNativeTokenAddress - WETH/WBNB address
 * @returns {Promise<ExplorerV2Dex>} The created DEX
 */
const createExplorerV2Dex = async (firebaseUserId, explorerId, routerAddress, routerFactoryAddress, wrappedNativeTokenAddress) => {
    if (!firebaseUserId || !explorerId || !routerAddress || !routerFactoryAddress || !wrappedNativeTokenAddress)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            '$admin.firebaseUserId$': firebaseUserId
        },
        include: 'admin'
    });

    if (!explorer)
        throw new Error('Could not find explorer');

    return explorer.safeCreateV2Dex(routerAddress, routerFactoryAddress, wrappedNativeTokenAddress);
};

/**
 * Creates an explorer from configuration options.
 * @param {number} userId - The user ID
 * @param {Object} options - Explorer configuration options
 * @returns {Promise<Explorer>} The created explorer
 */
const createExplorerFromOptions = async (userId, options) => {
    if (!userId || !options)
        throw new Error('Missing parameter');

    const user = await User.findByPk(userId);
    if (!user)
        throw new Error('Could not find user');

    return user.createExplorerFromOptions(options);
};

/**
 * Gets faucet transaction history.
 * @param {number} faucetId - The faucet ID
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} order - Sort order
 * @param {string} orderBy - Field to order by
 * @returns {Promise<Array>} Transaction history
 */
const getFaucetTransactionHistory = async (faucetId, page, itemsPerPage, order, orderBy) => {
    if (!faucetId)
        throw new Error('Missing parameter');

    const faucet = await ExplorerFaucet.findByPk(faucetId);
    if (!faucet)
        throw new Error('Could not find faucet');

    return faucet.getTransactionHistory(page, itemsPerPage, order, orderBy);
};

/**
 * Gets faucet token volume over a time range.
 * @param {number} faucetId - The faucet ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Token volume history
 */
const getFaucetTokenVolume = async (faucetId, from, to) => {
    if (!faucetId)
        throw new Error('Missing parameter');

    const faucet = await ExplorerFaucet.findByPk(faucetId);
    if (!faucet)
        throw new Error('Could not find faucet');

    return faucet.getTokenVolume(from, to);
};

/**
 * Gets faucet request volume over a time range.
 * @param {number} faucetId - The faucet ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Request volume history
 */
const getFaucetRequestVolume = async (faucetId, from, to) => {
    if (!faucetId)
        throw new Error('Missing parameter');

    const faucet = await ExplorerFaucet.findByPk(faucetId);
    if (!faucet)
        throw new Error('Could not find faucet');

    return faucet.getRequestVolume(from, to);
};

/**
 * Deletes a faucet.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} faucetId - The faucet ID
 * @returns {Promise<void>}
 */
const deleteFaucet = async (firebaseUserId, faucetId) => {
    if (!firebaseUserId || !faucetId)
        throw new Error('Missing parameter');

    const faucet = await ExplorerFaucet.findOne({
        where: {
            id: faucetId,
            '$explorer.admin.firebaseUserId$': firebaseUserId
        },
        include: {
            model: Explorer,
            as: 'explorer',
            include: 'admin'
        }
    });

    if (!faucet)
        throw new Error('Could not find faucet');

    return faucet.safeDestroy();
};

/**
 * Checks if a user owns a faucet.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} faucetId - The faucet ID
 * @returns {Promise<boolean>} True if user owns the faucet
 */
const ownFaucet = async (firebaseUserId, faucetId) => {
    if (!firebaseUserId || !faucetId)
        throw new Error('Missing parameter');

    const faucet = await ExplorerFaucet.findOne({
        where: {
            id: faucetId,
            '$explorer.admin.firebaseUserId$': firebaseUserId
        },
        include: {
            model: Explorer,
            as: 'explorer',
            include: 'admin'
        }
    });

    return !!faucet;
};

/**
 * Gets the faucet for an explorer.
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<ExplorerFaucet>} The faucet
 */
const getExplorerFaucet = async (explorerId) => {
    if (!explorerId)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findByPk(explorerId);
    if (!explorer)
        throw new Error('Could not find explorer');

    return explorer.getFaucet();
};

/**
 * Creates a faucet drip record.
 * @param {number} faucetId - The faucet ID
 * @param {string} address - Recipient address
 * @param {string} amount - Amount dripped
 * @param {string} transactionHash - Transaction hash
 * @returns {Promise<FaucetDrip>} The created drip
 */
const createFaucetDrip = async (faucetId, address, amount, transactionHash) => {
    if (!faucetId || !address || !amount || !transactionHash)
        throw new Error('Missing parameter');

    const faucet = await ExplorerFaucet.findByPk(faucetId);
    if (!faucet)
        throw new Error(`Can't find faucet`);

    return faucet.safeCreateDrip(address, amount, transactionHash);
};

/**
 * Gets the private key for a faucet.
 * @param {number} faucetId - The faucet ID
 * @returns {Promise<string>} The encrypted private key
 */
const getFaucetPrivateKey = async (faucetId) => {
    if (!faucetId)
        throw new Error('Missing parameter');

    const { privateKey } = await ExplorerFaucet.findByPk(faucetId);
    return privateKey;
};

/**
 * Gets the remaining cooldown time for an address.
 * @param {number} faucetId - The faucet ID
 * @param {string} address - The address to check
 * @returns {Promise<number>} Remaining cooldown in seconds
 */
const getFaucetCooldown = async (faucetId, address) => {
    if (!faucetId || !address)
        throw new Error('Missing parameters');

    const faucet = await ExplorerFaucet.findByPk(faucetId);
    if (!faucet)
        throw new Error(`Can't find faucet`);

    return faucet.getCooldown(address);
};

/**
 * Deactivates a faucet.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} faucetId - The faucet ID
 * @returns {Promise<ExplorerFaucet>} The updated faucet
 */
const deactivateFaucet = async (firebaseUserId, faucetId) => {
    if (!firebaseUserId || !faucetId)
        throw new Error('Missing parameter');

    const faucet = await ExplorerFaucet.findOne({
        where: {
            id: faucetId,
            '$explorer.admin.firebaseUserId$': firebaseUserId
        },
        include: {
            model: Explorer,
            as: 'explorer',
            include: 'admin'
        }
    });

    if (!faucet)
        throw new Error('Could not find faucet');

    return faucet.deactivate();
};

/**
 * Activates a faucet.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} faucetId - The faucet ID
 * @returns {Promise<ExplorerFaucet>} The updated faucet
 */
const activateFaucet = async (firebaseUserId, faucetId) => {
    if (!firebaseUserId || !faucetId)
        throw new Error('Missing parameter');

    const faucet = await ExplorerFaucet.findOne({
        where: {
            id: faucetId,
            '$explorer.admin.firebaseUserId$': firebaseUserId
        },
        include: {
            model: Explorer,
            as: 'explorer',
            include: 'admin'
        }
    });

    if (!faucet)
        throw new Error('Could not find faucet');

    return faucet.activate();
};

/**
 * Gets a faucet by ID with explorer and workspace.
 * @param {number} id - The faucet ID
 * @returns {Promise<ExplorerFaucet>} The faucet with associations
 */
const getFaucet = async (id) => {
    if (!id)
        throw new Error('Missing parameter');

    return ExplorerFaucet.findByPk(id, {
        attributes: ['id', 'address', 'amount', 'interval', 'active'],
        include: {
            model: Explorer,
            as: 'explorer',
            attributes: ['id'],
            include: {
                model: Workspace,
                as: 'workspace',
                attributes: ['id', 'public', 'rpcServer']
            }
        }
    });
};

/**
 * Updates faucet settings.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} faucetId - The faucet ID
 * @param {string} amount - Drip amount
 * @param {number} interval - Cooldown interval in seconds
 * @returns {Promise<ExplorerFaucet>} The updated faucet
 */
const updateFaucet = async (firebaseUserId, faucetId, amount, interval) => {
    if (!firebaseUserId || !faucetId || !amount || !interval)
        throw new Error('Missing parameter');

    const faucet = await ExplorerFaucet.findOne({
        where: {
            id: faucetId,
            '$explorer.admin.firebaseUserId$': firebaseUserId
        },
        include: {
            model: Explorer,
            as: 'explorer',
            include: 'admin'
        }
    });

    if (!faucet)
        throw new Error('Could not find faucet');

    return faucet.safeUpdate(amount, interval);
};

/**
 * Creates a faucet for an explorer.
 * @param {string} firebaseUserId - The Firebase user ID
 * @param {number} explorerId - The explorer ID
 * @param {string} amount - Drip amount
 * @param {number} interval - Cooldown interval in seconds
 * @returns {Promise<ExplorerFaucet>} The created faucet
 */
const createFaucet = async (firebaseUserId, explorerId, amount, interval) => {
    if (!firebaseUserId || !explorerId || !amount || !interval)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            '$admin.firebaseUserId$': firebaseUserId
        },
        include: 'admin'
    });

    if (!explorer)
        throw new Error('Could not find explorer');

    return explorer.safeCreateFaucet(amount, interval);
};

/**
 * Gets the Stripe subscription for an explorer.
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<StripeSubscription>} The subscription with plan
 */
const getStripeSubscription = async (explorerId) => {
    if (!explorerId)
        throw new Error('Missing parameter');

    return StripeSubscription.findOne({
        where: { explorerId },
        include: 'stripePlan'
    });
};

/**
 * Gets Stripe subscriptions for multiple explorers in a single query.
 * @param {number[]} explorerIds - Array of explorer IDs
 * @returns {Promise<StripeSubscription[]>} Subscriptions with plans
 */
const getStripeSubscriptionsByExplorerIds = async (explorerIds) => {
    if (!explorerIds || !explorerIds.length)
        return [];

    return StripeSubscription.findAll({
        where: { explorerId: { [Sequelize.Op.in]: explorerIds } },
        include: 'stripePlan',
        order: [['id', 'ASC']]
    });
};

/**
 * Gets the quota extension Stripe plan.
 * @returns {Promise<StripePlan>} The quota extension plan
 */
const getQuotaExtensionPlan = () => {
    return StripePlan.findOne({
        where: {
            'capabilities.quotaExtension': true
        },
        attributes: ['capabilities', 'slug']
    })
};

/**
 * Destroys a Stripe quota extension.
 * @param {number} stripeSubscriptionId - The subscription ID
 * @returns {Promise<void>}
 */
const destroyStripeQuotaExtension = async (stripeSubscriptionId) => {
    if (!stripeSubscriptionId)
        throw new Error('Missing parameter');

    const stripeSubscription = await StripeSubscription.findByPk(stripeSubscriptionId);
    if (!stripeSubscription)
        throw new Error('Could not find Stripe subscription');

    return stripeSubscription.safeDestroyStripeQuotaExtension();
};

/**
 * Updates a Stripe quota extension.
 * @param {number} stripeSubscriptionId - The subscription ID
 * @param {number} quota - The new quota value
 * @returns {Promise<StripeQuotaExtension>} The updated extension
 */
const updateStripeQuotaExtension = async (stripeSubscriptionId, quota) => {
    if (!stripeSubscriptionId || !quota)
        throw new Error('Missing parameter');

    const stripeSubscription = await StripeSubscription.findByPk(stripeSubscriptionId);
    if (!stripeSubscription)
        throw new Error('Could not find Stripe subscription');

    return stripeSubscription.safeUpdateStripeQuotaExtension(quota);
};

/**
 * Creates a Stripe quota extension.
 * @param {number} stripeSubscriptionId - The subscription ID
 * @param {string} stripeId - The Stripe subscription ID
 * @param {number} stripePlanId - The plan ID
 * @param {number} quota - The quota value
 * @returns {Promise<StripeQuotaExtension>} The created extension
 */
const createStripeQuotaExtension = async (stripeSubscriptionId, stripeId, stripePlanId, quota) => {
    if (!stripeSubscriptionId || !stripeId || !stripePlanId || !quota)
        throw new Error('Missing parameter');

    const stripeSubscription = await StripeSubscription.findByPk(stripeSubscriptionId);
    if (!stripeSubscription)
        throw new Error('Could not find Stripe subscription');

    return stripeSubscription.safeCreateStripeQuotaExtension(stripeId, stripePlanId, quota);
};

/**
 * Gets transaction logs for a transaction.
 * @param {number} workspaceId - The workspace ID
 * @param {string} hash - The transaction hash
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @returns {Promise<Object>} Object with count and logs array
 */
const getTransactionLogs = async (workspaceId, hash, page, itemsPerPage) => {
    if (!workspaceId || !hash)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    const { count, rows: logs } = await workspace.getTransactionLogs(hash, page, itemsPerPage);

    return { count, logs };
};

/**
 * Marks a workspace for deletion.
 * @param {number} userId - The user ID
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<Workspace>} The updated workspace
 */
const markWorkspaceForDeletion = async (userId, workspaceId) => {
    if (!userId || !workspaceId)
        throw new Error('Missing parameter');
    
    const workspace = await Workspace.findOne({
        where: {
            id: workspaceId,
            userId
        }
    });

    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.update({ pendingDeletion: true, public: false });
};

/**
 * Updates a QuickNode subscription plan.
 * @param {string} qnId - The QuickNode ID
 * @param {string} qnEndpointId - The QuickNode endpoint ID
 * @param {number} stripePlanId - The new plan ID
 * @returns {Promise<StripeSubscription>} The updated subscription
 */
const updateQuicknodeSubscription = async (qnId, qnEndpointId, stripePlanId) => {
    if (!qnId || !qnEndpointId || !stripePlanId)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            '$admin.qnId$': qnId,
            '$workspace.qnEndpointId$': qnEndpointId
        },
        include: ['admin', 'workspace', 'stripeSubscription']
    });

    if (!explorer)
        throw new Error('Cannot find explorer');

    if (!explorer.stripeSubscription)
        throw new Error('Cannot find subscription');

    return explorer.stripeSubscription.update({ stripePlanId });
};

/**
 * Finds an explorer by QuickNode credentials.
 * @param {string} qnId - The QuickNode ID
 * @param {string} qnEndpointId - The QuickNode endpoint ID
 * @returns {Promise<Object|null>} The explorer or null
 */
const findQuicknodeExplorer = async (qnId, qnEndpointId) => {
    if (!qnId || !qnEndpointId)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            '$admin.qnId$': qnId,
            '$workspace.qnEndpointId$': qnEndpointId
        },
        include: [
            'admin', 'workspace',
            {
                model: StripeSubscription,
                as: 'stripeSubscription',
                include: 'stripePlan'
            }
        ]
    });

    return explorer ? explorer.toJSON() : null;
};

/**
 * Finds a user by QuickNode ID.
 * @param {string} qnId - The QuickNode ID
 * @returns {Promise<Object|null>} The user or null
 */
const findQuicknodeUser = async (qnId) => {
    if (!qnId)
        throw new Error('Missing parameter');

    const user = await User.findOne({
        where: { qnId },
        include: {
            model: Explorer,
            as: 'explorers',
            include: 'workspace'
        }
    });

    return user ? user.toJSON() : null;
};

/**
 * Finds a workspace by QuickNode credentials.
 * @param {string} qnId - The QuickNode ID
 * @param {string} qnEndpointId - The QuickNode endpoint ID
 * @returns {Promise<Workspace>} The workspace
 */
const findQuicknodeWorkspace = (qnId, qnEndpointId) => {
    if (!qnId || !qnEndpointId)
        throw new Error('Missing parameter');

    return Workspace.findOne({
        where: {
            qnEndpointId,
            '$user.qnId$': qnId,
            pendingDeletion: false
        },
        include: ['explorer', 'user']
    });
};

/**
 * Finds every workspace of a QuickNode endpoint, for removal. Unlike findQuicknodeWorkspace, it includes
 * workspaces already pending deletion (so a retried removal can finish), and can return several of them
 * (a reset leaves the old workspace behind with the same endpoint ID).
 * @param {string} qnId - The QuickNode ID
 * @param {string} qnEndpointId - The QuickNode endpoint ID
 * @returns {Promise<Workspace[]>} The workspaces, each with its explorer and user
 * @throws {Error} If either ID is missing
 */
const findQuicknodeWorkspaces = (qnId, qnEndpointId) => {
    if (!qnId || !qnEndpointId)
        throw new Error('Missing parameter');

    return Workspace.findAll({
        where: {
            qnEndpointId,
            '$user.qnId$': qnId
        },
        include: ['explorer', 'user']
    });
};

/**
 * Creates a workspace for QuickNode integration.
 * @param {string} qnId - The QuickNode ID
 * @param {string} qnEndpointId - The QuickNode endpoint ID
 * @param {string} name - Workspace name
 * @param {string} rpcServer - RPC server URL
 * @param {number} networkId - Network/chain ID
 * @returns {Promise<Workspace>} The created workspace
 */
const createQuicknodeWorkspace = async (qnId, qnEndpointId, name, rpcServer, networkId) => {
    if (!qnId || !qnEndpointId || !name || !rpcServer || !networkId)
        throw new Error('Missing parameter');

    const user = await User.findOne({ where: { qnId }});
    if (!user)
        throw new Error('Cannot find user');

    return user.safeCreateWorkspace({
        name, networkId, rpcServer, qnEndpointId,
        dataRetentionLimit: 0,
        public: true,
        chain: 'ethereum', 
        browserSyncEnabled: false,
        erc721LoadingEnabled: false
    });
};

/**
 * Checks if a workspace needs batch reset based on block count.
 * @param {string} userId - The Firebase user ID
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<boolean>} True if reset is needed
 */
const workspaceNeedsBatchReset = async (userId, workspaceId) => {
    if (!userId || !workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findOne({
        where: {
            id: workspaceId,
            '$user.firebaseUserId$': userId
        },
        include: 'user'
    });

    if (!workspace)
        throw new Error('Cannot find workspace');

    const blocks = await workspace.getBlocks({ limit: getMaxBlockForSyncReset() });

    return blocks.length == getMaxBlockForSyncReset();
};

/**
 * Resets an explorer's transaction quota.
 * @param {number} userId - The user ID
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<Explorer>} The updated explorer
 */
const resetExplorerTransactionQuota = async (userId, explorerId) => {
    if (!userId || !explorerId)
        throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            userId: userId
        }
    });

    if (!explorer)
        throw new Error(`Can't find explorer`);

    return explorer.resetTransactionQuota();
};

/**
 * Marks an explorer as a demo explorer.
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<Explorer>} The updated explorer
 */
const makeExplorerDemo = async (explorerId) => {
    if (!explorerId) throw new Error('Missing parameter');

    const explorer = await Explorer.findByPk(explorerId);
    if (!explorer)
        throw new Error('Cannot find explorer');

    return explorer.update({ isDemo: true });
};

/**
 * Migrates a demo explorer to a real user.
 * @param {number} explorerId - The explorer ID
 * @param {number} userId - The user ID
 * @param {Object} stripeSubscription - Stripe subscription object
 * @returns {Promise<Explorer>} The migrated explorer
 */
const migrateDemoExplorer = async (explorerId, userId, stripeSubscription) => {
    if (!explorerId || !userId || !stripeSubscription) throw new Error('Missing parameter');

    const user = await User.findByPk(userId);
    if (!user)
        throw new Error('Cannot find user');

    const explorer = await Explorer.findByPk(explorerId);
    if (!explorer)
        throw new Error('Cannot find explorer');

    return explorer.migrateDemoTo(userId, stripeSubscription);
};

/**
 * Migrates a demo explorer to a real user on a free plan (no Stripe subscription involved).
 * @param {number} explorerId - The explorer ID
 * @param {number} userId - The user ID
 * @param {Object} stripePlan - The free plan
 * @returns {Promise<Explorer>} The migrated explorer
 * @throws {Error} If a parameter is missing or the user or explorer can't be found
 */
const migrateDemoExplorerToFreePlan = async (explorerId, userId, stripePlan) => {
    if (!explorerId || !userId || !stripePlan) throw new Error('Missing parameter');

    const user = await User.findByPk(userId);
    if (!user)
        throw new Error('Cannot find user');

    const explorer = await Explorer.findByPk(explorerId);
    if (!explorer)
        throw new Error('Cannot find explorer');

    return explorer.migrateDemoToFreePlan(userId, stripePlan);
};

/**
 * Creates an explorer with its associated workspace.
 * @param {number} userId - The user ID
 * @param {Object} workspaceData - Workspace configuration
 * @returns {Promise<Workspace>} The created workspace with explorer
 */
const createExplorerWithWorkspace = async (userId, workspaceData) => {
    if (!workspaceData) throw new Error('Missing parameter');

    const user = await User.findByPk(userId);
    if (!user)
        throw new Error('Cannot find user');

    return user.safeCreateWorkspaceWithExplorer(workspaceData);
};

/**
 * Stops syncing for an explorer.
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<Explorer>} The updated explorer
 */
const stopExplorerSync = async (explorerId) => {
    if (!explorerId) throw new Error('Missing parameter');

    const explorer = await Explorer.findByPk(explorerId);
    if (!explorer)
        throw new Error('Cannot find explorer');

    return explorer.update({ shouldSync: false });
};

/**
 * Starts syncing for an explorer.
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<Explorer>} The updated explorer
 */
const startExplorerSync = async (explorerId) => {
    if (!explorerId) throw new Error('Missing parameter');

    const explorer = await Explorer.findByPk(explorerId);
    if (!explorer)
        throw new Error('Cannot find explorer');

    return explorer.update({ shouldSync: true });
};

/**
 * Resets RPC health check failed attempts.
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<RpcHealthCheck|null>} The updated health check or null
 */
const resetFailedAttempts = async (workspaceId) => {
    if (!workspaceId) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId, {
        include: 'rpcHealthCheck'
    });

    if (!workspace || !workspace.rpcHealthCheck)
        return null;

    return workspace.rpcHealthCheck.resetFailedAttempts();
};

/**
 * Increments RPC health check failed attempts.
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<RpcHealthCheck|null>} The updated health check or null
 */
const incrementFailedAttempts = async (workspaceId) => {
    if (!workspaceId) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId, {
        include: 'rpcHealthCheck'
    });

    if (!workspace || !workspace.rpcHealthCheck)
        return null;

    return workspace.rpcHealthCheck.incrementFailedAttempts();
};

/**
 * Fetches a user by ID with all workspaces included.
 * @param {number} userId - The user ID
 * @returns {Promise<Object>} User with workspaces
 */
const getUserWithWorkspaces = async (userId) => {
    if (!userId) throw new Error('Missing parameter');

    return User.findByPk(userId, {
        include: 'workspaces'
    });
};

/**
 * Checks if a user can sync blocks (based on plan and workspace count).
 * @param {number|Object} userOrUserId - The user ID or user object with workspaces
 * @returns {Promise<boolean>} True if user can sync
 */
const canUserSyncBlock = async (userOrUserId) => {
    if (!userOrUserId) throw new Error('Missing parameter');

    let user;
    if (typeof userOrUserId === 'object') {
        // User object passed, use directly
        user = userOrUserId;
    } else {
        // User ID passed, fetch user data
        user = await User.findByPk(userOrUserId, {
            include: 'workspaces'
        });
    }

    if (!user.isPremium && user.workspaces.length > 1)
        return false;

    return true;
};

/**
 * Deletes a workspace.
 * @param {number} userId - The user ID
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<void>}
 */
const deleteWorkspace = async (userId, workspaceId) => {
    if (!userId || !workspaceId) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace || workspace.userId != userId)
        throw new Error('Cannot find workspace');

    return workspace.safeDelete();
};

/**
 * Stores a transaction receipt.
 * @param {number} transactionId - The transaction ID
 * @param {Object} receipt - The receipt data
 * @returns {Promise<TransactionReceipt>} The created receipt
 */
const storeTransactionReceipt = async (transactionId, receipt) => {
    if (!transactionId || !receipt) throw new Error('Missing parameter');

    const transaction = await Transaction.findByPk(transactionId);
    if (!transaction)
        throw new Error('Cannot find transaction');

    return transaction.safeCreateReceipt(receipt, { skipExistenceCheck: true });
};

/**
 * Disables trial mode for a user.
 * @param {number} userId - The user ID
 * @returns {Promise<User>} The updated user
 */
const disableUserTrial = async (userId) => {
    if (!userId) throw new Error('Missing parameter');

    const user = await User.findByPk(userId);

    if (!user)
        throw new Error('Cannot find user');

    return user.disableTrialMode();
};

/**
 * Gets an explorer domain by ID.
 * @param {number} userId - The user ID
 * @param {number} explorerDomainId - The domain ID
 * @returns {Promise<Object|null>} The domain or null
 */
const getExplorerDomainById = async (userId, explorerDomainId) => {
    if (!userId || !explorerDomainId) throw new Error('Missing parameter');

    const domain = await ExplorerDomain.findOne({
        where: {
            id: explorerDomainId,
            '$explorer.userId$': userId
        },
        include: [
            {
                model: Explorer,
                as: 'explorer',
                attributes: ['userId']
            }
        ]
    });

    return domain ? domain.toJSON() : null;
};

/**
 * Deletes an explorer domain.
 * @param {number} userId - The user ID
 * @param {number} explorerDomainId - The domain ID
 * @returns {Promise<void>}
 */
const deleteExplorerDomain = async (userId, explorerDomainId) => {
    if (!userId || !explorerDomainId) throw new Error('Missing parameter');

    const domain = await ExplorerDomain.findOne({
        where: {
            id: explorerDomainId,
            '$explorer.userId$': userId
        },
        include: [
            {
                model: Explorer,
                as: 'explorer'
            }
        ]
    });

    if (!domain)
        throw new Error('Could not find domain');
    
    return domain.destroy();
};

/**
 * Creates a custom domain for an explorer.
 * @param {number} explorerId - The explorer ID
 * @param {string} domain - The domain name
 * @returns {Promise<ExplorerDomain>} The created domain
 */
const createExplorerDomain = async (explorerId, domain) => {
    if (!explorerId || !domain) throw new Error('Missing parameter');

    const explorer = await Explorer.findByPk(explorerId);

    if (!explorer)
        throw new Error('Cannot find explorer');

    return explorer.safeCreateDomain(domain);
};

/**
 * Deletes an explorer.
 * @param {number} userId - The user ID
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<void>}
 */
const deleteExplorer = async (userId, explorerId) => {
    if (!userId || !explorerId) throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            '$admin.id$': userId
        },
        include: ['admin']
    });

    if (!explorer)
        throw new Error(`Can't find explorer`);
    
    return explorer.safeDelete();
};

/**
 * Creates an explorer from an existing workspace.
 * @param {number} userId - The user ID
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<Explorer>} The created explorer
 */
const createExplorerFromWorkspace = async (userId, workspaceId) => {
    if (!userId || !workspaceId) throw new Error('Missing parameter');

    const workspace = await Workspace.findOne({
        where: {
            userId: userId,
            id: workspaceId,
        }
    });

    if (!workspace)
        throw new Error('Could not find workspace');

    const explorer = await workspace.safeCreateExplorer();

    return explorer ? explorer.toJSON() : null;
};

/**
 * Gets a contract by ID.
 * @param {number} contractId - The contract ID
 * @returns {Promise<Object|null>} The contract or null
 */
const getContractById = async (contractId) => {
    if (!contractId) throw new Error('Missing parameter');

    const contract = await Contract.findByPk(contractId);

    return contract ? contract.toJSON() : null;
};

/**
 * Deletes an explorer's subscription.
 * @param {number} userId - The user ID
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<void>}
 */
const deleteExplorerSubscription = async (userId, explorerId) => {
    if (!userId || !explorerId) throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            userId: userId
        }
    });

    if (!explorer)
        throw new Error(`Can't find explorer`);

    return explorer.safeDeleteSubscription();
};

/**
 * Ends an explorer's subscription because its trial or paid plan ended: the explorer stays online
 * but stops syncing, and is marked with the date and the reason.
 * @param {number} userId - The user ID
 * @param {number} explorerId - The explorer ID
 * @param {string} reason - `trial_ended` or `plan_ended` (see lib/syncStopped)
 * @returns {Promise<StripeSubscription|null>} The ended subscription (with its plan), or null if the explorer had none
 */
const endExplorerSubscription = async (userId, explorerId, reason) => {
    if (!userId || !explorerId || !reason) throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            userId: userId
        }
    });

    if (!explorer)
        throw new Error(`Can't find explorer`);

    return explorer.safeEndSubscription(reason);
};

/**
 * Cancels an explorer's subscription at period end.
 * @param {number} userId - The user ID
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<StripeSubscription>}
 */
const cancelExplorerSubscription = async (userId, explorerId) => {
    if (!userId || !explorerId) throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            userId: userId
        }
    });

    if (!explorer)
        throw new Error(`Can't find explorer`);

    return explorer.safeCancelSubscription();
};

/**
 * Reverts a pending subscription cancellation.
 * @param {number} userId - The user ID
 * @param {number} explorerId - The explorer ID
 * @returns {Promise<StripeSubscription>}
 */
const revertExplorerSubscriptionCancelation = async (userId, explorerId) => {
    if (!userId || !explorerId) throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            userId: userId
        }
    });

    if (!explorer)
        throw new Error(`Can't find explorer`);

    return explorer.safeRevertSubscriptionCancelation();
};

/**
 * Updates an explorer's subscription plan.
 * @param {number} userId - The user ID
 * @param {number} explorerId - The explorer ID
 * @param {number} stripePlanId - The new plan ID
 * @param {Object} stripeSubscription - Stripe subscription object
 * @returns {Promise<StripeSubscription>}
 */
const updateExplorerSubscription = async (userId, explorerId, stripePlanId, stripeSubscription) => {
    if (!userId || !explorerId || !stripePlanId) throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            userId: userId
        }
    });

    const newPlan = await StripePlan.findByPk(stripePlanId);
    if (!newPlan)
        throw new Error(`Can't find plan`);

    if (!explorer)
        throw new Error(`Can't find explorer`);

    let cycleEndsAt = new Date(0);
    let status = 'active';
    let stripeId;

    if (stripeSubscription) {
        const customer = stripeSubscription.customer;
        cycleEndsAt = new Date(stripeSubscription.current_period_end * 1000);
        stripeId = stripeSubscription.id;

        if (newPlan.price == 0)
            status = 'active';
        else if (stripeSubscription.status == 'trialing' && !customer.default_source && !customer.invoice_settings.default_payment_method)
            status = stripeSubscription.default_payment_method ? 'trial_with_card' : 'trial';
        else if (stripeSubscription.status == 'trialing' && (customer.default_source || customer.invoice_settings.default_payment_method))
            status = 'trial_with_card';
        else
            status = stripeSubscription.status;
    }

    return explorer.safeUpdateSubscription(stripePlanId, stripeId, cycleEndsAt, status);
};

/**
 * Creates a subscription for an explorer.
 * @param {number} userId - The user ID
 * @param {number} explorerId - The explorer ID
 * @param {number} stripePlanId - The plan ID
 * @param {Object} stripeSubscription - Stripe subscription object
 * @returns {Promise<StripeSubscription>}
 */
const createExplorerSubscription = async (userId, explorerId, stripePlanId, stripeSubscription) => {
    if (!userId || !explorerId || !stripePlanId) throw new Error('Missing parameter');

    const explorer = await Explorer.findOne({
        where: {
            id: explorerId,
            userId: userId
        }
    });

    if (!explorer)
        throw new Error(`Can't find explorer`);

    let cycleEndsAt = new Date(0);
    let status = 'active';
    let stripeId;

    if (stripeSubscription) {
        const customer = stripeSubscription.customer;
        cycleEndsAt = new Date(stripeSubscription.current_period_end * 1000);
        stripeId = stripeSubscription.id;

        if (stripeSubscription.status == 'trialing' && !customer.default_source && !customer.invoice_settings.default_payment_method)
            status = stripeSubscription.default_payment_method ? 'trial_with_card' : 'trial';
        else if (stripeSubscription.status == 'trialing' && (customer.default_source || customer.invoice_settings.default_payment_method))
            status = 'trial_with_card';
        else
            status = stripeSubscription.status;
    }

    return explorer.safeCreateSubscription(stripePlanId, stripeId, cycleEndsAt, status);
};

/**
 * Gets all public explorer plans.
 * @returns {Promise<Array<StripePlan>>} Array of plans
 */
const getExplorerPlans = () => {
    return StripePlan.findAll({
        where: { public: true },
        attributes: ['capabilities', 'id', 'name', 'slug', 'stripePriceId', 'price'],
        order: [['id']]
    });
};

/**
 * Stores contract verification data.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - The contract address
 * @param {Object} verificationData - Verification data
 * @returns {Promise<ContractVerification>}
 */
const storeContractVerificationData = async (workspaceId, address, verificationData) => {
    if (!workspaceId || !address || !verificationData) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Cannot find workspace');

    const contract = await workspace.getContractByAddress(address);

    if (!contract)
        throw new Error('Cannot find contract');

    return contract.safeCreateVerification(verificationData);
};

/**
 * Gets a Stripe plan by slug.
 * @param {string} slug - The plan slug
 * @returns {Promise<Object|null>} The plan or null
 */
const getStripePlan = async (slug) => {
    const plan = await StripePlan.findOne({
        where: { slug }
    });
    return plan ? plan.toJSON() : null;
}

/**
 * Updates explorer branding settings.
 * @param {number} explorerId - The explorer ID
 * @param {Object} branding - Branding configuration
 * @returns {Promise<Explorer>}
 */
const updateExplorerBranding = async (explorerId, branding) => {
    if (!explorerId || !branding) throw new Error('Missing parameter');

    const explorer = await Explorer.findByPk(explorerId);

    if (!explorer)
        throw new Error('Cannot find explorer');

    return explorer.safeUpdateBranding(branding);
};

/**
 * Updates explorer settings.
 * @param {number} explorerId - The explorer ID
 * @param {Object} settings - Settings configuration
 * @returns {Promise<Explorer>}
 */
const updateExplorerSettings = async (explorerId, settings) => {
    if (!explorerId || !settings) throw new Error('Missing parameter');

    const explorer = await Explorer.findByPk(explorerId);
    if (!explorer)
        throw new Error('Cannot find explorer');

    return explorer.safeUpdateSettings(settings);
};

/**
 * Updates the workspace for an explorer.
 * @param {number} explorerId - The explorer ID
 * @param {number} workspaceId - The new workspace ID
 * @returns {Promise<Explorer>}
 */
const updateExplorerWorkspace = async (explorerId, workspaceId) => {
    if (!explorerId || !workspaceId) throw new Error('Missing parameter');

    const explorer = await Explorer.findByPk(explorerId);
    if (!explorer)
        throw new Error('Cannot find explorer');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Cannot find workspace')

    if (explorer.userId != workspace.userId)
        throw new Error('Invalid workspace');

    return explorer.update({ workspaceId: workspace.id, rpcServer: workspace.rpcServer, chainId: workspace.networkId });
};

/**
 * Gets an explorer by ID.
 * @param {number} userId - The user ID
 * @param {number} id - The explorer ID
 * @param {boolean} [withDemo=false] - Include demo explorers
 * @returns {Promise<Explorer>}
 */
const getExplorerById = (userId, id, withDemo = false) => {
    if (!userId || !id) throw new Error('Missing parameter');

    const where = withDemo ?
        {[Op.or]: [{ id, userId, isDemo: false }, { id, userId: getDemoUserId(), isDemo: true }]} :
        { id, userId };

    return Explorer.findOne({
        where,
        include: [
            {
                model: ExplorerDomain,
                as: 'domains'
            },
            {
                model: StripeSubscription,
                as: 'stripeSubscription',
                include: [
                    { model: StripePlan, as: 'stripePlan' },
                    { model: StripeQuotaExtension, as: 'stripeQuotaExtension', include: 'stripePlan' }
                ]
            },
            {
                model: User,
                as: 'admin'
            },
            {
                model: Workspace,
                as: 'workspace',
                include: [
                    {
                        model: RpcHealthCheck,
                        as: 'rpcHealthCheck',
                        attributes: ['failedAttempts', 'isReachable']
                    }
                ]
            },
            {
                model: ExplorerFaucet,
                as: 'faucet',
                attributes: ['id', 'address', 'amount', 'interval', 'active']
            },
            {
                model: ExplorerV2Dex,
                as: 'v2Dex',
                attributes: ['id', 'routerAddress', 'factoryAddress', 'active'],
                include: [
                    {
                        model: Contract,
                        as: 'wrappedNativeTokenContract',
                        attributes: ['address', 'tokenSymbol', 'tokenName']
                    }
                ]
            }
        ]
    });
}

/**
 * Gets a user's explorers with pagination.
 * @param {number} userId - The user ID
 * @param {number} [page=1] - Page number
 * @param {number} [itemsPerPage=10] - Items per page
 * @param {string} [order='DESC'] - Sort order
 * @param {string} [orderBy='id'] - Field to order by
 * @returns {Promise<Object>} Object with items and total
 */
const getUserExplorers = async (userId, page = 1, itemsPerPage = 10, order = 'DESC', orderBy = 'id') => {
    if (!userId) throw new Error('Missing parameter');

    let sanitizedOrderBy = ['id', 'name'].indexOf(orderBy) > -1 ? orderBy : 'id';
    if (sanitizedOrderBy == 'name')
        sanitizedOrderBy = Sequelize.fn('lower', Sequelize.col('"Explorer".name'));
    
    const { count, rows: explorers } = await Explorer.findAndCountAll({
        subQuery: false,
        where: { userId },
        attributes: ['id', 'name', 'domain', 'rpcServer', 'slug'],
        offset: (page - 1) * itemsPerPage,
        limit: itemsPerPage,
        order: [[sanitizedOrderBy, order]],
        include: [
            {
                model: ExplorerDomain,
                as: 'domains',
                attributes: ['domain'],
            },
            {
                model: Workspace,
                as: 'workspace',
                attributes: ['name'],
            },
            {
                model: StripeSubscription,
                as: 'stripeSubscription',
                attributes: ['status', 'isActive', 'isPendingCancelation', 'isTrialing', 'isTrialingWithCard']
            }
        ]
    });

    return {
        items: explorers.map(e => e.toJSON()),
        total: count
    };
}

/**
 * Updates workspace RPC health check status.
 * @param {number} workspaceId - The workspace ID
 * @param {boolean} isReachable - Whether RPC is reachable
 * @returns {Promise<RpcHealthCheck>}
 */
const updateWorkspaceRpcHealthCheck = async (workspaceId, isReachable) => {
    if (!workspaceId || isReachable === null || isReachable === undefined) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);

    if (!workspace)
        throw new Error('Cannot find workspace');

    return workspace.safeCreateOrUpdateRpcHealthCheck(isReachable);
};

/**
 * Updates workspace integrity check status.
 * @param {number} workspaceId - The workspace ID
 * @param {Object} params - Check parameters
 * @param {number} [params.blockId] - Block ID being checked
 * @param {string} [params.status] - Check status
 * @returns {Promise<IntegrityCheck>}
 */
const updateWorkspaceIntegrityCheck = async (workspaceId, { blockId, status }) => {
    if (!workspaceId || (!blockId && !status)) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Cannot find workspace');

    return workspace.safeCreateOrUpdateIntegrityCheck({ blockId, status });
};

/**
 * Gets a transaction with associations for processing.
 * @param {number} transactionId - The transaction ID
 * @returns {Promise<Transaction>}
 */
const getTransactionForProcessing = transactionId => {
    if (!transactionId) throw new Error('Missing parameter.');

    return Transaction.findOne({
        where: { id: transactionId },
        include: [
            {
                model: Contract,
                as: 'contract',
                attributes: ['abi']
            },
            {
                model: TransactionReceipt,
                as: 'receipt',
            },
            {
                model: TokenTransfer,
                as: 'tokenTransfers'
            },
            {
                model: Workspace,
                as: 'workspace',
                attributes: ['id', 'name', 'public', 'rpcServer', 'tracing'],
                include: [
                    {
                        model: User,
                        as: 'user',
                        attributes: ['id', 'firebaseUserId']
                    },
                    {
                        model: RpcHealthCheck,
                        as: 'rpcHealthCheck'
                    },
                    {
                        model: Explorer,
                        as: 'explorer',
                        include: 'stripeSubscription'
                    }
                ]
            }
        ]
    });
};

/**
 * Reverts a partial block if it's incomplete.
 * @param {number} blockId - The block ID
 * @returns {Promise<void>}
 */
const revertPartialBlock = async (blockId) => {
    if (!blockId) throw new Error('Missing parameter.');

    const block = await Block.findByPk(blockId);

    return block ? block.revertIfPartial() : null;
};

/**
 * Syncs a partial block to a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {Object} block - Block data
 * @returns {Promise<Object|null>} The created block or null
 */
const syncPartialBlock = async (workspaceId, block) => {
    if (!workspaceId || !block) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId, {
        include: ['orbitConfig']
    });

    if (!workspace)
        throw new Error('Could not find workspace');

    const existingBlock = await workspace.findBlockByNumber(block.number);

    if (existingBlock)
        return null;

    const newBlock = await workspace.safeCreatePartialBlock(block);

    return newBlock ? newBlock.toJSON() : null;
};

/**
 * Syncs a full block with transactions to a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {Object} data - Block and transaction data
 * @returns {Promise<Object|null>} The created block or null
 */
const syncFullBlock = async (workspaceId, data) => {
    if (!workspaceId || !data) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);

    if (!workspace)
        throw new Error('Could not find workspace');

    const existingBlock = await workspace.findBlockByNumber(data.block.number);

    if (existingBlock) {
        const newBlock = await workspace.safeCreateFullBlock(data);

        return newBlock ? newBlock.toJSON() : null;
    }
    else
        return null;
};

/**
 * Creates a new explorer.
 * @param {number} userId - The user ID
 * @param {number} workspaceId - The workspace ID
 * @param {number} chainId - The chain ID
 * @param {string} name - Explorer name
 * @param {string} rpcServer - RPC URL
 * @param {string} slug - URL slug
 * @param {Object} themes - Theme configuration
 * @param {string} totalSupply - Total supply
 * @param {string} domain - Domain name
 * @param {Object} token - Token configuration
 * @returns {Promise<Object|null>} The created explorer or null
 */
const createExplorer = async (userId, workspaceId, chainId, name, rpcServer, slug, themes, totalSupply, domain, token) => {
    if (!userId || !workspaceId || !chainId || !name || !rpcServer || !slug)
        throw new Error('Missing parameter');

    const explorer = await Explorer.safeCreateExplorer({
        userId: userId,
        workspaceId: workspaceId,
        chainId: chainId,
        name: name,
        rpcServer: rpcServer,
        slug: slug,
        themes: themes,
        totalSupply: totalSupply,
        domain: domain,
        token: token
    });
    return explorer ? explorer.toJSON() : null;
};

/**
 * Updates browser sync setting for a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {boolean} newValue - New browser sync value
 * @returns {Promise<Workspace>}
 */
const updateBrowserSync = async (workspaceId, newValue) => {
    if (!workspaceId || newValue === undefined || newValue === null)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Cannot find workspace');

    return workspace.update({ browserSyncEnabled: newValue });
};

/**
 * Updates user Firebase password hash.
 * @param {string} email - User email
 * @param {string} passwordSalt - Password salt
 * @param {string} passwordHash - Password hash
 * @returns {Promise<User>}
 */
const updateUserFirebaseHash = async (email, passwordSalt, passwordHash) => {
    if (!email || !passwordSalt || !passwordHash)
        throw new Error('Missing parameter');

    const user = await User.findOne({ where: { email: email }});

    return user.update({ passwordSalt, passwordHash });
};

/**
 * Sets a user's password.
 * @param {string} email - User email
 * @param {string} password - New password
 * @returns {Promise<User>}
 */
const setUserPassword = async (email, password) => {
    if (!email || !password)
        throw new Error('Missig parameter');

    const user = await User.findOne({ where: { email: email }});

    if (!user)
        throw new Error(`Can't find user with this email address.`);

    const { passwordHash, passwordSalt } = await firebaseHash(password);

    return user.update({ passwordHash, passwordSalt });
};

/**
 * Gets a user by email.
 * @param {string} email - User email
 * @returns {Promise<Object|null>} The user or null
 */
const getUserByEmail = async (email) => {
    const user = await User.findOne({ where: { email: email }, include: 'currentWorkspace' });
    return user ? user.toJSON() : null;
};

/**
 * Gets custom transaction function for a workspace.
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<string|null>} The function code or null
 */
const getCustomTransactionFunction = async (workspaceId) => {
    if (!workspaceId) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);

    return await workspace.getCustomTransactionFunction();
};

/**
 * Gets token transfers for an address.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - The address
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} order - Sort order
 * @param {string} orderBy - Field to order by
 * @param {Array} tokenTypes - Token types to filter
 * @param {string} [withCount='true'] - Whether to include total count
 * @returns {Promise<Object>} Token transfers with count
 */
const getAddressTokenTransfers = async (workspaceId, address, page, itemsPerPage, order, orderBy, tokenTypes, withCount = 'true') => {
    if (!workspaceId || !address) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Cannot find workspace');

    const { rows, total } = await readRowsAndTotal(
        () => workspace.getFilteredAddressTokenTransfers(address, page, itemsPerPage, order, orderBy, tokenTypes),
        withCount == 'true' ? () => workspace.countAddressTokenTransfers(address, tokenTypes) : null
    );

    return {
        items: rows.map(t => t.toJSON()),
        total
    };
};

/**
 * Gets transaction statistics for an address.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - The address
 * @returns {Promise<Object>} Transaction stats
 */
const getAddressTransactionStats = async (workspaceId, address) => {
    if (!workspaceId || !address) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Cannot find workspace');

    let stats = await workspace.getAddressTransactionStats(address) || {};
    stats.tokenTransferCount = await workspace.countAddressTokenTransfers(address);
    if (isTracingEnabled(workspace.tracing)) {
        const traceStepCount = await workspace.countAddressTransactionTraceSteps(address);
        stats.internalTransactionCount = traceStepCount;
    }

    return stats;
};

/**
 * Gets token transfers for a transaction.
 * @param {number} workspaceId - The workspace ID
 * @param {string} transactionHash - Transaction hash
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} order - Sort order
 * @param {string} orderBy - Field to order by
 * @returns {Promise<Object>} Token transfers
 */
const getTransactionTokenTransfers = async (workspaceId, transactionHash, page, itemsPerPage, order, orderBy) => {
    if (!workspaceId || !transactionHash) throw new Error('Missing parameter');

    const transaction = await Transaction.findOne({
        where: {
            hash: transactionHash,
            workspaceId
        }
    });

    if (!transaction)
        throw new Error('Cannot find transaction');

    return transaction.getFilteredTokenTransfers(page, itemsPerPage, order, orderBy);
};

/**
 * Gets token holder history for a contract.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - Contract address
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Holder history
 */
const getTokenHolderHistory = async (workspaceId, address, from, to) => {
    if (!workspaceId || !address || !from || !to) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(address);

    if (!contract)
        throw new Error(`Can't find contract at this address`);

    return contract.getTokenHolderHistory(from, to);
};

/**
 * Gets token circulating supply history.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - Contract address
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Supply history
 */
const getTokenCirculatingSupply = async (workspaceId, address, from, to) => {
    if (!workspaceId || !address || !from || !to) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(address);

    if (!contract)
        throw new Error(`Can't find contract at this address`);

    return contract.getTokenCirculatingSupply(from, to);
};

/**
 * Gets token transfer volume.
 * @param {number} workspaceId - The workspace ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @param {string} [address] - Contract address
 * @param {string} [type] - Token type
 * @returns {Promise<Array>} Volume history
 */
const getTokenTransferVolume = async (workspaceId, from, to, address, type) => {
    if (!workspaceId || !from || !to) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);

    if (address) {
        const contract = await workspace.findContractByAddress(address);
        if (!contract)
            throw new Error(`Can't find contract at this address`);
    }

    return workspace.getTokenTransferVolume(from, to, address, type);
};

/**
 * Gets token holders for a contract.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - Contract address
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} orderBy - Field to order by
 * @param {string} order - Sort order
 * @returns {Promise<Object>} Holders with total
 */
const getTokenHolders = async (workspaceId, address, page, itemsPerPage, orderBy, order) => {
    if (!workspaceId || !address) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(address);

    if (!contract)
        throw new Error(`Can't find contract at this address`);

    const holders = await contract.getTokenHolders(page, itemsPerPage, orderBy, order);
    const holderCount = await contract.countTokenHolders();

    return {
        items: holders,
        total: holderCount
    };
};

/**
 * Gets token statistics for a contract.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - Contract address
 * @returns {Promise<Object>} Token stats
 */
const getTokenStats = async (workspaceId, address) => {
    if (!workspaceId || !address) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(address);

    const tokenHolderCount = contract ? await contract.countTokenHolders() : null;
    const transactionCount = contract ? await contract.countTransactions() : null;
    const tokenTransferCount = contract ? await contract.countTokenTransfers() : null;
    const tokenCirculatingSupply = contract ? await contract.getCurrentTokenCirculatingSupply() : null;

    return {
        tokenHolderCount: tokenHolderCount,
        transactionCount: transactionCount,
        tokenTransferCount: tokenTransferCount,
        tokenCirculatingSupply: tokenCirculatingSupply
    };
};

/**
 * Gets token transfers for a contract.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - Contract address
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} orderBy - Field to order by
 * @param {string} order - Sort order
 * @param {number} [fromBlock] - Start block
 * @returns {Promise<Object>} Token transfers
 */
const getTokenTransfers = async (workspaceId, address, page, itemsPerPage, orderBy, order, fromBlock) => {
    if (!workspaceId || !address) throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(address);

    if (!contract)
        throw new Error(`Can't find contract at this address.`);

    const rows = await contract.getTokenTransfers(page, itemsPerPage, orderBy, order, fromBlock);

    return { items: rows.map(t => t.toJSON()) };
};

/**
 * Gets a token transfer for processing.
 * @param {number} tokenTransferId - Token transfer ID
 * @returns {Promise<Object|null>} Token transfer or null
 */
const getTokenTransferForProcessing = async (tokenTransferId) => {
    if (!tokenTransferId) throw new Error('Missing parameter');

    const tokenTransfer = await TokenTransfer.findOne({
        where: { id: tokenTransferId },
        include: [
            {
                model: Workspace,
                as: 'workspace',
                attributes: ['name', 'rpcServer', 'public'],
                include: {
                    model: User,
                    as: 'user',
                    attributes: ['firebaseUserId']
                }
            },
            {
                model: Transaction,
                as: 'transaction',
                attributes: ['blockNumber']
            }
        ]
    });

    return tokenTransfer ? tokenTransfer.toJSON() : null;
}

/**
 * Gets contract event logs.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - Contract address
 * @param {string} signature - Event signature
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} orderBy - Field to order by
 * @param {string} order - Sort order
 * @returns {Promise<Object>} Logs
 */
const getContractLogs = async (workspaceId, address, signature, page, itemsPerPage, orderBy, order) => {
    if (!workspaceId || !address) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(address);

    if (!contract)
        return { items: [], total: 0 };

    const filteredLogs = await contract.getFilteredLogs(signature, page, itemsPerPage, orderBy, order);

    return {
        items: filteredLogs,
    };
};

/**
 * Stores contract data.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - Contract address
 * @param {Object} [data={}] - Contract data
 * @returns {Promise<Object|null>} The contract or null
 */
const storeContractDataWithWorkspaceId = async (workspaceId, address, data = {}) => {
    if (!workspaceId || !address) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);

    if (!workspace)
        throw new Error('Cannot find workspace');

    const contract = await workspace.safeCreateOrUpdateContract({
        address: address,
        ...data
    });

    return contract ? contract.toJSON() : null;
};

/**
 * Gets a contract by workspace and address.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - Contract address
 * @returns {Promise<Object|null>} The contract or null
 */
const getContractByWorkspaceId = async (workspaceId, address) => {
    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(address);

    return contract ? contract.toJSON() : null;
};

/**
 * Gets ERC721 token transfers by token ID.
 * @param {number} workspaceId - The workspace ID
 * @param {string} contractAddress - Contract address
 * @param {string} tokenId - Token ID
 * @returns {Promise<Array>} Token transfers
 */
const getErc721TokenTransfers = async (workspaceId, contractAddress, tokenId) => {
    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(contractAddress);

    if (!contract)
        return [];

    const transfers = await contract.getErc721TokenTransfersByTokenId(tokenId);

    return transfers.map(t => t.toJSON());
};

/**
 * Updates an ERC721 token.
 * @param {number} workspaceId - The workspace ID
 * @param {string} contractAddress - Contract address
 * @param {string} index - Token index
 * @param {Object} fields - Fields to update
 * @returns {Promise<ERC721Token>}
 */
const updateErc721Token = async (workspaceId, contractAddress, index, fields) => {
    if (!workspaceId || !contractAddress || !index || !fields) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(contractAddress);

    return contract.safeUpdateErc721Token(index, fields);
};

/**
 * Gets an ERC721 token by ID.
 * @param {number} workspaceId - The workspace ID
 * @param {string} contractAddress - Contract address
 * @param {string} tokenId - Token ID
 * @returns {Promise<Object|null>} The token or null
 */
const getContractErc721Token = async (workspaceId, contractAddress, tokenId) => {
    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(contractAddress);

    const token = await contract.getErc721Token(tokenId);

    return token ? token.toJSON() : null;
};

/**
 * Gets ERC721 tokens for a contract.
 * @param {number} workspaceId - The workspace ID
 * @param {string} contractAddress - Contract address
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} orderBy - Field to order by
 * @param {string} order - Sort order
 * @returns {Promise<Object>} Tokens with total
 */
const getContractErc721Tokens = async (workspaceId, contractAddress, page, itemsPerPage, orderBy, order) => {
    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(contractAddress);

    const tokens = await contract.getFilteredErc721Tokens(page, itemsPerPage, orderBy, order);
    const total = await contract.countErc721Tokens();

    return {
        items: tokens.map(t => t.toJSON()),
        total: total
    };
};

/**
 * Stores an ERC721 token.
 * @param {number} workspaceId - The workspace ID
 * @param {string} contractAddress - Contract address
 * @param {Object} token - Token data
 * @returns {Promise<ERC721Token>}
 */
const storeErc721Token = async (workspaceId, contractAddress, token) => {
    if (!workspaceId || !contractAddress || !token) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(contractAddress);

    return contract.safeCreateOrUpdateErc721Token(token);
};

/**
 * Sets the remote flag for a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {boolean} flag - Remote flag value
 * @returns {Promise<Workspace>}
 */
const setWorkspaceRemoteFlag = async (workspaceId, flag) => {
    const workspace = await Workspace.findByPk(workspaceId);

    return workspace.update({ isRemote: flag });
};

/**
 * Gets cumulative deployed contract count.
 * @param {number} workspaceId - The workspace ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Count history
 */
const getCumulativeDeployedContractCount = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    const cumulativeDeployedContractCount = await workspace.getCumulativeDeployedContractCount(from, to);
    return cumulativeDeployedContractCount;
};

/**
 * Gets deployed contract count per day.
 * @param {number} workspaceId - The workspace ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Count history
 */
const getDeployedContractCount = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    const deployedContractCount = await workspace.getDeployedContractCount(from, to);
    return deployedContractCount;
};

/**
 * Gets unique wallet count per day.
 * @param {number} workspaceId - The workspace ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Count history
 */
const getUniqueWalletCount = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    const uniqueWalletCount = await workspace.getUniqueWalletCount(from, to);
    return uniqueWalletCount;
};

/**
 * Gets cumulative wallet count.
 * @param {number} workspaceId - The workspace ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Count history
 */
const getCumulativeWalletCount = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    const cumulativeWalletCount = await workspace.getCumulativeWalletCount(from, to);
    return cumulativeWalletCount;
};

/**
 * Gets average gas price in date range.
 * @param {number} workspaceId - The workspace ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Average gas price history
 */
const getAverageGasPrice = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    const avgGasPrice = await workspace.getAverageGasPrice(from, to);
    return avgGasPrice;
};

/**
 * Gets average transaction fee in date range.
 * @param {number} workspaceId - The workspace ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Average fee history
 */
const getAverageTransactionFee = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    const avgTransactionFee = await workspace.getAverageTransactionFee(from, to);
    return avgTransactionFee;
};

/**
 * Gets transaction volume in date range.
 * @param {number} workspaceId - The workspace ID
 * @param {string} from - Start date
 * @param {string} to - End date
 * @returns {Promise<Array>} Transaction volume history
 */
const getTransactionVolume = async (workspaceId, from, to) => {
    if (!workspaceId || !from || !to) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    const transactions = await workspace.getTransactionVolume(from, to);
    return transactions;
};

/**
 * Gets count of active wallets in workspace.
 * Result is cached in Redis for 5 minutes to avoid repeated full scans of transaction_events.
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<number>} Active wallet count
 */
const getActiveWalletCount = async (workspaceId) => {
    if (!workspaceId) throw new Error('Missing parameter.');

    const cacheKey = `active-wallet-count:${workspaceId}`;
    try {
        const cached = await withTimeout(redis.get(cacheKey), ACTIVE_WALLET_COUNT_CACHE_TIMEOUT_MS);
        if (cached != null) return JSON.parse(cached);
    } catch (error) {
        logger.warn({ message: 'active-wallet-count cache read failed', workspaceId, error: error.message });
    }

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    const count = await workspace.countActiveWallets();

    try {
        await withTimeout(
            redis.set(cacheKey, JSON.stringify(count), 'EX', ACTIVE_WALLET_COUNT_CACHE_TTL_SECONDS),
            ACTIVE_WALLET_COUNT_CACHE_TIMEOUT_MS
        );
    } catch (error) {
        logger.warn({ message: 'active-wallet-count cache write failed', workspaceId, error: error.message });
    }

    return count;
};

/**
 * Gets total transaction count for workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {string} [since] - Optional date to count from
 * @returns {Promise<number>} Transaction count
 */
const getTotalTxCount = async (workspaceId, since) => {
    if (!workspaceId) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.getTransactionCount(since);
};

/**
 * Gets latest token balances for an address.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - The wallet address
 * @param {Array<string>} [tokenPatterns] - Token patterns to filter
 * @returns {Promise<Array>} Token balances
 */
const getAddressLatestTokenBalances = async (workspaceId, address, tokenPatterns) => {
    if (!workspaceId|| !address) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    return await workspace.safeFindLatestTokenBalances(address, tokenPatterns);
};

/**
 * Searches for a contract by address.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - The address to search for
 * @returns {Promise<Array>} Search results with type and data
 */
const searchForAddress = async (workspaceId, address) => {
    if (!workspaceId || !address) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractByAddress(address);
    return contract ? [{
        type: 'contract',
        data: contract.toJSON()
    }] : [];
};

/**
 * Searches for transaction or block by hash.
 * @param {number} workspaceId - The workspace ID
 * @param {string} hash - The hash to search for
 * @returns {Promise<Array>} Search results with type and data
 */
const searchForHash = async (workspaceId, hash) => {
    if (!workspaceId || !hash) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    const transaction = await workspace.findTransaction(hash);
    if (transaction)
        return [{
            type: 'transaction',
            data: transaction.toJSON()
        }];
    else {
        const block = await workspace.findBlockByHash(hash);
        return block ? [{
            type: 'block',
            data: block.toJSON()
        }] : [];
    }
};

/**
 * Searches for a block by number.
 * @param {number} workspaceId - The workspace ID
 * @param {number} number - The block number to search for
 * @returns {Promise<Array>} Search results with type and data
 */
const searchForNumber = async (workspaceId, number) => {
    if (!workspaceId || number === null || number === undefined) throw new Error('Missing parameter.');

    // Validate that the input is actually a number, not a hash or other string
    const parsedNumber = parseInt(number, 10);
    if (isNaN(parsedNumber) || parsedNumber < 0 || !(/^\d+$/.test(number.toString()))) {
        return [];
    }

    const workspace = await Workspace.findByPk(workspaceId);
    const block = await workspace.findBlockByNumber(parsedNumber, true);
    return block ? [{
        type: 'block',
        data: block.toJSON()
    }] : [];
};

/**
 * Searches for contracts by text (name, symbol, etc).
 * @param {number} workspaceId - The workspace ID
 * @param {string} text - The text to search for
 * @returns {Promise<Array>} Search results with type and data
 */
const searchForText = async (workspaceId, text) => {
    if (!workspaceId || !text) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    const contracts = await workspace.findContractsByText(text);
    return contracts.map(c => ({
        type: 'contract',
        data: c.toJSON()
    }));
};

/**
 * Gets a workspace by ID with user and explorer info.
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<Object>} The workspace object
 * @throws {Error} If workspace not found
 */
const getWorkspaceById = async (workspaceId) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId, {
        include: [
            {
                model: User,
                as: 'user',
                attributes: ['firebaseUserId']
            },
            'explorer'
        ]
    });

    if (!workspace)
        throw new Error('Could not find workspace');

    return workspace.toJSON();
};

/**
 * Tells whether a workspace is public right now. Always reads the database, never a cache.
 * @param {number|string} workspaceId - The workspace ID
 * @returns {Promise<boolean>} True only if the workspace exists and its public flag is true
 * @throws {Error} If workspaceId is missing
 */
const isWorkspacePublic = async (workspaceId) => {
    if (!workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findByPk(workspaceId, { attributes: ['id', 'public'] });

    return !!workspace && workspace.public === true;
};

/**
 * Gets a contract by ID within a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {number} contractId - The contract ID
 * @returns {Promise<Object|null>} The contract object or null
 */
const getWorkspaceContractById = async (workspaceId, contractId) => {
    const workspace = await Workspace.findByPk(workspaceId);
    const contract = await workspace.findContractById(contractId);
    return contract ? contract.toJSON() : null;
};

/**
 * Gets a block by number within a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {number} number - The block number
 * @returns {Promise<Object>} The block object with Orbit batch info
 */
const getWorkspaceBlock = async (workspaceId, number) => {
    const attributes = [
        'id',
        'number',
        'timestamp',
        'baseFeePerGas',
        'gasUsed',
        'transactionsCount',
        'gasLimit',
        'hash',
        'miner',
        'extraData',
        'difficulty',
        'raw',
        'parentHash',
        'orbitStatus',
        [
            Sequelize.literal(`(
                SELECT COUNT(*)::INTEGER
                FROM transactions
                WHERE transactions."blockId" = "Block".id
                AND transactions.state = 'ready'
            )`), 'syncedTransactionCount'
        ],
        // Resolved in the same query so non-Orbit workspaces don't get a rollup status
        [
            Sequelize.literal(`EXISTS (
                SELECT 1
                FROM orbit_chain_configs
                WHERE orbit_chain_configs."workspaceId" = "Block"."workspaceId"
            )`), 'hasOrbitConfig'
        ]
    ];

    const block = await Block.findOne({
        where: { number, workspaceId },
        attributes,
        include: {
            model: OrbitBatch,
            as: 'orbitBatch',
            attributes: [
                'id',
                'batchSequenceNumber',
                'confirmationStatus',
                'parentChainTxHash',
                'parentChainBlockNumber'
            ]
        }
    });

    if (!block)
        return null;

    const { hasOrbitConfig, ...result } = block.toJSON();
    // orbitStatus is a virtual that defaults to 'processed_on_rollup' when there is no batch,
    // so it must only be exposed on workspaces that actually have an Orbit config.
    if (!hasOrbitConfig)
        delete result.orbitStatus;

    return result;
};

/**
 * Gets paginated blocks for a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {number} [page=1] - Page number
 * @param {number} [itemsPerPage=10] - Items per page
 * @param {string} [order='DESC'] - Sort order
 * @returns {Promise<Object>} Paginated block results
 */
const getWorkspaceBlocks = async (workspaceId, page = 1, itemsPerPage = 10, order = 'DESC') => {
    const workspace = await Workspace.findByPk(workspaceId);
    const blocks = await workspace.getFilteredBlocks(page, itemsPerPage, order);

    return {
        items: blocks.map(b => b.toJSON())
    };
};

/**
 * Gets a transaction by hash within a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {string} hash - The transaction hash
 * @returns {Promise<Object|null>} The transaction object or null
 */
const getWorkspaceTransaction = async (workspaceId, hash) => {
    const workspace = await Workspace.findByPk(workspaceId);
    const transaction = await workspace.findTransaction(hash);

    return transaction ? transaction.toJSON() : null;
};

/**
 * Gets paginated transactions for a block.
 * @param {number} workspaceId - The workspace ID
 * @param {number} blockNumber - The block number
 * @param {number} [page=1] - Page number
 * @param {number} [itemsPerPage=10] - Items per page
 * @param {string} [order='DESC'] - Sort order
 * @param {string} [orderBy='timestamp'] - Field to order by
 * @param {string} [withCount='true'] - Whether to include total count
 * @returns {Promise<Object>} Paginated transaction results
 */
const getBlockTransactions = async (workspaceId, blockNumber, page = 1, itemsPerPage = 10, order = 'DESC', orderBy = 'timestamp', withCount = 'true') => {
    if (!workspaceId || !blockNumber)
        throw new Error('Missing parameters');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Cannot find workspace');

    const sanitizedOrderBy = ['hash', 'timestamp', 'value', 'from', 'to'].indexOf(orderBy) > -1 ? [orderBy] : ['timestamp'];

    const fun = withCount == 'false' ? 'findAll' : 'findAndCountAll';
    const res = await Transaction[fun]({
        where: { blockNumber, workspaceId },
        attributes: ['blockNumber', 'from', 'gasPrice', 'hash', 'methodDetails', 'data', 'timestamp', 'to', 'value', 'workspaceId', 'state'],
        include: [
            {
                model: Block,
                as: 'block',
                attributes: ['number'],
            },
            {
                model: TransactionReceipt,
                as: 'receipt',
                attributes: ['gasUsed', 'status', 'contractAddress', [Sequelize.json('raw.root'), 'root'], 'gasUsed', 'cumulativeGasUsed', [Sequelize.json('raw.effectiveGasPrice'), 'effectiveGasPrice']],
                include: {
                    model: Contract,
                    as: 'createdContract',
                    attributes: ['address', 'tokenName', 'tokenSymbol', 'tokenDecimals', 'name', 'workspaceId'],
                    where: {
                        workspaceId: workspaceId
                    },
                    include: {
                        model: ContractVerification,
                        as: 'verification',
                        attributes: ['createdAt', 'partialMatch']
                    },
                    required: false
                }
            },
            {
                model: Contract,
                as: 'contract',
                attributes: ['tokenName', 'tokenSymbol', 'tokenDecimals', 'name'],
                include: {
                    model: ContractVerification,
                    as: 'verification',
                    attributes: ['createdAt', 'partialMatch']
                }
            }
        ],
        offset: (page - 1) * itemsPerPage,
        limit: itemsPerPage,
        order: [[...sanitizedOrderBy, order]]
    });

    return res.rows && res.count !== null && res.count != undefined ? { ...res } : { rows: res };
}

/**
 * Gets paginated transactions for a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {number} [page=1] - Page number
 * @param {number} [itemsPerPage=10] - Items per page
 * @param {string} [order='DESC'] - Sort order
 * @param {string} [orderBy='blockNumber'] - Field to order by
 * @param {string} [withCount='true'] - Whether to include total count
 * @returns {Promise<Object>} Paginated transaction results
 */
const getWorkspaceTransactions = async (workspaceId, page = 1, itemsPerPage = 10, order = 'DESC', orderBy = 'blockNumber', withCount = 'true') => {
    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Cannot find workspace');

    const { rows, total } = await readRowsAndTotal(
        () => workspace.getFilteredTransactions(page, itemsPerPage, order, orderBy),
        withCount == 'true' ? () => workspace.countTransactions() : null
    );

    return {
        items: rows.map(t => t.toJSON()),
        total
    };
};

/**
 * Gets paginated transactions for an address.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - The address to get transactions for
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} order - Sort order
 * @param {string} orderBy - Field to order by
 * @param {string} [withCount='true'] - Whether to include total count
 * @returns {Promise<Object>} Paginated transaction results
 */
const getAddressTransactions = async (workspaceId, address, page, itemsPerPage, order, orderBy, withCount = 'true') => {
    const workspace = await Workspace.findByPk(workspaceId);
    const { rows, total } = await readRowsAndTotal(
        () => workspace.getFilteredTransactions(page, itemsPerPage, order, orderBy, address),
        withCount == 'true' ? () => workspace.countTransactions({
            where: { [Op.or]: [{ to: address.toLowerCase() }, { from: address.toLowerCase() }] }
        }) : null
    );
    return {
        items: rows.map(t => t.toJSON()),
        total
    };
};

/**
 * Gets paginated contracts for a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} orderBy - Field to order by
 * @param {string} order - Sort order
 * @param {string} [pattern] - Token pattern filter (erc20, erc721)
 * @returns {Promise<Object>} Paginated contract results
 */
const getWorkspaceContracts = async (workspaceId, page, itemsPerPage, orderBy, order, pattern) => {
    const workspace = await Workspace.findByPk(workspaceId);
    const allowedPatterns = ['erc20', 'erc721'].indexOf(pattern) > -1 ? pattern : null;
    const contracts = await workspace.getFilteredContracts(page, itemsPerPage, orderBy, order, allowedPatterns);

    return { items: contracts.map(c => c.toJSON()) }
};

/**
 * Gets a contract by address within a workspace.
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - The contract address
 * @returns {Promise<Object|null>} The contract object or null
 */
const getWorkspaceContract = async (workspaceId, address) => {
    const workspace = await Workspace.findByPk(workspaceId);

    if (!workspace)
        throw new Error('Could not find workspace');

    const contract = await workspace.findContractByAddress(address);

    return contract ? contract.toJSON() : null;
};

/**
 * Gets a user by database ID.
 * @param {number} id - The user ID
 * @returns {Promise<Object|null>} The user object or null
 */
const getUserById = async (id) => {
    const user = await User.findByPk(id);
    return user ? user.toJSON() : null;
};

/**
 * Gets a user by Firebase auth ID.
 * @param {string} id - The Firebase auth ID
 * @param {Array<string>} [extraFields=[]] - Extra fields to include
 * @returns {Promise<Object|null>} The user object or null
 */
const getUser = async (id, extraFields = []) => {
    const user = await User.findByAuthId(id, extraFields);
    return user ? user.toJSON() : null;
};

/**
 * Creates a new user.
 * @param {string} uid - The Firebase auth ID
 * @param {Object} data - User data
 * @param {string} data.email - User email
 * @param {string} data.apiKey - API key
 * @param {string} [data.stripeCustomerId] - Stripe customer ID
 * @param {string} [data.plan] - User plan
 * @param {Object} [signupContext] - Signup context (source, flow, chain) reported on the auth:user_signup event
 * @returns {Promise<Object|null>} The created user or null
 */
const createUser = async (uid, data, signupContext) => {
    if (!uid || !data) throw new Error('Missing parameter.');

    const user = await User.safeCreate(uid, data.email, data.apiKey, data.stripeCustomerId, data.plan, data.explorerSubscriptionId, data.passwordHash, data.passwordSalt, data.qnId, signupContext);
    return user ? user.toJSON() : null;
};

/**
 * Gets all workspaces for a user.
 * @param {string} userId - The Firebase auth ID
 * @returns {Promise<Array>} Array of workspace objects
 */
const getUserWorkspaces = async (userId) => {
    const user = await User.findByAuthId(userId);
    return user.workspaces.map(w => w.toJSON());
};

/**
 * Adds an integration to a workspace.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} integration - The integration name
 * @returns {Promise<void>}
 */
const addIntegration = async (userId, workspace, integration) => {
    if (!userId || !workspace || !integration) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    await user.workspaces[0].addIntegration(integration);
};

/**
 * Removes an integration from a workspace.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} integration - The integration name
 * @returns {Promise<void>}
 */
const removeIntegration = async (userId, workspace, integration) => {
    if (!userId || !workspace || !integration) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    await user.workspaces[0].removeIntegration(integration);
};

/**
 * Creates a new workspace for a user.
 * @param {string} userId - The Firebase auth ID
 * @param {Object} data - Workspace data
 * @returns {Promise<Object|null>} The created workspace or null
 */
const createWorkspace = async (userId, data) => {
    if (!userId || !data) throw new Error('Missing parameter.');

    const user = await User.findByAuthId(userId);
    const workspace = await user.safeCreateWorkspace(data);
    return workspace ? workspace.toJSON() : null;
};

/**
 * Gets a workspace by name for a user with minimal data for authentication.
 * Only loads basic workspace info needed for authorization, not complex associations.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspaceName - The workspace name
 * @returns {Promise<Object|null>} The workspace object or null
 */
const getWorkspaceByNameAuth = async (userId, workspaceName) => {
    const user = await User.findByAuthIdWithWorkspaceAuth(userId, workspaceName);
    if (!user)
        return null;
    return user.workspaces && user.workspaces.length ? user.workspaces[0].toJSON() : null;
};

/**
 * Gets a workspace by name with lightweight associations (explorer only, no deep joins).
 * Use this instead of getWorkspaceByName when you only need workspace fields + basic explorer info.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspaceName - The workspace name
 * @returns {Promise<Object|null>} The workspace object or null
 */
const getWorkspaceByNameLight = async (userId, workspaceName) => {
    const user = await User.findByAuthIdWithWorkspaceLight(userId, workspaceName);
    if (!user)
        return null;
    return user.workspaces && user.workspaces.length ? user.workspaces[0].toJSON() : null;
};

/**
 * Gets a workspace by name for a user.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspaceName - The workspace name
 * @returns {Promise<Object|null>} The workspace object or null
 */
const getWorkspaceByName = async (userId, workspaceName) => {
    const user = await User.findByAuthIdWithWorkspace(userId, workspaceName);
    if (!user)
        return null;
    return user.workspaces && user.workspaces.length ? user.workspaces[0].toJSON() : null;
};

/**
 * Stores a block in a workspace.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {Object} block - Block data
 * @returns {Promise<Object|null>} The created block or null if exists
 */
const storeBlock = async (userId, workspace, block) => {
    if (!userId || !workspace || !block) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const existingBlock = await user.workspaces[0].findBlockByNumber(block.number);

    if (existingBlock) {
        return null;
    }
    else {
        const newBlock = await user.workspaces[0].safeCreateBlock(block);
        return newBlock.toJSON();
    }
};

/**
 * Stores a transaction in a workspace.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {Object} transaction - Transaction data
 * @returns {Promise<Object|null>} The created transaction or null if exists
 * @throws {Error} If block not found
 */
const storeTransaction = async (userId, workspace, transaction) => {
    if (!userId || !workspace || !transaction) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const block = await user.workspaces[0].findBlockByNumber(transaction.blockNumber);

    if (!block)
        throw new Error(`Couldn't find block`);

    const existingTransaction = await user.workspaces[0].findTransaction(transaction.hash);

    if (existingTransaction)
        return null;

    const newTransaction = await user.workspaces[0].safeCreateTransaction(transaction, block.id);
    return newTransaction.toJSON();
};

/**
 * Stores token transfers for a transaction.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} transactionHash - The transaction hash
 * @param {Array} tokenTransfers - Array of token transfer objects
 * @returns {Promise<void>}
 * @throws {Error} If transaction not found
 */
const storeTransactionTokenTransfers = async (userId, workspace, transactionHash, tokenTransfers) => {
    if (!userId || !workspace || !transactionHash || !tokenTransfers) throw new Error('Missing parameter.');

    if (tokenTransfers.length) {
        const user = await User.findByAuthIdWithWorkspace(userId, workspace);
        const transaction = await user.workspaces[0].findTransaction(transactionHash);

        if (!transaction)
            throw new Error(`Couldn't find transaction`);

        const records = tokenTransfers.map(tt => sanitize({
            workspaceId: transaction.workspaceId,
            transactionId: transaction.id,
            dst: tt.dst,
            src: tt.src,
            amount: tt.amount,
            token: tt.token,
            tokenId: tt.tokenId
        }));

        await TokenTransfer.bulkCreate(records);
    }
};

/**
 * Stores or updates contract data.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} address - The contract address
 * @param {Object} data - Contract data
 * @param {Object} [transaction] - Optional database transaction
 * @returns {Promise<Object|null>} The contract object or null
 */
const storeContractData = async (userId, workspace, address, data, transaction) => {
    if (!userId || !workspace || !address || !data) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const contract = await user.workspaces[0].safeCreateOrUpdateContract({ address: address, ...data }, transaction);
    return contract ? contract.toJSON() : null;
};

/**
 * Gets a contract by user, workspace ID, and address.
 * @param {number} userId - The user ID
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - The contract address
 * @returns {Promise<Object|null>} The contract object or null
 */
const getContract = async (userId, workspaceId, address) => {
    if (!userId || !workspaceId || !address) throw new Error('Missing parameter.');

    const user = await User.findByPk(parseInt(userId));

    if (!user)
        return null;

    const workspaces = await user.getWorkspaces({ where: { id: workspaceId }});
    const contract = await workspaces[0].findContractByAddress(address);

    return contract ? contract.toJSON() : null;
};

/**
 * Gets contract data by user, workspace name, and address.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} address - The contract address
 * @returns {Promise<Object|null>} The contract object or null
 */
const getContractData = async (userId, workspace, address) => {
    if (!userId || !workspace || !address) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const contract = await user.workspaces[0].findContractByAddress(address);

    return contract ? contract.toJSON() : null;
};

/**
 * Gets a contract by hashed bytecode.
 * @param {number} workspaceId - The workspace ID
 * @param {string} hashedBytecode - The hashed bytecode
 * @returns {Promise<Object|null>} The contract object or null
 */
const getContractByHashedBytecode = async (workspaceId, hashedBytecode) => {
    if (!workspaceId || !hashedBytecode) throw new Error('Missing parameter.');

    const workspace = await Workspace.findByPk(workspaceId);
    if (!workspace)
        throw new Error('Cannot find workspace');

    const contract = await Contract.findOne({
        attributes: ['id', 'address', 'abi'],
        where: { workspaceId, hashedBytecode },
    });

    return contract ? contract.toJSON() : null;
};

/**
 * Stores an account's private key.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} address - The account address
 * @param {string} privateKey - The private key (encrypted)
 * @returns {Promise<Object>} The account object
 */
const storeAccountPrivateKey = async (userId, workspace, address, privateKey) => {
    if (!userId || !workspace || !address || !privateKey) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const account = await user.workspaces[0].safeCreateOrUpdateAccount({ address: address, privateKey: privateKey });

    return account.toJSON();
};

/**
 * Gets paginated imported accounts for a workspace.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspaceName - The workspace name
 * @param {number} page - Page number
 * @param {number} itemsPerPage - Items per page
 * @param {string} orderBy - Field to order by
 * @param {string} order - Sort order
 * @returns {Promise<Object>} Paginated account results
 */
const getImportedAccounts = async (userId, workspaceName, page, itemsPerPage, orderBy, order) => {
    if (!userId || !workspaceName) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspaceName);
    const workspace = user.workspaces[0];

    const accounts = await workspace.getFilteredImportedAccounts(page, itemsPerPage, orderBy, order);
    const count = await workspace.countAccounts();

    return {
        items: accounts.map(a => a.toJSON()),
        total: count
    };
};

/**
 * Stores a transaction trace.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} txHash - The transaction hash
 * @param {Object} trace - The trace data
 * @returns {Promise<Object>} The created trace
 * @throws {Error} If transaction not found
 */
const storeTrace = async (userId, workspace, txHash, trace) => {
    if (!userId || !workspace || !txHash || !trace) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const transaction = await user.workspaces[0].findTransaction(txHash);

    if (!transaction)
        throw new Error(`Couldn't find transaction`);

    const steps = await transaction.safeCreateTransactionTrace(trace);
    // The trace arrives after the transaction itself (pushed by browser sync): send the transaction's update event
    // again so a page already open on it shows the internal transactions without a reload
    await transaction.triggerEvents();
    return steps;
};

/**
 * Stores token balance changes for a transfer.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {number} tokenTransferId - The token transfer ID
 * @param {Array} changes - Array of balance change objects
 * @returns {Promise<void>}
 * @throws {Error} If token transfer not found
 */
const storeTokenBalanceChanges = async (userId, workspace, tokenTransferId, changes) => {
    if (!userId || !workspace || !tokenTransferId || !changes) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const tokenTransfer = (await user.workspaces[0].getTokenTransfers({
        where: { id :tokenTransferId }
    }))[0];

    if (!tokenTransfer)
        throw new Error(`Couldn't find token transfer`);

    return await tokenTransfer.safeCreateBalanceChanges(changes);
};

/**
 * Stores a failed transaction error message.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} transactionHash - The transaction hash
 * @param {Object} error - Error object with parsed and message fields
 * @returns {Promise<Object>} The updated transaction
 * @throws {Error} If transaction not found
 */
const storeFailedTransactionError = async (userId, workspace, transactionHash, error) => {
    if (!userId || !workspace || !transactionHash || !error) throw new Error('Missing parameter.');

    if (error) {
        const user = await User.findByAuthIdWithWorkspace(userId, workspace);
        const transaction = await user.workspaces[0].findTransaction(transactionHash);

        if (!transaction)
            throw new Error(`Couldn't find transaction`);

        await transaction.updateFailedTransactionError({
            parsed: error.parsed,
            message: error.message
        });

        return transaction.toJSON();
    }
};

/**
 * Updates an account's balance.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} address - The account address
 * @param {string} balance - The new balance
 * @returns {Promise<Object>} The updated account
 */
const updateAccountBalance = async (userId, workspace, address, balance) => {
    if (!userId || !workspace || !address || !balance) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const account = await user.workspaces[0].safeCreateOrUpdateAccount({ address: address, balance: balance });

    return account.toJSON();
};

/**
 * Sets the current workspace for a user.
 * @param {string} userId - The Firebase auth ID
 * @param {string} name - The workspace name
 * @returns {Promise<Object>} The updated user
 */
const setCurrentWorkspace = async (userId, name) => {
    if (!userId || !name) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, name);
    await user.update({ currentWorkspaceId: user.workspaces[0].id });

    return user.toJSON();
};

/**
 * Removes a contract from a workspace.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} address - The contract address
 * @returns {Promise<void>}
 */
const removeContract = async (userId, workspace, address) => {
    if (!userId || !workspace || !address) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    return user.workspaces[0].removeContractByAddress(address);
};

/**
 * Updates workspace settings.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {Object} settings - New settings object
 * @returns {Promise<Object>} The updated workspace
 */
const updateWorkspaceSettings = async (userId, workspace, settings) => {
    if (!userId || !workspace || !settings) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const newWorkspace = await user.workspaces[0].updateSettings(settings);
    return newWorkspace.toJSON();
};

/**
 * Resets workspace data older than specified interval.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {number} [dayInterval] - Days to keep data
 * @returns {Promise<void>}
 */
const resetWorkspace = async (userId, workspace, dayInterval) => {
    if (!userId || !String(workspace)) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, String(workspace));
    if (user && user.workspaces.length)
        await user.workspaces[0].reset(dayInterval);
};

/**
 * Gets a user by Stripe customer ID.
 * @param {string} stripeCustomerId - The Stripe customer ID
 * @returns {Promise<Object|null>} The user object or null
 */
const getUserbyStripeCustomerId = async (stripeCustomerId) => {
    if (!stripeCustomerId) throw new Error('Missing parameter.');

    const user = await User.findByStripeCustomerId(stripeCustomerId);
    return user ? user.toJSON() : null;
};

/**
 * Gets unprocessed contracts in a workspace.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @returns {Promise<Array>} Array of unprocessed contracts
 */
const getUnprocessedContracts = async (userId, workspace) => {
    if (!userId || !workspace) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const contracts = await user.workspaces[0].getUnprocessedContracts();
    return contracts.map(c => c.toJSON());
};

/**
 * Checks if a user has premium plan.
 * @param {string} userId - The Firebase auth ID
 * @returns {Promise<boolean>} True if user is premium
 */
const isUserPremium = async (userId) => {
    if (!userId) throw new Error('Missing parameter.');

    const user = await User.findByAuthId(userId);;
    return user.isPremium;
};

/**
 * Filters a list of addresses to those the user can sync.
 * Single user/workspace lookup, single batch contract check.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspaceName - The workspace name
 * @param {string[]} addresses - Addresses to check
 * @returns {Promise<Set<string>>} Set of syncable addresses (lowercased)
 */
const filterSyncableAddresses = async (userId, workspaceName, addresses) => {
    if (!userId) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspaceName);
    if (!user)
        return new Set();

    const uniqueAddresses = [...new Set(addresses.map(a => a.toLowerCase()))];

    if (user.isPremium || user.workspaces[0].public)
        return new Set(uniqueAddresses);

    const workspace = user.workspaces[0];
    const existingContracts = await workspace.getContracts({
        where: { address: { [Sequelize.Op.in]: uniqueAddresses } },
        attributes: ['address']
    });
    const existingSet = new Set(existingContracts.map(c => c.address.toLowerCase()));

    const totalContracts = await workspace.countContracts();
    const remaining = Math.max(0, 10 - totalContracts);

    const result = new Set(existingSet);
    for (const addr of uniqueAddresses) {
        if (!result.has(addr) && result.size - existingSet.size < remaining)
            result.add(addr);
    }

    return result;
};

/**
 * Checks if a user can sync a contract.
 * Premium users and public workspaces can always sync.
 * Free users limited to 10 contracts.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspaceName - The workspace name
 * @param {string} address - The contract address
 * @returns {Promise<boolean>} True if user can sync
 */
const canUserSyncContract = async (userId, workspaceName, address) => {
    if (!userId) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspaceName);

    if (!user)
        return false;

    if (user.isPremium)
        return true;

    const workspace = user.workspaces[0];
    if (workspace.public)
        return true;

    // If the contract has already been synced we can update its data
    const existingContracts = await workspace.getContracts({ where: { address: address }});

    if (existingContracts.length > 0)
        return true;

    const contracts = await user.workspaces[0].getContracts();

    if (contracts.length >= 10)
        return false;
    else
        return true;
};

/**
 * Gets a transaction by hash.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} transactionHash - The transaction hash
 * @returns {Promise<Object>} The transaction object
 */
const getTransaction = async (userId, workspace, transactionHash) => {
    if (!userId || !workspace || !transactionHash) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    return user.workspaces[0].findTransaction(transactionHash);
};

/**
 * Gets transactions that need processing.
 * @param {string} uid - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @returns {Promise<Array>} Array of processable transactions
 */
const getProcessableTransactions = async (uid, workspace) => {
    if (!uid || !workspace) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(uid, workspace);
    const transactions = await user.workspaces[0].getProcessableTransactions();
    return transactions.map(t => t.toJSON());
};

/**
 * Gets failed transactions that can be reprocessed.
 * @param {string} uid - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @returns {Promise<Array>} Array of failed processable transactions
 */
const getFailedProcessableTransactions = async (uid, workspace) => {
    if (!uid || !workspace) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(uid, workspace);
    const transactions = await user.workspaces[0].getFailedProcessableTransactions();
    return transactions.map(t => t.toJSON());
};

/**
 * Gets public explorer parameters by slug.
 * @param {string} slug - The explorer slug
 * @returns {Promise<Object|null>} The explorer object or null
 */
const getPublicExplorerParamsBySlug = async (slug) => {
   if (!slug) throw new Error('Missing parameter.');

   const explorer = await Explorer.findBySlug(slug);
   return explorer ? explorer.toJSON() : null;
};

/**
 * Gets public explorer parameters by domain.
 * @param {string} domain - The explorer domain
 * @returns {Promise<Object|null>} The explorer object or null
 */
const getPublicExplorerParamsByDomain = async (domain) => {
   if (!domain) throw new Error('Missing parameter.');

   const explorer = await Explorer.findByDomain(domain);
   return explorer ? explorer.toJSON() : null;
};

/**
 * Gets the deployment transaction for a contract.
 * @param {number} userId - The user ID
 * @param {number} workspaceId - The workspace ID
 * @param {string} address - The contract address
 * @returns {Promise<Object|null>} The deployment transaction or null
 */
const getContractDeploymentTxByAddress = async (userId, workspaceId, address) => {
    if (!userId || !workspaceId || !address) throw new Error('Missing parameter.');

    const user = await User.findByPk(userId);

    const workspaces = await user.getWorkspaces({ where: { id: workspaceId }});
    const transactions = await workspaces[0].getTransactions({
        where: { '$receipt.contractAddress$': address },
        include: 'receipt'
    });
    return transactions && transactions.length ? transactions[0].toJSON() : null;
};

/**
 * Updates contract verification status.
 * @param {number} userId - The user ID
 * @param {number} workspaceId - The workspace ID
 * @param {string} contractAddress - The contract address
 * @param {string} status - Status: 'success', 'pending', or 'failed'
 * @returns {Promise<Object|null>} The updated contract or null
 */
const updateContractVerificationStatus = async (userId, workspaceId, contractAddress, status) => {
    if (!userId || !workspaceId || !contractAddress || !status) throw new Error('Missing parameter.');

    if (['success', 'pending', 'failed'].indexOf(status) === -1) return null;

    const user = await User.findByPk(userId);
    const workspaces = await user.getWorkspaces({ where: { id: workspaceId }});
    const contract = await workspaces[0].findContractByAddress(contractAddress);
    await contract.update({ verificationStatus: status });
    return contract.toJSON();
};

/**
 * Updates a user's subscription plan.
 * @param {string} userId - The Firebase auth ID
 * @param {string} plan - The plan: 'free' or 'premium'
 * @returns {Promise<Object>} The updated user
 * @throws {Error} If plan is invalid
 */
const updateUserPlan = async (userId, plan) => {
    if (!userId || !plan) throw new Error('Missing parameter.');

    if (['free', 'premium'].indexOf(plan) === -1)
        throw new Error('[updateUserPlan] Invalid plan');

    const user = await User.findByAuthId(userId);
    await user.safeUpdatePlan(plan);
    return user.toJSON();
};

/**
 * Gets transactions for a contract address.
 * @param {string} userId - The Firebase auth ID
 * @param {string} workspace - The workspace name
 * @param {string} address - The contract address
 * @returns {Promise<Array>} Array of transactions with receipts
 */
const getContractTransactions = async (userId, workspace, address) => {
    if (!userId || !workspace || !address) throw new Error('Missing parameter.');

    const user = await User.findByAuthIdWithWorkspace(userId, workspace);
    const transactions = await user.workspaces[0].getTransactions({
        where: { to: address },
        include: {
            model: TransactionReceipt,
            as: 'receipt',
            include: 'logs'
        }
    });
    return transactions.map(t => t.toJSON());
}

/**
 * Fetches DEX trading pairs with their latest reserves.
 * @param {number} explorerV2DexId - The DEX ID
 * @param {number} [page=1] - Page number
 * @param {number} [itemsPerPage=10] - Items per page
 * @param {string} [order='DESC'] - Sort order
 * @returns {Promise<Object>} Paginated pair results
 */
const fetchPairsWithLatestReserves = async (explorerV2DexId, page = 1, itemsPerPage = 10, order = 'DESC') => {
    if (!explorerV2DexId)
        throw new Error('Missing parameter.');

    const explorerV2Dex = await ExplorerV2Dex.findByPk(explorerV2DexId);
    if (!explorerV2Dex)
        throw new Error('Could not find dex');

    return explorerV2Dex.getPairsWithLatestReserves(page, itemsPerPage, order);
};

/**
 * Gets all available L1 parent workspaces for a user.
 * Returns both public L1s and user's custom L1s.
 * @param {number} userId - The user ID
 * @returns {Promise<Object>} Object with publicParents and customParents arrays
 */
const getAvailableL1Parents = async (userId) => {
    if (!userId)
        throw new Error('Missing parameter');

    return Workspace.getAvailableL1Parents(userId);
};

/**
 * Creates a custom L1 parent workspace for a user.
 * @param {number} userId - The user ID
 * @param {Object} params - The workspace parameters
 * @param {string} params.name - The name of the L1 parent
 * @param {string} params.rpcServer - The RPC server URL
 * @param {string} params.networkId - The network ID
 * @returns {Promise<Workspace>} The created workspace
 */
const createCustomL1Parent = async (userId, { name, rpcServer, networkId }) => {
    if (!userId || !name || !rpcServer || !networkId)
        throw new Error('Missing parameter');

    return Workspace.createCustomL1Parent(userId, { name, rpcServer, networkId });
};

/**
 * Deletes a custom L1 parent workspace if it has no L2 children.
 * @param {number} userId - The user ID
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<boolean>} True if deleted
 */
const deleteCustomL1Parent = async (userId, workspaceId) => {
    if (!userId || !workspaceId)
        throw new Error('Missing parameter');

    const workspace = await Workspace.findOne({
        where: {
            id: workspaceId,
            userId: userId,
            isCustomL1Parent: true
        }
    });

    if (!workspace)
        throw new Error('Custom L1 parent workspace not found');

    const canDelete = await workspace.canDeleteCustomL1Parent(userId);
    if (!canDelete)
        throw new Error('Cannot delete custom L1 parent with L2 children. Delete the L2 configurations first.');

    await workspace.destroy();
    return true;
};

/**
 * Retrieves paginated sentry pipeline runs, excluding conversationLog for list views.
 * @param {number} page - Page number (1-indexed)
 * @param {number} itemsPerPage - Items per page
 * @param {string} [status] - Filter by status
 * @returns {Promise<{items: Object[], total: number}>}
 */
const getSentryPipelineRuns = async (page = 1, itemsPerPage = 25, status) => {
    const where = {};
    if (status) where.status = status;

    const { rows, count } = await SentryPipelineRun.findAndCountAll({
        where,
        attributes: { exclude: ['conversationLog'] },
        order: [['createdAt', 'DESC']],
        offset: (page - 1) * itemsPerPage,
        limit: itemsPerPage
    });

    return { items: rows.map(r => r.toJSON()), total: count };
};

/**
 * Retrieves all active (non-terminal) sentry pipeline runs with conversationLog.
 * Active means status is not completed, closed, escalated, or failed.
 *
 * @returns {Promise<Object[]>} Array of active run objects
 */
const getActiveSentryPipelineRuns = async () => {
    const runs = await SentryPipelineRun.findAll({
        where: {
            status: { [Op.notIn]: ['completed', 'closed', 'escalated', 'failed'] }
        },
        order: [['createdAt', 'DESC']]
    });

    return runs.map(r => r.toJSON());
};

/**
 * Retrieves a single sentry pipeline run with full conversationLog.
 * @param {number} id - Run ID
 * @returns {Promise<Object|null>}
 */
const getSentryPipelineRun = async (id) => {
    const run = await SentryPipelineRun.findByPk(id);
    return run ? run.toJSON() : null;
};

/**
 * Retrieves aggregated stats for the sentry pipeline.
 * @param {string} [period] - Time period: '24h', '7d', '30d' (default '7d')
 * @returns {Promise<Object>} Stats object with counts and rates
 */
const getSentryPipelineStats = async (period = '7d') => {
    const periodMap = { '24h': 1, '7d': 7, '30d': 30 };
    const days = periodMap[period] || 7;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const runs = await SentryPipelineRun.findAll({
        where: { createdAt: { [Op.gte]: since } },
        attributes: ['status', 'duration']
    });

    const total = runs.length;
    const completed = runs.filter(r => r.status === 'completed').length;
    const failed = runs.filter(r => r.status === 'failed').length;
    const closed = runs.filter(r => r.status === 'closed').length;
    const escalated = runs.filter(r => r.status === 'escalated').length;
    const active = runs.filter(r => !['completed', 'failed', 'closed', 'escalated'].includes(r.status)).length;

    const durations = runs.filter(r => r.duration).map(r => r.duration);
    const avgDuration = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;

    return {
        total,
        completed,
        failed,
        closed,
        escalated,
        active,
        successRate: (completed + failed + closed + escalated) > 0 ? Math.round((completed / (completed + failed + closed + escalated)) * 100) : 0,
        avgDuration
    };
};

/**
 * Upserts a sentry pipeline run by workflowRunId or githubIssueNumber.
 * @param {Object} data - Run data
 * @returns {Promise<Object>} The upserted run
 */
const upsertSentryPipelineRun = async (data) => {
    let run;
    if (data.workflowRunId) {
        run = await SentryPipelineRun.findOne({ where: { workflowRunId: data.workflowRunId } });
    }
    if (!run && data.githubIssueNumber != null && data.githubIssueNumber !== 0) {
        run = await SentryPipelineRun.findOne({ where: { githubIssueNumber: data.githubIssueNumber } });
    }

    if (run) {
        await run.update(data);
    } else {
        run = await SentryPipelineRun.create(data);
    }

    return run.toJSON();
};

/**
 * Creates drip schedule rows for a demo explorer.
 * Inserts 4 rows (steps 1, 4, 5 and 6, at +0h, +72h, +120h and +168h) with pre-calculated sendAt timestamps.
 * Steps 2 and 3 no longer exist, see emails/drip-content.js.
 * @param {number} explorerId - Explorer ID
 * @param {string} email - Recipient email
 * @returns {Promise<DemoDripSchedule[]>} Created schedule rows
 */
const createDripSchedule = async (explorerId, email) => {
    const now = new Date();

    const rows = Object.entries(DRIP_SEND_OFFSET_HOURS).map(([step, offsetHours]) => ({
        explorerId,
        email,
        step: Number(step),
        sendAt: new Date(now.getTime() + offsetHours * 60 * 60 * 1000),
        skipped: false
    }));

    return DemoDripSchedule.bulkCreate(rows);
};

/**
 * Gets all pending drip emails that are due to be sent.
 * @returns {Promise<DemoDripSchedule[]>} Due schedule rows with explorer included
 */
const getPendingDripEmails = async () => {
    return DemoDripSchedule.findAll({
        where: {
            sendAt: { [Op.lte]: new Date() },
            sentAt: null,
            skipped: false
        },
        include: [{
            model: Explorer,
            as: 'explorer',
            include: [
                { model: Workspace, as: 'workspace' },
                { model: StripeSubscription, as: 'stripeSubscription', include: [{ model: StripePlan, as: 'stripePlan' }] }
            ]
        }],
        order: [['sendAt', 'ASC']],
        limit: 100
    });
};

/**
 * Claims a drip schedule row before its email is sent. The row is marked as sent in a single
 * conditional update, so when two jobs race for the same row only one gets true and sends.
 * @param {number} id - DemoDripSchedule ID
 * @returns {Promise<boolean>} True if this caller got the row, false if it was already sent or skipped
 */
const claimDripEmail = async (id) => {
    const [count] = await DemoDripSchedule.update(
        { sentAt: new Date() },
        { where: { id, sentAt: null, skipped: false } }
    );
    return count > 0;
};

/**
 * Hands a claimed drip schedule row back (sentAt = null) when its email could not be sent,
 * so processDripEmails picks it up again on its next run.
 * @param {number} id - DemoDripSchedule ID
 * @returns {Promise<void>}
 */
const releaseDripEmail = async (id) => {
    await DemoDripSchedule.update({ sentAt: null }, { where: { id } });
};

/**
 * Fetches a drip schedule row by ID.
 * @param {number} id - DemoDripSchedule ID
 * @returns {Promise<Object|null>} Schedule row or null
 */
const getDripScheduleById = async (id) => {
    return await DemoDripSchedule.findByPk(id);
};

/**
 * Skips all pending drip emails for a given email address.
 * Used for unsubscribe and when user migrates to paid.
 * @param {string} email - Email address to skip
 * @returns {Promise<number>} Number of rows updated
 */
const skipDripEmailsForEmail = async (email) => {
    const [count] = await DemoDripSchedule.update(
        { skipped: true },
        { where: { email, sentAt: null, skipped: false } }
    );
    return count;
};

/**
 * Skips one pending drip email.
 * Used for steps that no longer exist and for emails that don't apply to this explorer (permanent demos).
 * @param {number} id - DemoDripSchedule ID
 * @returns {Promise<number>} Number of rows updated
 */
const skipDripEmail = async (id) => {
    const [count] = await DemoDripSchedule.update(
        { skipped: true },
        { where: { id, sentAt: null, skipped: false } }
    );
    return count;
};

/**
 * Skips all pending drip emails for a given explorer.
 * Used when demo explorer is deleted or migrated.
 * @param {number} explorerId - Explorer ID
 * @returns {Promise<number>} Number of rows updated
 */
const skipDripEmailsForExplorer = async (explorerId) => {
    const [count] = await DemoDripSchedule.update(
        { skipped: true },
        { where: { explorerId, sentAt: null, skipped: false } }
    );
    return count;
};


/**
 * Runs a read-only SQL query built by lib/etherscanQueries.
 * @param {{sql: string, replacements: Object}} query - Query and its named replacements
 * @param {Object} transaction - Sequelize transaction the query runs in
 * @returns {Promise<Array<Object>>} Rows
 */
const runEtherscanQuery = (query, transaction) => {
    const replacements = Object.fromEntries(Object.entries(query.replacements).filter(([, value]) => value !== undefined));
    return models.sequelize.query(query.sql, { replacements, type: Sequelize.QueryTypes.SELECT, transaction });
};

/**
 * Runs read-only work in a transaction whose first statement is `SET LOCAL statement_timeout`, so Postgres
 * cancels any statement that runs too long. Queries issued by the work join the transaction through CLS,
 * and `SET LOCAL` ends with it, so the limit never stays on a pooled connection.
 * @param {number} timeoutMs - Limit per statement
 * @param {Function} work - Async function receiving the Sequelize transaction
 * @param {Function} toTimeoutError - Builds the error to throw from the database error
 * @returns {Promise<*>} The result of the work
 * @throws {Error} The timeout error if Postgres cancels a statement (SQLSTATE 57014)
 */
const withStatementTimeout = async (timeoutMs, work, toTimeoutError) => {
    try {
        return await models.sequelize.transaction(async (transaction) => {
            await models.sequelize.query(`SET LOCAL statement_timeout = ${timeoutMs}`, { transaction });
            return work(transaction);
        });
    } catch (error) {
        const code = (error.parent && error.parent.code) || (error.original && error.original.code) || error.code;
        if (code === STATEMENT_TIMEOUT_SQLSTATE)
            throw toTimeoutError(error);
        throw error;
    }
};

/**
 * Runs Etherscan work under its statement timeout.
 * These queries back public, unauthenticated endpoints and must never hold the database for long.
 * @param {Function} work - Async function receiving the Sequelize transaction
 * @returns {Promise<*>} The result of the work
 * @throws {EtherscanQueryTimeoutError} If Postgres cancels a statement
 */
const withEtherscanTimeout = (work) => withStatementTimeout(ETHERSCAN_QUERY_TIMEOUT_MS, work,
    error => new etherscanQueries.EtherscanQueryTimeoutError(error));

/**
 * Puts a read-only data access function behind a public read time limit.
 * @param {number} timeoutMs - Limit per statement
 * @param {Function} read - Data access function
 * @returns {Function} Same signature; rejects with PublicReadTimeoutError when a statement is too slow
 */
const withPublicTimeout = (timeoutMs, read) => (...args) => withStatementTimeout(timeoutMs, () => read(...args),
    error => new PublicReadTimeoutError(error));

/**
 * Time limit of public lists.
 * @param {Function} read - Data access function
 * @returns {Function} The limited function
 */
const publicRead = (read) => withPublicTimeout(PUBLIC_READ_TIMEOUT_MS, read);

/**
 * Time limit of public date charts.
 * @param {Function} read - Data access function
 * @returns {Function} The limited function
 */
const publicChart = (read) => withPublicTimeout(PUBLIC_CHART_TIMEOUT_MS, read);

/**
 * Reads a page of a list and then its total, each under its own time limit, so that a slow total never
 * costs the caller the rows.
 * @param {Function} readRows - Reads the rows
 * @param {Function|null} countRows - Counts the list, null when the caller didn't ask for a total
 * @returns {Promise<{rows: Array, total: (number|undefined)}>} The total is undefined if not asked or too slow
 */
const readRowsAndTotal = async (readRows, countRows) => {
    const rows = await publicRead(readRows)();
    if (!countRows)
        return { rows };

    try {
        return { rows, total: await publicRead(countRows)() };
    } catch (error) {
        if (!(error instanceof PublicReadTimeoutError))
            throw error;
        logger.warn('Total left out of a list: counting took too long');
        return { rows };
    }
};

/**
 * Runs a single Etherscan query under the statement timeout.
 * @param {{sql: string, replacements: Object}} query - Query and its named replacements
 * @returns {Promise<Array<Object>>} Rows
 */
const runBoundedEtherscanQuery = (query) => withEtherscanTimeout(transaction => runEtherscanQuery(query, transaction));

/**
 * Gets the latest indexed block of a workspace.
 * @param {number} workspaceId - The workspace ID
 * @returns {Promise<{number: number, timeStamp: string}|null>} The latest block, or null if none is indexed
 */
const getLatestIndexedBlock = async (workspaceId) => {
    if (!workspaceId) throw new Error('Missing parameter.');

    const rows = await runBoundedEtherscanQuery(etherscanQueries.buildLatestBlockQuery(workspaceId));
    return rows[0] || null;
};

/**
 * Gets one page of the transactions sent from or to an address, with receipt data (Etherscan txlist).
 * Dedicated bounded query, no COUNT.
 * @param {number} workspaceId - The workspace ID
 * @param {Object} params - Query parameters
 * @param {string} params.address - Lowercase address
 * @param {number} params.startBlock - First block (inclusive)
 * @param {number} params.endBlock - Last block (inclusive)
 * @param {string} params.sort - 'asc' or 'desc'
 * @param {number} params.page - 1-based page
 * @param {number} params.offset - Page size
 * @returns {Promise<Array<Object>>} Rows
 */
const getEtherscanTransactions = (workspaceId, params) => {
    if (!workspaceId || !params || !params.address) throw new Error('Missing parameter.');

    return runBoundedEtherscanQuery(etherscanQueries.buildTransactionListQuery({ ...params, workspaceId }));
};

/**
 * Gets one page of the logs emitted by a contract in a block range (Etherscan getLogs).
 * Dedicated bounded query, no COUNT.
 * @param {number} workspaceId - The workspace ID
 * @param {Object} params - Query parameters
 * @param {string} params.address - Lowercase emitting address
 * @param {number} params.fromBlock - First block (inclusive)
 * @param {number} params.toBlock - Last block (inclusive)
 * @param {Array<string|null>} params.topics - Lowercase topics 0..3 (null = unconstrained)
 * @param {string} params.sort - 'asc' or 'desc'
 * @param {number} params.page - 1-based page
 * @param {number} params.offset - Page size
 * @returns {Promise<Array<Object>>} Rows
 */
const getEtherscanLogs = (workspaceId, params) => {
    if (!workspaceId || !params || !params.address) throw new Error('Missing parameter.');

    return runBoundedEtherscanQuery(etherscanQueries.buildLogListQuery({ ...params, workspaceId }));
};

/**
 * Gets the receipt status and stored error of a transaction.
 * @param {number} workspaceId - The workspace ID
 * @param {string} hash - Lowercase transaction hash
 * @returns {Promise<{id: number, parsedError: string|null, receiptId: number|null, status: boolean|null}|null>} Row, or null if the transaction is unknown
 */
const getEtherscanTransactionStatus = async (workspaceId, hash) => {
    if (!workspaceId || !hash) throw new Error('Missing parameter.');

    const rows = await runBoundedEtherscanQuery(etherscanQueries.buildTransactionStatusQuery(workspaceId, hash));
    return rows[0] || null;
};

/**
 * Finds the block number closest to a unix timestamp, using a binary search over
 * indexed block numbers (about 25 single-row index probes, regardless of chain length).
 * Assumes block timestamps are non-decreasing with block number.
 * @param {number} workspaceId - The workspace ID
 * @param {number} timestamp - Unix timestamp in seconds
 * @param {string} closest - 'before' (last block at or before the timestamp) or 'after' (first block at or after it)
 * @returns {Promise<number|null>} The block number, or null if there is no such block
 */
const getClosestBlockNumber = async (workspaceId, timestamp, closest) => {
    if (!workspaceId || timestamp === undefined || timestamp === null || !['before', 'after'].includes(closest))
        throw new Error('Missing parameter.');

    // One transaction for the whole search. statement_timeout is per statement, so the loop also enforces
    // the budget across probes.
    return withEtherscanTimeout(async (transaction) => {
        const startedAt = Date.now();
        const [first] = await runEtherscanQuery(etherscanQueries.buildFirstBlockQuery(workspaceId), transaction);
        if (!first)
            return null;
        const [latest] = await runEtherscanQuery(etherscanQueries.buildLatestBlockQuery(workspaceId), transaction);

        // Smallest indexed block satisfying the (monotonic) predicate
        const matches = closest === 'before' ? (b => Number(b.timeStamp) > timestamp) : (b => Number(b.timeStamp) >= timestamp);

        let candidate = null;
        let lo = first.number;
        let hi = latest.number + 1;
        for (let i = 0; lo < hi && i < 64; i++) {
            if (Date.now() - startedAt > ETHERSCAN_QUERY_TIMEOUT_MS)
                throw new etherscanQueries.EtherscanQueryTimeoutError();
            const mid = Math.floor((lo + hi) / 2);
            const [block] = await runEtherscanQuery(etherscanQueries.buildBlockAtOrAfterQuery(workspaceId, mid), transaction);
            if (!block)
                hi = mid;
            else if (matches(block)) {
                candidate = block;
                hi = mid;
            }
            else
                lo = block.number + 1;
        }

        if (closest === 'after')
            return candidate ? candidate.number : null;

        if (!candidate)
            return latest.number;

        const [previous] = await runEtherscanQuery(etherscanQueries.buildBlockBeforeQuery(workspaceId, candidate.number), transaction);
        return previous ? previous.number : null;
    });
};

module.exports = {
    getLatestIndexedBlock,
    getEtherscanTransactions,
    getEtherscanLogs,
    getEtherscanTransactionStatus,
    getClosestBlockNumber,
    storeBlock: storeBlock,
    storeTransaction: storeTransaction,
    storeContractData: storeContractData,
    getContractData: getContractData,
    getWorkspaceByName: getWorkspaceByName,
    getWorkspaceByNameAuth: getWorkspaceByNameAuth,
    getWorkspaceByNameLight: getWorkspaceByNameLight,
    getUser: getUser,
    addIntegration: addIntegration,
    removeIntegration: removeIntegration,
    storeAccountPrivateKey: storeAccountPrivateKey,
    storeTrace: storeTrace,
    getContractByHashedBytecode: getContractByHashedBytecode,
    createWorkspace: createWorkspace,
    updateAccountBalance: updateAccountBalance,
    setCurrentWorkspace: setCurrentWorkspace,
    updateWorkspaceSettings: updateWorkspaceSettings,
    getUserbyStripeCustomerId: getUserbyStripeCustomerId,
    getUserWorkspaces: getUserWorkspaces,
    createUser: createUser,
    getUnprocessedContracts: getUnprocessedContracts,
    canUserSyncContract: canUserSyncContract,
    filterSyncableAddresses: filterSyncableAddresses,
    isUserPremium: isUserPremium,
    getContractTransactions: getContractTransactions,
    storeTokenBalanceChanges: storeTokenBalanceChanges,
    storeTransactionTokenTransfers: storeTransactionTokenTransfers,
    getTransaction: getTransaction,
    getPublicExplorerParamsBySlug: getPublicExplorerParamsBySlug,
    getContractDeploymentTxByAddress: getContractDeploymentTxByAddress,
    updateContractVerificationStatus: updateContractVerificationStatus,
    storeFailedTransactionError: storeFailedTransactionError,
    updateUserPlan: updateUserPlan,
    resetWorkspace: resetWorkspace,
    getWorkspaceBlocks: publicRead(getWorkspaceBlocks),
    getWorkspaceBlock: getWorkspaceBlock,
    getWorkspaceTransactions: getWorkspaceTransactions,
    getWorkspaceTransaction: getWorkspaceTransaction,
    getAddressTransactions: getAddressTransactions,
    removeContract: removeContract,
    getWorkspaceContracts: getWorkspaceContracts,
    getWorkspaceContract: getWorkspaceContract,
    getWorkspaceById: getWorkspaceById,
    isWorkspacePublic: isWorkspacePublic,
    getWorkspaceContractById: getWorkspaceContractById,
    getUserById: getUserById,
    getContract: getContract,
    getPublicExplorerParamsByDomain: getPublicExplorerParamsByDomain,
    getProcessableTransactions: getProcessableTransactions,
    getFailedProcessableTransactions: getFailedProcessableTransactions,
    searchForAddress: searchForAddress,
    searchForHash: searchForHash,
    searchForNumber: searchForNumber,
    searchForText: searchForText,
    getAddressLatestTokenBalances: getAddressLatestTokenBalances,
    getTotalTxCount: getTotalTxCount,
    getActiveWalletCount: getActiveWalletCount,
    getTransactionVolume: publicChart(getTransactionVolume),
    setWorkspaceRemoteFlag: setWorkspaceRemoteFlag,
    storeErc721Token: storeErc721Token,
    getContractErc721Tokens: getContractErc721Tokens,
    getContractErc721Token: getContractErc721Token,
    getErc721TokenTransfers: getErc721TokenTransfers,
    updateErc721Token: updateErc721Token,
    getContractByWorkspaceId: getContractByWorkspaceId,
    storeContractDataWithWorkspaceId: storeContractDataWithWorkspaceId,
    getContractLogs: publicRead(getContractLogs),
    getTokenTransfers: publicRead(getTokenTransfers),
    getTokenStats: getTokenStats,
    getTokenHolders: getTokenHolders,
    getTokenTransferVolume: publicChart(getTokenTransferVolume),
    getTokenCirculatingSupply: publicChart(getTokenCirculatingSupply),
    getTokenHolderHistory: publicChart(getTokenHolderHistory),
    getTokenTransferForProcessing: getTokenTransferForProcessing,
    getTransactionTokenTransfers: publicRead(getTransactionTokenTransfers),
    getAddressTransactionStats: getAddressTransactionStats,
    getAddressTokenTransfers: getAddressTokenTransfers,
    getCustomTransactionFunction: getCustomTransactionFunction,
    getUserByEmail: getUserByEmail,
    setUserPassword: setUserPassword,
    updateUserFirebaseHash: updateUserFirebaseHash,
    updateBrowserSync: updateBrowserSync,
    createExplorer: createExplorer,
    syncFullBlock: syncFullBlock,
    syncPartialBlock: syncPartialBlock,
    getTransactionForProcessing: getTransactionForProcessing,
    updateWorkspaceIntegrityCheck: updateWorkspaceIntegrityCheck,
    updateWorkspaceRpcHealthCheck: updateWorkspaceRpcHealthCheck,
    revertPartialBlock: revertPartialBlock,
    getUserExplorers: getUserExplorers,
    getExplorerById: getExplorerById,
    updateExplorerSettings: updateExplorerSettings,
    updateExplorerWorkspace: updateExplorerWorkspace,
    updateExplorerBranding: updateExplorerBranding,
    getStripePlan: getStripePlan,
    storeContractVerificationData: storeContractVerificationData,
    getExplorerPlans: getExplorerPlans,
    createExplorerSubscription: createExplorerSubscription,
    updateExplorerSubscription: updateExplorerSubscription,
    cancelExplorerSubscription: cancelExplorerSubscription,
    deleteExplorerSubscription: deleteExplorerSubscription,
    endExplorerSubscription: endExplorerSubscription,
    getContractById: getContractById,
    revertExplorerSubscriptionCancelation: revertExplorerSubscriptionCancelation,
    createExplorerFromWorkspace: createExplorerFromWorkspace,
    deleteExplorer: deleteExplorer,
    createExplorerDomain: createExplorerDomain,
    deleteExplorerDomain: deleteExplorerDomain,
    getExplorerDomainById: getExplorerDomainById,
    disableUserTrial: disableUserTrial,
    storeTransactionReceipt: storeTransactionReceipt,
    getBlockTransactions: publicRead(getBlockTransactions),
    deleteWorkspace: deleteWorkspace,
    getUserWithWorkspaces: getUserWithWorkspaces,
    canUserSyncBlock: canUserSyncBlock,
    resetFailedAttempts: resetFailedAttempts,
    incrementFailedAttempts: incrementFailedAttempts,
    stopExplorerSync: stopExplorerSync,
    startExplorerSync: startExplorerSync,
    createExplorerWithWorkspace: createExplorerWithWorkspace,
    migrateDemoExplorer: migrateDemoExplorer,
    migrateDemoExplorerToFreePlan: migrateDemoExplorerToFreePlan,
    makeExplorerDemo: makeExplorerDemo,
    resetExplorerTransactionQuota: resetExplorerTransactionQuota,
    workspaceNeedsBatchReset: workspaceNeedsBatchReset,
    getAverageGasPrice: publicChart(getAverageGasPrice),
    getAverageTransactionFee: publicChart(getAverageTransactionFee),
    getUniqueWalletCount: publicChart(getUniqueWalletCount),
    getCumulativeWalletCount: publicChart(getCumulativeWalletCount),
    getDeployedContractCount: publicChart(getDeployedContractCount),
    getCumulativeDeployedContractCount: publicChart(getCumulativeDeployedContractCount),
    findQuicknodeUser: findQuicknodeUser,
    findQuicknodeWorkspace: findQuicknodeWorkspace,
    findQuicknodeWorkspaces: findQuicknodeWorkspaces,
    findQuicknodeExplorer: findQuicknodeExplorer,
    updateQuicknodeSubscription: updateQuicknodeSubscription,
    createQuicknodeWorkspace: createQuicknodeWorkspace,
    markWorkspaceForDeletion: markWorkspaceForDeletion,
    getTransactionLogs: publicRead(getTransactionLogs),
    createStripeQuotaExtension: createStripeQuotaExtension,
    updateStripeQuotaExtension: updateStripeQuotaExtension,
    destroyStripeQuotaExtension: destroyStripeQuotaExtension,
    getQuotaExtensionPlan: getQuotaExtensionPlan,
    getStripeSubscription: getStripeSubscription,
    getStripeSubscriptionsByExplorerIds: getStripeSubscriptionsByExplorerIds,
    createFaucet: createFaucet,
    updateFaucet: updateFaucet,
    getFaucet: getFaucet,
    activateFaucet: activateFaucet,
    deactivateFaucet: deactivateFaucet,
    getFaucetCooldown: getFaucetCooldown,
    getFaucetPrivateKey: getFaucetPrivateKey,
    createFaucetDrip: createFaucetDrip,
    getExplorerFaucet: getExplorerFaucet,
    deleteFaucet: deleteFaucet,
    ownFaucet: ownFaucet,
    getFaucetRequestVolume: publicChart(getFaucetRequestVolume),
    getFaucetTokenVolume: publicChart(getFaucetTokenVolume),
    getFaucetTransactionHistory: publicRead(getFaucetTransactionHistory),
    createExplorerV2Dex: createExplorerV2Dex,
    createV2DexPair: createV2DexPair,
    getExplorerV2Dex: getExplorerV2Dex,
    createExplorerFromOptions: createExplorerFromOptions,
    getV2DexQuote: getV2DexQuote,
    fetchPairsWithLatestReserves: fetchPairsWithLatestReserves,
    deactivateV2Dex: deactivateV2Dex,
    activateV2Dex: activateV2Dex,
    deleteV2Dex: deleteV2Dex,
    getV2DexPairCount: getV2DexPairCount,
    getUserStripeSubscription: getUserStripeSubscription,
    createUserStripeSubscription: createUserStripeSubscription,
    getLatestGasStats: getLatestGasStats,
    getGasPriceHistory: publicChart(getGasPriceHistory),
    getGasLimitHistory: publicChart(getGasLimitHistory),
    getGasUtilizationRatioHistory: publicChart(getGasUtilizationRatioHistory),
    getLatestGasConsumers: publicRead(getLatestGasConsumers),
    getLatestGasSpenders: publicRead(getLatestGasSpenders),
    getBlockTimeHistory: publicChart(getBlockTimeHistory),
    getBlockSizeHistory: publicChart(getBlockSizeHistory),
    replaceWorkspace: replaceWorkspace,
    getTransactionFeeHistory: publicChart(getTransactionFeeHistory),
    getLast24hAverageTransactionFee: getLast24hAverageTransactionFee,
    getLast24hTransactionFees: getLast24hTransactionFees,
    getLast24hGasUtilisationRatio: getLast24hGasUtilisationRatio,
    getLast24hTotalGasUsed: getLast24hTotalGasUsed,
    getLast24hBurntFees: getLast24hBurntFees,
    getAddressTransactionTraceSteps: publicRead(getAddressTransactionTraceSteps),
    countAddressTransactionTraceSteps: countAddressTransactionTraceSteps,
    getAddressTransactionHistory: publicChart(getAddressTransactionHistory),
    getAddressSpentTransactionFeeHistory: publicChart(getAddressSpentTransactionFeeHistory),
    getAddressTokenTransferHistory: publicChart(getAddressTokenTransferHistory),
    getTransactionTokenBalanceChanges: publicRead(getTransactionTokenBalanceChanges),
    getWorkspaceTransactionTraceSteps: publicRead(getWorkspaceTransactionTraceSteps),
    getTransactionTraceSteps: getTransactionTraceSteps,
    getVerifiedContracts: getVerifiedContracts,
    getWorkspaceContractStats: getWorkspaceContractStats,
    getWorkspaceTokenTransfers: publicRead(getWorkspaceTokenTransfers),
    getTopTokensByHolders: getTopTokensByHolders,
    createAdmin: createAdmin,
    canSetupAdmin: canSetupAdmin,
    getSentryPipelineRuns: getSentryPipelineRuns,
    getActiveSentryPipelineRuns: getActiveSentryPipelineRuns,
    getSentryPipelineRun: getSentryPipelineRun,
    getSentryPipelineStats: getSentryPipelineStats,
    upsertSentryPipelineRun: upsertSentryPipelineRun,
    isValidExplorerDomain: isValidExplorerDomain,
    getImportedAccounts: getImportedAccounts,
    getFilteredNativeAccounts: getFilteredNativeAccounts,
    getWorkspaceOrbitBatches: getWorkspaceOrbitBatches,
    getOrbitBatch: getOrbitBatch,
    getOrbitBatchBlocks: publicRead(getOrbitBatchBlocks),
    getWorkspaceOrbitBatchTransactions: publicRead(getWorkspaceOrbitBatchTransactions),
    getWorkspaceOrbitWithdrawals: getWorkspaceOrbitWithdrawals,
    getL2TransactionOrbitWithdrawals: getL2TransactionOrbitWithdrawals,
    getL2TransactionForOrbitWithdrawalClaim: getL2TransactionForOrbitWithdrawalClaim,
    getWorkspaceOrbitDeposits: getWorkspaceOrbitDeposits,
    updateOrbitConfig: updateOrbitConfig,
    getOrbitConfig: getOrbitConfig,
    createOrbitConfig: createOrbitConfig,
    updateOpConfig: updateOpConfig,
    getOpConfig: getOpConfig,
    createOpConfig: createOpConfig,
    getAvailableOpParents: getAvailableOpParents,
    getAvailableL1Parents: getAvailableL1Parents,
    createCustomL1Parent: createCustomL1Parent,
    deleteCustomL1Parent: deleteCustomL1Parent,
    getWorkspaceOpBatches: getWorkspaceOpBatches,
    getOpBatch: getOpBatch,
    getOpBatchTransactions: publicRead(getOpBatchTransactions),
    getOpBatchBlocks: publicRead(getOpBatchBlocks),
    getWorkspaceOpOutputs: getWorkspaceOpOutputs,
    getOpOutput: getOpOutput,
    getWorkspaceOpDeposits: getWorkspaceOpDeposits,
    getOpDepositByL1Hash: getOpDepositByL1Hash,
    getWorkspaceOpWithdrawals: getWorkspaceOpWithdrawals,
    getOpWithdrawalByL2Hash: getOpWithdrawalByL2Hash,
    getOpWithdrawalProof: getOpWithdrawalProof,
    createDripSchedule,
    getPendingDripEmails,
    claimDripEmail,
    releaseDripEmail,
    getDripScheduleById,
    skipDripEmailsForEmail,
    skipDripEmail,
    skipDripEmailsForExplorer
};
