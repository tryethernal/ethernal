require('../mocks/lib/queue');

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
