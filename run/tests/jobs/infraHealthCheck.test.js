require('../mocks/lib/logger');
require('../mocks/lib/opsgenie');

const { createIncident, closeIncident } = require('../../lib/opsgenie');

let mockQuery;

const redis = require('../../lib/redis');

jest.mock('../../lib/redis', () => ({
    ping: jest.fn().mockResolvedValue('PONG'),
    info: jest.fn().mockResolvedValue('used_memory:100\nmaxmemory:0\n'),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    eval: jest.fn().mockResolvedValue(1)
}));

jest.mock('../../models', () => ({
    sequelize: { query: (...args) => mockQuery(...args) }
}));

jest.mock('../../queues', () => ({
    blockSync: { isPaused: jest.fn() },
    integrityCheckStarter: { isPaused: jest.fn() }
}));
const queues = require('../../queues');

const infraHealthCheck = require('../../jobs/infraHealthCheck');

/**
 * Builds the single row returned by the replication/archiving probe.
 * @param {Object} overrides - Fields to override on the healthy baseline
 * @returns {Array} Sequelize-shaped result
 */
const replicationRow = (overrides) => ([[Object.assign({
    in_recovery: false,
    standby_count: '1',
    max_replay_lag_seconds: '0.5',
    wal_archive_age_seconds: '30',
    wal_archive_failed_count: '0',
    last_archived_wal: '000000010000000000000010',
    current_wal_lsn: '0/11000000',
    last_archive_attempt_failed: false
}, overrides || {})]]);

describe('infraHealthCheck - replication and WAL archiving', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        delete process.env.REPLICATION_MONITORING_ENABLED;
        delete process.env.REPLICATION_LAG_ALERT_SECONDS;
        delete process.env.WAL_ARCHIVE_STALE_ALERT_SECONDS;
        // First call is checkPostgres' SELECT 1, second is the replication probe.
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow());
    });

    it('Should not alert when replication and archiving are healthy', async () => {
        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('ok');
        expect(result.replication.standbyCount).toEqual(1);
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should raise P1 when no standby is attached', async () => {
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ standby_count: '0' }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('degraded');
        expect(result.replication.issues).toContain('no-standby');
        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL has no streaming standby',
            expect.stringContaining('no failover target'),
            'P1',
            { alias: 'infra-postgres-no-standby' }
        );
    });

    it('Should raise P2 when replay lag exceeds the threshold', async () => {
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ max_replay_lag_seconds: '600' }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('degraded');
        expect(result.replication.issues).toContain('lagging');
        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL replication lag high',
            expect.stringContaining('600s'),
            'P2',
            { alias: 'infra-postgres-replication-lag' }
        );
    });

    it('Should raise P1 when WAL archiving has stalled', async () => {
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({
                wal_archive_age_seconds: '1800',
                last_archive_attempt_failed: true
            }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('degraded');
        expect(result.replication.issues).toContain('archive-stale');
        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL WAL archiving stalled',
            expect.stringContaining('Point-in-time recovery is frozen'),
            'P1',
            { alias: 'infra-postgres-wal-archive-stale' }
        );
    });

    it('Should raise P1 when nothing has ever been archived', async () => {
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({
                wal_archive_age_seconds: null,
                last_archive_attempt_failed: true
            }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('degraded');
        expect(result.replication.issues).toContain('archive-stale');
        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL WAL archiving stalled',
            expect.stringContaining('has ever been archived'),
            'P1',
            { alias: 'infra-postgres-wal-archive-stale' }
        );
    });

    it('Should skip silently when connected to a standby rather than alerting', async () => {
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ in_recovery: true }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('skipped');
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should respect a raised lag threshold', async () => {
        process.env.REPLICATION_LAG_ALERT_SECONDS = '900';
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ max_replay_lag_seconds: '600' }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('ok');
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should be disableable', async () => {
        process.env.REPLICATION_MONITORING_ENABLED = 'false';

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('skipped');
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should raise BOTH incidents when a primary has no standby AND stalled archiving', async () => {
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({
                standby_count: '0',
                wal_archive_age_seconds: '1800',
                last_archive_attempt_failed: true
            }));

        const result = await infraHealthCheck();

        expect(result.replication.issues).toEqual(
            expect.arrayContaining(['no-standby', 'archive-stale'])
        );
        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL has no streaming standby',
            expect.any(String), 'P1', { alias: 'infra-postgres-no-standby' }
        );
        // The archiving failure must NOT be hidden behind the replication one:
        // point-in-time recovery being frozen is its own emergency.
        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL WAL archiving stalled',
            expect.any(String), 'P1', { alias: 'infra-postgres-wal-archive-stale' }
        );
    });

    it('Should NOT alert on an IDLE primary: no WAL written and none archived', async () => {
        // Same write position and same archived position as the previous sample:
        // nothing is happening, which is not the same as being stuck.
        redis.get.mockResolvedValueOnce(JSON.stringify({
            lsn: '0/11000000', archived: '000000010000000000000010'
        }));
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ wal_archive_age_seconds: '99999' }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('ok');
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should alert when WAL is being written but the archived position is stuck', async () => {
        // Write position advanced, archived position did not — a hung archiver.
        redis.get.mockResolvedValueOnce(JSON.stringify({
            lsn: '0/10000000', archived: '000000010000000000000010'
        }));
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ wal_archive_age_seconds: '99999' }));

        const result = await infraHealthCheck();

        expect(result.replication.issues).toContain('archive-stale');
        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL WAL archiving stalled',
            expect.any(String), 'P1', { alias: 'infra-postgres-wal-archive-stale' }
        );
    });

    it('Should not alert on the first sample, when there is nothing to compare', async () => {
        redis.get.mockResolvedValueOnce(null);
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ wal_archive_age_seconds: '99999' }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('ok');
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should NOT alert on a single recent failed attempt (slow upload that timed out)', async () => {
        // 2026-11-06: a 93s upload outlasted pgBackRest's wait, Postgres
        // recorded a failure, and the retry succeeded a minute later.
        redis.get.mockResolvedValueOnce(JSON.stringify({
            lsn: '0/10000000', archived: '000000010000000000000010', failed: false
        }));
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({
                wal_archive_age_seconds: '351',
                last_archive_attempt_failed: true
            }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('ok');
        expect(createIncident).not.toHaveBeenCalled();
        // The failure is recorded so the next run can confirm it persists.
        expect(redis.set).toHaveBeenCalledWith(
            'infra:wal:lastsample',
            expect.stringContaining('"failed":true'),
            'EX', 3600
        );
    });

    it('Should NOT alert on a recent failure with no previous sample to confirm it', async () => {
        redis.get.mockResolvedValueOnce(null);
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({
                wal_archive_age_seconds: '351',
                last_archive_attempt_failed: true
            }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('ok');
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should raise P1 when attempts are still failing on the next check with no success between', async () => {
        redis.get.mockResolvedValueOnce(JSON.stringify({
            lsn: '0/10000000', archived: '000000010000000000000010', failed: true
        }));
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({
                wal_archive_age_seconds: '420',
                last_archive_attempt_failed: true
            }));

        const result = await infraHealthCheck();

        // Caught well before the last success ages past the staleness threshold.
        expect(result.replication.issues).toContain('archive-stale');
        expect(result.replication.archiveFailingPersistently).toBe(true);
        expect(result.replication.archiveFailureConfirmedByPreviousCheck).toBe(true);
        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL WAL archiving stalled',
            expect.stringContaining('since the previous check, which was also failing'),
            'P1', { alias: 'infra-postgres-wal-archive-stale' }
        );
    });

    it('Should NOT alert when a segment was archived between two failed samples', async () => {
        // Failed, then a success moved the archived position, then another
        // isolated failure: two separate slow uploads, not a broken archiver.
        redis.get.mockResolvedValueOnce(JSON.stringify({
            lsn: '0/10000000', archived: '00000001000000000000000F', failed: true
        }));
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({
                wal_archive_age_seconds: '20',
                last_archive_attempt_failed: true
            }));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('ok');
        expect(createIncident).not.toHaveBeenCalled();
    });

    it('Should raise P1 on a failed attempt when the last success is already stale, even without Redis', async () => {
        redis.get.mockRejectedValueOnce(new Error('redis down'));
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({
                wal_archive_age_seconds: '1800',
                last_archive_attempt_failed: true
            }));

        const result = await infraHealthCheck();

        expect(result.replication.issues).toContain('archive-stale');
        expect(result.replication.archiveFailureConfirmedByPreviousCheck).toBe(false);
        const [, details] = createIncident.mock.calls.find(c => c[0] === 'PostgreSQL WAL archiving stalled');
        // No previous sample was compared, so the text must not claim one was.
        expect(details).toContain('the last success is older than 900s');
        expect(details).not.toContain('previous check');
        expect(details).toContain('Last successful archive was 1800s ago');
    });

    it('Should describe a hung archiver as STUCK, not failing', async () => {
        redis.get.mockResolvedValueOnce(JSON.stringify({
            lsn: '0/10000000', archived: '000000010000000000000010', failed: false
        }));
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ wal_archive_age_seconds: '99999' }));

        await infraHealthCheck();

        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL WAL archiving stalled',
            expect.stringContaining('Archiving is STUCK'),
            'P1', { alias: 'infra-postgres-wal-archive-stale' }
        );
    });

    it('Should close incidents once replication and archiving recover', async () => {
        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('ok');
        expect(closeIncident).toHaveBeenCalledWith('infra-postgres-no-standby', expect.any(Object));
        expect(closeIncident).toHaveBeenCalledWith('infra-postgres-replication-lag', expect.any(Object));
        expect(closeIncident).toHaveBeenCalledWith('infra-postgres-wal-archive-stale', expect.any(Object));
    });

    it('Should not close incidents when the check was skipped', async () => {
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ in_recovery: true }));

        await infraHealthCheck();

        // A skipped check knows nothing, so it must not clear a real alert.
        expect(closeIncident).not.toHaveBeenCalledWith('infra-postgres-no-standby', expect.any(Object));
    });

    it('Should alert rather than fail silently when the check itself errors', async () => {
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockRejectedValueOnce(new Error('permission denied for view pg_stat_replication'));

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('unhealthy');
        expect(createIncident).toHaveBeenCalledWith(
            'PostgreSQL replication check failed',
            expect.stringContaining('permission denied'),
            'P2',
            { alias: 'infra-postgres-replication-check-failed' }
        );
    });
});

describe('infraHealthCheck - paused queues', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        queues.blockSync.isPaused.mockResolvedValue(false);
        queues.integrityCheckStarter.isPaused.mockResolvedValue(false);
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow());
    });

    it('Should alert with the name of a paused queue', async () => {
        queues.integrityCheckStarter.isPaused.mockResolvedValue(true);

        const result = await infraHealthCheck();

        expect(result.incidentCreated).toBe(true);
        expect(createIncident).toHaveBeenCalledWith(
            'Background queue paused',
            expect.stringContaining('integrityCheckStarter'),
            'P2',
            { alias: 'infra-queue-paused' }
        );
        expect(createIncident.mock.calls[0][1]).not.toContain('blockSync');
        expect(closeIncident).not.toHaveBeenCalledWith('infra-queue-paused', expect.any(Object));
    });

    it('Should clear the alert once no queue is paused', async () => {
        await infraHealthCheck();

        expect(createIncident).not.toHaveBeenCalled();
        expect(closeIncident).toHaveBeenCalledWith('infra-queue-paused', expect.any(Object));
    });

    it('Should alert, without clearing a pause alert, when the queues cannot be read', async () => {
        queues.blockSync.isPaused.mockRejectedValueOnce(new Error('READONLY'));

        const result = await infraHealthCheck();

        expect(result.queues.status).toEqual('unhealthy');
        expect(createIncident).toHaveBeenCalledWith(
            'Paused queue check failed',
            expect.stringContaining('READONLY'),
            'P2',
            { alias: 'infra-queue-pause-check-failed' }
        );
        expect(closeIncident).not.toHaveBeenCalledWith('infra-queue-paused', expect.any(Object));
    });
});

describe('infraHealthCheck - self-hosted', () => {
    const axios = require('axios');
    let post, get;

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.GITHUB_TOKEN = 'token';
        post = jest.spyOn(axios, 'post').mockResolvedValue({});
        get = jest.spyOn(axios, 'get').mockResolvedValue({ data: { items: [] } });
        redis.info.mockResolvedValueOnce('used_memory:99\nmaxmemory:100\n');
        mockQuery = jest.fn()
            .mockResolvedValueOnce([[{ '?column?': 1 }]])
            .mockResolvedValueOnce(replicationRow({ standby_count: '0' }));
    });

    afterEach(() => {
        delete process.env.SELF_HOSTED;
        delete process.env.GITHUB_TOKEN;
        post.mockRestore();
        get.mockRestore();
    });

    it('Should not check replication nor trigger remediation, but still report its own Redis', async () => {
        process.env.SELF_HOSTED = 'true';

        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('skipped');
        expect(mockQuery).toHaveBeenCalledTimes(1);
        expect(createIncident.mock.calls.map(c => c[0])).toEqual(['Redis memory critical']);
        expect(post).not.toHaveBeenCalled();
    });

    it('Hosted: should check replication and dispatch remediation', async () => {
        const result = await infraHealthCheck();

        expect(result.replication.status).toEqual('degraded');
        expect(createIncident.mock.calls.map(c => c[0])).toEqual(['Redis memory critical', 'PostgreSQL has no streaming standby']);
        expect(post).toHaveBeenCalledWith(expect.stringContaining('infra-auto-remediation.yml/dispatches'), expect.anything(), expect.anything());
    });
});
