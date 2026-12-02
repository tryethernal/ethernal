/**
 * @fileoverview V2 DEX processing job.
 * Enqueues pair processing jobs for Uniswap V2-style DEX factories.
 * @module jobs/processExplorerV2Dex
 */

const { ExplorerV2Dex, Explorer } = require('../models');
const { getMaxV2DexPairsForTrial } = require('../lib/env');
const { bulkEnqueue } = require('../lib/queue');
const { DexFactoryConnector } = require('../lib/rpc');

module.exports = async job => {
    const data = job.data;

    if (!data.explorerDexId)
        return 'Missing parameter.';

    const dex = await ExplorerV2Dex.findByPk(data.explorerDexId, {
        include: [
            {
                model: Explorer,
                as: 'explorer',
                include: ['workspace', 'stripeSubscription']
            }
        ]
    });

    if (!dex)
        return 'Could not find dex';

    const subscription = dex.explorer.stripeSubscription;

    const rpcServer = dex.explorer.workspace.rpcServer;
    const dexFactoryConnector = new DexFactoryConnector(rpcServer, dex.factoryAddress);
    const pairLength = await dexFactoryConnector.allPairsLength();

    let pairsToProcess = 0;
    if (subscription) {
        pairsToProcess = subscription.isTrialing || dex.explorer.isDemo
            ? Math.min(getMaxV2DexPairsForTrial(), pairLength)
            : pairLength;
    }

    const currentPairCount = await dex.countPairs();

    if (currentPairCount >= pairsToProcess)
        return `All pairs processed ${currentPairCount} / ${pairLength}`;

    const jobs = [];
    for (let i = currentPairCount; i < pairsToProcess; i++) {
        jobs.push({
            name: `processExplorerV2DexPair-${dex.id}-${i}`,
            data: {
                explorerDexId: dex.id,
                pairIndex: i
            }
        });
    }

    await bulkEnqueue('processExplorerV2DexPair', jobs);

    return true;
};
