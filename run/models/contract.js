/**
 * @fileoverview Contract model - represents smart contracts.
 * Stores contract data, ABIs, verification status, and token metadata.
 * Handles ERC20/ERC721/ERC1155 token operations and analytics.
 *
 * @module models/Contract
 *
 * @property {number} id - Primary key
 * @property {number} workspaceId - Foreign key to workspace
 * @property {string} address - Contract address
 * @property {string} name - Contract name
 * @property {Object} abi - Contract ABI
 * @property {Array<string>} patterns - Detected patterns (erc20, erc721, etc.)
 * @property {string} tokenName - Token name (for tokens)
 * @property {string} tokenSymbol - Token symbol (for tokens)
 * @property {number} tokenDecimals - Token decimals (for tokens)
 * @property {string} proxy - Implementation contract address (for proxies)
 */

'use strict';

const {
  Model,
  Sequelize,
  QueryTypes
} = require('sequelize');
const Op = Sequelize.Op;
const { sanitize, afterRootCommit } = require('../lib/utils');
const { trigger } = require('../lib/pusher');
const { enqueue, bulkEnqueue } = require('../lib/queue');
const moment = require('moment');

module.exports = (sequelize, DataTypes) => {
  class Contract extends Model {
    /**
     * Helper method for defining associations.
     * This method is not a part of Sequelize lifecycle.
     * The `models/index` file will call this method automatically.
     */
    static associate(models) {
      Contract.belongsTo(models.Workspace, { foreignKey: 'workspaceId', as: 'workspace' });
      Contract.hasMany(models.Transaction, { 
          sourceKey: 'address',
          foreignKey: 'to',
          as: 'transactions'
      });
      Contract.hasOne(models.Contract, {
          sourceKey: 'proxy',
          foreignKey: 'address',
          as: 'proxyContract'
      });
      Contract.hasMany(models.Erc721Token, { foreignKey: 'contractId', as: 'erc721Tokens' });
      Contract.belongsTo(models.Transaction, { foreignKey: 'transactionId', as: 'creationTransaction' });
      Contract.hasMany(models.TransactionLog, {
          sourceKey: 'address',
          foreignKey: 'address',
          as: 'transactionLogs',
          scope: {
              [Op.and]: sequelize.where(sequelize.col("contracts.workspaceId"),
                  Op.eq,
                  sequelize.col("transaction_logs.workspaceId")
              )
          },
      });
      Contract.hasOne(models.ContractVerification, { foreignKey: 'contractId', as: 'verification' });
      Contract.hasMany(models.ContractSource, { foreignKey: 'contractId', as: 'sources' });
      Contract.hasMany(models.V2DexPair, { foreignKey: 'pairContractId', as: 'pairs' });
      Contract.hasMany(models.V2DexPair, { foreignKey: 'token0ContractId', as: 'token0Pairs' });
      Contract.hasMany(models.V2DexPair, { foreignKey: 'token1ContractId', as: 'token1Pairs' });
      Contract.hasOne(models.ExplorerV2Dex, { foreignKey: 'wrappedNativeTokenContractId', as: 'wrappedNativeTokenContract' });
    }

    /**
     * Creates contract verification with source files, and names the contract in the same transaction.
     * Nothing is written if the contract already has a verification, unless the new one is an exact match and
     * the stored one is not. Older records without a match label are never replaced.
     * @param {Object} verificationData - Verification parameters
     * @param {string} verificationData.compilerVersion - Solidity compiler version
     * @param {string} [verificationData.evmVersion='Default'] - EVM version
     * @param {number} [verificationData.runs] - Optimizer runs
     * @param {Object} verificationData.sources - Source files object
     * @param {Object} [verificationData.libraries] - Library addresses
     * @param {string} [verificationData.constructorArguments] - Constructor args
     * @param {string} [verificationData.contractName] - Contract name
     * @param {boolean} [verificationData.exactMatch] - Whether the creation code matched including the metadata hash
     * @param {boolean} [verificationData.partialMatch] - Whether the verification was partial
     * @param {boolean} [verificationData.uncheckedConstructor] - Whether constructor inputs or immutable values went unchecked
     * @param {{name: string, abi: Object}} [verificationData.contractData] - Contract fields to store with the verification
     * @returns {Promise<ContractVerification>} Created verification, without id if nothing was stored
     */
    safeCreateVerification(verificationData) {
        const { compilerVersion, evmVersion = 'Default', runs, sources, libraries, constructorArguments, contractName, exactMatch, partialMatch, contractData } = verificationData;

        if (!compilerVersion || !sources)
            throw new Error('Missing parameter');

        return sequelize.transaction(async transaction => {
            if (exactMatch) {
                // Locked so that two replacements cannot both delete and insert
                const previous = await sequelize.models.ContractVerification.findOne({ where: { contractId: this.id }, transaction, lock: true });
                if (previous && !previous.exactMatch && previous.partialMatch != null) {
                    await sequelize.models.ContractSource.destroy({ where: { contractVerificationId: previous.id }, transaction });
                    await previous.destroy({ transaction });
                }
            }

            const [contractVerification] = await sequelize.models.ContractVerification.bulkCreate(
                [
                    {
                        workspaceId: this.workspaceId,
                        contractId: this.id,
                        compilerVersion, 
                        evmVersion, 
                        runs: runs ? parseInt(runs) : null, 
                        constructorArguments, 
                        libraries: libraries ? (typeof libraries === 'string' ? (() => {
                            try {
                                return JSON.parse(libraries);
                            } catch (e) {
                                console.warn(`Invalid JSON in libraries field for contract ${this.id}:`, libraries);
                                return null;
                            }
                        })() : libraries) : null, 
                        contractName,
                        exactMatch,
                        partialMatch,
                        uncheckedConstructor: verificationData.uncheckedConstructor
                    }
                ],
                {
                    transaction,
                    ignoreDuplicates: true,
                    returning: true
                }
            );

            if (!contractVerification.id)
                return contractVerification;

            const keys = Object.keys(sources);
            for (let i = 0; i < keys.length; i++) {
                const source = sources[keys[i]].content;
                await this.createSource({
                    workspaceId: this.workspaceId,
                    contractVerificationId: contractVerification.id,
                    fileName: keys[i],
                    content: source
                }, { transaction });
            }

            if (contractData)
                await this.update(sanitize(contractData), { transaction });

            return contractVerification;
        });
    }

    /**
     * Gets token holder count history for a date range.
     * @param {string} from - Start date
     * @param {string} to - End date
     * @returns {Promise<Array>} Daily holder counts
     */
    async getTokenHolderHistory(from, to) {
        if (!from || !to) throw new Error('Missing parameter');

        const earliestBlock = await sequelize.models.Block.findOne({
            where: {
                workspaceId: this.workspaceId,
                timestamp: { [Op.gt]: new Date(0) }
            },
            attributes: ['timestamp'],
            order: [['number', 'ASC']],
            limit: 1
        });

        if (!earliestBlock)
            return [];

        const earliestTimestamp = +new Date(from) == 0 ? earliestBlock.timestamp : new Date(from);

        return sequelize.query(`
            WITH days AS (
                SELECT
                    d::date as day
                FROM generate_series(:from::date, :to::date, interval  '1 day') d
            ),
            balances AS (
                SELECT DISTINCT address,
                    day,
                    FIRST_VALUE(tbce."currentBalance") OVER(PARTITION BY address ORDER BY "blockNumber" DESC RANGE BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
                FROM token_balance_change_events tbce, days
                WHERE tbce.address = address
                    AND tbce.timestamp <= day
                    AND tbce."workspaceId" = :workspaceId
                    AND tbce.token = :token
            ),
            positive_balances AS (
                SELECT time_bucket_gapfill('1 day', day) AS date, locf(COUNT(first_value))
                FROM balances
                WHERE day >= :from::date
                    AND day <= :to::date
                    AND first_value > 0
                GROUP BY date
                ORDER BY date ASC
            )
            SELECT date, COALESCE(locf, 0) AS count
            FROM positive_balances
        `, {
            replacements: {
                from: new Date(earliestTimestamp),
                to,
                workspaceId: this.workspaceId,
                token: this.address
            },
            type: QueryTypes.SELECT
        });
    }

    /**
     * Gets the current circulating supply for a token contract.
     * @returns {Promise<string>} Total circulating supply
     */
    async getCurrentTokenCirculatingSupply() {
        const [{ sum: supply }] = await sequelize.query(`
            SELECT SUM(first_value) FROM (
                SELECT DISTINCT address,
                    FIRST_VALUE(tbce."currentBalance") OVER(PARTITION BY address ORDER BY "blockNumber" DESC RANGE BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
                FROM token_balance_change_events tbce
                WHERE tbce."workspaceId" = :workspaceId
                    AND tbce.token = :token
            ) sums
        `, {
            replacements: {
                workspaceId: this.workspaceId,
                token: this.address
            },
            type: QueryTypes.SELECT
        });

        return supply;
    }

    async getTokenCirculatingSupply(from, to) {
        if (!from || !to) throw new Error('Missing parameter');

        const earliestBlock = await sequelize.models.Block.findOne({
            where: {
                workspaceId: this.workspaceId,
                timestamp: { [Op.gt]: new Date(0) }
            },
            attributes: ['timestamp'],
            order: [['number', 'ASC']],
            limit: 1
        });

        if (!earliestBlock)
            return [];

        const earliestTimestamp = +new Date(from) == 0 ? earliestBlock.timestamp : new Date(from);

        const [cumulativeSupply,] = await sequelize.query(`
            WITH days AS (
                SELECT
                    d::date as day
                FROM generate_series(:from::date, :to::date, interval  '1 day') d
            ),
            balances AS (
                SELECT DISTINCT address,
                    day,
                    FIRST_VALUE(tbce."currentBalance") OVER(PARTITION BY address ORDER BY "blockNumber" DESC RANGE BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
                FROM token_balance_change_events tbce, days
                WHERE tbce.address = address
                    AND tbce.timestamp <= day
                    AND tbce."workspaceId" = :workspaceId
                    AND tbce.token = :token
            ),
            cumulative_balances AS (
                SELECT time_bucket_gapfill('1 day', day) AS date, locf(SUM(first_value))
                FROM balances
                WHERE day >= :from::date
                    AND day <= :to::date
                GROUP BY date
                ORDER BY date ASC
            )
            SELECT date, COALESCE(locf, 0) amount
            FROM cumulative_balances
        `, {
            replacements: {
                from: new Date(earliestTimestamp),
                to,
                workspaceId: this.workspaceId,
                token: this.address
            }
        });

        return cumulativeSupply;
    }

    getProxyContract() {
        if (!this.proxy) return null;

        return Contract.findOne({
            where: {
                workspaceId: this.workspaceId,
                address: this.proxy
            }
        });
    }

    getTokenHolders(page = 1, itemsPerPage = 10, orderBy = 'amount', order = 'DESC') {
        const sanitizedOrderBy = ['address', 'amount', 'share'].indexOf(orderBy) > -1 ? orderBy : 'amount';
        const sanitizedOrder = ['desc', 'asc'].indexOf(order.toLowerCase()) > -1 ? order : 'DESC';

        return sequelize.query(`
            WITH balances AS (
                SELECT DISTINCT ON (address) address, "blockNumber", "currentBalance"::numeric cb
                FROM token_balance_changes
                LEFT JOIN transactions t ON t.id = token_balance_changes."transactionId"
                WHERE token_balance_changes."workspaceId" = :workspaceId AND token = :token
                ORDER BY "address", "blockNumber" DESC
            ),
            supply AS (
                SELECT sum("cb"::numeric) AS value FROM balances
            )
            SELECT balances.address, balances.cb AS amount, balances.cb::float / supply.value::float AS share
            FROM balances, supply
            WHERE balances.cb > 0
            ORDER BY ${sanitizedOrderBy} ${sanitizedOrder} LIMIT :itemsPerPage OFFSET :offset;
        `, {
            replacements: {
                workspaceId: this.workspaceId,
                token: this.address,
                itemsPerPage:itemsPerPage,
                offset: (page - 1) * itemsPerPage
            },
            type: QueryTypes.SELECT
        });
    }

    async countTokenHolders() {
        const result = await sequelize.models.TokenBalanceChange.findAll({
            where: {
                workspaceId: this.workspaceId,
                token: this.address
            },
            attributes: [
                sequelize.literal('COUNT(DISTINCT(address))', 'count')
            ],
            raw: true
        });
        return parseInt(result[0].count);
    }

    countTokenTransfers() {
        return sequelize.models.TokenTransfer.count({
            where: {
                workspaceId: this.workspaceId,
                token: this.address
            }
        });
    }

    /**
     * Lists the transfers of this token. The transaction is joined on the workspace and sorts by time go
     * through its block number, so that Postgres can use the indexes that start with the workspace.
     * @param {number} [page=1] - Page number
     * @param {number} [itemsPerPage=10] - Items per page, all of them if not positive
     * @param {string} [orderBy='id'] - Sort field; `id`, `timestamp` and `blockNumber` sort by block
     * @param {string} [order='DESC'] - Sort direction, also of the row id that breaks ties
     * @param {number} [fromBlock=0] - Lowest block to include
     * @returns {Promise<Array>} The token transfers
     */
    getTokenTransfers(page = 1, itemsPerPage = 10, orderBy = 'id', order = 'DESC', fromBlock = 0) {
        let sanitizedOrderBy;
        switch(orderBy) {
            case 'id':
            case 'timestamp':
            case 'blockNumber':
                sanitizedOrderBy = ['transaction', 'blockNumber'];
                break;
            case 'transactionHash':
                sanitizedOrderBy = ['transaction', orderBy];
                break;
            case 'amount':
                sanitizedOrderBy = [sequelize.cast(sequelize.col('"TokenTransfer".amount'), 'numeric')];
                break;
            default:
                sanitizedOrderBy = [orderBy];
                break;
        }

        const filteredItemPerPage = itemsPerPage > 0 ? itemsPerPage : null;
        const offset = itemsPerPage > 0 ? (page - 1) * itemsPerPage : 0;

        return sequelize.models.TokenTransfer.findAll({
            where: {
                workspaceId: this.workspaceId,
                token: this.address,
                '$transaction.blockNumber$': { [Op.gte]: fromBlock }
            },
            attributes: ['id', 'src', 'dst', 'token', [sequelize.cast(sequelize.col('"TokenTransfer".amount'), 'numeric'), 'amount'], 'tokenId'],
            include: [
                {
                    model: sequelize.models.Transaction,
                    as: 'transaction',
                    attributes: ['blockNumber', 'data', 'hash', 'methodDetails', 'timestamp'],
                    required: true,
                    where: { workspaceId: this.workspaceId }
                },
                {
                    model: sequelize.models.Contract,
                    as: 'contract',
                    attributes: ['id', 'patterns', 'tokenName', 'tokenSymbol', 'tokenDecimals']
                }
            ],
            offset,
            limit: filteredItemPerPage,
            // The id keeps the order inside a block stable, so that pages neither repeat nor skip rows
            order: [[...sanitizedOrderBy, order], ['id', order]]
        })
    }

    getErc721TokenTransfersByTokenId(tokenId) {
        return sequelize.models.TokenTransfer.findAll({
            where: {
                tokenId: tokenId,
                workspaceId: this.workspaceId,
                '$contract.id$': { [Op.eq]: this.id }
            },
            order: [
                ['id', 'desc']
            ],
            include: [
                {
                    model: sequelize.models.Contract,
                    attributes: ['id', 'tokenName', 'tokenDecimals', 'tokenSymbol', 'name', 'patterns'],
                    as: 'contract'
                },
                {
                    model: sequelize.models.Transaction,
                    attributes: ['hash', 'timestamp', 'blockNumber'],
                    as: 'transaction'
                }
            ],
            attributes: ['id', 'amount', 'dst', 'src', 'token', 'tokenId']
        });
    }

    async getErc721Token(tokenId) {
        const tokens = await this.getErc721Tokens({
            where: {
                tokenId: tokenId
            },
            include: {
                model: sequelize.models.Contract,
                attributes: ['address', 'tokenName', 'tokenSymbol'],
                as: 'contract'
            },
            attributes: ['owner', 'URI', 'tokenId', 'metadata', 'attributes']
        });
        return tokens[0];
    }

    countFilteredLogs(signature) {
        return sequelize.models.TransactionLog.count({
            include: {
                model: sequelize.models.Contract,
                as: 'contract'
            },
            where: {
                address: this.address,
                [Op.and]: sequelize.where(
                    sequelize.json('topics')[0],
                    Op.eq,
                    signature
                ),
                [Op.and]: sequelize.where(sequelize.col("contract.workspaceId"),
                  Op.eq,
                  sequelize.col("TransactionLog.workspaceId")
                )
            }
        });
    }

    /**
     * Lists the events emitted by this contract. The receipt and its transaction are joined as required, the
     * latter on the workspace, and sorts by time go through its block number, so that Postgres can use the
     * indexes that start with the workspace.
     * @param {string} [signature] - Event signature
     * @param {number} [page=1] - Page number
     * @param {number} [itemsPerPage=10] - Items per page
     * @param {string} [orderBy='id'] - Sort field; `id`, `timestamp` and `blockNumber` sort by the event's own
     * block number, which the (workspaceId, address, blockNumber) index covers
     * @param {string} [order='DESC'] - Sort direction, also of the row id that breaks ties
     * @returns {Promise<Array>} The logs
     */
    getFilteredLogs(signature, page = 1, itemsPerPage = 10, orderBy = 'id', order = 'DESC') {
        let sanitizedOrderBy;
        switch(orderBy) {
            case 'id':
            case 'timestamp':
            case 'blockNumber':
                sanitizedOrderBy = ['blockNumber'];
                break;
            default:
                sanitizedOrderBy = [orderBy];
                break;
        }

        const where = {
            workspaceId: this.workspaceId,
            address: this.address
        };
        // The signature is the first topic (Postgres arrays start at 1). A containment condition on the topics would make
        // Postgres read every matching log through their GIN index, instead of stopping once the page is full
        if (signature)
            where[Op.and] = [sequelize.where(sequelize.literal('"TransactionLog"."topics"[1]'), signature)];
        return sequelize.models.TransactionLog.findAll({
            include: [
                {
                    model: sequelize.models.TransactionReceipt,
                    as: 'receipt',
                    attributes: ['transactionHash', 'from', 'to', 'blockNumber'],
                    required: true,
                    include: {
                        model: sequelize.models.Transaction,
                        as: 'transaction',
                        attributes: ['timestamp'],
                        required: true,
                        where: { workspaceId: this.workspaceId }
                    }
                },
                {
                    model: sequelize.models.Contract,
                    as: 'contract',
                    attributes: ['id', 'name', 'abi', 'address', 'tokenName', 'tokenSymbol', 'tokenDecimals', 'patterns']
                },
            ],
            attributes: ['id', 'workspaceId', 'address', 'data', 'topics', 'logIndex'],
            where: where,
            offset: (page - 1) * itemsPerPage,
            limit: itemsPerPage,
            order: [[...sanitizedOrderBy, order], ['id', order]]
        });
    }

    getFilteredErc721Tokens(page = 1, itemsPerPage = 10, orderBy = 'tokenId', order = 'ASC') {
        return this.getErc721Tokens({
            offset: (page - 1) * itemsPerPage,
            limit: itemsPerPage,
            order: [[orderBy, order]]
        });
    }

    async safeUpdateErc721Token(tokenId, fields) {
        const token = await this.getErc721Tokens({
            where: {
                tokenId: tokenId,
            }
        });

        return token[0].update(sanitize({
            metadata: fields.metadata,
            owner: fields.owner
        }));
    }

    async safeCreateOrUpdateErc721Token(token) {
        const existingTokens = await this.getErc721Tokens({
            where: {
                tokenId: String(token.tokenId)
            }
        });
       
        if (existingTokens.length > 0)
            return this.safeUpdateErc721Token(existingTokens[0].tokenId, token)
        else
            return this.createErc721Token(sanitize({
                workspaceId: this.workspaceId,
                owner: token.owner,
                URI: token.URI,
                tokenId: token.tokenId,
                metadata: token.metadata
            }));
    }

    async safeDestroy(transaction) {
        const sources = await this.getSources({ transaction });
        for (let i = 0; i < sources.length; i++)
            await sources[i].destroy({ transaction });

        const verifications = await sequelize.models.ContractVerification.findAll({ where: { contractId: this.id }, transaction });
        for (let i = 0; i < verifications.length; i++)
            await verifications[i].destroy({ transaction });

        const tokens = await sequelize.models.Erc721Token.findAll({ where: { contractId: this.id }, transaction });
        for (let i = 0; i < tokens.length; i++)
            await tokens[i].destroy({ transaction });

        const pairs = await sequelize.models.V2DexPair.findAll({ where: { pairContractId: this.id }, transaction });
        for (let i = 0; i < pairs.length; i++)
            await pairs[i].safeDestroy(transaction);

        const token0Pairs = await sequelize.models.V2DexPair.findAll({ where: { token0ContractId: this.id }, transaction });
        for (let i = 0; i < token0Pairs.length; i++)
            await token0Pairs[i].safeDestroy(transaction);

        const token1Pairs = await sequelize.models.V2DexPair.findAll({ where: { token1ContractId: this.id }, transaction });
        for (let i = 0; i < token1Pairs.length; i++)
            await token1Pairs[i].safeDestroy(transaction);

        const wrappedNativeTokenContract = await sequelize.models.ExplorerV2Dex.findAll({ where: { wrappedNativeTokenContractId: this.id }, transaction });
        for (let i = 0; i < wrappedNativeTokenContract.length; i++)
            await wrappedNativeTokenContract[i].safeDestroy(transaction);

        return this.destroy({ transaction });
    }
  }
  Contract.init({
    isToken: {
        type: DataTypes.VIRTUAL,
        get() {
            const patterns = this.getDataValue('patterns');
            if (!patterns)
                return false;
            return patterns.indexOf('erc20') > -1 || patterns.indexOf('erc721') > -1;
        }
    },
    workspaceId: DataTypes.INTEGER,
    hashedBytecode: DataTypes.STRING,
    abi: DataTypes.JSON,
    address: {
        type: DataTypes.STRING,
        set(value) {
            this.setDataValue('address', value.toLowerCase());
        }
    },
    imported: DataTypes.BOOLEAN,
    name: DataTypes.STRING,
    patterns: DataTypes.ARRAY(DataTypes.STRING),
    proxy: {
        type: DataTypes.STRING,
        set(value) {
            this.setDataValue('proxy', value.toLowerCase());
        }
    },
    processed: DataTypes.BOOLEAN,
    timestamp: {
        type: DataTypes.DATE,
        set(value) {
            if (value.length > 10)
              this.setDataValue('timestamp', moment(value).format());
            else
              this.setDataValue('timestamp', moment.unix(value).format());
        }
    },
    tokenDecimals: DataTypes.INTEGER,
    tokenName: DataTypes.STRING,
    tokenSymbol: DataTypes.STRING,
    watchedPaths: {
        type: DataTypes.STRING,
        get() {
            const raw = this.getDataValue('watchedPaths');
            return raw ? JSON.parse(raw) : [];
        }
    },
    verificationStatus: DataTypes.STRING,
    has721Metadata: DataTypes.BOOLEAN,
    has721Enumerable: DataTypes.BOOLEAN,
    tokenTotalSupply: DataTypes.STRING,
    ast: DataTypes.JSON,
    bytecode: DataTypes.TEXT,
    asm: DataTypes.TEXT,
    transactionId: DataTypes.INTEGER
  }, {
    hooks: {
        afterBulkCreate(contracts, options) {
            const afterBulkCreateFn = () => {
                const jobs = contracts.map(contract => ({
                    name: `processContract-${contract.id}`,
                    data: { contractId: contract.id }
                }));
                return bulkEnqueue('processContract', jobs);
            }
            return afterRootCommit(options.transaction, afterBulkCreateFn);
        },
        afterDestroy(contract) {
            trigger(`private-contracts;workspace=${contract.workspaceId}`, 'destroyed', null);
        },

        afterCreate(contract, options) {
            const afterCreateFn = () => {
                return enqueue(`processContract`, `processContract-${contract.id}`, { contractId: contract.id });
            }
            return afterRootCommit(options.transaction, afterCreateFn);
        },

        afterSave(contract, options) {
            // Read now: the change list is reset once the save is over
            const abiChanged = contract._changed.has('abi');
            const afterSaveFn = async () => {
                if (abiChanged)
                    await enqueue('processContract', `processContract-${contract.id}`, { contractId: contract.id });

                trigger(`private-contracts;workspace=${contract.workspaceId}`, 'new', null);
                trigger(`private-transactions;workspace=${contract.workspaceId};address=${contract.address}`, 'new', null);

                if (contract.patterns.indexOf('erc20') > -1)
                    trigger(`private-tokens;workspace=${contract.workspaceId}`, 'new', null);
                else if (contract.patterns.indexOf('erc721') > -1)
                    trigger(`private-nft;workspace=${contract.workspaceId}`, 'new', null);
            };
            // The job must not run before the new ABI is committed
            return afterRootCommit(options && options.transaction, afterSaveFn);
        }
    },
    sequelize,
    modelName: 'Contract',
    tableName: 'contracts'
  });
  return Contract;
};
