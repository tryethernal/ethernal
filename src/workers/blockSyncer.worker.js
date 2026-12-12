/* eslint-disable */
// For some reason the linter always thinks there are no new lines at the end of this file
self.window = self;
import Api from '@/workers/api';
import { parseCallTrace } from '@/lib/callTrace';
import { shouldPushTraces } from '@/lib/tracing';

import { ethers } from 'ethers';

let providers = {};
const getProvider = function(url) {
    if (providers[url])
        return providers[url];

    const rpcServer = new URL(url);

    let ProviderClass;
    if (rpcServer.protocol === 'http:' || rpcServer.protocol === 'https:') {
        ProviderClass = ethers.providers.JsonRpcProvider;
    } else if (rpcServer.protocol === 'ws:' || rpcServer.protocol === 'wss:') {
        ProviderClass = ethers.providers.WebSocketProvider;
    } else {
        throw new Error('Unsupported protocol: ' + rpcServer.protocol);
    }

    // If username/password are present, inject them into the URL
    let finalUrl = url;
    if (rpcServer.username || rpcServer.password) {
        // Rebuild the URL with auth
        rpcServer.username = rpcServer.username || '';
        rpcServer.password = rpcServer.password || '';
        rpcServer.href = `${rpcServer.protocol}//${rpcServer.username}:${rpcServer.password}@${rpcServer.host}${rpcServer.pathname}${rpcServer.search}`;
        finalUrl = rpcServer.href;
    }

    const providerInstance = new ProviderClass(finalUrl);
    providers[url] = providerInstance;
    return providerInstance;
};
// --- End inlined getProvider function ---

const onError = console.log;

addEventListener('message', event => {
    const { rpcServer, apiToken, workspace, tracing } = event.data;

    if (!rpcServer || !apiToken || !workspace)
        console.log(`[workers.blockSyncer] Missing parameters`);

    const provider = getProvider(rpcServer);
    if (!provider)
        return console.log(`[workers.blockSyncer] Couldn't setup rpc provider`);

    const api = new Api(apiToken, workspace);
    // A node without callTracer fails the same way for every transaction: tell the app once per distinct message
    const reportedTraceErrors = new Set();

    provider.on('block', async (blockNumber, error) => {
       if (error && error.reason) {
            return console.log(`Error while receiving data: ${error.reason}`);
        }

        try {
            const block = await provider.getBlockWithTransactions(blockNumber)
            if (block) {

                await api.syncBlock(block);

                for (var i = 0; i < block.transactions.length; i++) {
                    const transaction = block.transactions[i];
                    let receipt;

                    try {
                        receipt = await provider.getTransactionReceipt(transaction.hash);
                    } catch(error) {
                        receipt = await provider.send('eth_getTransactionReceipt', [transaction.hash]);
                    }

                    try {
                        await api.syncTransaction(block, transaction, receipt);
                        console.log(`Synced transaction ${transaction.hash}`);
                    } catch(_error) {
                        console.log(`Error while syncing transaction ${transaction.hash}.`);
                    }

                    // Browser sync is only for private workspaces, where the server never fetches traces: the client pushes them
                    if (shouldPushTraces(tracing) && receipt) {
                        try {
                            // callTracer works on Anvil/Hardhat/Geth without enabling step tracing
                            const rawTrace = await provider.send('debug_traceTransaction', [transaction.hash, { tracer: 'callTracer' }]);
                            await api.syncTrace(transaction.hash, await parseCallTrace(rawTrace, provider));
                        } catch(_error) {
                            console.log(`Error while tracing transaction ${transaction.hash}.`, _error);
                            // The app's message handler forwards it to its error reporting
                            if (!reportedTraceErrors.has(_error.message)) {
                                reportedTraceErrors.add(_error.message);
                                postMessage({ type: 'traceError', transactionHash: transaction.hash, message: _error.message });
                            }
                        }
                    }

                    if (!receipt) {
                        console.log(`Couldn't get receipt information for transaction #${transaction.hash}.`);
                    }
                }

                console.log(`Synced block #${block.number}`);
            }
        } catch(error) {
            console.log(error);
            if (error.response && error.response.data && error.response.data == 'Browser sync is not enabled.'); {
                postMessage('Au revoir!');
                close();
            }
        }
    });

    provider.on('error', onError);        
});
