/**
 * @fileoverview Tests for lib/resumeCatchup: the marker that keeps the integrity check off a workspace's
 * catch-up range, and that expires by itself so a failed catch-up cannot stop the integrity check for good.
 */

jest.mock('../../lib/redis', () => ({ set: jest.fn().mockResolvedValue('OK'), exists: jest.fn() }));

const redis = require('../../lib/redis');
const { CATCHUP_TTL_SECONDS, markCatchupInFlight, isCatchupInFlight } = require('../../lib/resumeCatchup');

beforeEach(() => jest.clearAllMocks());

describe('resumeCatchup', () => {
    it('Should set the workspace marker with an expiry', async () => {
        await markCatchupInFlight(8, 250);

        expect(redis.set).toHaveBeenCalledWith('resumeCatchup:8', '250', 'EX', CATCHUP_TTL_SECONDS);
    });

    it('Should have a bounded expiry', () => {
        expect(CATCHUP_TTL_SECONDS).toBeGreaterThan(0);
        expect(CATCHUP_TTL_SECONDS).toBeLessThanOrEqual(24 * 60 * 60);
    });

    it('Should be in flight while the marker exists', async () => {
        redis.exists.mockResolvedValueOnce(1);

        expect(await isCatchupInFlight(8)).toBe(true);
        expect(redis.exists).toHaveBeenCalledWith('resumeCatchup:8');
    });

    it('Should not be in flight once the marker is gone', async () => {
        redis.exists.mockResolvedValueOnce(0);

        expect(await isCatchupInFlight(8)).toBe(false);
    });

    it('Should fail when Redis cannot be written, rather than pretend the catch-up is protected', async () => {
        redis.set.mockRejectedValueOnce(new Error('Redis down'));

        await expect(markCatchupInFlight(8, 250)).rejects.toThrow('Redis down');
    });
});
