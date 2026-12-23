require('../mocks/lib/logger');
const { BlockBackfill, Explorer } = require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/middlewares/workspaceAuth');

const db = require('../../lib/firebase');
const workspaceAuthMiddleware = require('../../middlewares/workspaceAuth');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/status';

describe(`GET /`, () => {
    beforeEach(() => jest.clearAllMocks());

    it('Should return statuses', (done) => {
        workspaceAuthMiddleware.mockImplementationOnce((req, res, next) => {
            req.query.authenticated = true;
            req.query.workspace = {
                integrityCheckStartBlockNumber: 0,
                integrityCheck: {
                    status: 'healthy',
                    block: { number: 1 },
                    updatedAt: new Date()
                },
                rpcHealthCheck: {
                    isReachable: true,
                    updatedAt: new Date()
                },
                authenticated: true
            };
            next();
        });

        request.get(BASE_URL)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    syncStatus: 'healthy',
                    latestCheckedBlock: 1,
                    latestCheckedAt: expect.anything(),
                    startingBlock: 0,
                    isRpcReachable: true,
                    rpcHealthCheckedAt: expect.anything()
                });
                done();
            });
    });

    it('Should return a 404 if statusPage not enabled and not authenticated', (done) => {
        workspaceAuthMiddleware.mockImplementationOnce((req, res, next) => {
            req.query.workspace = { statusPageEnabled: false, authenticated: false }
            next();
        });

        request.get(BASE_URL)
            .expect(404)
            .then(_ => done());
    });

    it('Should return a 400 if no status are enabled', (done) => {
        workspaceAuthMiddleware.mockImplementationOnce((req, res, next) => {
            req.query.workspace = { statusPageEnabled: true, rpcHealthCheckEnabled: false, integrityCheckStartBlockNumber: null, authenticated: true }
            next();
        });

        request.get(BASE_URL)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Status is not available on this workspace');
                done();
            });
    });

    it('Should return only integrity check', (done) => {
        workspaceAuthMiddleware.mockImplementationOnce((req, res, next) => {
            req.query.workspace = {
                statusPageEnabled: true,
                rpcHealthCheckEnabled: false,
                integrityCheckStartBlockNumber: 0,
                integrityCheck: {
                    status: 'healthy',
                    block: { number: 1 },
                    updatedAt: new Date()
                }
            };
            next();
        });

        request.get(BASE_URL)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    syncStatus: 'healthy',
                    latestCheckedBlock: 1,
                    latestCheckedAt: expect.anything(),
                    startingBlock: 0
                });
                done();
            });
    });

    it('Should return only healthcheck', (done) => {
        workspaceAuthMiddleware.mockImplementationOnce((req, res, next) => {
            req.query.workspace = {
                statusPageEnabled: true,
                rpcHealthCheckEnabled: true,
                integrityCheckStartBlockNumber: null,
                rpcHealthCheck: {
                    isReachable: true,
                    updatedAt: new Date()
                }
            };
            next();
        });

        request.get(BASE_URL)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    isRpcReachable: true,
                    rpcHealthCheckedAt: expect.anything()
                });
                done();
            });
    });

    const row = { fromBlock: 1, toBlock: 3000, nextBlock: 1001, missingBlocks: 1, status: 'pending' };
    const workspaceWithHealthCheck = (req, res, next) => {
        req.query.workspace = { id: 1, statusPageEnabled: true, rpcHealthCheckEnabled: true };
        next();
    };

    it.each([
        ['pending', true, 'pending'],
        ['pending', false, 'paused'],
        ['incomplete', false, 'incomplete']
    ])('Should return the latest requested range (%s, syncing: %s) as %s', async (status, shouldSync, expected) => {
        workspaceAuthMiddleware.mockImplementationOnce(workspaceWithHealthCheck);
        BlockBackfill.findOne.mockResolvedValueOnce({ ...row, status });
        Explorer.findOne = jest.fn().mockResolvedValue({ shouldSync });

        const { body } = await request.get(BASE_URL).expect(200);

        expect(body.backfill).toEqual({ from: 1, to: 3000, nextBlock: 1001, missingBlocks: 1, status: expected });
        expect(BlockBackfill.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 1 } }));
    });
});
