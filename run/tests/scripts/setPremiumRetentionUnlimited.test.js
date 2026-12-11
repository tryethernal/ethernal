/**
 * @fileoverview Tests for the one-off script that gives premium users' private workspaces unlimited retention.
 * The database is faked: these tests pin what the script reads and writes.
 */
const { run } = require('../../scripts/setPremiumRetentionUnlimited');

const fakeSequelize = ({ groups = [], rowCount = 0 } = {}) => {
    const writes = [];
    return {
        writes,
        query: jest.fn(async (sql) => {
            if (/^\s*SELECT/i.test(sql))
                return groups;
            writes.push(sql.replace(/\s+/g, ' ').trim());
            return [[], { rowCount }];
        })
    };
};

describe('setPremiumRetentionUnlimited', () => {
    it('Dry run reports the counts per limit and writes nothing', async () => {
        const sequelize = fakeSequelize({ groups: [{ limit: 1, count: 1 }, { limit: 7, count: 10 }] });
        const log = jest.fn();

        const result = await run(sequelize, { log });

        expect(result).toEqual({ found: 11, updated: 0 });
        expect(sequelize.writes).toEqual([]);
        const output = log.mock.calls.map(c => c[0]).join('\n');
        expect(output).toContain('11 private workspace(s)');
        expect(output).toContain('limit 7 days: 10');
    });

    it('Only matches private workspaces of premium users that have a limit', async () => {
        const sequelize = fakeSequelize();

        await run(sequelize, { log: jest.fn() });

        const select = sequelize.query.mock.calls[0][0];
        expect(select).toMatch(/u\.plan = 'premium'/);
        expect(select).toMatch(/w\.public = false/);
        expect(select).toMatch(/w\."dataRetentionLimit" <> 0/);
    });

    it('With apply, sets the limit to 0 on the same rows only, and reports how many it updated', async () => {
        const sequelize = fakeSequelize({ groups: [{ limit: 7, count: 10 }], rowCount: 10 });

        const result = await run(sequelize, { apply: true, log: jest.fn() });

        expect(result).toEqual({ found: 10, updated: 10 });
        expect(sequelize.writes).toHaveLength(1);
        expect(sequelize.writes[0]).toMatch(/SET "dataRetentionLimit" = 0/);
        expect(sequelize.writes[0]).toMatch(/u\.plan = 'premium'/);
        expect(sequelize.writes[0]).toMatch(/w\.public = false/);
    });

    it('Fails loudly when the database fails', async () => {
        const sequelize = { query: jest.fn().mockRejectedValue(new Error('connection lost')) };

        await expect(run(sequelize, { apply: true, log: jest.fn() })).rejects.toThrow('connection lost');
    });
});
