require('../mocks/lib/axios');
require('../mocks/lib/queue');
require('../mocks/lib/flags');
const { ExplorerDomain } = require('../mocks/models');

const axios = require('axios');
const flags = require('../../lib/flags');
const updateApproximatedRecord = require('../../jobs/updateApproximatedRecord');

const API_KEY = 'test-api-key';
const CREATE_URL = 'https://cloud.approximated.app/api/vhosts';
const UPDATE_URL = 'https://cloud.approximated.app/api/vhosts/update/by/incoming';
const DELETE_URL = 'https://cloud.approximated.app/api/vhosts/by/incoming/domain.com';

const job = { data: { explorerDomain: { id: 1, domain: 'domain.com' } } };
const options = { headers: { 'api-key': API_KEY } };

/**
 * Builds an error shaped like an axios one, including the request headers.
 * @param {number} [status] - HTTP status, none if there was no response
 * @returns {Error} The error
 */
const apiError = status => Object.assign(new Error(`Request failed ${API_KEY}`), {
    config: { headers: { 'api-key': API_KEY } },
    response: status ? { status } : undefined
});

/** @returns {Function} Mock where the domain is in the database */
const domainExists = () => ExplorerDomain.findOne.mockResolvedValueOnce({ id: 1, domain: 'domain.com' });
/** @returns {Function} Mock where the domain is no longer in the database */
const domainIsGone = () => ExplorerDomain.findOne.mockResolvedValueOnce(null);

beforeAll(() => {
    process.env.APPROXIMATED_API_KEY = API_KEY;
    process.env.APPROXIMATED_TARGET_IP = '192.0.2.1';
});

beforeEach(() => jest.resetAllMocks());

beforeEach(() => flags.isApproximatedEnabled.mockReturnValue(true));

describe('updateApproximatedRecord', () => {
    it('Should return early if approximated is not enabled', async () => {
        flags.isApproximatedEnabled.mockReturnValueOnce(false);

        await expect(updateApproximatedRecord(job)).resolves.toEqual('Approximated integration is not enabled.');
        expect(axios.post).not.toHaveBeenCalled();
    });

    it.each([
        ['no explorerDomain', {}],
        ['no domain', { explorerDomain: { id: 1 } }]
    ])('Should throw if there is %s', async (_, data) => {
        await expect(updateApproximatedRecord({ data })).rejects.toThrow('Missing parameter.');
    });

    it('Should create a new host', async () => {
        domainExists();

        await expect(updateApproximatedRecord(job)).resolves.toEqual('Host created.');
        expect(ExplorerDomain.findOne).toHaveBeenCalledWith({ where: { domain: 'domain.com' } });
        expect(axios.post.mock.calls).toEqual([
            [CREATE_URL, { incoming_address: 'domain.com', target_address: '192.0.2.1' }, options]
        ]);
    });

    it('Should update the host if creation returns 422', async () => {
        domainExists();
        axios.post.mockRejectedValueOnce(apiError(422));

        await expect(updateApproximatedRecord(job)).resolves.toEqual('Host updated.');
        expect(axios.post.mock.calls[1]).toEqual(
            [UPDATE_URL, { current_incoming_address: 'domain.com', target_address: '192.0.2.1' }, options]
        );
    });

    it('Should throw if the update fails after a 422', async () => {
        domainExists();
        axios.post
            .mockRejectedValueOnce(apiError(422))
            .mockRejectedValueOnce(apiError(500));

        await expect(updateApproximatedRecord(job)).rejects.toThrow('Approximated update failed for domain.com (status 500)');
    });

    it.each([
        [401, 'status 401'],
        [500, 'status 500'],
        [undefined, 'no response']
    ])('Should throw if creation fails with %s', async (status, detail) => {
        domainExists();
        axios.post.mockRejectedValueOnce(apiError(status));

        await expect(updateApproximatedRecord(job)).rejects.toThrow(`Approximated create failed for domain.com (${detail})`);
        expect(axios.post).toHaveBeenCalledTimes(1);
    });

    it('Should delete the host', async () => {
        domainIsGone();

        await expect(updateApproximatedRecord(job)).resolves.toEqual('Host deleted.');
        expect(axios.delete).toHaveBeenCalledWith(DELETE_URL, options);
    });

    it('Should succeed if the host is already deleted', async () => {
        domainIsGone();
        axios.delete.mockRejectedValueOnce(apiError(404));

        await expect(updateApproximatedRecord(job)).resolves.toEqual('Host has already been deleted.');
    });

    it('Should throw if deletion fails', async () => {
        domainIsGone();
        axios.delete.mockRejectedValueOnce(apiError(500));

        await expect(updateApproximatedRecord(job)).rejects.toThrow('Approximated delete failed for domain.com (status 500)');
    });

    it('Should not delete a domain that has been added again', async () => {
        ExplorerDomain.findOne.mockResolvedValueOnce({ id: 2, domain: 'domain.com' });

        await updateApproximatedRecord(job);

        expect(ExplorerDomain.findOne).toHaveBeenCalledWith({ where: { domain: 'domain.com' } });
        expect(axios.delete).not.toHaveBeenCalled();
    });

    it('Should not expose the api key in the thrown error or logs', async () => {
        const log = jest.spyOn(console, 'log');
        domainExists();
        axios.post.mockRejectedValueOnce(apiError(500));

        const error = await updateApproximatedRecord(job).catch(e => e);

        expect(error).toBeInstanceOf(Error);
        expect(error.message).not.toContain(API_KEY);
        expect(error.stack).not.toContain(API_KEY);
        expect(Object.keys(error)).toEqual([]);
        expect(error.cause).toBeUndefined();
        expect(log).not.toHaveBeenCalled();
        log.mockRestore();
    });
});
