/**
 * @fileoverview Tests for the opt-in script that puts the free-tier retention limit on unlimited free private workspaces.
 * The database is faked: these tests pin what the script reads and writes.
 */
const { run } = require('../../scripts/applyFreeTierRetention');

const fakeSequelize = ({ rowCount = 0 } = {}) => {
    const writes = [];
    return {
        writes,
        query: jest.fn(async (sql, options) => {
            if (/^\s*SELECT/i.test(sql)) {
                if (/count\(\*\)::int AS "workspaces" FROM \(/.test(sql))
                    return [{ workspaces: 3 }];
                return [{ workspaces: 2, rows: '10' }];
            }
            writes.push({ sql: sql.replace(/\s+/g, ' ').trim(), replacements: options.replacements });
            return [[], { rowCount }];
        })
    };
};

describe('applyFreeTierRetention', () => {
    it('Dry run reports what the next job run would delete, and writes nothing', async () => {
        const sequelize = fakeSequelize();
        const log = jest.fn();

        const result = await run(sequelize, { log });

        expect(result.found).toBe(3);
        expect(result.updated).toBe(0);
        expect(result.impact.blocks).toEqual({ workspaces: 2, rows: '10' });
        expect(sequelize.writes).toEqual([]);
        const output = log.mock.calls.map(c => c[0]).join('\n');
        expect(output).toContain('3 free private workspace(s)');
        expect(output).toContain('blocks: 10 row(s) in 2 workspace(s)');
        expect(output).toContain('older than 7 days');
    });

    it('Only targets free, private, explorer-less workspaces that are unlimited', async () => {
        const sequelize = fakeSequelize();

        await run(sequelize, { log: jest.fn() });

        const select = sequelize.query.mock.calls[0][0];
        expect(select).toMatch(/u\.plan = 'free'/);
        expect(select).toMatch(/w\.public = false/);
        expect(select).toMatch(/w\."dataRetentionLimit" = 0/);
        expect(select).toMatch(/NOT EXISTS \(SELECT 1 FROM explorers/);
    });

    it('Counts the rows the job deletes by age with the same 7-day window', async () => {
        const sequelize = fakeSequelize();

        await run(sequelize, { log: jest.fn() });

        const aged = sequelize.query.mock.calls.filter(c => /createdAt" < now\(\)/.test(c[0]));
        expect(aged).toHaveLength(3);
        aged.forEach(c => expect(c[1].replacements).toEqual({ days: 7 }));
    });

    it('With apply, sets the 7-day limit, counts nothing and reports how many it updated', async () => {
        const sequelize = fakeSequelize({ rowCount: 3 });

        const result = await run(sequelize, { apply: true, log: jest.fn() });

        expect(result).toEqual({ found: 3, updated: 3, impact: null });
        expect(sequelize.writes).toHaveLength(1);
        expect(sequelize.writes[0].sql).toMatch(/SET "dataRetentionLimit" = :days/);
        expect(sequelize.writes[0].sql).toMatch(/u\.plan = 'free'/);
        expect(sequelize.writes[0].replacements).toEqual({ days: 7 });
        expect(sequelize.query.mock.calls.filter(c => /createdAt" < now\(\)/.test(c[0]))).toHaveLength(0);
    });

    it('Fails loudly when the database fails', async () => {
        const sequelize = { query: jest.fn().mockRejectedValue(new Error('connection lost')) };

        await expect(run(sequelize, { apply: true, log: jest.fn() })).rejects.toThrow('connection lost');
    });
});
