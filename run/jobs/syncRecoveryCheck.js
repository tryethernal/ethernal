/**
 * @fileoverview Sync recovery check job.
 * Periodically checks auto-disabled explorers to see if their RPC has recovered.
 * Re-enables sync when RPC becomes reachable, using exponential backoff for retries.
 *
 * Backoff schedule: 5m -> 15m -> 1h -> 6h -> 24h (capped)
 * After 10 attempts the explorer is flagged for manual intervention but keeps
 * retrying once a day so it can self-recover if the RPC comes back.
 *
 * @module jobs/syncRecoveryCheck
 */

const { Explorer, Workspace } = require('../models');
const { ProviderConnector } = require('../lib/rpc');
const { withTimeout } = require('../lib/utils');
const { Op } = require('sequelize');
const logger = require('../lib/logger');

// Process explorers in batches to avoid long-running jobs
const BATCH_SIZE = 50;

module.exports = async () => {
    // Find explorers that are due for a recovery check (with batch limit).
    // Explorers past max recovery attempts are still included: nextRecoveryCheckAt
    // is always set to a future value (daily cadence), never null.
    const explorers = await Explorer.findAll({
        where: {
            syncDisabledReason: { [Op.ne]: null },
            nextRecoveryCheckAt: { [Op.lte]: new Date() }
        },
        include: [{
            model: Workspace,
            as: 'workspace',
            attributes: ['id', 'rpcServer']
        }],
        limit: BATCH_SIZE,
        order: [['nextRecoveryCheckAt', 'ASC']]  // Process oldest first
    });

    if (explorers.length === 0) {
        return 'No explorers due for recovery check';
    }

    let recovered = 0;
    let stillUnreachable = 0;
    let maxAttemptsReached = 0;

    for (const explorer of explorers) {
        try {
            // Skip if workspace is missing
            if (!explorer.workspace || !explorer.workspace.rpcServer) {
                logger.warn({
                    message: 'Explorer recovery check skipped: no workspace or RPC server',
                    explorerId: explorer.id,
                    explorerSlug: explorer.slug
                });
                continue;
            }

            const provider = new ProviderConnector(explorer.workspace.rpcServer);
            const block = await withTimeout(provider.fetchLatestBlock());

            if (block) {
                // RPC is reachable - re-enable sync
                await explorer.enableSyncAfterRecovery();
                recovered++;

                logger.info({
                    message: 'Explorer re-enabled after RPC recovery',
                    explorerId: explorer.id,
                    explorerSlug: explorer.slug,
                    disabledReason: explorer.syncDisabledReason,
                    recoveryAttempts: explorer.recoveryAttempts
                });
            } else {
                // Block fetch returned null - still unreachable
                const result = await explorer.scheduleNextRecoveryCheck();
                // Every still-unreachable explorer is counted here; maxAttemptsReached
                // is an additional flag for the subset that is past max attempts.
                stillUnreachable++;
                if (result.maxReached) {
                    maxAttemptsReached++;
                    logger.warn({
                        message: 'Explorer past max recovery attempts - flagged for manual intervention, still retrying daily',
                        explorerId: explorer.id,
                        explorerSlug: explorer.slug,
                        attempts: result.attempts
                    });
                }
            }
        } catch (error) {
            // RPC check failed - schedule next check with backoff
            const result = await explorer.scheduleNextRecoveryCheck();
            // Every still-unreachable explorer is counted here; maxAttemptsReached
            // is an additional flag for the subset that is past max attempts.
            stillUnreachable++;
            if (result.maxReached) {
                maxAttemptsReached++;
                logger.warn({
                    message: 'Explorer past max recovery attempts - flagged for manual intervention, still retrying daily',
                    explorerId: explorer.id,
                    explorerSlug: explorer.slug,
                    attempts: result.attempts
                });
            }

            logger.debug({
                message: 'Explorer recovery check failed',
                explorerId: explorer.id,
                explorerSlug: explorer.slug,
                error: error.message
            });
        }
    }

    return `Checked ${explorers.length} explorers: ${recovered} recovered, ${stillUnreachable} still unreachable, ${maxAttemptsReached} max attempts reached`;
};
