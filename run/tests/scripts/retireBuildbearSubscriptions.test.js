const fs = require('fs');
const os = require('os');
const path = require('path');

const { retire, parseArgs } = require('../../scripts/retireBuildbearSubscriptions');

const makeSubscription = (id, chain, { failStopSync = false, stripeId = null } = {}) => ({
    id,
    explorerId: id * 10,
    stripePlanId: 7,
    stripeId,
    status: 'active',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    explorer: {
        workspace: { id: id * 100, chain },
        stopSync: failStopSync ? jest.fn().mockRejectedValue(new Error('redis down')) : jest.fn().mockResolvedValue()
    },
    destroy: jest.fn().mockResolvedValue()
});

describe('retireBuildbearSubscriptions', () => {
    let outDir, subscriptions, StripePlan, StripeSubscription, log;
    const run = (extra = {}) => retire({ StripePlan, StripeSubscription, outDir, log, repoRoot: path.resolve(__dirname, '..', '..', '..'), ...extra });
    const exportFiles = () => fs.existsSync(outDir) ? fs.readdirSync(outDir) : [];

    beforeEach(() => {
        outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-retire-'));
        subscriptions = [
            makeSubscription(1, 'buildbear'),
            makeSubscription(2, 'buildbear'),
            makeSubscription(3, 'ethereum')
        ];
        StripePlan = { findAll: jest.fn().mockResolvedValue([{ id: 7, name: 'Buildbear Live' }]) };
        StripeSubscription = { findAll: jest.fn().mockImplementation(() => Promise.resolve(subscriptions)) };
        log = jest.fn();
    });

    afterEach(() => fs.rmSync(outDir, { recursive: true, force: true }));

    it('Dry run exports every subscription of the plan, reports non-buildbear ones and removes nothing', async () => {
        const result = await run();

        expect(StripeSubscription.findAll.mock.calls[0][0].where).toEqual({ stripePlanId: 7 });
        expect(result.found).toBe(3);
        expect(result.removed).toBe(0);
        expect(result.skipped.map(row => row.subscriptionId)).toEqual([3]);
        subscriptions.forEach(subscription => {
            expect(subscription.destroy).not.toHaveBeenCalled();
            expect(subscription.explorer.stopSync).not.toHaveBeenCalled();
        });

        expect(exportFiles()).toHaveLength(1);
        const exported = JSON.parse(fs.readFileSync(result.exportPath, 'utf8'));
        expect(exported).toEqual([
            { subscriptionId: 1, explorerId: 10, workspaceId: 100, workspaceChain: 'buildbear', stripePlanId: 7, stripeId: null, status: 'active', createdAt: '2025-01-01T00:00:00.000Z' },
            { subscriptionId: 2, explorerId: 20, workspaceId: 200, workspaceChain: 'buildbear', stripePlanId: 7, stripeId: null, status: 'active', createdAt: '2025-01-01T00:00:00.000Z' },
            { subscriptionId: 3, explorerId: 30, workspaceId: 300, workspaceChain: 'ethereum', stripePlanId: 7, stripeId: null, status: 'active', createdAt: '2025-01-01T00:00:00.000Z' }
        ]);
        expect(log).toHaveBeenCalledWith(expect.stringContaining('3 "Buildbear Live" subscription(s) found'));
        expect(log).toHaveBeenCalledWith(expect.stringContaining('SKIP subscription 3'));
    });

    it('Confirmed run removes only buildbear-chain subscriptions, without analytics hooks, after writing the export', async () => {
        subscriptions[0].destroy.mockImplementation(async () => {
            expect(exportFiles()).toHaveLength(1);
        });

        const result = await run({ confirm: true });

        expect(result.removed).toBe(2);
        expect(result.failures).toEqual([]);
        [subscriptions[0], subscriptions[1]].forEach(subscription => {
            expect(subscription.explorer.stopSync).toHaveBeenCalledTimes(1);
            expect(subscription.destroy).toHaveBeenCalledWith({ hooks: false });
        });
        expect(subscriptions[2].destroy).not.toHaveBeenCalled();
        expect(subscriptions[2].explorer.stopSync).not.toHaveBeenCalled();
    });

    it('Exports the stripeId and never removes a Stripe-billed subscription, even on a buildbear workspace', async () => {
        const billed = makeSubscription(4, 'buildbear', { stripeId: 'sub_123' });
        subscriptions.push(billed);
        const reportedBeforeAnyRemoval = [];
        subscriptions[0].destroy.mockImplementation(async () => {
            reportedBeforeAnyRemoval.push(log.mock.calls.some(call => /SKIP subscription 4.*Stripe.*sub_123/.test(call[0])));
        });

        const result = await run({ confirm: true });

        expect(JSON.parse(fs.readFileSync(result.exportPath, 'utf8')).find(row => row.subscriptionId === 4).stripeId).toBe('sub_123');
        expect(result.skipped.map(row => row.subscriptionId)).toEqual([3, 4]);
        expect(result.removed).toBe(2);
        expect(billed.destroy).not.toHaveBeenCalled();
        expect(billed.explorer.stopSync).not.toHaveBeenCalled();
        expect(reportedBeforeAnyRemoval).toEqual([true]);
    });

    it('Does not remove anything and fails if the export cannot be written', async () => {
        const blocker = path.join(outDir, 'file');
        fs.writeFileSync(blocker, 'x');

        await expect(run({ outDir: path.join(blocker, 'sub'), confirm: true })).rejects.toThrow();

        subscriptions.forEach(subscription => expect(subscription.destroy).not.toHaveBeenCalled());
    });

    it('Is idempotent: a second run removes 0, keeps the first export and writes no new one', async () => {
        subscriptions = [makeSubscription(1, 'buildbear'), makeSubscription(2, 'buildbear')];
        const all = subscriptions;
        all.forEach(subscription => subscription.destroy.mockImplementation(async () => {
            subscriptions = subscriptions.filter(other => other !== subscription);
        }));

        const first = await run({ confirm: true });
        expect(first.removed).toBe(2);
        const filesAfterFirstRun = exportFiles();
        all.forEach(subscription => subscription.destroy.mockClear());

        const second = await run({ confirm: true });

        expect(second).toEqual({ found: 0, exportPath: null, removed: 0, skipped: [], failures: [] });
        all.forEach(subscription => expect(subscription.destroy).not.toHaveBeenCalled());
        expect(exportFiles()).toEqual(filesAfterFirstRun);
        expect(JSON.parse(fs.readFileSync(first.exportPath, 'utf8'))).toHaveLength(2);
    });

    it('Reports a failing removal, keeps its row for a re-run and still removes the others', async () => {
        subscriptions[0] = makeSubscription(1, 'buildbear', { failStopSync: true });

        const result = await run({ confirm: true });

        expect(result.removed).toBe(1);
        expect(result.failures).toEqual([{ subscriptionId: 1, explorerId: 10, error: 'redis down' }]);
        expect(subscriptions[0].destroy).not.toHaveBeenCalled();
        expect(subscriptions[1].destroy).toHaveBeenCalled();
    });

    it('Refuses an export directory inside the repository', async () => {
        const repoRoot = path.resolve(__dirname, '..', '..', '..');

        await expect(run({ outDir: path.join(repoRoot, 'exports') })).rejects.toThrow(/inside the repository/);
        expect(StripePlan.findAll).not.toHaveBeenCalled();
    });

    it('Fails when the plan is missing or ambiguous', async () => {
        StripePlan.findAll.mockResolvedValueOnce([]);
        await expect(run()).rejects.toThrow('Expected exactly one plan named "Buildbear Live", found 0');

        StripePlan.findAll.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
        await expect(run()).rejects.toThrow('found 2');
    });

    it('Parses CLI arguments', () => {
        expect(parseArgs(['--out', '/x'])).toEqual({ outDir: '/x', confirm: false });
        expect(parseArgs(['--confirm', '--out', '/x'])).toEqual({ outDir: '/x', confirm: true });
    });
});
