/**
 * @fileoverview Contract API endpoints.
 * Provides routes for contract verification, token analytics, and ABI management.
 * @module api/contracts
 *
 * @route GET /verified - List verified contracts
 * @route GET /:address/holderHistory - Get token holder count history
 * @route GET /:address/circulatingSupply - Get token circulating supply
 * @route GET /:address/holders - Get token holders with balances
 * @route GET /:address/transfers - Get token transfers
 * @route GET /:address/logs - Get contract event logs
 * @route POST /:address/verify - Submit verification request
 */

const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const logger = require('../lib/logger');
const Lock = require('../lib/lock');
const redis = require('../lib/redis');
const db = require('../lib/firebase');
const { sanitize, sleep, withTimeout } = require('../lib/utils');
const workspaceAuthMiddleware = require('../middlewares/workspaceAuth');
const authMiddleware = require('../middlewares/auth');
const ipRateLimit = require('../middlewares/ipRateLimit');
const processContractVerification = require('../lib/processContractVerification');
const { holderHistory, circulatingSupply, holders, transfers } = require('./modules/tokens');
const { managedError, unmanagedError } = require('../lib/errors');
const verifierParamsFormatters = require('../lib/verifierParams');
const { resolveContractApiExplorer, isPublicExplorer } = require('../lib/publicExplorer');

// Both verification routes share one allowance per client; each answers in its own format
const verificationLimit = message => ipRateLimit({ name: 'contract-verification', windowMs: 5 * 60 * 1000, max: 30, message });
const RATE_LIMIT_MESSAGE = 'Too many verification attempts, please try again in a few minutes.';

/**
 * Locks a contract so only one verification of it runs at a time.
 * @param {Object} explorer - Explorer params
 * @param {Object} contract - Contract being verified
 * @returns {Promise<Lock>} The acquired lock
 * @throws {Error} If a verification of this contract is already running
 */
const lockContract = async (explorer, contract) => {
    const lock = new Lock(`contractVerification-${explorer.id}-${contract.id}`, 60000);
    if (!await lock.acquire())
        throw new Error('There is already an ongoing verification for this contract.');
    return lock;
};

/**
 * @param {Object} res - Express response
 * @returns {AbortSignal} Aborts if the client disconnects before being answered
 */
const clientGone = res => {
    const controller = new AbortController();
    res.on('close', () => {
        if (!res.writableFinished)
            controller.abort();
    });
    return controller.signal;
};

const STATUS_TTL_SECONDS = 24 * 60 * 60;
const REDIS_TIMEOUT_MS = 5000;
const statusKey = guid => `contract-verification-status:${guid}`;
const ALREADY_VERIFIED = { status: '1', message: 'OK', result: 'Already Verified' };
const UNSUPPORTED_FORMAT = { status: '0', message: 'NOTOK', result: 'Unsupported source format. Use solidity-single-file or solidity-standard-json-input.' };

/**
 * Keeps the outcome of a submission so that it can be asked for by ID.
 * @param {'pass'|'fail'} status - Outcome
 * @returns {Promise<string>} Submission ID
 */
const recordStatus = async status => {
    const guid = crypto.randomUUID();
    await withTimeout(redis.set(statusKey(guid), status, 'EX', STATUS_TTL_SECONDS), REDIS_TIMEOUT_MS);
    return guid;
};

/**
 * Etherscan-compatible status of a submission.
 * @param {Object} req - Express request, with the submission ID in `guid`
 * @param {Object} res - Express response
 */
const verificationStatus = async (req, res) => {
    const { guid } = { ...req.body, ...req.query };

    try {
        const status = typeof guid === 'string' && guid ? await withTimeout(redis.get(statusKey(guid)), REDIS_TIMEOUT_MS) : null;

        if (status === 'pass')
            return res.status(200).json({ status: '1', message: 'OK', result: 'Pass - Verified' });

        res.status(200).json({
            status: '0',
            message: 'NOTOK',
            result: status === 'fail' ? 'Fail - Unable to verify' : 'Unknown verification ID'
        });
    } catch(error) {
        logger.error(error.message, { location: 'contracts.verificationStatus', error });
        res.status(200).json({ status: '0', message: 'NOTOK', result: `Request failed: ${error.message}` });
    }
};

router.get('/:address/holderHistory', workspaceAuthMiddleware, holderHistory);
router.get('/:address/circulatingSupply', workspaceAuthMiddleware, circulatingSupply);
router.get('/:address/holders', workspaceAuthMiddleware, holders);
router.get('/:address/transfers', workspaceAuthMiddleware, transfers);

/**
 * Retrieves a list of verified contracts for a workspace
 * @param {string} workspaceId - The workspace id
 * @param {number} page - The page number
 * @param {number} itemsPerPage - The number of items per page
 * @returns {Array} - A list of verified contracts
 */
router.get('/verified', workspaceAuthMiddleware, async (req, res, next) => {
    const data = req.query;

    try {
        const items = await db.getVerifiedContracts(data.workspace.id, data.page, data.itemsPerPage);

        res.status(200).json({ items });
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/getabi', async (req, res) => {
    const data = { ...req.query, ...req.body };

    try {
        if (!data.address)
            throw new Error('Missing parameters.')

        const contractAddress = data.address.toLowerCase();

        const explorer = await resolveContractApiExplorer(req, data);

        if (!explorer)
            throw new Error('Could not find explorer. If you are using the apiKey param, make sure it is correct.');

        let contract = await db.getContractByWorkspaceId(explorer.workspaceId, contractAddress);
        if (!contract || !contract.verification || !contract.verification.sources.length)
            return res.status(200).json({
                status: "0",
                message: "NOTOK",
                result: "Contract source code not verified"
            });

        return res.status(200).json({
            status: "1",
            message: "OK",
            result: JSON.stringify(contract.abi)
        });
    } catch(error) {
        logger.error(error.message, { location: 'get.api.contracts.getabi', error, data, headers: req.headers });
        res.status(200).json({
            status: "0",
            message: "OK",
            result: `Request failed: ${error.message}`
        });
    }
});

router.get('/sourceCode', async (req, res) => {
    const data = { ...req.query, ...req.body };

    try {
        if (!data.address)
            throw new Error('Missing parameters.')

        const contractAddress = data.address.toLowerCase();

        const explorer = await resolveContractApiExplorer(req, data);

        if (!explorer)
            throw new Error('Could not find explorer. If you are using the apiKey param, make sure it is correct.');

        let contract = await db.getContractByWorkspaceId(explorer.workspaceId, contractAddress);
        if (!contract) {
            for (let i = 0; i < 3; i++) {
                await sleep(2000);
                contract = await db.getContractByWorkspaceId(explorer.workspaceId, contractAddress);
                if (contract) 
                    break;
            }
        }

        if (!contract || !contract.verification || !contract.verification.sources.length)
            return res.status(200).json({
                status: "0",
                message: "KO"
            });

        // Several files are returned as Etherscan does: standard JSON input wrapped in an extra pair of braces
        const { sources } = contract.verification;
        const sourceCode = sources.length === 1 ? sources[0].content : `{${JSON.stringify({
            language: 'Solidity',
            sources: Object.fromEntries(sources.map(source => [source.fileName, { content: source.content }]))
        })}}`;

        const response = {
            SourceCode: sourceCode,
            ABI: contract.abi,
            ContractName: contract.name,
            CompilerVersion: contract.verification.compilerVersion,
            OptimizationUsed: contract.verification.runs ? "1" : "0",
            Runs: contract.verification.runs,
            ConstructorArguments: contract.verification.constructorArguments,
            EVMVersion: contract.verification.evmVersion,
            Library: contract.verification.libraries
        }

        res.status(200).json({
            status: "1",
            message: "OK",
            result: [response]
        });
    } catch(error) {
        logger.error(error.message, { location: 'get.api.contracts.sourceCode', error, data });
        res.status(200).json({
            status: "0",
            message: "OK",
            result: `Request failed: ${error.message}`
        });
    }
});

router.post('/verify', verificationLimit({ status: '0', message: 'NOTOK', result: RATE_LIMIT_MESSAGE }), async (req, res) => {
    const data = { ...req.body, ...req.query };
    const signal = clientGone(res);
    let lock;
    let submitted = false;
    let verified = false;

    try {
        if (!data.sourceCode || !data.contractaddress || !data.compilerversion || !data.contractname)
            throw new Error('Missing parameters.')

        if (data.codeformat !== undefined && (typeof data.codeformat !== 'string' || !Object.hasOwn(verifierParamsFormatters, data.codeformat)))
            return res.status(400).json(UNSUPPORTED_FORMAT);

        const contractAddress = data.contractaddress.toLowerCase();

        const explorer = await resolveContractApiExplorer(req, data);

        if (!explorer)
            throw new Error('Could not find explorer. If you are using the apiKey param, make sure it is correct.');

        let contract = await db.getContractByWorkspaceId(explorer.workspaceId, contractAddress);
        if (!contract) {
            for (let i = 0; i < 3; i++) {
                await sleep(2000);
                contract = await db.getContractByWorkspaceId(explorer.workspaceId, contractAddress);
                if (contract)
                    break;
            }
        }

        if (!contract)
            throw new Error('Unable to locate contract. Please try running the verification command again.');

        if (contract.verification && (contract.verification.exactMatch || contract.verification.partialMatch == null))
            return res.status(200).json(ALREADY_VERIFIED);

        if (!data.codeformat)
            return res.status(400).json(UNSUPPORTED_FORMAT);

        lock = await lockContract(explorer, contract);

        const params = verifierParamsFormatters[data.codeformat](data);

        const payload = {
            ...params,
            publicExplorerParams: explorer
        }

        submitted = true;
        await processContractVerification(db, payload, { signal });
        verified = true;

        await lock.release();
        lock = null;

        res.status(200).json({
            status: "1",
            message: "OK",
            result: await recordStatus('pass')
        });
    } catch(error) {
        if (lock)
            await lock.release();
        if (error.alreadyVerified)
            return res.status(200).json(ALREADY_VERIFIED);
        logger.error(error.message, { location: 'post.api.contracts.verify', error, data });

        const failure = {
            status: "0",
            message: "OK",
            result: verified
                ? `Contract verified, but its verification status could not be saved: ${error.message}`
                : `Contract verification failed: ${error.message}`
        };
        if (submitted && !verified) {
            try {
                failure.guid = await recordStatus('fail');
            } catch(statusError) {
                failure.result += ` (its verification status could not be saved: ${statusError.message})`;
            }
        }
        res.status(200).json(failure);
    }
});

router.get('/verificationStatus', verificationStatus);
router.post('/verificationStatus', verificationStatus);

router.get('/:address/stats', workspaceAuthMiddleware, async (req, res, next) => {
    const data = req.query;
    try {
        if (!data.workspace || !req.params.address)
            return managedError(new Error('Missing parameter'), req, res);

        const result = await db.getTokenStats(data.workspace.id, req.params.address);

        res.status(200).json(result);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/:address/logs', workspaceAuthMiddleware, async (req, res, next) => {
    const data = req.query;

    try {
        if (!data.workspace)
            return managedError(new Error(`Missing parameters`), req, res);

        // A repeated or nested parameter must not reach the query
        if (data.signature !== undefined && typeof data.signature !== 'string')
            return managedError(new Error('Invalid signature.'), req, res);

        const logs = await db.getContractLogs(data.workspace.id, req.params.address, data.signature, data.page, data.itemsPerPage, data.orderBy, data.order);

        res.status(200).json(logs);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/processable', authMiddleware, async (req, res, next) => {
    const data = req.query;

    try {
        if (!data.firebaseUserId || !data.workspace)
            return managedError(new Error(`Missing parameters`), req, res);

        const contracts = await db.getUnprocessedContracts(data.firebaseUserId, data.workspace);

        res.status(200).json(contracts);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

/**
 * Updates the watched paths of a contract. Owner only: the user and workspace
 * come from the workspace middleware, never from the request body.
 * @param {string} address - The contract address
 * @param {string} watchedPaths - The watched paths (request body)
 * @returns {Promise<void>}
 */
router.post('/:address/watchedPaths', workspaceAuthMiddleware, async (req, res, next) => {
    const { firebaseUserId, workspace, authenticated } = req.query;

    try {
        if (!authenticated)
            return res.sendStatus(404);

        const watchedPaths = req.body.data && req.body.data.watchedPaths;
        if (!firebaseUserId || !workspace || !watchedPaths)
            return managedError(new Error(`Missing parameters`), req, res);

        const sanitizedData = sanitize({
            watchedPaths: watchedPaths,
        });

        await db.storeContractData(firebaseUserId, workspace.name, req.params.address, sanitizedData);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/:address', authMiddleware, async (req, res, next) => {
    const data = req.body.data;

    try {
        if (!data.uid || !data.workspace)
            return managedError(new Error(`Missing parameters`), req, res);

        const sanitizedData = sanitize({
            address: data.address,
            name: data.name,
            abi: data.abi,
            hashedBytecode: data.hashedBytecode
        });

        const canSyncData = await db.canUserSyncContract(data.uid, data.workspace, req.params.address);
        if (!canSyncData)
            return managedError(new Error('Free plan users are limited to 10 synced contracts. Upgrade to our Premium plan to sync more.'), req, res);

        await db.storeContractData(data.uid, data.workspace, req.params.address, sanitizedData);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/:address/tokenProperties', authMiddleware, async (req, res, next) => {
    const data = req.body.data;
    try {
        if (!data.uid || !data.workspace)
            return managedError(new Error(`Missing parameters`), req, res);

        const workspace = await db.getWorkspaceByNameAuth(data.user.firebaseUserId, data.workspace);
        if (!workspace)
            return managedError(new Error('Could not find workspace.'), req, res);

        const contract = await db.getWorkspaceContract(workspace.id, req.params.address);
        if (!contract)
            return managedError(new Error('Could not find contract at this address.'), req, res);

        const newPatterns = data.properties.patterns ? [...new Set([...contract.patterns, ...data.properties.patterns])] : contract.patterns;

        let tokenData = {};
        if (data.properties) {
            tokenData = sanitize({
                patterns: newPatterns,
                tokenSymbol: data.properties.tokenSymbol,
                tokenDecimals: data.properties.tokenDecimals,
                tokenName: data.properties.tokenName,
                totalSupply: data.properties.totalSupply,
                has721Metadata: data.properties.has721Metadata,
                has721Enumerable: data.properties.has721Enumerable,
                bytecode: data.properties.bytecode
            });
        }

        await db.storeContractData(data.uid, data.workspace, req.params.address, {
            ...tokenData,
            processed: true
        });

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/:address/remove', authMiddleware, async (req, res, next) => {
    const data = req.body.data;
    try {
        await db.removeContract(data.uid, data.workspace, req.params.address);

        res.sendStatus(200);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.post('/:address/verify', verificationLimit(RATE_LIMIT_MESSAGE), async (req, res, next) => {
    const data = req.body;
    const address = req.params.address.toLowerCase();
    const signal = clientGone(res);
    try {
         if (!data.explorerSlug || !data.compilerVersion || !data.code || !data.contractName)
            return managedError(new Error(`Missing parameter.`), req, res);

        // Only a plain string may reach the lookup, an array or object would turn it into a multi-value query
        if (typeof data.explorerSlug !== 'string')
            return managedError(new Error('Could not find explorer, make sure you passed the correct slug.'), req, res);

        const explorer = await db.getPublicExplorerParamsBySlug(data.explorerSlug);

        if (!isPublicExplorer(explorer))
            return managedError(new Error('Could not find explorer, make sure you passed the correct slug.'), req, res);

        const contract = await db.getContract(explorer.userId, explorer.workspaceId, address)

        if (!contract)
            return managedError(new Error(`Couldn't find contract at address ${address}`), req, res);

        // if (contract.verificationStatus == 'pending')
        //     throw new Error('There already is an ongoing verification for this contract.');

        const payload = sanitize({
            publicExplorerParams: explorer,
            contractAddress: address,
            compilerVersion: data.compilerVersion,
            constructorArguments: data.constructorArguments,
            code: data.code,
            contractName: data.contractName,
            optimizer: data.optimizer,
            runs: data.runs,
            evmVersion: data.evmVersion,
            viaIR: data.viaIR
        });

        let lock;
        try {
            lock = await lockContract(explorer, contract);
            const result = await processContractVerification(db, payload, { signal });

            if (!result.verificationSucceded)
                throw new Error(result.reason);
        } catch(error) {
            return managedError(error, req, res);
        } finally {
            if (lock)
                await lock.release();
        }

        const verifiedContract = await db.getContract(explorer.userId, explorer.workspaceId, address);

        res.status(200).json(verifiedContract.verification);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/:address', workspaceAuthMiddleware, async (req, res, next) => {
    const data = req.query;

    try {
        const contract = await db.getWorkspaceContract(data.workspace.id, req.params.address);

        res.status(200).json(contract);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

router.get('/', workspaceAuthMiddleware, async (req, res, next) => {
    const data = req.query;

    try {
        const contracts = await db.getWorkspaceContracts(data.workspace.id, data.page, data.itemsPerPage, data.orderBy, data.order, data.pattern);

        res.status(200).json(contracts);
    } catch(error) {
        unmanagedError(error, req, next);
    }
});

module.exports = router;
