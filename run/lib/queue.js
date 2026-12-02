/**
 * @fileoverview BullMQ job queue management utilities.
 * Provides functions to enqueue single or bulk jobs with priority and deduplication.
 * @module lib/queue
 */

const Sentry = require('@sentry/node');
const queues = require('../queues');
const { sanitize } = require('./utils');
const queueCaps = require('./queueCaps');
const logger = require('./logger');
const { isSelfHosted } = require('./flags');
const hostedOnly = require('../workers/hostedOnlyQueues');

/** @constant {number} Maximum number of jobs to add in a single bulk operation */
const MAX_BATCH_SIZE = 2000;

/**
 * Checks whether a queue is only registered on hosted (non self-hosted) instances.
 *
 * @param {string} queueName - Name of the queue
 * @returns {boolean} True if the queue is hosted-only
 */
const isHostedOnlyQueue = (queueName) => hostedOnly.high.includes(queueName) || hostedOnly.low.includes(queueName);

/**
 * Adds a single job to a named queue.
 *
 * @param {string} queueName - Name of the queue (e.g., 'blockSync', 'processContract')
 * @param {string} jobName - Unique identifier for this job
 * @param {Object} data - Job payload data
 * @param {number} [priority=1] - Job priority (lower = higher priority)
 * @param {Object} [repeat] - BullMQ repeat options for recurring jobs
 * @param {number} [delay] - Delay in milliseconds before processing
 * @param {boolean} [unique] - If true, uses jobName as jobId for deduplication
 * @returns {Promise<Job|null>} BullMQ Job instance, or null if dropped due to cap or if the queue is hosted-only and this instance is self-hosted
 * @throws {Error} If the queue is not registered (and is not a hosted-only queue on a self-hosted instance)
 * @example
 * await enqueue('blockSync', 'sync-block-123', { blockNumber: 123 }, 1);
 */
const enqueue = async (queueName, jobName, data, priority = 1, repeat, delay, unique) => {
    if (!queues[queueName]) {
        if (isSelfHosted() && isHostedOnlyQueue(queueName)) {
            logger.debug('Skipping enqueue on hosted-only queue (self-hosted)', { queueName, location: 'lib.queue.enqueue' });
            return null;
        }
        throw new Error(`Queue "${queueName}" is not registered`);
    }

    const cap = queueCaps.getCap(queueName);
    const workspaceId = data && data.workspaceId;

    if (cap !== Infinity && workspaceId !== undefined && workspaceId !== null) {
        const isLow = await queueCaps.isLowTierWorkspace(workspaceId);
        if (isLow) {
            const count = await queueCaps.countWaitingForWorkspace(queueName, workspaceId);
            if (count >= cap) {
                if (await queueCaps.shouldLogDrop(queueName, workspaceId)) {
                    logger.warn('Queue cap reached, dropping enqueue', {
                        queueName, workspaceId, cap, count,
                        location: 'lib.queue.enqueue',
                    });
                    Sentry.addBreadcrumb({
                        category: 'queue.cap',
                        level: 'warning',
                        message: `${queueName} cap reached for workspace ${workspaceId}`,
                        data: { queueName, workspaceId, cap, count },
                    });
                }
                return null;
            }
        }
    }

    const jobId = unique ? jobName : null;
    return Sentry.startSpan({
        op: 'queue.publish',
        name: queueName,
        attributes: {
            'messaging.destination.name': queueName,
            'messaging.message.id': jobName,
        }
    }, () => queues[queueName].add(jobName, data, sanitize({ priority, repeat, jobId, delay })));
};

/**
 * Adds multiple jobs to a queue in batches.
 * Jobs are automatically batched to avoid memory issues with large arrays.
 *
 * @param {string} queueName - Name of the queue
 * @param {Array<Object>} jobData - Array of job objects
 * @param {string} jobData[].name - Job name (also used as jobId)
 * @param {Object} jobData[].data - Job payload
 * @param {number} [priority=10] - Priority for all jobs
 * @param {number} [maxBatchSize=2000] - Maximum jobs per batch
 * @returns {Promise<Object>} Object with {attempted, accepted, dropped} counts.
 *   - attempted: total jobs requested by caller
 *   - accepted: jobs actually enqueued to BullMQ
 *   - dropped: jobs filtered out (dropped > 0 indicates workspace hit its queue cap, or the queue is hosted-only on a self-hosted instance)
 * @throws {Error} If the queue is not registered (and is not a hosted-only queue on a self-hosted instance)
 * @example
 * const result = await bulkEnqueue('processContract', [
 *   { name: 'contract-0x123', data: { address: '0x123' } },
 *   { name: 'contract-0x456', data: { address: '0x456' } }
 * ]);
 * console.log(result); // { attempted: 2, accepted: 2, dropped: 0 }
 */
const bulkEnqueue = async (queueName, jobData, priority = 10, maxBatchSize = MAX_BATCH_SIZE) => {
    const attempted = Array.isArray(jobData) ? jobData.length : 0;

    if (!queueName || !jobData || !jobData.length) return { attempted, accepted: 0, dropped: attempted };

    if (!queues[queueName]) {
        if (isSelfHosted() && isHostedOnlyQueue(queueName)) {
            logger.debug('Skipping bulk enqueue on hosted-only queue (self-hosted)', { queueName, location: 'lib.queue.bulkEnqueue' });
            return { attempted, accepted: 0, dropped: attempted };
        }
        throw new Error(`Queue "${queueName}" is not registered`);
    }

    let acceptedJobs = jobData;
    const cap = queueCaps.getCap(queueName);

    if (cap !== Infinity) {
        const groups = new Map();      // workspaceId → jobs[]
        const ungrouped = [];          // no workspaceId — pass through

        for (const job of jobData) {
            const wid = job && job.data && job.data.workspaceId;
            if (wid === undefined || wid === null) ungrouped.push(job);
            else {
                if (!groups.has(wid)) groups.set(wid, []);
                groups.get(wid).push(job);
            }
        }

        acceptedJobs = [...ungrouped];

        for (const [workspaceId, jobs] of groups) {
            const isLow = await queueCaps.isLowTierWorkspace(workspaceId);
            if (!isLow) { acceptedJobs.push(...jobs); continue; }

            const count = await queueCaps.countWaitingForWorkspace(queueName, workspaceId);
            const remaining = Math.max(0, cap - count);
            const accepted = jobs.slice(0, remaining);
            const dropped = jobs.length - accepted.length;
            acceptedJobs.push(...accepted);

            if (dropped > 0 && await queueCaps.shouldLogDrop(queueName, workspaceId)) {
                logger.warn('Queue cap reached, dropping bulk enqueues', {
                    queueName, workspaceId, cap, count, dropped,
                    location: 'lib.queue.bulkEnqueue',
                });
                Sentry.addBreadcrumb({
                    category: 'queue.cap',
                    level: 'warning',
                    message: `${queueName} cap reached for workspace ${workspaceId} (bulk: ${dropped} dropped)`,
                    data: { queueName, workspaceId, cap, count, dropped },
                });
            }
        }
    }

    if (acceptedJobs.length === 0) return { attempted, accepted: 0, dropped: attempted };

    const promises = [];
    const batchedJobs = [];
    for (let i = 0; i < acceptedJobs.length; i += maxBatchSize)
        batchedJobs.push(acceptedJobs.slice(i, i + maxBatchSize));

    for (let i = 0; i < batchedJobs.length; i++) {
        const jobs = batchedJobs[i].map(job => sanitize({
            name: job.name,
            data: job.data,
            opts: sanitize({ priority, jobId: job.name })
        }));
        promises.push(queues[queueName].addBulk(jobs));
    }

    await Promise.all(promises);
    return { attempted, accepted: acceptedJobs.length, dropped: attempted - acceptedJobs.length };
};

module.exports = {
    enqueue, bulkEnqueue
};
