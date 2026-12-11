require('../mocks/lib/queue');
require('../mocks/lib/firebase');
const { Explorer } = require('../mocks/models');
const { enqueue } = require('../../lib/queue');
const db = require('../../lib/firebase');

jest.mock('../../lib/analytics', () => {
    return jest.fn().mockImplementation(() => ({
        track: jest.fn(),
        shutdown: jest.fn()
    }));
});

const removeExpiredExplorers = require('../../jobs/removeExpiredExplorers');

const safeDelete = jest.fn();
const update = jest.fn();

const demoSubscription = { stripeId: '123', stripePlan: { capabilities: { expiresAfter: 7 }}};

/**
 * Builds an explorer as the job sees it, from the database.
 * @param {Object} [overrides] - Fields to override
 * @returns {Object} Explorer-like object
 */
const makeExplorer = (overrides = {}) => ({
    id: 7,
    workspaceId: 1,
    slug: 'slug',
    isDemo: true,
    stripeSubscription: demoSubscription,
    createdAt: new Date('2023-11-26'),
    safeDelete,
    workspace: { update, deleteAfter: null, userId: 42 },
    ...overrides
});

/**
 * Makes findAll return the given explorers (the job's initial load) and the re-read before each
 * action return the explorer as it is by then (by default, unchanged).
 * @param {Object[]} loaded - Explorers returned by the initial load
 * @param {Function} [current] - Returns what the re-read finds; defaults to the loaded explorer
 */
const load = (loaded, current = (explorer) => explorer) => {
    jest.spyOn(Explorer, 'findAll').mockResolvedValue(loaded);
    Explorer.findByPk.mockImplementation(async (id) => current(loaded.find(e => e.id === id)));
};

beforeEach(() => jest.clearAllMocks());

describe('removeExpiredExplorers', () => {
    it('Should set grace period on first expiration (no deleteAfter yet)', async () => {
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-26'));

        load([makeExplorer()]);

        const res = await removeExpiredExplorers();

        expect(update).toHaveBeenCalledWith({
            pendingDeletion: true,
            public: false,
            deleteAfter: new Date('2023-12-28')
        });
        expect(safeDelete).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
        expect(res).toEqual([]);

        jest.useRealTimers();
    });

    it('Should delete explorer after grace period has elapsed', async () => {
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-29'));

        load([makeExplorer({ workspace: { update, deleteAfter: new Date('2023-12-28'), userId: 42 } })]);

        const res = await removeExpiredExplorers();

        expect(safeDelete).toHaveBeenCalledWith({ deleteSubscription: true });
        expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-1', {
            workspaceId: 1,
            from: new Date(0),
            to: new Date()
        });
        expect(enqueue).toHaveBeenCalledWith('deleteWorkspace', 'deleteWorkspace-1', { workspaceId: 1 });
        expect(res).toEqual(['slug']);

        jest.useRealTimers();
    });

    it('Should skip explorer still in grace period', async () => {
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-27'));

        load([makeExplorer({ workspace: { update, deleteAfter: new Date('2023-12-28'), userId: 42 } })]);

        const res = await removeExpiredExplorers();

        expect(safeDelete).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
        expect(res).toEqual([]);

        jest.useRealTimers();
    });

    it('Should skip explorer not yet expired', async () => {
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-26'));

        load([makeExplorer({ createdAt: new Date('2023-12-25') })]);

        const res = await removeExpiredExplorers();

        expect(safeDelete).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
        expect(res).toEqual([]);

        jest.useRealTimers();
    });

    describe('when the explorer changes between the load and the action', () => {
        afterEach(() => jest.useRealTimers());

        // What the migration to the free plan leaves behind: plan without expiry, flags cleared, new owner
        const keptOnStarter = (explorer) => ({
            ...explorer,
            isDemo: false,
            stripeSubscription: { stripeId: null, stripePlan: { capabilities: {} } },
            workspace: { update, deleteAfter: null, pendingDeletion: false, userId: 99 }
        });

        it('Should not hide an explorer the user kept on a plan without expiry', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2023-12-26'));
            load([makeExplorer()], keptOnStarter);

            const res = await removeExpiredExplorers();

            expect(update).not.toHaveBeenCalled();
            expect(safeDelete).not.toHaveBeenCalled();
            expect(res).toEqual([]);
        });

        it('Should not delete an explorer the user kept after the grace period was set', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2023-12-29'));
            load([makeExplorer({ workspace: { update, deleteAfter: new Date('2023-12-28'), userId: 42 } })], keptOnStarter);

            const res = await removeExpiredExplorers();

            expect(safeDelete).not.toHaveBeenCalled();
            expect(db.skipDripEmailsForExplorer).not.toHaveBeenCalled();
            expect(enqueue).not.toHaveBeenCalled();
            expect(res).toEqual([]);
        });

        it('Should not delete an explorer that is no longer a demo', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2023-12-29'));
            load(
                [makeExplorer({ workspace: { update, deleteAfter: new Date('2023-12-28'), userId: 42 } })],
                (explorer) => ({ ...explorer, isDemo: false })
            );

            const res = await removeExpiredExplorers();

            expect(safeDelete).not.toHaveBeenCalled();
            expect(enqueue).not.toHaveBeenCalled();
            expect(res).toEqual([]);
        });

        it('Should not delete an explorer whose workspace now belongs to another user', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2023-12-29'));
            load(
                [makeExplorer({ workspace: { update, deleteAfter: new Date('2023-12-28'), userId: 42 } })],
                (explorer) => ({ ...explorer, workspace: { ...explorer.workspace, userId: 99 } })
            );

            const res = await removeExpiredExplorers();

            expect(safeDelete).not.toHaveBeenCalled();
            expect(enqueue).not.toHaveBeenCalled();
            expect(res).toEqual([]);
        });

        it('Should not delete an explorer that was already deleted', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2023-12-29'));
            load([makeExplorer({ workspace: { update, deleteAfter: new Date('2023-12-28'), userId: 42 } })], () => null);

            const res = await removeExpiredExplorers();

            expect(safeDelete).not.toHaveBeenCalled();
            expect(res).toEqual([]);
        });

        it('Should not delete an explorer whose new plan lasts longer than its age', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2023-12-29'));
            load(
                [makeExplorer({ workspace: { update, deleteAfter: new Date('2023-12-28'), userId: 42 } })],
                (explorer) => ({ ...explorer, stripeSubscription: { stripePlan: { capabilities: { expiresAfter: 90 } } } })
            );

            const res = await removeExpiredExplorers();

            expect(safeDelete).not.toHaveBeenCalled();
            expect(res).toEqual([]);
        });

        it('Should still process the other explorers after skipping one', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2023-12-29'));
            const grace = { update, deleteAfter: new Date('2023-12-28'), userId: 42 };
            load(
                [
                    makeExplorer({ id: 7, workspaceId: 1, slug: 'kept', workspace: grace }),
                    makeExplorer({ id: 8, workspaceId: 2, slug: 'expired', workspace: grace })
                ],
                (explorer) => explorer.id === 7 ? keptOnStarter(explorer) : explorer
            );

            const res = await removeExpiredExplorers();

            expect(safeDelete).toHaveBeenCalledTimes(1);
            expect(res).toEqual(['expired']);
        });
    });
});
