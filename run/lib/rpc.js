/**
 * @fileoverview Ethereum RPC client connectors and utilities.
 * Provides classes for interacting with blockchain nodes, contracts, and DEXes.
 * Includes transaction tracing, balance queries, and token standard detection.
 * @module lib/rpc
 */

const ethers = require('ethers');
const WebSocket = require('ws');
const LRUCache = require('lru-cache');
const { Token, CurrencyAmount, TradeType, Percent } = require('@uniswap/sdk-core');
const { Pair, Trade, Route } = require('@uniswap/v2-sdk');
const { parseTrace, processTrace } = require('./trace');
const { bulkEnqueue } = require('./queue');
const logger = require('./logger');
const { withTimeout, sanitize, toWeiString } = require('../lib/utils');
const abiChecker = require('../lib/contract');
const rpcCapabilityCache = require('./rpcCapabilityCache');
const { guardRpcUrl } = require('./ssrfGuard');
const { limitedFetch, shortenError, webSocketOptions } = require('./rpcReplyLimit');
const { classifyRpcError, isTemporaryRpcError } = require('./syncHelpers');

/** Module-level bytecode cache shared across Tracer instances (immutable data) */
const bytecodeCache = new LRUCache({ max: 5000, ttl: 3600000 });

/** Calls that move no native token, whatever value the tracer reports for them */
const VALUELESS_OPS = ['DELEGATECALL', 'STATICCALL'];

const ERC721_ABI = require('./abis/erc721.json');
const ERC20_ABI = require('./abis/erc20.json');
const IUniswapV2Router02 = require('./abis/IUniswapV2Router02.json');
const IUniswapV2Factory = require('./abis/IUniswapV2Factory.json');
const IUniswapV2Pair = require('./abis/IUniswapV2Pair.json');
const ERC1155_ABI = require('./abis/erc1155.json');
const ERC721_ENUMERABLE_ABI = require('./abis/erc721Enumerable.json');
const ERC721_METADATA_ABI = require('./abis/erc721Metadata.json');
const ALL_ABIS = ERC721_ABI.concat(ERC20_ABI, ERC721_ENUMERABLE_ABI, ERC721_METADATA_ABI, ERC1155_ABI);

/**
 * Gets the native token (ETH) balance change for an address at a specific block.
 *
 * @param {string} address - Ethereum address to check
 * @param {number} blockNumber - Block number to check at
 * @param {string} rpcServer - RPC endpoint URL
 * @returns {Promise<Object>} Balance change details
 * @returns {string} returns.address - The address checked
 * @returns {string} returns.currentBalance - Balance at blockNumber
 * @returns {string} returns.previousBalance - Balance at blockNumber-1
 * @returns {string} returns.diff - Difference between current and previous
 */
const getNativeBalanceChange = async (address, blockNumber, rpcServer) => {
    const provider = new ProviderConnector(rpcServer);
    
    try {
        const [currentBalance, previousBalance] = await Promise.all([
            blockNumber > 0 ? provider.getBalance(address, blockNumber) : Promise.resolve(ethers.BigNumber.from('0')),
            blockNumber > 1 ? provider.getBalance(address, blockNumber - 1) : Promise.resolve(ethers.BigNumber.from('0'))
        ]);

        return {
            address: address,
            currentBalance: currentBalance.toString(),
            previousBalance: previousBalance.toString(),
            diff: currentBalance.sub(previousBalance).toString()
        };
    } catch (error) {
        logger.error('Error getting native balance change', {
            location: 'lib.rpc.getNativeBalanceChange',
            error: error.message,
            address,
            blockNumber
        });
        throw error;
    }
}

/**
 * Gets the ERC20 token balance change for an address at a specific block.
 * @param {string} address - Ethereum address to check
 * @param {string} token - ERC20 token contract address
 * @param {number} blockNumber - Block number to check at
 * @param {string} rpcServer - RPC endpoint URL
 * @returns {Promise<Object>} Balance change details with currentBalance, previousBalance, diff
 */
const getBalanceChange = async (address, token, blockNumber, rpcServer) => {
    const abi = ['function balanceOf(address owner) view returns (uint256)'];
    const contract = new ContractConnector(rpcServer, token, abi);

    const parseBalanceResult = (res) => {
        if (ethers.BigNumber.isBigNumber(res[0]))
            return res[0];
        if (res.startsWith && res.startsWith('call revert exception'))
            return ethers.BigNumber.from('0');
        throw new Error(res);
    };

    try {
        const currentOptions = { from: null, blockTag: blockNumber };
        const previousOptions = { from: null, blockTag: Math.max(1, parseInt(blockNumber) - 1) };

        const [currentRes, previousRes] = await Promise.all([
            contract.callReadMethod('balanceOf(address)', { 0: address }, currentOptions),
            blockNumber > 1
                ? contract.callReadMethod('balanceOf(address)', { 0: address }, previousOptions)
                : Promise.resolve([ethers.BigNumber.from('0')])
        ]);

        const currentBalance = parseBalanceResult(currentRes);
        const previousBalance = parseBalanceResult(previousRes);

        return {
            address: address,
            currentBalance: currentBalance.toString(),
            previousBalance: previousBalance.toString(),
            diff: currentBalance.sub(previousBalance).toString()
        };
    } catch(error) {
        logger.error('Error getting balance change', {
            location: 'lib.rpc.getBalanceChange',
            error: error.message,
            address,
            token,
            blockNumber
        });
        throw error;
    }
}

/** @type {Object<string, ethers.providers.Provider>} Cache of provider instances by URL */
let providers = {};

/** Delay between two pings of a websocket. It is dropped if nothing at all was received in between */
const WS_HEARTBEAT_INTERVAL = 30000;

/** Time a new websocket has to connect and answer the network detection, as long as the longest call timeout */
const WS_READY_TIMEOUT = 30000;

/**
 * Removes a provider from the cache, under every key it is stored at. A newer provider for the same URL stays.
 *
 * @param {ethers.providers.Provider} provider - Provider to forget
 */
const dropProvider = (provider) => {
    for (const key of Object.keys(providers))
        if (providers[key] === provider)
            delete providers[key];
};

/**
 * Creates a websocket provider that leaves the cache as soon as its connection can't be used anymore, so that
 * the next getProvider() call opens a new one (ethers v5 does not reconnect). Nothing reconnects in the background.
 * A connection is unusable when it errors or closes, when it has not answered the network detection in time
 * (ethers never retries it), or when nothing was received from it between two pings (half-open connection).
 * Pings are answered by the server's protocol layer, so slow calls don't make a healthy connection look dead.
 * A server that ignores pings is only kept while it sends messages.
 *
 * @param {string} url - ws or wss RPC endpoint URL
 * @returns {ethers.providers.WebSocketProvider} Provider instance
 */
const createWebSocketProvider = (url) => {
    // ethers starts a 1s "poll" interval that it never clears, not even in destroy(): keep its handle
    const originalSetInterval = global.setInterval;
    let pollInterval, provider;
    global.setInterval = (...args) => (pollInterval = originalSetInterval(...args));
    try {
        provider = new ethers.providers.WebSocketProvider(new WebSocket(url, webSocketOptions()));
    } finally {
        global.setInterval = originalSetInterval;
    }

    // ethers hands a node error over as it came: cut what it quotes of the reply
    const send = provider.send.bind(provider);
    provider.send = (method, params) => send(method, params).catch(error => {
        throw shortenError(error);
    });

    // ethers reports any failed contract call as a revert: give back the drop that failed it
    const perform = provider.perform.bind(provider);
    provider.perform = (method, params) => perform(method, params).catch(error => {
        throw error.error && error.error.code === 'TRANSIENT_RPC_ERROR' ? error.error : error;
    });

    const socket = provider.websocket;
    let heartbeat, socketError;
    let heard = true;

    const readyTimeout = setTimeout(() => socket.terminate(), WS_READY_TIMEOUT);
    readyTimeout.unref();
    // A failed detection is cached by ethers for the life of the provider. Callers still get the rejection
    provider.detectNetwork().then(() => clearTimeout(readyTimeout), () => socket.terminate());

    socket.on('open', () => {
        heartbeat = setInterval(() => {
            if (!heard)
                return socket.terminate();
            heard = false;
            socket.ping();
        }, WS_HEARTBEAT_INTERVAL);
        heartbeat.unref();
    });
    socket.on('pong', () => heard = true);
    socket.on('message', () => heard = true);

    // Without a listener, a socket error crashes the process. 'close' always follows
    socket.on('error', (error) => {
        socketError = error;
        dropProvider(provider);
    });

    socket.on('close', (code) => {
        dropProvider(provider);
        clearTimeout(readyTimeout);
        clearInterval(heartbeat);
        clearInterval(pollInterval);

        const error = new Error('WebSocket connection closed');
        // Same treatment as a timeout: retried, and not counted towards disabling the explorer's sync
        error.code = 'TRANSIENT_RPC_ERROR';
        error.sentryIgnore = true;
        error.originalError = socketError;
        logger.warn('WebSocket RPC connection dropped', { location: 'lib.rpc.createWebSocketProvider', code, error: socketError && socketError.message });

        // ethers would leave these unanswered forever: fail the pending calls, and the ones made by whoever still holds the provider
        provider.send = () => Promise.reject(error);
        for (const [id, request] of Object.entries(provider._requests)) {
            delete provider._requests[id];
            request.callback(error);
        }
        // Lets the lookups that ethers retries on each "poll" reach send() one last time and fail
        provider.emit('poll');
    });

    return provider;
};

/**
 * Gets or creates a cached ethers provider for an RPC URL.
 * Supports HTTP, HTTPS, WS, and WSS protocols with optional basic auth.
 *
 * @param {string} url - RPC endpoint URL
 * @param {number} [timeout] - Optional timeout override in milliseconds
 * @returns {ethers.providers.JsonRpcProvider|ethers.providers.WebSocketProvider} Provider instance
 */
const getProvider = function(url, timeout) {
    // User-supplied URL: refuse private/internal targets before anything connects (also arms the DNS check)
    guardRpcUrl(url);

    // A websocket that is closing may not have emitted 'close' yet: don't hand it out
    if (providers[url] && providers[url].websocket && providers[url].websocket.readyState >= WebSocket.CLOSING)
        dropProvider(providers[url]);

    // Use different cache keys for different timeouts to avoid mixing providers
    const cacheKey = timeout ? `${url}#timeout=${timeout}` : url;
    if (providers[cacheKey])
        return providers[cacheKey];

    const rpcServer = new URL(url);

    let provider;
    if (rpcServer.protocol == 'http:' || rpcServer.protocol == 'https:') {
        provider = ethers.providers.JsonRpcProvider;
    }
    else if (rpcServer.protocol == 'ws:' || rpcServer.protocol == 'wss:') {
        provider = ethers.providers.WebSocketProvider;
    }

    // WebSocketProvider expects a URL string, JsonRpcProvider expects ConnectionInfo
    if (provider === ethers.providers.WebSocketProvider) {
        // For WebSocket, timeout has no effect on WebSocket connections; cache under the base URL to avoid duplicate connections
        const wsKey = url;
        if (!providers[wsKey]) {
            providers[wsKey] = createWebSocketProvider(url);
        }
        providers[cacheKey] = providers[wsKey]; // alias so future lookups also hit the cache
    } else {
        let connectionInfo = {
            url: rpcServer.username.length || rpcServer.password.length ?
                rpcServer.origin : url,
            timeout: timeout || 8000, // Use provided timeout or default to 8 seconds
            throttleLimit: 1 // Fail fast on rate limiting instead of retrying silently
        };

        // Add authentication if present
        if (rpcServer.username.length || rpcServer.password.length) {
            connectionInfo.user = rpcServer.username;
            connectionInfo.password = rpcServer.password;
        }

        providers[cacheKey] = new provider(connectionInfo);
    }
    return providers[cacheKey];
};

/**
 * Reads the network ID of a websocket RPC over a connection of its own, closed when the call ends.
 * Meant for one-off checks: it never reads or fills the provider cache.
 *
 * @param {string} url - ws or wss RPC endpoint URL
 * @returns {Promise<number>} Network ID
 * @throws {Error} If the URL is not allowed, or the RPC cannot be queried in time
 */
const fetchWebSocketNetworkId = async (url) => {
    guardRpcUrl(url);

    const socket = new WebSocket(url, webSocketOptions());
    const send = (method) => socket.send(JSON.stringify({ jsonrpc: '2.0', id: method, method, params: [] }));

    try {
        return await withTimeout(new Promise((resolve, reject) => {
            socket.on('error', reject);
            socket.on('close', () => reject(new Error('Connection closed')));
            socket.on('open', () => send('eth_chainId'));
            socket.on('message', (data) => {
                try {
                    const { id, result, error } = JSON.parse(data);
                    if (id !== 'eth_chainId' && id !== 'net_version')
                        return; // Not an answer to our requests, e.g. a notification sent on connect
                    if (result !== undefined)
                        resolve(ethers.BigNumber.from(result).toNumber());
                    else if (id === 'eth_chainId')
                        send('net_version'); // Same fallback as ethers' network detection
                    else
                        reject(new Error((error && error.message) || 'Invalid RPC response'));
                } catch (parsingError) {
                    reject(parsingError);
                }
            });
        }));
    } finally {
        socket.terminate();
    }
};

/**
 * Connector for Uniswap V2 Factory contracts.
 * Provides methods to query pair information.
 *
 * @class DexFactoryConnector
 */
class DexFactoryConnector {
    constructor(server, address) {
        if (!server || !address)
            throw new Error('Missing parameters');

        this.provider = getProvider(server);
        this.contract = new ethers.Contract(address, IUniswapV2Factory, this.provider);
    }

    allPairs(index) {
        return withTimeout(this.contract.allPairs(index));
    }

    allPairsLength() {
        return withTimeout(this.contract.allPairsLength());
    }

    token0Of(pairAddress) {
        const contract = new ethers.Contract(pairAddress, IUniswapV2Pair, this.provider);
        return withTimeout(contract.token0());
    }

    token1Of(pairAddress) {
        const contract = new ethers.Contract(pairAddress, IUniswapV2Pair, this.provider);
        return withTimeout(contract.token1());
    }
}

/**
 * Connector for Uniswap V2 Router contracts.
 *
 * @class DexConnector
 */
class DexConnector {
    constructor(server, address) {
        if (!server || !address)
            throw new Error('Missing parameters');

        this.contract = new ethers.Contract(address, IUniswapV2Router02, getProvider(server));
    }

    getFactory() {
        return withTimeout(this.contract.factory());
    }
}

/**
 * Wallet connector for sending transactions.
 * Used primarily for faucet functionality.
 *
 * @class WalletConnector
 */
class WalletConnector {
    constructor(server, privateKey) {
        if (!server || !privateKey)
            throw new Error('Missing parameters');

        this.wallet = new ethers.Wallet(privateKey, getProvider(server));
    }

    send(to, value) {
        return this.wallet.sendTransaction({ to, value: ethers.BigNumber.from(value) });
    }
}

/**
 * Provider connector for basic blockchain queries.
 * Supports rate limiting and provides methods for fetching blocks, transactions, and balances.
 *
 * @class ProviderConnector
 */
class ProviderConnector {
    /**
     * Creates a ProviderConnector instance.
     *
     * @param {string} server - RPC endpoint URL
     * @param {Object} [limiter] - Optional rate limiter instance
     */
    constructor(server, limiter) {
        if (!server) throw '[ProviderConnector] Missing server parameter';
        this.server = server; // Store original URL for batch requests
        this.provider = getProvider(server);
        this.blockProvider = getProvider(server, 30000); // Separate provider with 30s timeout for block operations
        this.limiter = limiter;
    }

    /**
     * Get fetch options for the RPC URL, including auth headers if needed
     * @returns {Object} - { url, headers }
     */
    _getFetchOptions() {
        const rpcUrl = new URL(this.server);
        const headers = { 'Content-Type': 'application/json' };

        // Handle basic auth from URL credentials
        if (rpcUrl.username || rpcUrl.password) {
            const auth = Buffer.from(`${rpcUrl.username}:${rpcUrl.password}`).toString('base64');
            headers['Authorization'] = `Basic ${auth}`;
        }

        return { url: rpcUrl.origin + rpcUrl.pathname + rpcUrl.search, headers };
    }

    getBalance(address, block = 'latest') {
        // Use blockProvider for better timeout handling on slow RPC endpoints
        // This prevents timeout-induced retries that cause consecutive HTTP calls
        return withTimeout(this.blockProvider.getBalance(address, block), 30000);
    }

    async checkRateLimit() {
        if (this.limiter) {
            const { blocked: shouldLimit } = await this.limiter.wouldLimit();
            if (shouldLimit)
                throw new Error('Rate limited');
            await this.limiter.limit();
        }
    }

    fetchLatestBlock() {
        return withTimeout(this.provider.getBlock());
    }

    async fetchRawBlockWithTransactions(blockNumber) {
        await this.checkRateLimit();

        try {
            const res = await withTimeout(this.blockProvider.send('eth_getBlockByNumber', [`0x${blockNumber.toString(16)}`, true]), 30000);
            return res ? sanitize(res) : null;
        } catch (error) {
            // Handle RPC provider limitations gracefully

            // Rate limiting. Checked first: a rate-limit JSON error would otherwise
            // be swallowed below as an unprocessable response.
            if (classifyRpcError(error) === 'rateLimited') {
                logger.warn('RPC rate limited during block fetch', {
                    blockNumber,
                    error: error.error ? error.error.message : error.message
                });
                throw new Error('Rate limited');
            }

            // Block size/complexity limits
            if (error.error && error.error.code === -32603) {
                const message = error.error.message || '';
                if (message.includes('too many transactions') ||
                    message.includes('block too large') ||
                    message.includes('block size limit')) {
                    logger.warn('RPC provider block size limit exceeded', {
                        blockNumber,
                        error: error.error.message
                    });
                    return null; // Return null so blockSync can handle gracefully
                }
            }

            // Handle ethers.js response processing errors for large blocks
            if (error.message && error.message.includes('processing response error')) {
                logger.warn('Ethers.js failed to process large block response', {
                    blockNumber,
                    error: error.message
                });
                return null; // Return null so blockSync can handle gracefully
            }

            // Re-throw other errors
            throw error;
        }
    }

    async fetchBlockWithTransactions(blockNumber) {
        try {
            return await withTimeout(this.provider.getBlockWithTransactions(blockNumber));
        } catch(error) {
            return await this.fetchRawBlockWithTransaction(blockNumber);
        }
    }

    async fetchTransactionReceipt(transactionHash) {
        await this.checkRateLimit();

        try {
            const rawTransaction = await withTimeout(this.provider.send('eth_getTransactionReceipt', [transactionHash]));
            return sanitize(rawTransaction);
        } catch (error) {
            // Reclassify ethers transient network failures so receiptSync requeues
            // instead of bubbling to Sentry. Issue #1250 saw 18k+ events in 24h
            // because every retry rethrew an unwrapped "failed response" error.
            //
            // We gate on the message ("failed response" / "missing response") rather
            // than the bare ethers code: SERVER_ERROR fires for any non-2xx HTTP
            // response, including persistent failures like HTTP 401 (bad API key)
            // or HTTP 404 (wrong endpoint URL). Those should keep flowing through
            // reportRpcFailure and accrue toward the explorer auto-disable threshold
            // — wrapping them as TRANSIENT_RPC_ERROR (which syncHelpers explicitly
            // skips) would let a permanently broken RPC retry forever in silence.
            if (classifyRpcError(error) === 'rateLimited')
                throw new Error('Rate limited');

            const message = error && error.message ? error.message : '';
            const isFailedResponse = message.includes('failed response');
            const isMissingResponse = message.includes('missing response');
            const isNetworkError = error && error.code === 'NETWORK_ERROR';
            if (isFailedResponse || isMissingResponse || isNetworkError) {
                const retryError = new Error(`Transient RPC error fetching receipt: ${error.code || message.slice(0, 80)}`);
                retryError.code = 'TRANSIENT_RPC_ERROR';
                retryError.originalError = error;
                retryError.sentryIgnore = true;
                throw retryError;
            }
            throw error;
        }
    }

    /**
     * Fetch multiple transaction receipts in a single JSON-RPC batch request.
     * Falls back to sequential fetching if batch request fails.
     * @param {string[]} transactionHashes - Array of transaction hashes
     * @returns {Promise<Object[]>} - Array of receipts (null for any that failed)
     */
    async fetchTransactionReceiptsBatch(transactionHashes) {
        if (!transactionHashes || transactionHashes.length === 0) return [];

        // Rate limit check counts as 1 HTTP request (batch is a single HTTP call to the provider)
        await this.checkRateLimit();

        const batchRequest = transactionHashes.map((hash, i) => ({
            jsonrpc: '2.0',
            id: i,
            method: 'eth_getTransactionReceipt',
            params: [hash]
        }));

        try {
            // Check if fetch is available (Node 18+)
            if (typeof fetch === 'undefined') {
                throw new Error('fetch not available');
            }

            // Use helper to get URL and auth headers
            const { url, headers } = this._getFetchOptions();
            const httpResponse = await withTimeout(
                limitedFetch(url, {
                    method: 'POST',
                    // A redirect would resolve a hostname the DNS guard has never seen
                    redirect: 'error',
                    headers,
                    body: JSON.stringify(batchRequest)
                })
            );

            if (!httpResponse.ok) {
                throw new Error(`Batch RPC request failed with status ${httpResponse.status}`);
            }

            const response = await httpResponse.json();

            // Validate the response is an array (batch JSON-RPC should return an array)
            if (!Array.isArray(response)) {
                throw new Error('Batch RPC response is not an array');
            }

            // Map results by id for safe ordering regardless of response order
            const resultsById = new Map(response.map(r => [r.id, r]));
            return transactionHashes.map((hash, i) => {
                const r = resultsById.get(i);
                if (!r) return null;
                if (r.error) {
                    const { code, message } = r.error;
                    logger.warn('RPC error in batch receipt result', { id: i, hash, error: { code, message: String(message).slice(0, 500) } });
                    return null;
                }
                return r.result ? sanitize(r.result) : null;
            });
        } catch (error) {
            // Fallback: fetch sequentially if batch fails
            logger.info('Batch receipt fetch failed, falling back to sequential', { error: error.message });
            const receipts = [];
            for (const hash of transactionHashes) {
                try {
                    const receipt = await this.fetchTransactionReceipt(hash);
                    receipts.push(receipt);
                } catch (e) {
                    receipts.push(null);
                }
            }
            return receipts;
        }
    }

    async fetchNetworkId() {
        const { chainId } = await withTimeout(this.provider.getNetwork());
        return chainId;
    }
}

/**
 * Transaction tracer for debugging and call tracing.
 * Supports both Geth-style (callTracer) and other node tracing formats.
 *
 * @class Tracer
 */
class Tracer {

    #ERRORS_TO_IGNORE = [-32601, -32000, -32005];

    constructor(server, db, type = 'other') {
        if (!server) throw '[Tracer] Missing parameter';
        this.server = server;
        this.provider = getProvider(server);
        this.traceProvider = getProvider(server, 30000); // Separate provider with 30s timeout for trace operations
        this.db = db;
        this.type = type;
        this.parsedTrace = [];
        this.error = null;
    }

    #handleError(error) {
        // Handle HTTP 429 (Too Many Requests) as a retryable rate limiting error
        // Also handle all "failed response" errors from Hyperliquid as transient network errors
        if (error.status === 429 ||
            (error.message && (error.message.includes('429') || error.message.toLowerCase().includes('rate limit')) &&
            error.url && error.url.includes('hyperliquid-testnet')) ||
            (error.message && error.message.includes('failed response') &&
            error.message.includes('hyperliquid-testnet.xyz'))) {

            // Distinguish between actual rate limiting and other transient errors
            const isRateLimit = error.status === 429 ||
                (error.message && (error.message.includes('429') || error.message.toLowerCase().includes('rate limit')));

            // Throw for BullMQ to detect and retry the job, but mark to ignore in Sentry
            const retryError = new Error(isRateLimit ? 'Rate limited by RPC provider' : 'Transient RPC error (failed response)');
            retryError.code = isRateLimit ? 'RATE_LIMITED' : 'TRANSIENT_RPC_ERROR';
            retryError.originalError = error;
            retryError.sentryIgnore = true; // Filtered out in Sentry beforeSend
            throw retryError;
        }

        // Handle transient network errors (connection resets, timeouts, DNS failures).
        // These are infrastructure-level failures, not RPC logic errors — always retry.
        const networkErrorCodes = ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED', 'EPIPE', 'EAI_AGAIN'];
        if ((error.code && networkErrorCodes.includes(error.code)) ||
            (error.message && (error.message.includes('ECONNRESET') || error.message.includes('missing response')))) {
            const retryError = new Error(`Transient network error: ${error.code || error.message}`);
            retryError.code = 'TRANSIENT_RPC_ERROR';
            retryError.originalError = error;
            retryError.sentryIgnore = true;
            throw retryError;
        }

        if (error.status >= 400)
            return this.error = {
                message: `Http status code ${error.status}`,
                error:  error
            };

        if (error.error && this.#ERRORS_TO_IGNORE.includes(error.error.code))
            return this.error = {
                code: `Error code "${error.error.code}".`,
                message: error.error.message,
                error: error
            };

        // Handle -32603 (Internal error) selectively - only ignore block size/complexity limits
        // and Substrate-EVM DispatchError (chain-side runtime error for a specific tx, not our bug)
        if (error.error && error.error.code === -32603) {
            const message = error.error.message || '';
            if (message.includes('too many transactions') ||
                message.includes('block too large') ||
                message.includes('block size limit') ||
                message.includes('DispatchError')) {
                return this.error = {
                    code: `Error code "${error.error.code}".`,
                    message: error.error.message,
                    error: error
                };
            }
        }

        // Handle debug_traceTransaction unavailability
        const errorMessage = error.message || '';
        const innerMessage = (error.error && error.error.message) || '';
        if (errorMessage.includes('debug_traceTransaction does not exist') ||
            errorMessage.includes('debug_traceTransaction is not enabled') ||
            errorMessage.includes('debug_traceTransaction not supported') ||
            innerMessage.includes('debug_traceTransaction does not exist') ||
            innerMessage.includes('debug_traceTransaction is not enabled') ||
            innerMessage.includes('debug_traceTransaction not supported') ||
            (errorMessage.includes('failed response') && errorMessage.includes('debug_traceTransaction'))) {
            // Cache the unsupported verdict at the host level so other workspaces
            // sharing this RPC stop hammering it for 24h. Self-heals via TTL.
            rpcCapabilityCache.markTraceUnsupported(this.server).catch(() => {});
            return this.error = {
                message: 'RPC endpoint does not support debug_traceTransaction or is unreachable',
                error: error
            };
        }

        // Withtimeout/AbortError surfaces as a timeout — count it toward the
        // host's slowness budget. After N consecutive timeouts the host gets
        // marked slow for 1h and we short-circuit subsequent calls.
        if (errorMessage.includes('timeout') || errorMessage.includes('Timed out') || error.code === 'TIMEOUT') {
            rpcCapabilityCache.recordTraceTimeout(this.server).catch(() => {});
        }

        throw error;
    }

    process(transaction) {
        if (this.type == 'geth')
            return this.processGeth(transaction);

        return this.processOther(transaction);
    }

    /**
     * Flattens a callTracer frame and its sub-calls into this.parsedTrace.
     * The trace is persisted with every positive step value recorded as a native-token transfer, so a frame that moved
     * nothing must carry no value: a failed frame (with `error`) and every call under it (the EVM reverts their
     * effects), and every call when the transaction itself failed. DELEGATECALL and STATICCALL move nothing either:
     * a delegate call reports the value it inherits from its caller. Those steps stay in the trace, without a value.
     *
     * @param {Object} step - callTracer frame
     * @param {number} [depth=1] - Depth of the frame (the root call, i.e. the transaction itself, is not recorded)
     * @param {boolean} [reverted=false] - True if an ancestor frame (or the transaction) failed
     * @returns {Promise<void>}
     */
    async recursiveTraceParser(step, depth = 1, reverted = false) {
        let bytecode = bytecodeCache.get(step.to);
        if (!bytecode) {
            bytecode = await withTimeout(this.provider.getCode(step.to));
            bytecodeCache.set(step.to, bytecode);
        }
        const failed = reverted || !!step.error;
        const movesValue = !VALUELESS_OPS.includes(String(step.type).toUpperCase());
        // The value is turned into a decimal string here: sanitize() would parse a hex `value` into a JS number,
        // which silently rounds anything above 2^53 wei (~0.009 ETH). A decimal string passes through it untouched.
        this.parsedTrace.push(sanitize({
            value: failed || !movesValue ? null : toWeiString(step.value),
            op: step.type,
            address: step.to,
            input: step.input,
            returnData: step.output,
            depth: depth,
            contractHashedBytecode: bytecode != '0x' ? ethers.utils.keccak256(bytecode) : null
        }))
        if (step.calls) {
            for (const call of step.calls) {
                await this.recursiveTraceParser(call, depth + 1, failed);
            }
        }
    }

    async processGeth(transaction) {
        try {
            this.transaction = transaction;
            if (await rpcCapabilityCache.isTraceDisabled(this.server)) {
                this.error = { message: 'RPC endpoint does not support debug_traceTransaction or is unreachable' };
                return;
            }
            const rawTrace = await withTimeout(this.traceProvider.send('debug_traceTransaction', [transaction.hash, { "tracer": "callTracer", "tracerConfig": { "withLog": true }}]), 30000);
            await rpcCapabilityCache.recordTraceSuccess(this.server);
            if (!rawTrace.calls)
                return;
            for (let call of rawTrace.calls)
                await this.recursiveTraceParser(call, 1, !!rawTrace.error);
        } catch(error) {
            this.#handleError(error);
        }
    }

    async processOther(transaction) {
        try {
            this.transaction = transaction;
            if (await rpcCapabilityCache.isTraceDisabled(this.server)) {
                this.error = { message: 'RPC endpoint does not support debug_traceTransaction or is unreachable' };
                return;
            }
            const rawTrace = await withTimeout(this.traceProvider.send('debug_traceTransaction', [transaction.hash, {}]), 30000);
            await rpcCapabilityCache.recordTraceSuccess(this.server);
            if (!rawTrace)
                return null;
            this.parsedTrace = await parseTrace(transaction.from, rawTrace, this.provider);
        } catch(error) {
            this.#handleError(error);
        }
    }

    async saveTrace(userId, workspace) {
        try {
            if (Array.isArray(this.parsedTrace))
                await processTrace(userId, workspace, this.transaction.hash, this.parsedTrace, this.db);
            else
                return this.error = {
                    message: 'Invalid trace',
                    trace: this.parsedTrace
                };
        } catch(error) {
            throw error;
        }
    }
}

/**
 * General-purpose smart contract connector.
 * Provides methods for detecting token standards, reading contract state,
 * and interacting with ERC20/ERC721/ERC1155 contracts.
 *
 * @class ContractConnector
 */
class ContractConnector {

    /** ERC165 interface IDs for token standard detection */
     INTERFACE_IDS = {
         '721': '0x80ac58cd',
         '721Metadata': '0x5b5e139f',
         '721Enumerable': '0x780e9d63',
         '1155': '0xd9b67a26'
    };

    _decimals = undefined;
    _name = undefined;
    _symbol = undefined;
    _totalSupply = undefined;
    _isErc20 = undefined;
    _isErc721 = undefined;
    _isErc1155 = undefined;

    constructor(server, address, abi) {
        if (!server || !address) throw '[ContractConnector] Missing parameter';

        this.abi = abi || ALL_ABIS;
        this.address = address;
        this.provider = getProvider(server);
        this.contract = new ethers.Contract(address, this.abi, this.provider);
    }

    // This should be improved by testing functions like transfer/allowance/approve/transferFrom
    async isErc20() {
        const isErc721 = await this.isErc721();
        if (isErc721) return false;

        if (this._isErc20 !== undefined) return this._isErc20;

        const decimals = await this.decimals();
        const symbol = await this.symbol();
        const name = await this.name();
        const totalSupply = await this.totalSupply();

        this._isErc20 = decimals && symbol && name && totalSupply;

        return this._isErc20;
    }

    async isErc721() {
        if (this._isErc721 !== undefined) return this._isErc721;
        this._isErc721 = await this.has721Interface();
        return this._isErc721;
    }

    async isErc1155() {
        if (this._isErc1155 !== undefined) return this._isErc1155;
        this._isErc1155 = await this.has1155Interface();
        return this._isErc1155;
    }

    async isProxy() {
        try {
            const isErc20 = await this.isErc20();
            if (isErc20 && !abiChecker.isErc20(this.abi))
                return true;
            const isErc721 = await this.isErc721();
            if (isErc721 && !abiChecker.isErc721(this.abi))
                return true;
            const isErc1155 = await this.isErc1155();
            if (isErc1155 && !abiChecker.isErc1155(this.abi))
                return true;
        } catch(error) {
            return false;
        }
    }

    async callReadMethod(method, params, options) {
        try {
            return await withTimeout(this.contract.functions[method](...Object.values(params), options));
        } catch(error) {
            // Not an answer of the contract: the caller has to be able to retry
            if (error.code === 'TRANSIENT_RPC_ERROR')
                throw error;
            if (isTemporaryRpcError(error))
                throw Object.assign(new Error(`Temporary RPC error: ${(error.error || error).reason || error.message}`), { code: 'TRANSIENT_RPC_ERROR' });
            return (error.body ? JSON.parse(error.body).error.message : error.reason) || error.message || "Can't connect to the server";
        }
    }

    async getBytecode() {
        try {
            return await withTimeout(this.provider.getCode(this.contract.address));
        } catch(error) {
            return null;
        }
    }

    async has1155Interface() {
        try {
            return await withTimeout(this.contract.supportsInterface(this.INTERFACE_IDS['1155']));
        } catch(_error) {
            return false;
        }
    }

    async has721Interface() {
        try {
            return await withTimeout(this.contract.supportsInterface(this.INTERFACE_IDS['721']));
        } catch(_error) {
            return false;
        }
    }

    async decimals() {
        try {
            if (this._decimals) return this._decimals;
            this._decimals = await withTimeout(this.contract.decimals());
            return this._decimals;
        } catch(error) {
            return null;
        }
    }

    async symbol() {
        try {
            if (this._symbol) return this._symbol;
            this._symbol = await withTimeout(this.contract.symbol());
            return this._symbol;
        } catch(_error) {
            return null;
        }
    }

    async name() {
        try {
            if (this._name) return this._name;
            this._name = await withTimeout(this.contract.name());
            return this._name;
        } catch(_error) {
            return null;
        }
    }

    async totalSupply() {
        try {
            this._totalSupply = await withTimeout(this.contract.totalSupply());
            return this._totalSupply.toString();
        } catch(error) {
            return null;
        }
    }
}

/**
 * Specialized connector for ERC721 NFT contracts.
 * Extends ContractConnector with NFT-specific methods like tokenURI and enumeration.
 *
 * @class ERC721Connector
 * @extends ContractConnector
 */
class ERC721Connector extends ContractConnector {

    /**
     * Creates an ERC721Connector instance.
     *
     * @param {string} server - RPC endpoint URL
     * @param {string} address - NFT contract address
     * @param {Array<Object>} [abi] - Optional custom ABI
     */
    constructor(server, address, abi) {
        if (!server || !address) throw '[ERC721Connector] Missing parameter';

        super(server, address, abi || ERC721_ABI.concat(ERC721_METADATA_ABI, ERC721_ENUMERABLE_ABI));
    }

    async tokenByIndex(index) {
        try {
            const res = await withTimeout(this.contract.tokenByIndex(index));
            return res.toString();
        } catch(error) {
            return null;
        }
    }

    ownerOf(tokenId) {
        try {
            return withTimeout(this.contract.ownerOf(tokenId.toString()));
        } catch (error) {
            return null;
        }
    }

    tokenURI(tokenId) {
        try {
            return withTimeout(this.contract.tokenURI(tokenId.toString()));
        } catch(error) {
            return null;
        }
    }

    hasMetadata() {
        try {
            return withTimeout(this.contract.supportsInterface(this.INTERFACE_IDS['721Metadata']));
         } catch(error) {
            return false;
         }
    }

    isEnumerable() {
        try {
            return withTimeout(this.contract.supportsInterface(this.INTERFACE_IDS['721Enumerable']));
        } catch(error) {
            return false;
        }
    }

    async fetchAndStoreAllTokens(workspaceId) {
        const isEnumerable = await this.isEnumerable()
        if (!isEnumerable)
            throw new Error('This method is only available on ERC721 implemeting the Enumerable interface');

        const totalSupply = await this.totalSupply();
        if (!totalSupply)
            throw new Error(`totalSupply() doesn't seem to be implemented. Can't enumerate tokens`);

        const jobs = [];
        for (let i = 0; i < totalSupply; i++) {
            const tokenId = await this.tokenByIndex(i);
            jobs.push({
                name: `reloadErc721Token-${workspaceId}-${this.address}-${tokenId}`,
                data: {
                    workspaceId: workspaceId,
                    address: this.address,
                    tokenId: tokenId
                }
            });
        }
        await bulkEnqueue('reloadErc721Token', jobs);
    }
}

module.exports = {
    ContractConnector: ContractConnector,
    Tracer: Tracer,
    ProviderConnector: ProviderConnector,
    getProvider: getProvider,
    fetchWebSocketNetworkId: fetchWebSocketNetworkId,
    ERC721Connector: ERC721Connector,
    WalletConnector: WalletConnector,
    DexConnector: DexConnector,
    DexFactoryConnector: DexFactoryConnector,
    getBalanceChange: getBalanceChange,
    getNativeBalanceChange: getNativeBalanceChange
};
