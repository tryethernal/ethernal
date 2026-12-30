/**
 * @fileoverview Approximated.app DNS record job.
 * Manages custom domain DNS records via Approximated.app integration.
 * @module jobs/updateApproximatedRecord
 */

const axios = require('axios');
const models = require('../models');
const { isApproximatedEnabled } = require('../lib/flags');

/**
 * Sends a request to Approximated. The axios error is never logged or propagated,
 * as its request config holds the API key.
 *
 * @param {string} operation - Operation name used in the error message
 * @param {string} domain - Custom domain name
 * @param {Function} request - Performs the HTTP call
 * @param {number} [handledStatus] - HTTP error status the caller handles itself
 * @returns {Promise<boolean>} True on success, false if the request failed with handledStatus
 * @throws {Error} On any other failure
 */
const send = async (operation, domain, request, handledStatus) => {
    try {
        await request();
        return true;
    } catch(error) {
        const status = error.response && error.response.status;
        if (status && status === handledStatus)
            return false;

        throw new Error(`Approximated ${operation} failed for ${domain} (${status ? `status ${status}` : 'no response'})`);
    }
};

/**
 * Registers the domain on Approximated if it exists in the database, removes it otherwise.
 *
 * @param {Object} job - BullMQ job
 * @param {Object} job.data.explorerDomain - ExplorerDomain that was created or destroyed
 * @returns {Promise<string>} Outcome description
 * @throws {Error} If a parameter is missing or Approximated could not be updated
 */
module.exports = async job => {
    const data = job.data;

    if (!isApproximatedEnabled())
        return 'Approximated integration is not enabled.';

    if (!data.explorerDomain || !data.explorerDomain.domain)
        throw new Error('Missing parameter.');

    const { domain } = data.explorerDomain;

    // Looked up by name: a late delete retry must not remove a domain that was added again
    const existingExplorerDomain = await models.ExplorerDomain.findOne({ where: { domain } });

    const headers = {
        'api-key': process.env.APPROXIMATED_API_KEY
    };

    if (existingExplorerDomain) {
        const target_address = process.env.APPROXIMATED_TARGET_IP;

        const created = await send('create', domain, () =>
            axios.post('https://cloud.approximated.app/api/vhosts', { incoming_address: domain, target_address }, { headers }),
            422
        );
        if (created)
            return 'Host created.';

        await send('update', domain, () =>
            axios.post('https://cloud.approximated.app/api/vhosts/update/by/incoming', { current_incoming_address: domain, target_address }, { headers })
        );
        return 'Host updated.';
    }

    const deleted = await send('delete', domain, () =>
        axios.delete(`https://cloud.approximated.app/api/vhosts/by/incoming/${domain}`, { headers }),
        404
    );
    return deleted ? 'Host deleted.' : 'Host has already been deleted.';
};
