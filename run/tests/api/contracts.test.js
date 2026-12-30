jest.mock('ioredis');
jest.mock('@sentry/node');
require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/lock');
require('../mocks/lib/firebase');
require('../mocks/lib/crypto');
require('../mocks/lib/processContractVerification');
require('../mocks/lib/utils');
require('../mocks/middlewares/workspaceAuth');
require('../mocks/middlewares/auth');
const db = require('../../lib/firebase');
const workspaceAuthMiddleware = require('../../middlewares/workspaceAuth');
const Lock = require('../../lib/lock');
const processContractVerification = require('../../lib/processContractVerification');
const verifierParams = require('../../lib/verifierParams');

const supertest = require('supertest');
const app = require('../../app');
const request = supertest(app);

const BASE_URL = '/api/contracts';

beforeEach(() => jest.clearAllMocks());

describe(`GET ${BASE_URL}/verified`, () => {
    it('Should return a paginated list of verified contracts', (done) => {
        jest.spyOn(db, 'getVerifiedContracts').mockResolvedValueOnce([{
            address: '0x123',
            name: 'Ethernal',
            symbol: 'ETH',
            decimals: 18,
            totalSupply: '1000000000000000000'
        }]);
        request.get(`${BASE_URL}/verified?workspace=My+Workspace`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ items: [{
                    address: '0x123',
                    name: 'Ethernal',
                    symbol: 'ETH',
                    decimals: 18,
                    totalSupply: '1000000000000000000'
                }] });
                done();
            });
    });
});

describe(`GET ${BASE_URL}/sourceCode`, () => {
    it('Should return if cannot find contract', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ id: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId')
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null);

        request.get(`${BASE_URL}/sourceCode?address=0xabc&apikey=1`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "0",
                    message: "KO",
                });
                done();
            });
    });

    it('Should retry if cannot find contract immediately', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ id: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId')
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: 1, verification: { sources: [] }});

        request.get(`${BASE_URL}/sourceCode?address=0xabc&apikey=1`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "0",
                    message: "KO",
                });
                done();
            });
    });

    it('Should throw an error if no explorer', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(null);

        request.get(`${BASE_URL}/sourceCode?address=0xabc&apikey=1`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "0",
                    message: "OK",
                    result: `Request failed: Could not find explorer. If you are using the apiKey param, make sure it is correct.`
                });
                done();
            });
    });

    it('Should return if contract is not verified', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValueOnce({ id: 1 });

        request.get(`${BASE_URL}/sourceCode?address=0xabc&apikey=1`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "0",
                    message: "KO"
                });
                done();
            });
    });

    it('Should return verification info', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValueOnce({
            id: 1,
            abi: 'abi',
            name: 'name',
            verification: {
                sources: [{ content: 'code' }],
                compilerVersion: 'version',
                runs: 1,
                constructorArguments: '1234',
                evmVersion: '1234'
            }
        });

        request.get(`${BASE_URL}/sourceCode?address=0xabc&apikey=1`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "1",
                    message: "OK",
                    result: [
                        {
                            SourceCode: 'code',
                            ABI: 'abi',
                            ContractName: 'name',
                            CompilerVersion: 'version',
                            OptimizationUsed: "1",
                            Runs: 1,
                            ConstructorArguments: '1234',
                            EVMVersion: '1234'
                        }
                    ]
                });
                done();
            });
    });
});

describe(`POST ${BASE_URL}/verify`, () => {
    it.each([['unknown'], ['constructor'], [['solidity-single-file']]])('Should reject an unsupported source format (%j)', async codeformat => {
        const { body } = await request.post(`${BASE_URL}/verify`)
            .send({ sourceCode: 'a', contractaddress: '0xabc', compilerversion: '0.8.0', contractname: 'A', codeformat })
            .expect(400);

        expect(body).toEqual({ status: '0', message: 'NOTOK', result: 'Unsupported source format. Use solidity-single-file or solidity-standard-json-input.' });
        expect(processContractVerification).not.toHaveBeenCalled();
    });

    it('Should verify against the resolved explorer', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({
            id: 1,
            workspaceId: 1,
            workspace: { id: 1, name: 'ethernal', public: true },
            stripeSubscription: {},
            admin: { firebaseUserId: '123' }
        });
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValueOnce({ id: 1 });
        const formatter = jest.spyOn(verifierParams, 'solidity-single-file')
            .mockReturnValueOnce({ publicExplorerParams: { workspaceId: 2 } });

        request.post(`${BASE_URL}/verify`)
            .send({
                sourceCode: 'a',
                contractaddress: '0xabc',
                apikey: 'ethernal',
                compilerversion: '0.8.0',
                contractname: 'Ethernal',
                codeformat: 'solidity-single-file'
            })
            .expect(200)
            .then(() => {
                expect(processContractVerification).toHaveBeenCalledWith(db, {
                    publicExplorerParams: expect.objectContaining({ workspaceId: 1 })
                }, { signal: expect.any(AbortSignal) });
                formatter.mockRestore();
                done();
            });
    });

    it('Should throw an error if no explorer', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/verify`)
            .send({
                sourceCode: 'a',
                contractaddress: '0xabc',
                apikey: 'ethernal',
                compilerversion: '0.8.0',
                constructorArguements: '',
                contractname: 'Ethernal'
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "0",
                    message: "OK",
                    result: `Contract verification failed: Could not find explorer. If you are using the apiKey param, make sure it is correct.`
                });
                done();
            });
    });

    it('Should throw an error if no contract', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ id: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId')
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null);

        request.post(`${BASE_URL}/verify`)
            .send({
                sourceCode: 'a',
                contractaddress: '0xabc',
                apikey: 'ethernal',
                compilerversion: '0.8.0',
                constructorArguements: '',
                contractname: 'Ethernal'
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "0",
                    message: "OK",
                    result: `Contract verification failed: Unable to locate contract. Please try running the verification command again.`
                });
                done();
            });
    });

    it('Should re check if no contract immediately', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ id: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId')
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: 1, verification: { exactMatch: true } });

        request.post(`${BASE_URL}/verify`)
            .send({
                sourceCode: 'a',
                contractaddress: '0xabc',
                apikey: 'ethernal',
                compilerversion: '0.8.0',
                constructorArguements: '',
                contractname: 'Ethernal.sol:Ethernal'
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "1",
                    message: "OK",
                    result: "Already Verified"
                });
                done();
            });
    });

    it('Should send back a message if contract already verified', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ id: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValueOnce({ id: 1, verification: { exactMatch: true } });

        request.post(`${BASE_URL}/verify`)
            .send({
                sourceCode: 'a',
                contractaddress: '0xabc',
                apikey: 'ethernal',
                compilerversion: '0.8.0',
                constructorArguements: '',
                contractname: 'Ethernal'
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "1",
                    message: "OK",
                    result: `Already Verified`
                });
                done();
            });
    });

    it('Should throw an error if the contract is being verified', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ id: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValueOnce({ id: 1 });
        Lock.mockImplementationOnce(() => ({
            acquire: jest.fn().mockResolvedValue(false)
        }));

        request.post(`${BASE_URL}/verify`)
            .send({
                sourceCode: 'a',
                contractaddress: '0xabc',
                codeformat: 'solidity-single-file',
                apikey: 'ethernal',
                compilerversion: '0.8.0',
                constructorArguements: '',
                contractname: 'Ethernal.sol:Ethernal'
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "0",
                    message: "OK",
                    result: `Contract verification failed: There is already an ongoing verification for this contract.`
                });
                done();
            });
    });

    it('Should return a success message if contract has been verified successfully', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ id: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValueOnce({ id: 1 });
        Lock.mockImplementationOnce(() => ({
            acquire: jest.fn().mockResolvedValue(true),
            release: jest.fn().mockResolvedValue(true)
        }));
        processContractVerification.mockResolvedValueOnce({ verificationSucceded: true });
        jest.mock('../../lib/verifierParams', () => ({
            solidityStandardJsonInput: jest.fn().mockReturnValue({})
        }));

        request.post(`${BASE_URL}/verify`)
            .send({
                sourceCode: JSON.stringify({ sources: {}, settings: {} }),
                contractaddress: '0xabc',
                apikey: 'ethernal',
                compilerversion: '0.8.0',
                constructorArguements: '',
                contractname: 'Ethernal.sol:Ethernal',
                codeformat: 'solidity-standard-json-input'
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "1",
                    message: "OK",
                    result: expect.any(String)
                });
                done();
            });
    });

    it('Should accept single file format', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ id: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValueOnce({ id: 1 });
        Lock.mockImplementationOnce(() => ({
            acquire: jest.fn().mockResolvedValue(true),
            release: jest.fn().mockResolvedValue(true)
        }));
        processContractVerification.mockResolvedValueOnce({ verificationSucceded: true });
        jest.mock('../../lib/verifierParams', () => ({
            soliditySingleFile: jest.fn().mockReturnValue({})
        }));

        request.post(`${BASE_URL}/verify`)
            .send({
                sourceCode: 'a',
                contractaddress: '0xabc',
                apikey: 'ethernal',
                compilerversion: '0.8.0',
                constructorArguements: '',
                contractname: 'Ethernal.sol:Ethernal',
                codeformat: 'solidity-single-file',
                optimizationRuns: 1,
                evmVersion: 'cancun'
            })
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({
                    status: "1",
                    message: "OK",
                    result: expect.any(String)
                });
                done();
            });
    });
});

describe(`GET ${BASE_URL}/:address/stats`, () => {
    it('Should return stats with 200 status code', (done) => {
        jest.spyOn(db, 'getTokenStats').mockResolvedValue({ total: 1, items: [{ address: 'Ox123' }]});
        request.get(`${BASE_URL}/0x123/stats?workspace=My+Workspace`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ total: 1, items: [{ address: 'Ox123' }]});
                done();
            });
    });
});

describe(`GET ${BASE_URL}/:address/logs`, () => {
    it('Should refuse a signature that is not a single string', (done) => {
        const getContractLogs = jest.spyOn(db, 'getContractLogs');
        getContractLogs.mockClear();

        request.get(`${BASE_URL}/0x123/logs?signature=0x1&signature=0x2&firebaseUserId=123&workspace=My+Workspace`)
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Invalid signature.');
                expect(getContractLogs).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should fail if no contract at address', (done) => {
        jest.spyOn(db, 'getContractLogs').mockResolvedValueOnce({ total: 0, items: [] });
        request.get(`${BASE_URL}/0x123/logs?signature=0x456&firebaseUserId=123&workspace=My+Workspace`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ total: 0, items: []});
                done();
            });
    });

    it('Should return logs with 200 status code', (done) => {
        jest.spyOn(db, 'getContractLogs').mockResolvedValue({ total: 1, items: [{ address: 'Ox123' }]});
        request.get(`${BASE_URL}/0x123/logs?signature=0x456&firebaseUserId=123&workspace=My+Workspace`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ total: 1, items: [{ address: 'Ox123' }]});
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:address/watchedPaths`, () => {
    /**
     * Makes the next request pass the workspace middleware with the given ownership.
     * @param {boolean} authenticated - Whether the caller is the workspace owner
     * @returns {jest.Mock} The workspace middleware mock
     */
    const mockAuthorization = (authenticated) => workspaceAuthMiddleware.mockImplementationOnce((req, res, next) => {
        req.query.firebaseUserId = 'owner-uid';
        req.query.workspace = { id: 7, name: 'Owner Workspace' };
        req.query.authenticated = authenticated;
        next();
    });

    it('Should update the watchedPaths field for the owner', (done) => {
        mockAuthorization(true);

        request.post(`${BASE_URL}/0x123/watchedPaths`)
            .send({ data: { workspace: 'Owner Workspace', address: '0x123', watchedPaths: JSON.stringify([]) }})
            .expect(200)
            .then(() => {
                expect(db.storeContractData).toHaveBeenCalledWith('owner-uid', 'Owner Workspace', '0x123', {
                    watchedPaths: "[]"
                });
                done();
            });
    });

    it('Should use the authorized user and workspace, not the ones in the request body', (done) => {
        mockAuthorization(true);

        request.post(`${BASE_URL}/0x123/watchedPaths`)
            .send({ data: { firebaseUserId: 'victim-uid', workspace: 'Victim Workspace', watchedPaths: JSON.stringify([]) }})
            .expect(200)
            .then(() => {
                expect(db.storeContractData).toHaveBeenCalledTimes(1);
                expect(db.storeContractData).toHaveBeenCalledWith('owner-uid', 'Owner Workspace', '0x123', {
                    watchedPaths: "[]"
                });
                done();
            });
    });

    it('Should return 404 and not write when the caller is not the owner', (done) => {
        mockAuthorization(false);

        request.post(`${BASE_URL}/0x123/watchedPaths`)
            .send({ data: { workspace: 'Owner Workspace', watchedPaths: JSON.stringify([]) }})
            .expect(404)
            .then(() => {
                expect(db.storeContractData).not.toHaveBeenCalled();
                done();
            });
    });
});

describe(`GET ${BASE_URL}/processable`, () => {
    it('Should return contracts with 200 status code', (done) => {
        jest.spyOn(db, 'getUnprocessedContracts').mockResolvedValue([{ address: '0x123' }]);
        request.get(`${BASE_URL}/processable?firebaseUserId=123&workspace=My+Workspace`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual([{ address: '0x123' }]);
                expect(db.getUnprocessedContracts).toHaveBeenCalledWith('123', 'My Workspace');
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:address`, () => {
    it('Should store contract data and return 200 status code', (done) => {
        db.canUserSyncContract.mockResolvedValue(true);
        request.post(`${BASE_URL}/0x123`)
            .send({ data: { workspace: 'My Workspace', address: '0x123', name: 'My Contract', invalid: 'data', abi: null }})
            .expect(200)
            .then(() => {
                expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', {
                    address: '0x123',
                    name: 'My Contract'
                });
                done();
            });
    });

    it('Should fail with an error message if user cannot sync', (done) => {
        db.canUserSyncContract.mockResolvedValue(false);
        request.post(`${BASE_URL}/0x123`)
            .send({ data: { workspace: 'My Workspace', address: '0x123', name: 'My Contract', invalid: 'data', abi: null }})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Free plan users are limited to 10 synced contracts. Upgrade to our Premium plan to sync more.')
                expect(db.storeContractData).not.toHaveBeenCalledWith();
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:address/tokenProperties`, () => {
    it('Should set token properties and return 200 status code', (done) => {
        const properties = {
            patterns: [],
            tokenSymbol: 'ETL',
            tokenDecimals: 18,
            tokenName: 'Ethernal',
            totalSupply: '100000',
            has721Metadata: false,
            has721Enumerable: false
        };
        db.getWorkspaceByNameAuth.mockResolvedValue({ id: 1 });
        db.getWorkspaceContract.mockResolvedValue({ patterns: [] });
        request.post(`${BASE_URL}/0x123/tokenProperties`)
            .send({ data: { workspace: 'My Workspace', properties }})
            .expect(200)
            .then(() => {
                expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', {
                    ...properties,
                    processed: true
                });
                done();
            });
    });

    it('Should merge token patterns and return 200 status code', (done) => {
        const properties = {
            patterns: ['erc20', 'proxy']
        };
        db.getWorkspaceByNameAuth.mockResolvedValue({ id: 1 });
        db.getWorkspaceContract.mockResolvedValue({ patterns: ['erc20'] });
        request.post(`${BASE_URL}/0x123/tokenProperties`)
            .send({ data: { workspace: 'My Workspace', properties }})
            .expect(200)
            .then(() => {
                expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', {
                    ...properties,
                    processed: true
                });
                done();
            });
    });

    it('Should fail if the contract does not exists', (done) => {
        db.getWorkspaceByNameAuth.mockResolvedValue({ id: 1 });
        db.getWorkspaceContract.mockResolvedValue(null);
        request.post(`${BASE_URL}/0x123/tokenProperties`)
            .send({ data: { workspace: 'My Workspace', tokenProperties: { symbol: 'ETL', decimals: 18, name: 'Ethernal' }}})
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual(`Could not find contract at this address.`)
                expect(db.storeContractData).not.toHaveBeenCalled();
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:address/remove`, () => {
    it('Should return 200 status code', (done) => {
        request.post(`${BASE_URL}/0x123/remove`)
            .send({ data: { workspace: 'My Workspace' }})
            .expect(200)
            .then(() => {
                expect(db.removeContract).toHaveBeenCalledWith('123', 'My Workspace', '0x123');
                done();
            });
    });
});

describe(`POST ${BASE_URL}/:address/verify`, () => {
    it('Should return 200 status code', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ userId: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContract')
            .mockResolvedValueOnce({ address: '0x123' })
            .mockResolvedValueOnce({ address: '0x123' });
        processContractVerification.mockResolvedValueOnce({ verificationSucceded: true });

        request.post(`${BASE_URL}/0x123/verify`)
            .send({
                explorerSlug: 'ethernal',
                compilerVersion: '0.8.0',
                code: {},
                contractName: 'Ethernal'
            })
            .expect(200)
            .then(() => {
                expect(processContractVerification).toHaveBeenCalledWith(db, {
                    publicExplorerParams: { userId: 1, workspaceId: 1, workspace: { id: 1, public: true } },
                    contractAddress: '0x123',
                    compilerVersion: '0.8.0',
                    code: {},
                    contractName: 'Ethernal'
                }, { signal: expect.anything() });
                done();
            });
    });

    it('Should return 400 if explorer does not exist', (done) => {
        request.post(`${BASE_URL}/0x123/verify`)
            .send({
                explorerSlug: 'ethernal',
                compilerVersion: '0.8.0',
                code: {},
                contractName: 'Ethernal'
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual("Could not find explorer, make sure you passed the correct slug.");
                done();
            });
    });

    it('Should refuse an explorerSlug that is not a string, without looking it up', async () => {
        for (const explorerSlug of [['public', 'private'], { in: ['private'] }, 42]) {
            const { status, text } = await request.post(`${BASE_URL}/0x123/verify`)
                .send({ explorerSlug, compilerVersion: '0.8.0', code: {}, contractName: 'Ethernal' });

            expect(status).toEqual(400);
            expect(text).toEqual('Could not find explorer, make sure you passed the correct slug.');
        }
        expect(db.getPublicExplorerParamsBySlug).not.toHaveBeenCalled();
        expect(processContractVerification).not.toHaveBeenCalled();
    });

    it('Should return 400 if contract does not exist', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ userId: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        request.post(`${BASE_URL}/0x123/verify`)
            .send({
                explorerSlug: 'ethernal',
                compilerVersion: '0.8.0',
                code: {},
                contractName: 'Ethernal'
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual("Couldn't find contract at address 0x123");
                done();
            });
    });

    it.skip('Should return 400 if contract has already been verified', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ userId: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContract').mockResolvedValueOnce({ address: '0x123', verificationStatus: 'success' });

        request.post(`${BASE_URL}/0x123/verify`)
            .send({
                explorerSlug: 'ethernal',
                compilerVersion: '0.8.0',
                code: {},
                contractName: 'Ethernal'
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Contract has already been verified.');
                done();
            });
    });

    xit('Should return 400 if contract is already being verified', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ userId: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContract').mockResolvedValueOnce({ address: '0x123', verificationStatus: 'pending' });

        request.post(`${BASE_URL}/0x123/verify`)
            .send({
                explorerSlug: 'ethernal',
                compilerVersion: '0.8.0',
                code: {},
                contractName: 'Ethernal'
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('There already is an ongoing verification for this contract.');
                done();
            });
    });

    it('Should return 400 if verification failed', (done) => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValueOnce({ userId: 1, workspaceId: 1, workspace: { id: 1, public: true } });
        jest.spyOn(db, 'getContract').mockResolvedValueOnce({ address: '0x123' });
        processContractVerification.mockResolvedValueOnce({ verificationSucceded: false, reason: 'Wrong code' });

        request.post(`${BASE_URL}/0x123/verify`)
            .send({
                explorerSlug: 'ethernal',
                compilerVersion: '0.8.0',
                code: {},
                contractName: 'Ethernal'
            })
            .expect(400)
            .then(({ text }) => {
                expect(text).toEqual('Wrong code');
                done();
            });
    });
});

describe(`GET ${BASE_URL}/:address`, () => {
    it('Should return 200 status code', (done) => {
        jest.spyOn(db, 'getWorkspaceContract').mockResolvedValue({ address: '0x123' });
        request.get(`${BASE_URL}/0x123`)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ address: '0x123' });
                expect(db.getWorkspaceContract).toHaveBeenCalledWith(1, '0x123');
                done();
            });
    });
});

describe(`GET ${BASE_URL}`, () => {
    it('Should return 200 status code', (done) => {
        jest.spyOn(db, 'getWorkspaceContracts').mockResolvedValue({ items: [{ address: '0x123' }], total: 10 });
        request.get(BASE_URL)
            .expect(200)
            .then(({ body }) => {
                expect(body).toEqual({ items: [{ address: '0x123' }], total: 10 });
                expect(db.getWorkspaceContracts).toHaveBeenCalledWith(1, undefined, undefined, undefined, undefined, undefined);
                done();
            });
    });
});

describe('Explorer resolution of the verification endpoints', () => {
    const PUBLIC_EXPLORER = {
        id: 5,
        name: 'My Chain',
        slug: 'mychain',
        userId: 3,
        workspaceId: 7,
        stripeSubscription: { id: 1 },
        workspace: { id: 7, name: 'my-workspace', public: true },
        admin: { firebaseUserId: 'uid-admin' }
    };
    const VERIFIED_CONTRACT = {
        id: 1,
        name: 'Ethernal',
        abi: [{ type: 'function', name: 'foo' }],
        verification: { sources: [{ content: 'contract Ethernal {}' }], compilerVersion: '0.8.0', runs: 200, constructorArguments: '', evmVersion: 'paris', libraries: {} }
    };

    beforeEach(() => {
        process.env.APP_DOMAIN = 'ethernal.com';
        ['getPublicExplorerParamsBySlug', 'getPublicExplorerParamsByDomain', 'getWorkspaceByNameAuth', 'getContractByWorkspaceId'].forEach(name => db[name].mockReset());
        db.getWorkspaceByNameAuth.mockResolvedValue({ id: 7, name: 'my-workspace', public: true });
    });

    afterAll(() => {
        delete process.env.APP_DOMAIN;
    });

    describe('legacy resolution stays first (public explorers only)', () => {
        it('Should resolve the apikey before the host on a <slug>.APP_DOMAIN host, without the subscription checks of the fallback', async () => {
            db.getPublicExplorerParamsByDomain.mockResolvedValue(null);
            db.getPublicExplorerParamsBySlug.mockResolvedValue({ id: 1, workspaceId: 1, workspace: { id: 1, public: true } });
            db.getContractByWorkspaceId.mockResolvedValue(VERIFIED_CONTRACT);

            const { body } = await request.get(`${BASE_URL}/sourceCode`)
                .set('X-Forwarded-Host', 'hostslug.ethernal.com')
                .query({ address: '0xABC', apikey: 'keyslug' })
                .expect(200);

            expect(body.status).toBe('1');
            expect(db.getPublicExplorerParamsByDomain).toHaveBeenCalledWith('hostslug.ethernal.com');
            expect(db.getPublicExplorerParamsBySlug).toHaveBeenCalledTimes(1);
            expect(db.getPublicExplorerParamsBySlug).toHaveBeenCalledWith('keyslug');
            expect(db.getWorkspaceByNameAuth).not.toHaveBeenCalled();
            expect(db.getContractByWorkspaceId).toHaveBeenCalledWith(1, '0xabc');
        });

        it('Should resolve a custom domain from the forwarded host first', async () => {
            db.getPublicExplorerParamsByDomain.mockResolvedValue({ id: 2, workspaceId: 2, workspace: { id: 2, public: true } });
            db.getContractByWorkspaceId.mockResolvedValue(VERIFIED_CONTRACT);

            const { body } = await request.get(`${BASE_URL}/getabi`)
                .set('X-Forwarded-Host', 'explorer.example.org')
                .query({ address: '0xabc' })
                .expect(200);

            expect(body).toEqual({ status: '1', message: 'OK', result: JSON.stringify(VERIFIED_CONTRACT.abi) });
            expect(db.getPublicExplorerParamsByDomain).toHaveBeenCalledWith('explorer.example.org');
            expect(db.getPublicExplorerParamsBySlug).not.toHaveBeenCalled();
            expect(db.getWorkspaceByNameAuth).not.toHaveBeenCalled();
        });

        it('Should keep the legacy error when nothing resolves', async () => {
            const { body } = await request.get(`${BASE_URL}/sourceCode`).set('X-Forwarded-Host', 'unknown.example.org').query({ address: '0xabc' }).expect(200);

            expect(body).toEqual({
                status: '0',
                message: 'OK',
                result: 'Request failed: Could not find explorer. If you are using the apiKey param, make sure it is correct.'
            });
        });
    });

    describe('additive fallback when the legacy resolution found nothing', () => {
        it('Should serve the source code on a <slug>.APP_DOMAIN host', async () => {
            db.getPublicExplorerParamsByDomain.mockResolvedValue(null);
            db.getPublicExplorerParamsBySlug.mockResolvedValue(PUBLIC_EXPLORER);
            db.getContractByWorkspaceId.mockResolvedValue(VERIFIED_CONTRACT);

            const { body } = await request.get(`${BASE_URL}/sourceCode`)
                .set('X-Forwarded-Host', 'mychain.ethernal.com')
                .query({ address: '0xABC' })
                .expect(200);

            expect(body.status).toBe('1');
            expect(body.result[0].ContractName).toBe('Ethernal');
            expect(db.getContractByWorkspaceId).toHaveBeenCalledWith(7, '0xabc');
            expect(db.getWorkspaceByNameAuth).toHaveBeenCalledWith('uid-admin', 'my-workspace');
        });

        it('Should serve the ABI on a <slug>.APP_DOMAIN host', async () => {
            db.getPublicExplorerParamsBySlug.mockResolvedValue(PUBLIC_EXPLORER);
            db.getContractByWorkspaceId.mockResolvedValue(VERIFIED_CONTRACT);

            const { body } = await request.get(`${BASE_URL}/getabi`).set('X-Forwarded-Host', 'mychain.ethernal.com').query({ address: '0xabc' }).expect(200);

            expect(body).toEqual({ status: '1', message: 'OK', result: JSON.stringify(VERIFIED_CONTRACT.abi) });
        });

        it('Should reach the verification flow on a <slug>.APP_DOMAIN host', async () => {
            db.getPublicExplorerParamsBySlug.mockResolvedValue(PUBLIC_EXPLORER);
            db.getContractByWorkspaceId.mockResolvedValue({ id: 1, verification: { exactMatch: true } });

            const { body } = await request.post(`${BASE_URL}/verify`)
                .set('X-Forwarded-Host', 'mychain.ethernal.com')
                .send({ sourceCode: 'a', contractaddress: '0xabc', compilerversion: '0.8.0', contractname: 'Ethernal' })
                .expect(200);

            expect(body).toEqual({ status: '1', message: 'OK', result: 'Already Verified' });
        });

        it('Should not use the fallback when the workspace is not public', async () => {
            db.getPublicExplorerParamsBySlug.mockResolvedValue(PUBLIC_EXPLORER);
            db.getWorkspaceByNameAuth.mockResolvedValue({ id: 7, name: 'my-workspace', public: false });

            const { body } = await request.get(`${BASE_URL}/sourceCode`).set('X-Forwarded-Host', 'mychain.ethernal.com').query({ address: '0xabc' }).expect(200);

            expect(body.result).toMatch(/Could not find explorer/);
            expect(db.getContractByWorkspaceId).not.toHaveBeenCalled();
        });
    });
});

describe('Only public workspaces are served by the contract API lookups', () => {
    const publicExplorer = (overrides = {}) => ({ id: 5, slug: 'mychain', userId: 3, workspaceId: 7, workspace: { id: 7, name: 'ws', public: true }, ...overrides });
    const privateExplorer = () => publicExplorer({ workspace: { id: 7, name: 'ws', public: false } });
    const VERIFIED_CONTRACT = {
        id: 1,
        name: 'Ethernal',
        abi: [{ type: 'function', name: 'foo' }],
        verification: { sources: [{ content: 'contract Ethernal {}' }], compilerVersion: '0.8.0', runs: 200, constructorArguments: '', evmVersion: 'paris', libraries: {} }
    };
    const NOT_FOUND = /Could not find explorer/;
    const verifyBody = { sourceCode: 'a', contractaddress: '0xabc', compilerversion: '0.8.0', contractname: 'Ethernal' };

    // The three Etherscan-style routes, each as a function (request modifier) -> supertest request
    const routes = {
        getabi: (extra = (r) => r, query = {}) => extra(request.get(`${BASE_URL}/getabi`)).query({ address: '0xabc', ...query }),
        sourceCode: (extra = (r) => r, query = {}) => extra(request.get(`${BASE_URL}/sourceCode`)).query({ address: '0xabc', ...query }),
        verify: (extra = (r) => r, query = {}) => extra(request.post(`${BASE_URL}/verify`)).query(query).send(verifyBody)
    };

    beforeEach(() => {
        process.env.APP_DOMAIN = 'ethernal.com';
        ['getPublicExplorerParamsBySlug', 'getPublicExplorerParamsByDomain', 'getWorkspaceByNameAuth', 'getContractByWorkspaceId'].forEach(name => db[name].mockReset());
        db.getContractByWorkspaceId.mockResolvedValue(VERIFIED_CONTRACT);
    });

    afterAll(() => {
        delete process.env.APP_DOMAIN;
    });

    describe.each(Object.keys(routes))('%s', (name) => {
        it('Should not resolve an explorer from an apx-incoming-host header', async () => {
            db.getPublicExplorerParamsByDomain.mockResolvedValue(publicExplorer());

            const { body } = await routes[name]((r) => r.set('Apx-Incoming-Host', 'custom.example.org')).expect(200);

            expect(body.result).toMatch(NOT_FOUND);
            expect(db.getPublicExplorerParamsByDomain).not.toHaveBeenCalledWith('custom.example.org');
            expect(db.getContractByWorkspaceId).not.toHaveBeenCalled();
        });

        it('Should refuse a private explorer found by apikey, like an unknown explorer', async () => {
            db.getPublicExplorerParamsBySlug.mockResolvedValue(privateExplorer());
            const privateResponse = await routes[name]((r) => r, { apikey: 'mychain' }).expect(200);
            db.getPublicExplorerParamsBySlug.mockReset();
            const unknownResponse = await routes[name]((r) => r, { apikey: 'mychain' }).expect(200);

            expect(privateResponse.body.result).toMatch(NOT_FOUND);
            expect(privateResponse.body).toEqual(unknownResponse.body);
            expect(db.getContractByWorkspaceId).not.toHaveBeenCalled();
            expect(processContractVerification).not.toHaveBeenCalled();
        });

        it('Should refuse a private explorer found by forwarded host', async () => {
            db.getPublicExplorerParamsByDomain.mockResolvedValue(privateExplorer());

            const { body } = await routes[name]((r) => r.set('X-Forwarded-Host', 'custom.example.org')).expect(200);

            expect(body.result).toMatch(NOT_FOUND);
            expect(db.getContractByWorkspaceId).not.toHaveBeenCalled();
        });

        it('Should refuse an explorer without workspace information', async () => {
            db.getPublicExplorerParamsBySlug.mockResolvedValue(publicExplorer({ workspace: undefined }));

            const { body } = await routes[name]((r) => r, { apikey: 'mychain' }).expect(200);

            expect(body.result).toMatch(NOT_FOUND);
            expect(db.getContractByWorkspaceId).not.toHaveBeenCalled();
        });

        it('Should serve the public apikey explorer when the host matches a private explorer', async () => {
            db.getPublicExplorerParamsByDomain.mockResolvedValue(privateExplorer());
            db.getPublicExplorerParamsBySlug.mockResolvedValue(publicExplorer({ id: 9, workspaceId: 8, workspace: { id: 8, public: true } }));

            await routes[name]((r) => r.set('X-Forwarded-Host', 'custom.example.org'), { apikey: 'other' }).expect(200);

            expect(db.getContractByWorkspaceId).toHaveBeenCalledWith(8, '0xabc');
        });

        it('Should not let an apikey array reach the slug lookup', async () => {
            const { body } = await routes[name]((r) => r, { 'apikey[]': 'a' }).expect(200);

            expect(body.result).toMatch(NOT_FOUND);
            expect(db.getPublicExplorerParamsBySlug).not.toHaveBeenCalled();
        });

        it('Should keep serving a public explorer by apikey that has no subscription', async () => {
            db.getPublicExplorerParamsBySlug.mockResolvedValue(publicExplorer({ stripeSubscription: null }));

            await routes[name]((r) => r, { apikey: 'mychain' }).expect(200);

            expect(db.getContractByWorkspaceId).toHaveBeenCalledWith(7, '0xabc');
        });

        it('Should keep serving a public explorer by forwarded custom domain', async () => {
            db.getPublicExplorerParamsByDomain.mockResolvedValue(publicExplorer());

            await routes[name]((r) => r.set('X-Forwarded-Host', 'custom.example.org')).expect(200);

            expect(db.getPublicExplorerParamsByDomain).toHaveBeenCalledWith('custom.example.org');
            expect(db.getContractByWorkspaceId).toHaveBeenCalledWith(7, '0xabc');
        });
    });

    describe(`POST ${BASE_URL}/:address/verify`, () => {
        const verify = () => request.post(`${BASE_URL}/0x123/verify`).send({ explorerSlug: 'mychain', compilerVersion: '0.8.0', code: {}, contractName: 'Ethernal' });

        it('Should refuse a private explorer, like an unknown slug', async () => {
            db.getPublicExplorerParamsBySlug.mockResolvedValueOnce(privateExplorer());
            const privateResponse = await verify().expect(400);
            db.getPublicExplorerParamsBySlug.mockResolvedValueOnce(null);
            const unknownResponse = await verify().expect(400);

            expect(privateResponse.text).toEqual('Could not find explorer, make sure you passed the correct slug.');
            expect(privateResponse.text).toEqual(unknownResponse.text);
            expect(db.getContract).not.toHaveBeenCalled();
            expect(processContractVerification).not.toHaveBeenCalled();
        });

        it('Should refuse an explorer without workspace information', async () => {
            db.getPublicExplorerParamsBySlug.mockResolvedValueOnce(publicExplorer({ workspace: undefined }));

            await verify().expect(400);

            expect(db.getContract).not.toHaveBeenCalled();
            expect(processContractVerification).not.toHaveBeenCalled();
        });

        it('Should keep verifying for a public explorer', async () => {
            db.getPublicExplorerParamsBySlug.mockResolvedValueOnce(publicExplorer());
            db.getContract.mockResolvedValueOnce({ address: '0x123' }).mockResolvedValueOnce({ address: '0x123', verification: {} });
            processContractVerification.mockResolvedValueOnce({ verificationSucceded: true });

            await verify().expect(200);

            expect(processContractVerification).toHaveBeenCalled();
        });
    });
});

describe('Verification limits', () => {
    const http = require('http');
    const { __limitWithInfo } = require('rolling-rate-limiter');
    const explorer = { id: 1, userId: 1, workspaceId: 1, workspace: { public: true } };
    const routes = {
        verify: () => request.post(`${BASE_URL}/verify`).query({ apikey: 'mychain' })
            .send({ sourceCode: 'a', contractaddress: '0x123', compilerversion: 'v1', contractname: 'A', codeformat: 'solidity-single-file' }),
        website: () => request.post(`${BASE_URL}/0x123/verify`).send({ explorerSlug: 'mychain', compilerVersion: 'v1', code: {}, contractName: 'A' })
    };

    beforeEach(() => {
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValue(explorer);
        jest.spyOn(db, 'getContract').mockResolvedValue({ id: 7, address: '0x123' });
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValue({ id: 7, address: '0x123' });
    });

    it.each(Object.keys(routes))('Should answer 429 without compiling once over the limit (%s)', async (route) => {
        __limitWithInfo.mockResolvedValueOnce({ blocked: true, millisecondsUntilAllowed: 2000 });

        const response = await routes[route]().expect(429);

        expect(response.headers['retry-after']).toEqual('2');
        expect(response.text).toContain('Too many verification attempts');
        expect(processContractVerification).not.toHaveBeenCalled();
    });

    it.each(Object.keys(routes))('Should refuse while the same contract is being verified (%s)', async (route) => {
        Lock.mockImplementationOnce(() => ({ acquire: jest.fn().mockResolvedValue(false), release: jest.fn() }));

        const response = await routes[route]();

        expect(response.text).toContain('already an ongoing verification');
        expect(processContractVerification).not.toHaveBeenCalled();
    });

    it.each(Object.keys(routes))('Should release the contract lock after a failure (%s)', async (route) => {
        const release = jest.fn().mockResolvedValue();
        Lock.mockImplementationOnce(() => ({ acquire: jest.fn().mockResolvedValue(true), release }));
        processContractVerification.mockRejectedValueOnce(new Error('nope'));

        await routes[route]();

        expect(release).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['verify', '/verify?apikey=mychain', { sourceCode: 'a', contractaddress: '0x123', compilerversion: 'v1', contractname: 'A', codeformat: 'solidity-single-file' }],
        ['website', '/0x123/verify', { explorerSlug: 'mychain', compilerVersion: 'v1', code: {}, contractName: 'A' }]
    ])('Should cancel the compilation when the client disconnects (%s)', async (_route, path, body) => {
        let signal;
        const started = new Promise(resolve => processContractVerification.mockImplementationOnce((_db, _payload, options) => {
            signal = options.signal;
            resolve();
            return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled'))));
        }));
        const server = app.listen(0);

        const client = http.request({ port: server.address().port, method: 'POST', path: BASE_URL + path, headers: { 'content-type': 'application/json' } });
        client.on('error', () => {});
        client.end(JSON.stringify(body));
        await started;
        expect(signal.aborted).toBe(false);
        const aborted = new Promise(resolve => signal.addEventListener('abort', resolve));
        client.destroy();

        await aborted;
        server.close();
    });
});

describe('Verification status and sources', () => {
    const redis = require('../../lib/redis');
    const explorer = { id: 1, userId: 1, workspaceId: 1, workspace: { public: true } };
    const stored = new Map();
    const submit = () => request.post(`${BASE_URL}/verify`).query({ apikey: 'mychain' })
        .send({ sourceCode: 'a', contractaddress: '0x123', compilerversion: 'v1', contractname: 'A', codeformat: 'solidity-single-file' });
    const statusOf = async (guid) => (await request.get(`${BASE_URL}/verificationStatus`).query({ guid }).expect(200)).body;

    beforeEach(() => {
        stored.clear();
        jest.spyOn(redis, 'set').mockImplementation(async (key, value, mode, ttl) => {
            expect([mode, ttl]).toEqual(['EX', 86400]);
            stored.set(key, value);
        });
        jest.spyOn(redis, 'get').mockImplementation(async key => stored.get(key) || null);
        jest.spyOn(db, 'getPublicExplorerParamsBySlug').mockResolvedValue(explorer);
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValue({ id: 7, address: '0x123' });
    });

    it('Should give each submission its own ID, reported as passed', async () => {
        processContractVerification.mockResolvedValue({ verificationSucceded: true });

        const first = (await submit()).body;
        const second = (await submit()).body;

        expect(first.result).not.toEqual(second.result);
        expect(await statusOf(first.result)).toEqual({ status: '1', message: 'OK', result: 'Pass - Verified' });
    });

    it('Should report a failed submission as failed', async () => {
        processContractVerification.mockRejectedValueOnce(new Error('nope'));

        const { body } = await submit();

        expect(body).toEqual({ status: '0', message: 'OK', result: 'Contract verification failed: nope', guid: expect.any(String) });
        expect(await statusOf(body.guid)).toEqual({ status: '0', message: 'NOTOK', result: 'Fail - Unable to verify' });
    });

    it.each([['1234'], ['00000000-0000-0000-0000-000000000000'], [undefined]])('Should not report an unknown ID as verified (%s)', async (guid) => {
        expect(await statusOf(guid)).toEqual({ status: '0', message: 'NOTOK', result: 'Unknown verification ID' });
    });

    it('Should answer Already Verified when the result may not replace the stored one', async () => {
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValue({ id: 7, verification: { exactMatch: false, partialMatch: true } });
        processContractVerification.mockRejectedValueOnce(Object.assign(new Error('This contract is already verified.'), { alreadyVerified: true }));

        const { body } = await submit();

        expect(processContractVerification).toHaveBeenCalled();
        expect(body).toEqual({ status: '1', message: 'OK', result: 'Already Verified' });
    });

    const sourceCodeOf = async (sources) => {
        jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValue({ name: 'A', abi: [], verification: { sources } });
        const { body } = await request.get(`${BASE_URL}/sourceCode`).query({ apikey: 'mychain', address: '0x123' }).expect(200);
        return body.result[0].SourceCode;
    };

    it('Should return a single file as it is', async () => {
        expect(await sourceCodeOf([{ fileName: 'A.sol', content: 'contract A {}' }])).toEqual('contract A {}');
    });

    it('Should return every file, in the Etherscan multi file format', async () => {
        const source = await sourceCodeOf([{ fileName: 'A.sol', content: 'a' }, { fileName: 'B.sol', content: 'b' }]);

        expect(source.startsWith('{{')).toBe(true);
        expect(JSON.parse(source.slice(1, -1))).toEqual({ language: 'Solidity', sources: { 'A.sol': { content: 'a' }, 'B.sol': { content: 'b' } } });
    });
});
