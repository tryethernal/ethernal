/**
 * @fileoverview Tests for lib/resumeCatchup: the marker that keeps the integrity check off a workspace's
 * catch-up range, and that expires by itself so a failed catch-up cannot stop the integrity check for good.
 */

jest.mock('../../lib/redis', () => ({ set: jest.fn().mockResolvedValue('OK'), get: jest.fn() }));

const redis = require('../../lib/redis');
const { CATCHUP_TTL_SECONDS, markCatchupInFlight, getCatchupRange } = require('../../lib/resumeCatchup');

beforeEach(() => jest.clearAllMocks());

describe('resumeCatchup', () => {
    it('Should set the workspace marker to the catch-up range, with an expiry', async () => {
        await markCatchupInFlight(8, 101, 250);

        expect(redis.set).toHaveBeenCalledWith('resumeCatchup:8', '101-250', 'EX', CATCHUP_TTL_SECONDS);
    });

    it('Should have a bounded expiry', () => {
        expect(CATCHUP_TTL_SECONDS).toBeGreaterThan(0);
        expect(CATCHUP_TTL_SECONDS).toBeLessThanOrEqual(24 * 60 * 60);
    });

    it('Should return the catch-up range while the marker exists', async () => {
        redis.get.mockResolvedValueOnce('101-250');

        expect(await getCatchupRange(8)).toEqual({ from: 101, to: 250 });
        expect(redis.get).toHaveBeenCalledWith('resumeCatchup:8');
    });

    it('Should return null once the marker is gone', async () => {
        redis.get.mockResolvedValueOnce(null);

        expect(await getCatchupRange(8)).toBeNull();
    });

    it('Should fail on a marker that is not a range, rather than ignore it', async () => {
        redis.get.mockResolvedValueOnce('250');

        await expect(getCatchupRange(8)).rejects.toThrow('Invalid catch-up marker');
    });

    it('Should fail when Redis cannot be written, rather than pretend the catch-up is protected', async () => {
        redis.set.mockRejectedValueOnce(new Error('Redis down'));

        await expect(markCatchupInFlight(8, 101, 250)).rejects.toThrow('Redis down');
    });
});
