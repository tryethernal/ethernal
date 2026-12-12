require('../mocks/lib/queue');

const { Op } = require('sequelize');
const { Workspace, StripeSubscription } = require('../mocks/models');
const { enqueue } = require('../../lib/queue');

const enforceDataRetentionForWorkspace = require('../../jobs/enforceDataRetentionForWorkspace');

beforeEach(() => jest.clearAllMocks());

describe('enforceDataRetentionForWorkspace', () => {
    it('Should enqueue resetWorkspace tasks with the data retention limit', (done) => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([{ dataRetentionLimit: 7, id: 1, explorer: null, user: { isPremium: false } }]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([
            {
                stripePlan: {
                    slug: 'explorer-150',
                    capabilities: { dataRetention: 7 }
                },
                explorer: { workspace: { id: 2 }}
            },
            {
                stripePlan: {
                    slug: 'explorer-150',
                    capabilities: { dataRetention: 0 },
                    explorer: { workspace: { id: 3 }}
                }
            }
        ]);
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-15'));

            enforceDataRetentionForWorkspace()
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-1', {
                    workspaceId: 1,
                    from: new Date(0),
                    to: new Date('2023-12-08')
                });
                expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-2', {
                    workspaceId: 2,
                    from: new Date(0),
                    to: new Date('2023-12-08')
                });
                done();
            });
    });

    it('Should never enqueue a reset for a premium user, even if the workspace still carries a limit', async () => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([
            { dataRetentionLimit: 7, id: 20, explorer: null, user: { isPremium: true } },
            { dataRetentionLimit: 7, id: 21, explorer: null, user: { isPremium: false } }
        ]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([]);
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-15'));

        await enforceDataRetentionForWorkspace();

        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-21', {
            workspaceId: 21,
            from: new Date(0),
            to: new Date('2023-12-08')
        });
    });

    it('Should cap a free user\'s private workspace at 7 days even when it was saved with no limit (0)', async () => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([
            { dataRetentionLimit: 0, public: false, id: 30, explorer: null, user: { isPremium: false } }
        ]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([]);
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-15'));

        await enforceDataRetentionForWorkspace();

        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-30', {
            workspaceId: 30,
            from: new Date(0),
            to: new Date('2023-12-08')
        });
    });

    it('Should keep 7 days for a free user\'s private workspace saved with a shorter limit (1)', async () => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([
            { dataRetentionLimit: 1, public: false, id: 31, explorer: null, user: { isPremium: false } }
        ]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([]);
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-15'));

        await enforceDataRetentionForWorkspace();

        expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-31', {
            workspaceId: 31,
            from: new Date(0),
            to: new Date('2023-12-08')
        });
    });

    it('Should honour a longer limit saved on a free user\'s private workspace', async () => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([
            { dataRetentionLimit: 30, public: false, id: 32, explorer: null, user: { isPremium: false } }
        ]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([]);
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-15'));

        await enforceDataRetentionForWorkspace();

        expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-32', {
            workspaceId: 32,
            from: new Date(0),
            to: new Date('2023-11-15')
        });
    });

    it('Should never enqueue a reset for a premium user\'s private workspace, whatever limit is saved', async () => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([
            { dataRetentionLimit: 0, public: false, id: 33, explorer: null, user: { isPremium: true } },
            { dataRetentionLimit: 7, public: false, id: 34, explorer: null, user: { isPremium: true } }
        ]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([]);

        await enforceDataRetentionForWorkspace();

        expect(enqueue).not.toHaveBeenCalled();
    });

    it('Should select private workspaces whatever their saved limit, and keep public ones to those with a limit', async () => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([]);

        await enforceDataRetentionForWorkspace();

        const { where } = Workspace.findAll.mock.calls[0][0];
        expect(where[Op.or]).toEqual([{ dataRetentionLimit: { [Op.gt]: 0 } }, { public: false }]);
        expect(where['$explorer$']).toBeNull();
    });

    it('Should load the owner of each private workspace, to know its plan', async () => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([]);

        await enforceDataRetentionForWorkspace();

        const { include } = Workspace.findAll.mock.calls[0][0];
        expect(include).toContainEqual(expect.objectContaining({ association: 'user', attributes: ['id', 'plan'] }));
    });

    it('Should not call the resetWorkspace function', (done) => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([
            {
                stripePlan: {
                    slug: 'explorer-150',
                    capabilities: { dataRetention: 0 }
                },
                explorer: { workspace: { id: 2 }}
            },
            {
                stripePlan: {
                    slug: 'explorer-150',
                    capabilities: { dataRetention: 0 },
                    explorer: { workspace: { id: 3 }}
                }
            }
        ]);

        enforceDataRetentionForWorkspace({ data: { workspaceId: 123 }})
            .then(() => {
                expect(enqueue).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should enqueue a 7-day cap for free/demo plan explorers', (done) => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([
            {
                stripePlan: { slug: 'free', capabilities: { dataRetention: 0 } },
                explorer: { workspace: { id: 10 } }
            },
            {
                stripePlan: { slug: 'demo', capabilities: { dataRetention: 0 } },
                explorer: { workspace: { id: 11 } }
            }
        ]);
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-15'));

        enforceDataRetentionForWorkspace()
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-10', {
                    workspaceId: 10,
                    from: new Date(0),
                    to: new Date('2023-12-08')
                });
                expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-11', {
                    workspaceId: 11,
                    from: new Date(0),
                    to: new Date('2023-12-08')
                });
                done();
            });
    });

    it('Should NOT cap paid explorers on a dataRetention=0 plan', (done) => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([
            {
                stripePlan: { slug: 'explorer-150', capabilities: { dataRetention: 0 } },
                explorer: { workspace: { id: 99 } }
            }
        ]);

        enforceDataRetentionForWorkspace()
            .then(() => {
                expect(enqueue).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should not crash when a paid subscription has no linked explorer', (done) => {
        jest.spyOn(Workspace, 'findAll').mockResolvedValueOnce([]);
        jest.spyOn(StripeSubscription, 'findAll').mockResolvedValueOnce([
            {
                stripePlan: { slug: 'explorer-150', capabilities: { dataRetention: 7 } },
                explorer: null
            },
            {
                stripePlan: { slug: 'free', capabilities: { dataRetention: 0 } },
                explorer: { workspace: { id: 12 } }
            }
        ]);
        jest.useFakeTimers()
            .setSystemTime(new Date('2023-12-15'));

        enforceDataRetentionForWorkspace()
            .then(() => {
                expect(enqueue).toHaveBeenCalledWith('workspaceReset', 'workspaceReset-12', {
                    workspaceId: 12,
                    from: new Date(0),
                    to: new Date('2023-12-08')
                });
                done();
            });
    });
});
