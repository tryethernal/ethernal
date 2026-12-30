/**
 * @fileoverview Contract processing job.
 * Detects token standards (ERC20/721/1155), fetches Etherscan metadata,
 * decompiles bytecode, and stores contract data.
 * @module jobs/processContract
 */

const axios = require('axios');
const ethers = require('ethers');
const { sanitize, withTimeout } = require('../lib/utils');
const yasold = require('../lib/yasold');
const { contractFn } = require('../lib/codeRunner');
const db = require('../lib/firebase');
const { detectStandard } = require('../lib/abi');
const { ContractConnector, ERC721Connector } = require('../lib/rpc');
const { Workspace, Contract, ContractVerification, CustomField, sequelize } = require('../models');
const { getScannerKey } = require('../lib/env');
const logger = require('../lib/logger');
const { enqueue } = require('../lib/queue');
const { trigger } = require('../lib/pusher');

const findPatterns = async (rpcServer, contractAddress, abi) => {
    let tokenData = { patterns: [] };

    let isErc20, isErc721, isErc1155;

    if (abi && abi.length > 0) {
        const fns = detectStandard(abi);
        if (fns.isERC20) isErc20 = true;
        if (fns.isERC721) isErc721 = true;
        if (fns.isERC1155) isErc1155 = true;
    }

    const contract = new ContractConnector(rpcServer, contractAddress, abi);

    // Detect token standards in parallel
    const [erc20Res, erc721Res, erc1155Res] = await Promise.all([
        isErc20 ? true : contract.isErc20(),
        isErc721 ? true : contract.isErc721(),
        isErc1155 ? true : contract.isErc1155()
    ]);
    isErc20 = erc20Res;
    isErc721 = erc721Res;
    isErc1155 = erc1155Res;

    if (isErc20 || isErc721 || isErc1155) {
        // Fetch metadata + proxy detection in parallel
        const [decimals, symbol, name, totalSupply, isProxy] = await Promise.allSettled([
            contract.decimals(),
            contract.symbol(),
            contract.name(),
            contract.totalSupply(),
            contract.isProxy()
        ]);

        tokenData = sanitize({
            ...tokenData,
            tokenDecimals: decimals.status === 'fulfilled' ? decimals.value : null,
            tokenSymbol: symbol.status === 'fulfilled' ? symbol.value : null,
            tokenName: name.status === 'fulfilled' ? name.value : null,
            tokenTotalSupply: totalSupply.status === 'fulfilled' ? totalSupply.value : null,
        });

        if (isErc20) tokenData.patterns.push('erc20');
        if (isErc721) tokenData.patterns.push('erc721');
        if (isErc1155) tokenData.patterns.push('erc1155');

        if (isProxy.status === 'fulfilled' && isProxy.value)
            tokenData.patterns.push('proxy');
    }

    if (isErc721) {
        const erc721Connector = new ERC721Connector(rpcServer, contractAddress, abi);
        const [metadataResult, enumerableResult] = await Promise.allSettled([
            erc721Connector.hasMetadata(),
            erc721Connector.isEnumerable()
        ]);

        const has721Metadata = metadataResult.status === 'fulfilled' ? metadataResult.value : false;
        const has721Enumerable = enumerableResult.status === 'fulfilled' ? enumerableResult.value : false;

        tokenData = sanitize({ ...tokenData, has721Metadata, has721Enumerable });
    }

    return tokenData;
};

/** Delay before the second look at an address the RPC returned no code for, in ms */
const NO_CODE_RECHECK_DELAY = 5 * 60 * 1000;

/** Timeout for scanner calls, in ms. */
const SCANNER_TIMEOUT = 30000;

// Etherscan API V2 serves every chain below behind a single Etherscan key, selected by `chainid`.
// The per-explorer V1 hosts (arbiscan, bscscan, polygonscan, snowtrace) are retired.
const ETHERSCAN_V2_CHAIN_IDS = {
    ethereum: 1,
    arbitrum: 42161,
    bsc: 56,
    matic: 137,
    avax: 43114
};

/**
 * A hidden workspace with an explorer attached can be made public again, so it follows the explorer rules.
 *
 * @param {Object} workspace - Workspace, with its explorer loaded
 * @returns {boolean}
 */
const isExplorer = (workspace) => workspace.public || !!workspace.explorer;

/**
 * Tells whether a scanner refusal is worth retrying: per-second rate limits and server timeouts are,
 * plan, API key and daily limit refusals are not.
 *
 * @param {string} refusal - Refusal message of the scanner
 * @returns {boolean}
 */
const isTemporaryRefusal = (refusal) => /rate limit|timeout|too busy/i.test(refusal) && !/daily|day limit|\/day/i.test(refusal);

/**
 * Picks the chain to query on the scanner.
 * A private workspace goes by its chain label (mainnet by default), so mainnet contracts can be imported into a local workspace.
 * An explorer goes by its network id: the label is not a reliable indication of the network it serves.
 *
 * @param {Object} workspace - Workspace of the contract
 * @returns {number|null} Scanner chain id, or null if there is nothing to look up
 */
const getScannerChainId = (workspace) => {
    if (!isExplorer(workspace))
        return ETHERSCAN_V2_CHAIN_IDS[workspace.chain] || ETHERSCAN_V2_CHAIN_IDS.ethereum;

    return Object.values(ETHERSCAN_V2_CHAIN_IDS).find(chainId => String(chainId) === String(workspace.networkId)) || null;
};

/**
 * Sends a request to the Etherscan V2 API.
 *
 * @param {string} query - Query string parameters of the call (module, action, ...)
 * @param {number} chainId - Scanner chain id
 * @returns {Promise<Object|null>} Response body, the error response for an HTTP status >= 400, or null without an API key
 * @throws {Error} If the request fails in a way worth retrying: no response, timeout, rate limit or server error
 */
const queryEtherscan = async (query, chainId) => {
    const apiKey = getScannerKey('ETHERSCAN');
    const endpoint = `https://api.etherscan.io/v2/api?chainid=${chainId}&${query}&apikey=${apiKey}`;

    if (!apiKey)
        return null;

    let data;
    try {
        const response = await withTimeout(
            axios.get(endpoint, { timeout: SCANNER_TIMEOUT }),
            SCANNER_TIMEOUT
        );
        data = response ? response.data : null;
    } catch (error) {
        const status = error.response && error.response.status;
        if (status >= 400 && status < 500 && status !== 408 && status !== 429)
            return error.response;

        // A new error: the axios one carries the request URL, which holds the API key.
        throw new Error(`Scanner request failed: ${error.message}`);
    }

    const refusal = data && (data.message === 'NOTOK' ? data.result : data.error && data.error.message);
    if (typeof refusal === 'string' && isTemporaryRefusal(refusal))
        throw new Error(`Scanner request refused: ${refusal}`);

    return data;
};

/**
 * Tells whether the scanner has the same code at the contract address as the explorer's RPC.
 * A refused lookup is logged and answers false, so that nothing gets imported without a match.
 *
 * @param {string|null} bytecode - Code read from the explorer's RPC
 * @param {Object} contract - Contract being processed
 * @param {Object} workspace - Workspace of the contract
 * @param {number} chainId - Scanner chain id
 * @returns {Promise<boolean>}
 * @throws {Error} If the lookup is worth retrying
 */
const hasSameCodeOnScanner = async (bytecode, contract, workspace, chainId) => {
    if (!bytecode)
        return false;

    const data = await queryEtherscan(`module=proxy&action=eth_getCode&address=${contract.address}&tag=latest`, chainId);
    const code = data && data.result;

    // A rejected request (bad key, plan...) has a message in `result` instead of hex code.
    if (typeof code === 'string' && code.startsWith('0x'))
        return code.toLowerCase() === bytecode.toLowerCase();

    const failure = code || 'no code in the response';
    logger.error(`Scanner code lookup failed for ${contract.address}: ${failure}`, { location: 'jobs.contractProcessing.hasSameCodeOnScanner', data: { contractId: contract.id, workspaceId: workspace.id } });
    return false;
};

const findScannerMetadata = async (workspace, contract, bytecode) => {
    // BuildBear is retired (hibernating since 2026-08-31) and has no scanner: no lookup at all, and no fallback to Etherscan.
    if (workspace.chain === 'buildbear')
        return {};

    const chainId = getScannerChainId(workspace);
    if (!chainId)
        return {};

    const scannerData = await queryEtherscan(`module=contract&action=getsourcecode&address=${contract.address}`, chainId);

    if (scannerData && scannerData.status >= 400)
        return scannerData;

    // Etherscan answers with a string `result` when it rejects the request (bad key, rate limit, retired endpoint...).
    // An unverified contract is not an error: it comes back as status 1 with an empty ContractName.
    if (scannerData && scannerData.message == 'NOTOK' && typeof scannerData.result == 'string')
        logger.error(`Scanner lookup failed for ${contract.address}: ${scannerData.result}`, { location: 'jobs.contractProcessing.findScannerMetadata', data: { contractId: contract.id, workspaceId: workspace.id } });

    if (scannerData && scannerData.message != 'NOTOK' && scannerData.result[0].ContractName != '') {
        // The same address can hold different code on the explorer's RPC: import nothing unless both match.
        if (isExplorer(workspace) && !await hasSameCodeOnScanner(bytecode, contract, workspace, chainId))
            return {};

        const abi = JSON.parse(scannerData.result[0].ABI || '[]');

        const sources = scannerData.result[0].SourceCode;
        let parsedSources;
        if (sources.startsWith('{{'))
            try {
                parsedSources = JSON.parse(sources.substring(1, sources.length - 1)).sources;
            } catch (error) {
                parsedSources = null;
            }
        else
            parsedSources = {
                [`${scannerData.result[0].ContractName.split('.sol')[0]}.sol`]: { content: sources }
            };

        const verificationData = !parsedSources || scannerData.result[0].ABI == 'Contract source code not verified' ?
        null :
        {
            compilerVersion: scannerData.result[0].CompilerVersion,
            constructorArguments: scannerData.result[0].ConstructorArguments,
            runs: scannerData.result[0].Runs,
            contractName: scannerData.result[0].ContractName.split('.sol')[0],
            evmVersion: scannerData.result[0].EVMVersion,
            sources: parsedSources,
            libraries: scannerData.result[0].Library,
        };

        // Etherscan supplies the source contract's address only for a similarity match.
        if (verificationData && ethers.utils.isAddress(scannerData.result[0].SimilarMatch))
            verificationData.partialMatch = true;

        return {
            name: scannerData.result[0].ContractName.split('.sol')[0],
            verificationData,
            abi: abi,
            proxy: scannerData.result[0].Proxy == '1' ? scannerData.result[0].Implementation : null
        };
    }
    else
        return {};
};

/**
 * Stores data on the processed contract, leaving out the name and ABI if it has a verification: those come from the
 * verification, which can complete while the job runs. The contract row is locked so that none can be stored between
 * the check and the write.
 *
 * @param {Object} contract - Contract being processed, with its workspace and user
 * @param {Object} data - Contract data
 * @returns {Promise<Object|null>}
 */
const storeProcessedData = (contract, data) => {
    const { workspace } = contract;
    const store = (fields, ...transaction) => db.storeContractData(workspace.user.firebaseUserId, workspace.name, contract.address, fields, ...transaction);

    if (!data.name && !data.abi)
        return store(data);

    // The transaction is forwarded as received from Sequelize
    return sequelize.transaction(async (...transaction) => {
        const [t] = transaction;
        await Contract.findByPk(contract.id, { attributes: ['id'], lock: true, transaction: t });
        const verification = await ContractVerification.findOne({ attributes: ['id'], where: { contractId: contract.id }, transaction: t });

        const { name, abi, ...unverifiable } = data;
        return store(verification ? unverifiable : data, ...transaction);
    });
};

module.exports = async job => {
    const data = job.data;

    if (!data.contractId)
        return 'Missing parameter';

    const contract = await Contract.findByPk(data.contractId, {
        include: {
            model: Workspace,
            as: 'workspace',
            include: [
                'explorer', 'user',
                {
                    model: CustomField,
                    as: 'customFields',
                    where: { location: 'contract' },
                    required: false
                }
            ]
        }
    });

    if (!contract)
        return 'Cannot find contract';

    const workspace = contract.workspace;
    const user = workspace.user;

    let asm, bytecode, hashedBytecode;

    if (workspace.public) {
        const connector = new ContractConnector(workspace.rpcServer, contract.address, []);
        bytecode = await connector.getBytecode();
    }
    else
        bytecode = contract.bytecode;


    if (bytecode == '0x') {
        // A lagging or faulty RPC can answer "no code" for a real contract: only a second, later answer deletes it
        if (workspace.public && !data.noCode) {
            await enqueue('processContract', `processContract-${contract.id}`, { contractId: contract.id, noCode: true }, 1, undefined, NO_CODE_RECHECK_DELAY);
            return 'No code at this address, checking again later';
        }
        return contract.safeDestroy();
    }

    if (bytecode) {
        try {
            hashedBytecode = ethers.utils.keccak256(bytecode);
            asm = yasold.decompileToText(bytecode);
        } catch (error) {
            logger.error(error.message, { location: 'jobs.contractProcessing.asmDecompilation', error: error, data: data });
        }
    }

    const matchingLocalContract = hashedBytecode ? await db.getContractByHashedBytecode(workspace.id, hashedBytecode) : null;

    // An ABI change queues this job again: two contracts replacing each other's ABI would never stop
    if (!contract.abi && matchingLocalContract && matchingLocalContract.address != contract.address) {
        await storeProcessedData(contract, { abi: matchingLocalContract.abi });
    }

    // A failed lookup fails the job so that it is retried, but only once everything read from the chain is stored:
    // the retries can run out.
    let scannerMetadata, scannerError;
    try {
        scannerMetadata = await findScannerMetadata(workspace, contract, bytecode);
    } catch (error) {
        scannerError = error;
    }

    if (!scannerMetadata || scannerMetadata.status >= 400)
        scannerMetadata = {};

    const abi = contract.abi || scannerMetadata.abi;
    let tokenData = {};

    if (workspace.public) {
        try {
            tokenData = await findPatterns(workspace.rpcServer, contract.address, abi);
        } catch (error) {
            if (error.message.startsWith('Timed out'))
                throw error;
            logger.error(error.message, { location: 'jobs.contractProcessing.findPatterns', error: error, data: data });
        }
    }

    let metadata = sanitize({
        bytecode, hashedBytecode, asm, abi,
        name: contract.name || scannerMetadata.name,
        proxy: scannerMetadata.proxy,
        ...tokenData
    });

    if (metadata.proxy)
        await db.storeContractData(user.firebaseUserId, workspace.name, metadata.proxy, { address: metadata.proxy });

    if (workspace.customFields && workspace.customFields.length > 0) {
        for (const customField of workspace.customFields) {
            const extraFields = await contractFn(customField.function, contract, metadata);
            if (extraFields && typeof extraFields === 'object')
                metadata = sanitize({ ...metadata, ...extraFields });
        }
    }

    // Writing back the name or ABI read at the start would undo an edit made since, and an ABI change queues this job again
    const { name, abi: processedAbi, ...processed } = metadata;
    await storeProcessedData(contract, sanitize({
        ...processed,
        name: name === contract.name ? null : name,
        abi: processedAbi === contract.abi ? null : processedAbi
    }));

    // Stored after the name and ABI, which are not written once the contract has a verification
    if (scannerMetadata.verificationData)
        await db.storeContractVerificationData(workspace.id, contract.address, scannerMetadata.verificationData);

    await trigger(`private-contracts;workspace=${contract.workspaceId};address=${contract.address}`, 'updated', null);

    if (scannerError)
        throw scannerError;
};
