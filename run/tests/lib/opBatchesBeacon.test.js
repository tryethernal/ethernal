/**
 * @fileoverview The beacon URL of an OP chain config is set by the explorer owner and fetched by the backend:
 * it goes through the same address guard as RPC URLs, and a redirect is never followed.
 */

jest.mock('node-fetch');
const fetch = require('node-fetch');
const { fetchBlobsFromBeacon } = require('../../lib/opBatches');

const originalEnv = { SELF_HOSTED: process.env.SELF_HOSTED, NODE_ENV: process.env.NODE_ENV };
let errorSpy;

beforeEach(() => {
    delete process.env.SELF_HOSTED;
    process.env.NODE_ENV = 'test';
    fetch.mockReset();
    fetch.mockResolvedValue({ ok: true, json: async () => ({ data: [] }) });
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    jest.restoreAllMocks();
});
afterAll(() => {
    if (originalEnv.SELF_HOSTED === undefined) delete process.env.SELF_HOSTED; else process.env.SELF_HOSTED = originalEnv.SELF_HOSTED;
    process.env.NODE_ENV = originalEnv.NODE_ENV;
});

describe('fetchBlobsFromBeacon', () => {
    it.each([
        'http://127.0.0.1:5052',
        'http://10.0.0.8:5052',
        'http://169.254.169.254',
        'http://ethernal-db.internal:5052'
    ])('Should not call a private beacon URL: %s', async (beaconUrl) => {
        const blobs = await fetchBlobsFromBeacon(beaconUrl, '123', []);

        expect(blobs).toEqual([]);
        expect(fetch).not.toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalled();
    });

    it('Should call a public beacon URL, and never follow a redirect', async () => {
        await fetchBlobsFromBeacon('https://beacon.example.com', '123', []);

        expect(fetch).toHaveBeenCalledWith(
            'https://beacon.example.com/eth/v1/beacon/blob_sidecars/123',
            expect.objectContaining({ redirect: 'error' })
        );
    });

    it('Should call a private beacon URL on self-hosted installs', async () => {
        process.env.SELF_HOSTED = 'true';

        await fetchBlobsFromBeacon('http://127.0.0.1:5052', '123', []);

        expect(fetch).toHaveBeenCalledTimes(1);
    });
});
