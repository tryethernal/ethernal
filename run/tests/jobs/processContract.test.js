jest.mock('axios', () => ({
    get: jest.fn(url => Promise.resolve({
        data: url.includes('action=eth_getCode') ?
            { jsonrpc: '2.0', id: 1, result: '0x1234' } :
            {
                message: 'OK',
                result: [
                    {
                        ContractName: 'Contract',
                        ABI: JSON.stringify([{ my: 'function' }]),
                        SourceCode: ''
                    }
                ],
                Proxy: '0'
            }
    }))
}));
const mockContractFn = jest.fn();
jest.mock('../../lib/codeRunner', () => ({
    contractFn: mockContractFn
}))
const { Contract } = require('../mocks/models');
require('../mocks/lib/ethers');
require('../mocks/lib/utils');
require('../mocks/lib/firebase');
require('../mocks/lib/transactions');
require('../mocks/lib/rpc');
require('../mocks/lib/env');
require('../mocks/lib/queue');
require('../mocks/lib/yasold');
require('../mocks/lib/logger');

const axios = require('axios');
const db = require('../../lib/firebase');
const logger = require('../../lib/logger');
const { getScannerKey } = require('../../lib/env');
const { ContractConnector, ERC721Connector } = require('../../lib/rpc');
const { enqueue } = require('../../lib/queue');

// Not part of the shared models mock. The job reads it when loaded, so it must be set before.
const models = require('../../models');
models.ContractVerification = { findOne: jest.fn() };

const processContract = require('../../jobs/processContract');

beforeEach(() => jest.clearAllMocks());

describe('processContract', () => {
    describe('Etherscan lookup', () => {
        /**
         * Mocks a public workspace and its contract connector.
         * @param {string|undefined} chain - Scanner chain label of the workspace
         * @param {string} [networkId='1'] - Network id of the workspace
         * @returns {void}
         */
        const mockPublicWorkspace = (chain, networkId = '1') => {
            jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
                address: '0x123',
                workspace: {
                    id: 1,
                    name: 'My Workspace',
                    public: true,
                    chain,
                    networkId,
                    user: { id: 1, firebaseUserId: '123' }
                },
            });
            ContractConnector.mockImplementation(() => ({
                isErc20: jest.fn().mockResolvedValue(false),
                isErc721: jest.fn().mockResolvedValue(false),
                isErc1155: jest.fn().mockResolvedValue(false),
                getBytecode: jest.fn().mockResolvedValue('0x1234')
            }));
        };

        beforeEach(() => {
            getScannerKey.mockImplementation((scanner) => scanner == 'ETHERSCAN' ? 'etherscan-key' : `${scanner}-v1-key`);
        });

        afterEach(() => {
            getScannerKey.mockImplementation(() => 'key');
        });

        it.each([
            ['ethereum', 1],
            [undefined, 1],
            ['arbitrum', 42161],
            ['bsc', 56],
            ['matic', 137],
            ['avax', 43114]
        ])('Should query the Etherscan V2 API with the chain id of the private workspace label (chain: %s)', async (chain, chainId) => {
            jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
                address: '0x123',
                bytecode: '0x1234',
                workspace: {
                    id: 1,
                    name: 'My Workspace',
                    public: false,
                    chain,
                    networkId: '31337',
                    user: { id: 1, firebaseUserId: '123' }
                },
            });

            await processContract({ data: { contractId: 2 }});

            expect(axios.get).toHaveBeenCalledWith(
                `https://api.etherscan.io/v2/api?chainid=${chainId}&module=contract&action=getsourcecode&address=0x123&apikey=etherscan-key`,
                { timeout: 30000 }
            );
        });

        it('Should give Etherscan the 30s scanner timeout', async () => {
            mockPublicWorkspace('ethereum');
            const { withTimeout } = require('../../lib/utils');

            await processContract({ data: { contractId: 2 }});

            expect(withTimeout).toHaveBeenCalledWith(expect.anything(), 30000);
        });

        it('Should keep the EVM version Etherscan returns under the `EVMVersion` key', async () => {
            jest.spyOn(axios, 'get').mockResolvedValueOnce({
                data: {
                    status: '1',
                    message: 'OK',
                    result: [{
                        SourceCode: 'contract Contract {}',
                        ContractName: 'Contract',
                        CompilerVersion: 'v0.8.20+commit.a1b79de6',
                        Runs: '200',
                        ConstructorArguments: '',
                        EVMVersion: 'paris',
                        ABI: JSON.stringify([{ my: 'function' }]),
                        Library: ''
                    }]
                }
            });
            mockPublicWorkspace('ethereum');

            await processContract({ data: { contractId: 2 }});

            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', expect.objectContaining({ evmVersion: 'paris' }));
        });

        it('Should log the scanner error and keep processing when Etherscan rejects the request', async () => {
            jest.spyOn(axios, 'get').mockResolvedValueOnce({
                data: { status: '0', message: 'NOTOK', result: 'You are using a deprecated V1 endpoint' }
            });
            mockPublicWorkspace('ethereum');

            await processContract({ data: { contractId: 2 }});

            expect(logger.error).toHaveBeenCalledWith(
                expect.stringContaining('You are using a deprecated V1 endpoint'),
                expect.objectContaining({ location: 'jobs.contractProcessing.findScannerMetadata' })
            );
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', expect.objectContaining({ bytecode: '0x1234' }));
        });
    });

    it('Should return a 200 without any processing if contract is not found', (done) =>  {
        jest.spyOn(db, 'getContractById').mockResolvedValueOnce(null);

        processContract({ data: { contractId: 2 }})
            .then(() => {
                expect(db.getUserById).not.toHaveBeenCalled();
                done();
            });
    });

    it('Should verify the contract if scanner returns source data with multiple files', (done) => {
        jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
            address: '0x123',
            workspace: {
                id: 1,
                name: 'My Workspace',
                public: true,
                networkId: '1',
                user: { id: 1, firebaseUserId: '123' }
            },
        });
        jest.spyOn(db, 'getContractByHashedBytecode').mockResolvedValueOnce(null);
        ContractConnector.mockImplementation(() => ({
            isErc20: jest.fn().mockResolvedValue(false),
            isErc721: jest.fn().mockResolvedValue(false),
            isErc1155: jest.fn().mockResolvedValue(false),
            decimals: jest.fn().mockResolvedValue(null),
            symbol: jest.fn().mockResolvedValue('ETL'),
            name: jest.fn().mockResolvedValue('Ethernal'),
            totalSupply: jest.fn().mockResolvedValue('1000'),
            getBytecode: jest.fn().mockResolvedValue('0x1234')
        }));
        jest.spyOn(axios, 'get').mockResolvedValueOnce({
            data: {
                message: 'OK',
                result: [
                    {
                        SourceCode: `{${JSON.stringify({ sources: { "contracts/Contract.sol": { content: '// Source Code' } }})}}`,
                        ContractName: 'Contract',
                        CompilerVersion: 'v0.3.1-2016-04-12-3ad5e82',
                        OptimizationUsed: '1',
                        Runs: '200',
                        ConstructorArguments: '000000000000000000000000da4a4626d3e16e094de3225a751aab7128e965260000000000000000000000004a574510c7014e4ae985403536074abe582adfc80000000000000000000000000000000000000000000000001bc16d674ec80000000000000000000000000000000000000000000000000a968163f0a57b4000000000000000000000000000000000000000000000000000000000000057495e100000000000000000000000000000000000000000000000000000000000000000',
                        EVMVersion: 'Default',
                        ABI: JSON.stringify([{ my: 'function' }]),
                        Library: ''
                    }
                ]
            }
        });

        processContract({
            data: {
                workspaceId: 1,
                contractId: 2
            }
        }).then(() => {
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', {
                compilerVersion: 'v0.3.1-2016-04-12-3ad5e82',
                runs: '200',
                contractName: 'Contract',
                constructorArguments: '000000000000000000000000da4a4626d3e16e094de3225a751aab7128e965260000000000000000000000004a574510c7014e4ae985403536074abe582adfc80000000000000000000000000000000000000000000000001bc16d674ec80000000000000000000000000000000000000000000000000a968163f0a57b4000000000000000000000000000000000000000000000000000000000000057495e100000000000000000000000000000000000000000000000000000000000000000',
                evmVersion: 'Default',
                libraries: '',
                sources: {
                    'contracts/Contract.sol': { content: '// Source Code' }
                }
            });
            done();
        });
    });

    it('Should verify the contract if scanner returns source data with one file', (done) => {
        jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
            address: '0x123',
            workspace: {
                id: 1,
                name: 'My Workspace',
                public: true,
                networkId: '1',
                user: { id: 1, firebaseUserId: '123' }
            },
        });
        jest.spyOn(db, 'getContractByHashedBytecode').mockResolvedValueOnce(null);
        ContractConnector.mockImplementation(() => ({
            isErc20: jest.fn().mockResolvedValue(false),
            isErc721: jest.fn().mockResolvedValue(false),
            isErc1155: jest.fn().mockResolvedValue(false),
            decimals: jest.fn().mockResolvedValue(null),
            symbol: jest.fn().mockResolvedValue('ETL'),
            name: jest.fn().mockResolvedValue('Ethernal'),
            totalSupply: jest.fn().mockResolvedValue('1000'),
            getBytecode: jest.fn().mockResolvedValue('0x1234')
        }));
        jest.spyOn(axios, 'get').mockResolvedValueOnce({
            data: {
                message: 'OK',
                result: [
                    {
                        SourceCode: '// Source Code',
                        ContractName: 'Contract',
                        CompilerVersion: 'v0.3.1-2016-04-12-3ad5e82',
                        OptimizationUsed: '1',
                        Runs: '200',
                        ConstructorArguments: '000000000000000000000000da4a4626d3e16e094de3225a751aab7128e965260000000000000000000000004a574510c7014e4ae985403536074abe582adfc80000000000000000000000000000000000000000000000001bc16d674ec80000000000000000000000000000000000000000000000000a968163f0a57b4000000000000000000000000000000000000000000000000000000000000057495e100000000000000000000000000000000000000000000000000000000000000000',
                        EVMVersion: 'Default',
                        ABI: JSON.stringify([{ my: 'function' }]),
                        Library: ''
                    }
                ]
            }
        });

        processContract({
            data: {
                workspaceId: 1,
                contractId: 2
            }
        }).then(() => {
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', {
                compilerVersion: 'v0.3.1-2016-04-12-3ad5e82',
                runs: '200',
                contractName: 'Contract',
                constructorArguments: '000000000000000000000000da4a4626d3e16e094de3225a751aab7128e965260000000000000000000000004a574510c7014e4ae985403536074abe582adfc80000000000000000000000000000000000000000000000001bc16d674ec80000000000000000000000000000000000000000000000000a968163f0a57b4000000000000000000000000000000000000000000000000000000000000057495e100000000000000000000000000000000000000000000000000000000000000000',
                evmVersion: 'Default',
                libraries: '',
                sources: {
                    'Contract.sol': { content: '// Source Code' }
                }
            });
            done();
        });
    });

    it('Should try to find metadata from scanner if it cannot find everything locally', (done) => {
        jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
            address: '0x123',
            workspace: {
                id: 1,
                name: 'My Workspace',
                public: true,
                networkId: '1',
                user: { id: 1, firebaseUserId: '123' }
            },
        });
        jest.spyOn(db, 'getContractByHashedBytecode').mockResolvedValueOnce(null);
        ContractConnector.mockImplementation(() => ({
            isErc20: jest.fn().mockResolvedValue(false),
            isErc721: jest.fn().mockResolvedValue(false),
            isErc1155: jest.fn().mockResolvedValue(false),
            getBytecode: jest.fn().mockResolvedValue('0x1234')
        }));
        processContract({ data: { contractId: 2 }})
            .then(() => {
                expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', { patterns: [], asm: 'asm', bytecode: '0x1234', hashedBytecode: '0x56570de287d73cd1cb6092bb8fdee6173974955fdef345ae579ee9f475ea7432', name: 'Contract', abi: [{ my: 'function' }]});
                done();
            });
    });

    it('Should get proxy contract if applicable', (done) => {
        jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
            address: '0x123',
            workspace: {
                id: 1,
                name: 'My Workspace',
                public: true,
                networkId: '1',
                user: { id: 1, firebaseUserId: '123' }
            },
        });
        jest.spyOn(db, 'getContractByHashedBytecode').mockResolvedValueOnce(null);
        ContractConnector.mockImplementation(() => ({
            isErc20: jest.fn().mockResolvedValue(false),
            isErc721: jest.fn().mockResolvedValue(false),
            isErc1155: jest.fn().mockResolvedValue(false),
            decimals: jest.fn().mockResolvedValue(null),
            symbol: jest.fn().mockResolvedValue('ETL'),
            name: jest.fn().mockResolvedValue('Ethernal'),
            totalSupply: jest.fn().mockResolvedValue('1000'),
            getBytecode: jest.fn().mockResolvedValue('0x1234')
        }));
        jest.spyOn(axios, 'get').mockResolvedValueOnce({
            data: {
                message: 'OK',
                result: [
                    { SourceCode: '', ContractName: 'Contract', Proxy: '1', Implementation: '0x456', ABI: JSON.stringify([{ my: 'function' }])}
                ]
            }
        });

        processContract({
            data: {
                workspaceId: 1,
                contractId: 2
            }
        }).then(() => {
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x456', { address: '0x456' });
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', { patterns: [], name: 'Contract', asm: 'asm', bytecode: '0x1234', hashedBytecode: '0x56570de287d73cd1cb6092bb8fdee6173974955fdef345ae579ee9f475ea7432', proxy: '0x456', abi: [{ my: 'function' }]});
            done();
        });
    });

    it('Should detect erc721 without an abi and store collection data', (done) => {
        jest.spyOn(axios, 'get').mockResolvedValueOnce({
            data: {
                message: 'NOTOK',
                result: [
                    {}
                ],
                Proxy: '0'
            }
        });
        jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
            address: '0x123',
            workspace: {
                id: 1,
                name: 'My Workspace',
                public: true,
                networkId: '1',
                user: { id: 1, firebaseUserId: '123' }
            },
        });
        ContractConnector.mockImplementation(() => ({
            isErc20: jest.fn().mockResolvedValue(false),
            isErc721: jest.fn().mockResolvedValue(true),
            isErc1155: jest.fn().mockResolvedValue(false),
            isProxy: jest.fn().mockResolvedValue(false),
            decimals: jest.fn().mockResolvedValue(null),
            symbol: jest.fn().mockResolvedValue('ETL'),
            name: jest.fn().mockResolvedValue('Ethernal'),
            totalSupply: jest.fn().mockResolvedValue('1000'),
            getBytecode: jest.fn().mockResolvedValue('0x1234')
        }));
        ERC721Connector.mockImplementation(() => ({
            isEnumerable: jest.fn().mockResolvedValueOnce(true),
            hasMetadata: jest.fn().mockResolvedValueOnce(true)
        }));

        processContract({
            data: {
                workspaceId: 1,
                contractId: 2
            }
        }).then(() => {
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', {
                patterns: ['erc721'],
                tokenName: 'Ethernal',
                tokenSymbol: 'ETL',
                tokenTotalSupply: "1000",
                asm: 'asm',
                bytecode: '0x1234',
                hashedBytecode: '0x56570de287d73cd1cb6092bb8fdee6173974955fdef345ae579ee9f475ea7432',
                has721Enumerable: true,
                has721Metadata: true
            });
            done();
        });
    });

    it('Should add custom fields to contract data', (done) => {
        mockContractFn.mockResolvedValueOnce({ extra: 'fields' });
        jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
            address: '0x123',
            workspace: {
                id: 1,
                name: 'My Workspace',
                public: true,
                networkId: '1',
                user: { id: 1, firebaseUserId: '123' },
                customFields: [{ function: 'fn' }]
            }
        });

        ContractConnector.mockImplementation(() => ({
            isErc20: jest.fn().mockResolvedValue(false),
            isErc721: jest.fn().mockResolvedValue(false),
            isErc1155: jest.fn().mockResolvedValue(false),
            getBytecode: jest.fn().mockResolvedValue('0x1234')
        }));
        processContract({ data: { contractId: 2 }})
            .then(() => {
                expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', { patterns: [], asm: 'asm', bytecode: '0x1234', hashedBytecode: '0x56570de287d73cd1cb6092bb8fdee6173974955fdef345ae579ee9f475ea7432', extra: 'fields', name: 'Contract', abi: [{ my: 'function' }]});
                done();
            });
    });

    it('Should still fail the job when the scanner is unreachable', async () => {
        jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
            address: '0x123',
            bytecode: '0x1234',
            workspace: {
                id: 1,
                name: 'My Workspace',
                public: false,
                chain: 'ethereum',
                user: { id: 1, firebaseUserId: '123' }
            }
        });
        jest.spyOn(db, 'getContractByHashedBytecode').mockResolvedValueOnce(null);
        jest.spyOn(axios, 'get').mockRejectedValueOnce(new Error('getaddrinfo ENOTFOUND api.etherscan.io'));

        await expect(processContract({ data: { contractId: 2 } })).rejects.toThrow('ENOTFOUND');
    });

    it('Should fetch & store contract info as proxy if the workspace is public', (done) => {
        jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
            address: '0x123',
            workspace: {
                id: 1,
                name: 'My Workspace',
                public: true,
                networkId: '1',
                user: { id: 1, firebaseUserId: '123' }
            },
        });
        ContractConnector.mockImplementation(() => ({
            isErc20: jest.fn().mockResolvedValue(true),
            isErc721: jest.fn().mockResolvedValue(false),
            isErc1155: jest.fn().mockResolvedValue(false),
            isProxy: jest.fn().mockResolvedValue(true),
            decimals: jest.fn().mockResolvedValue(18),
            symbol: jest.fn().mockResolvedValue('ETL'),
            name: jest.fn().mockResolvedValue('Ethernal'),
            totalSupply: jest.fn().mockResolvedValue('1000'),
            getBytecode: jest.fn().mockResolvedValue('0x1234')
        }));

        processContract({
            data: {
                workspaceId: 1,
                contractId: 2
            }
        }).then(() => {
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', {
                name: 'Contract',
                abi: [{ my: 'function' }],
                patterns: ['erc20', 'proxy'],
                tokenName: 'Ethernal',
                tokenSymbol: 'ETL',
                tokenDecimals: 18,
                tokenTotalSupply: "1000",
                asm: 'asm',
                bytecode: '0x1234',
                hashedBytecode: '0x56570de287d73cd1cb6092bb8fdee6173974955fdef345ae579ee9f475ea7432'
            });
            done();
        });
    });

    describe('scanner selection', () => {
        const processForChain = async (chain, networkId = '1') => {
            jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
                address: '0x123',
                workspace: {
                    id: 1,
                    name: 'My Workspace',
                    chain,
                    networkId,
                    public: true,
                    user: { id: 1, firebaseUserId: '123' }
                },
            });
            jest.spyOn(db, 'getContractByHashedBytecode').mockResolvedValueOnce(null);
            ContractConnector.mockImplementation(() => ({
                isErc20: jest.fn().mockResolvedValue(false),
                isErc721: jest.fn().mockResolvedValue(false),
                isErc1155: jest.fn().mockResolvedValue(false),
                getBytecode: jest.fn().mockResolvedValue('0x1234')
            }));
            await processContract({ data: { contractId: 2 }});
        };

        it('Should make no scanner call at all for a buildbear workspace (partner retired) and still store the contract', async () => {
            await processForChain('buildbear');

            expect(axios.get).not.toHaveBeenCalled();
            expect(db.storeContractData).toHaveBeenCalled();
        });

        it('Should still query the Etherscan V2 API with the chain id for a supported network', async () => {
            await processForChain('ethereum', '56');

            expect(axios.get).toHaveBeenCalledTimes(2);
            expect(axios.get.mock.calls[0][0]).toContain('https://api.etherscan.io/v2/api?chainid=56&module=contract&action=getsourcecode&address=0x123');
        });
    });

    describe('public explorer scanner lookups', () => {
        const SOURCE_URL = (chainId) => `https://api.etherscan.io/v2/api?chainid=${chainId}&module=contract&action=getsourcecode&address=0x123&apikey=key`;
        const CODE_URL = (chainId) => `https://api.etherscan.io/v2/api?chainid=${chainId}&module=proxy&action=eth_getCode&address=0x123&tag=latest&apikey=key`;
        const verifiedSource = {
            status: '1',
            message: 'OK',
            result: [{
                SourceCode: 'contract Token {}',
                ContractName: 'Token',
                CompilerVersion: 'v0.8.20+commit.a1b79de6',
                Runs: '200',
                ConstructorArguments: '',
                EVMVersion: 'paris',
                ABI: JSON.stringify([{ my: 'function' }]),
                Library: '',
                Proxy: '1',
                Implementation: '0x456'
            }]
        };
        const storedWithoutScannerData = {
            patterns: [],
            asm: 'asm',
            bytecode: '0xabcd',
            hashedBytecode: expect.any(String)
        };

        /**
         * Runs the job for a contract of a workspace, with the scanner answering as described.
         * @param {Object} options
         * @param {Object} [options.workspace] - Workspace fields overriding a public mainnet explorer
         * @param {string|null} [options.rpcCode='0xabcd'] - Code returned by the explorer's RPC
         * @param {string|null} [options.storedCode='0xabcd'] - Code already stored for the contract
         * @param {Object|Error} [options.source] - Scanner source code answer, or the error the request fails with
         * @param {Object|Error} [options.code] - Scanner code answer, or the error the request fails with
         * @param {Object} [options.token] - Token detection results of the contract connector
         * @param {Object} [options.contract] - Extra contract fields
         * @returns {Promise<void>}
         */
        const run = async ({ workspace = {}, rpcCode = '0xabcd', storedCode = '0xabcd', source = verifiedSource, code = { jsonrpc: '2.0', id: 1, result: '0xabcd' }, token = {}, contract = {} } = {}) => {
            jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
                address: '0x123',
                bytecode: storedCode,
                ...contract,
                workspace: {
                    id: 1,
                    name: 'My Workspace',
                    public: true,
                    chain: 'ethereum',
                    networkId: '1',
                    user: { id: 1, firebaseUserId: '123' },
                    ...workspace
                }
            });
            jest.spyOn(db, 'getContractByHashedBytecode').mockResolvedValueOnce(null);
            ContractConnector.mockImplementation(() => ({
                isErc20: jest.fn().mockResolvedValue(!!token.isErc20),
                isErc721: jest.fn().mockResolvedValue(false),
                isErc1155: jest.fn().mockResolvedValue(false),
                isProxy: jest.fn().mockResolvedValue(false),
                decimals: jest.fn().mockResolvedValue(null),
                symbol: jest.fn().mockResolvedValue(token.symbol),
                name: jest.fn().mockResolvedValue(null),
                totalSupply: jest.fn().mockResolvedValue(null),
                getBytecode: jest.fn().mockResolvedValue(rpcCode)
            }));
            const defaultGet = axios.get.getMockImplementation();
            axios.get.mockImplementation(async url => {
                const answer = url.includes('action=eth_getCode') ? code : source;
                if (answer instanceof Error)
                    throw answer;
                return { data: answer };
            });
            try {
                await processContract({ data: { contractId: 2 } });
            } finally {
                axios.get.mockImplementation(defaultGet);
            }
        };

        const expectNothingImported = () => {
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
            expect(db.storeContractData).toHaveBeenCalledTimes(1);
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', storedWithoutScannerData);
        };

        const expectImported = () => {
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', expect.objectContaining({ contractName: 'Token' }));
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x456', { address: '0x456' });
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', expect.objectContaining({ name: 'Token', abi: [{ my: 'function' }], proxy: '0x456' }));
        };

        it.each([
            ['31337', 'ethereum'],
            ['10', 'ethereum'],
            ['8453', 'arbitrum'],
            ['31337', null],
            [null, 'ethereum']
        ])('Should make no scanner call for network %s (chain label: %s)', async (networkId, chain) => {
            await run({ workspace: { networkId, chain } });

            expect(axios.get).not.toHaveBeenCalled();
            expectNothingImported();
        });

        it.each([1, 42161, 56, 137, 43114])('Should look up network %s by its id and import when the code matches', async (chainId) => {
            await run({ workspace: { networkId: String(chainId), chain: null } });

            expect(axios.get.mock.calls.map(([url]) => url)).toEqual([SOURCE_URL(chainId), CODE_URL(chainId)]);
            expectImported();
        });

        it.each([
            ['0x' + 'ab'.repeat(20), true],
            ['', false],
            [undefined, false]
        ])('Should mark only scanner-reported similarity as partial (%s)', async (SimilarMatch, partial) => {
            await run({ source: { ...verifiedSource, result: [{ ...verifiedSource.result[0], SimilarMatch }] } });

            expectImported();
            expect(db.storeContractVerificationData.mock.calls[0][2].partialMatch === true).toBe(partial);
            expect(axios.get).toHaveBeenCalledTimes(2);
        });

        it('Should compare code regardless of hex letter case', async () => {
            await run({ code: { jsonrpc: '2.0', id: 1, result: '0xABCD' } });

            expectImported();
        });

        it.each([
            ['different', '0xbeef'],
            ['missing', '0x']
        ])('Should import nothing when the code on the scanner is %s', async (_, result) => {
            await run({ code: { jsonrpc: '2.0', id: 1, result } });

            expectNothingImported();
        });

        it.each([
            ['plan', 'Free API access is not supported for this chain. Please upgrade your api plan for full chain coverage.'],
            ['API key', 'Invalid API Key (#err2)'],
            ['repeated bad key', 'Too many invalid api key attempts, please try again later'],
            ['daily limit', 'Max daily rate limit reached. 110000 (100%) of 100000 day/limit'],
            ['shared pool', 'Community Free API limit reached. Resets 2026-06-24 12:00:00 UTC.']
        ])('Should import nothing and complete the job without retry on a %s refusal', async (_, result) => {
            const refusal = { status: '0', message: 'NOTOK', result };

            await run({ code: refusal });
            expectNothingImported();
            expect(logger.error).toHaveBeenCalledWith(
                expect.stringContaining('Scanner code lookup failed for 0x123'),
                expect.objectContaining({ location: 'jobs.contractProcessing.hasSameCodeOnScanner' })
            );

            jest.clearAllMocks();
            await run({ source: refusal });
            expect(axios.get).toHaveBeenCalledTimes(1);
            expectNothingImported();
        });

        const httpError = status => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data: '' } });

        const temporaryFailures = [
            ['per second rate limit', { status: '0', message: 'NOTOK', result: 'Max calls per sec rate limit reached (3/sec)' }],
            ['rate limit', { status: '0', message: 'NOTOK', result: 'Max rate limit reached' }],
            ['server timeout', { status: '0', message: 'NOTOK', result: 'Unexpected err, timeout occurred or server too busy. Please try again later' }],
            ['request timeout', new Error('timeout of 30000ms exceeded')],
            ['network error', new Error('getaddrinfo ENOTFOUND api.etherscan.io')],
            ['HTTP 429', httpError(429)],
            ['HTTP 502', httpError(502)]
        ];

        describe.each(['source', 'code'])('temporary failure of the %s lookup', call => {
            it.each(temporaryFailures)('Should store code and token data, fail the job, then import on retry (%s)', async (_, failure) => {
                const token = {
                    isErc20: true,
                    symbol: 'ETL'
                };

                await expect(run({ [call]: failure, token })).rejects.toThrow(/Scanner request (failed|refused)/);
                expect(db.storeContractVerificationData).not.toHaveBeenCalled();
                expect(db.storeContractData).toHaveBeenCalledTimes(1);
                expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', {
                    ...storedWithoutScannerData,
                    patterns: ['erc20'],
                    tokenSymbol: 'ETL'
                });

                jest.clearAllMocks();
                await run({ token });
                expectImported();
            });
        });

        const hidden = { public: false, explorer: { id: 1 } };

        it.each(['31337', '10', null])('Should make no scanner call for a hidden explorer on network %s', async (networkId) => {
            await run({ workspace: { ...hidden, networkId } });

            expect(axios.get).not.toHaveBeenCalled();
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should look up a hidden explorer by its network id and import when the code matches', async () => {
            await run({ workspace: { ...hidden, networkId: '56' } });

            expect(axios.get.mock.calls.map(([url]) => url)).toEqual([SOURCE_URL(56), CODE_URL(56)]);
            expectImported();
        });

        it('Should import nothing into a hidden explorer when the code differs', async () => {
            await run({ workspace: hidden, code: { result: '0xbeef' } });

            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
            expect(db.storeContractData).toHaveBeenCalledTimes(1);
        });

        it('Should neither read the RPC nor delete a contract of a hidden explorer with no stored code', async () => {
            const safeDestroy = jest.fn();

            await run({ workspace: hidden, storedCode: null, rpcCode: '0x', contract: { safeDestroy } });

            expect(ContractConnector).not.toHaveBeenCalled();
            expect(safeDestroy).not.toHaveBeenCalled();
        });

        it('Should import nothing when the code could not be read from the explorer RPC', async () => {
            await run({ rpcCode: null });

            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
            expect(db.storeContractData).toHaveBeenCalledTimes(1);
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', { patterns: [] });
        });

        it('Should not look up the code of a contract without verified source', async () => {
            await run({ source: { status: '1', message: 'OK', result: [{ ContractName: '' }] } });

            expect(axios.get).toHaveBeenCalledTimes(1);
            expectNothingImported();
        });

        it('Should import into a private workspace by its chain label without comparing code', async () => {
            await run({ workspace: { public: false, networkId: '31337' }, code: { result: '0xbeef' } });

            expect(axios.get.mock.calls.map(([url]) => url)).toEqual([SOURCE_URL(1)]);
            expectImported();
        });

        it('Should make no scanner call for a public buildbear workspace even on a supported network', async () => {
            await run({ workspace: { chain: 'buildbear' } });

            expect(axios.get).not.toHaveBeenCalled();
            expectNothingImported();
        });
    });

    describe('ABI of a local contract with the same code', () => {
        const otherAbi = [{ other: 'function' }];

        /**
         * Runs the job on a private workspace where another contract has the same code.
         * @param {Array|null} abi - ABI the processed contract already has
         * @returns {Promise<Array>} ABIs written on the processed contract
         */
        const run = async (abi) => {
            jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
                id: 2,
                address: '0x123',
                bytecode: '0x1234',
                abi,
                workspace: {
                    id: 1,
                    name: 'My Workspace',
                    public: false,
                    chain: 'buildbear',
                    user: { id: 1, firebaseUserId: '123' }
                }
            });
            db.getContractByHashedBytecode.mockReset().mockResolvedValueOnce({ address: '0x456', abi: otherAbi });

            await processContract({ data: { contractId: 2 } });

            return db.storeContractData.mock.calls.map(([, , , data]) => data.abi).filter(Boolean);
        };

        it('Should never give a contract with its own ABI the other one', async () => {
            const ownAbi = [{ own: 'function' }];

            const written = await run(ownAbi);

            // Its own ABI is already stored: nothing is written back
            expect(written).toEqual([]);
        });

        it('Should copy the ABI to a contract with none', async () => {
            expect(await run(null)).toEqual([otherAbi]);
        });
    });

    describe('verification completing while the job runs', () => {
        const verifiedFields = { name: expect.anything(), abi: expect.anything() };

        afterEach(() => models.ContractVerification.findOne.mockReset());

        /**
         * Runs the job on a mainnet explorer. The contract's verification, if any, is stored while the job is running:
         * when the scanner is called, after the job read the contract.
         * @param {Object} options
         * @param {boolean} options.verified - Whether a verification lands during the job
         * @param {Object|null} [options.sameCode=null] - Local contract with the same code
         * @returns {Promise<Object>} Data written on the contract, in order
         */
        const run = async ({ verified, sameCode = null }) => {
            let verification = null;
            models.ContractVerification.findOne.mockImplementation(async () => verification);
            jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
                id: 2,
                address: '0x123',
                workspace: {
                    id: 1,
                    name: 'My Workspace',
                    public: true,
                    networkId: '1',
                    user: { id: 1, firebaseUserId: '123' }
                }
            });
            // Reset: earlier tests leave unused one-time answers behind
            db.getContractByHashedBytecode.mockReset().mockResolvedValueOnce(sameCode);
            ContractConnector.mockImplementation(() => ({
                isErc20: jest.fn().mockResolvedValue(false),
                isErc721: jest.fn().mockResolvedValue(false),
                isErc1155: jest.fn().mockResolvedValue(false),
                getBytecode: jest.fn().mockImplementation(async () => {
                    if (verified)
                        verification = { id: 1 };
                    return '0x1234';
                })
            }));

            await processContract({ data: { contractId: 2 } });

            return db.storeContractData.mock.calls.filter(([, , address]) => address === '0x123').map(([, , , data]) => data);
        };

        it('Should not overwrite the name or ABI, scanned or copied, of a contract verified in the meantime', async () => {
            const writes = await run({ verified: true, sameCode: { address: '0x456', abi: [{ other: 'function' }] } });

            expect(writes).toHaveLength(2);
            for (const data of writes) {
                expect(data).not.toHaveProperty('name');
                expect(data).not.toHaveProperty('abi');
            }
            expect(writes[1]).toEqual(expect.objectContaining({ bytecode: '0x1234' }));
        });

        it('Should lock the contract before checking for a verification, and store in the same transaction', async () => {
            const transaction = { id: 'transaction' };
            models.sequelize.transaction.mockImplementationOnce(callback => callback(transaction));

            await run({ verified: false });

            // The first call is the job's initial read
            expect(Contract.findByPk).toHaveBeenNthCalledWith(2, 2, expect.objectContaining({ lock: true, transaction }));
            expect(models.ContractVerification.findOne).toHaveBeenCalledWith(expect.objectContaining({ transaction }));
            expect(db.storeContractData.mock.calls[0][4]).toBe(transaction);
            expect(Contract.findByPk.mock.invocationCallOrder[1]).toBeLessThan(models.ContractVerification.findOne.mock.invocationCallOrder[0]);
        });

        it('Should save the name, ABI and verification of its own import on an unverified contract', async () => {
            const writes = await run({ verified: false });

            expect(writes).toEqual([expect.objectContaining(verifiedFields)]);
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', expect.objectContaining({ contractName: 'Contract' }));
            expect(db.storeContractData.mock.invocationCallOrder[0]).toBeLessThan(db.storeContractVerificationData.mock.invocationCallOrder[0]);
        });
    });

    describe('no code answered by the RPC', () => {
        const safeDestroy = jest.fn();

        beforeEach(() => db.getContractByHashedBytecode.mockReset());

        /**
         * Runs a job of a contract of a public workspace.
         * @param {Object} data - Job payload
         * @param {string} rpcCode - Code answered by the RPC
         * @returns {Promise<void>}
         */
        const run = async (data, rpcCode) => {
            jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
                id: 2,
                address: '0x123',
                safeDestroy,
                workspace: { id: 1, name: 'My Workspace', public: true, networkId: '31337', user: { id: 1, firebaseUserId: '123' } }
            });
            ContractConnector.mockImplementation(() => ({
                isErc20: jest.fn().mockResolvedValue(false),
                isErc721: jest.fn().mockResolvedValue(false),
                isErc1155: jest.fn().mockResolvedValue(false),
                getBytecode: jest.fn().mockResolvedValue(rpcCode)
            }));
            await processContract({ data });
        };

        /**
         * Returns the second check the first job scheduled.
         * @returns {Object} Its payload and delay
         */
        const scheduled = () => {
            expect(enqueue).toHaveBeenCalledTimes(1);
            const [queue, , data, , , delay] = enqueue.mock.calls[0];
            expect(queue).toEqual('processContract');
            return { data, delay };
        };

        it('Should keep a contract whose code shows up on the second check', async () => {
            await run({ contractId: 2 }, '0x');
            const { data, delay } = scheduled();
            expect(safeDestroy).not.toHaveBeenCalled();
            expect(delay).toBeGreaterThanOrEqual(60000);

            await run(data, '0x1234');

            expect(safeDestroy).not.toHaveBeenCalled();
            expect(db.storeContractData).toHaveBeenCalledWith('123', 'My Workspace', '0x123', expect.objectContaining({ bytecode: '0x1234' }));
        });

        it('Should delete a contract when the second check finds no code either', async () => {
            await run({ contractId: 2 }, '0x');
            const { data } = scheduled();

            await run(data, '0x');

            expect(safeDestroy).toHaveBeenCalledTimes(1);
            expect(enqueue).toHaveBeenCalledTimes(1);
        });
    });

    it('Should delete a private workspace contract with no stored code right away', async () => {
        const safeDestroy = jest.fn();
        jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
            address: '0x123',
            bytecode: '0x',
            safeDestroy,
            workspace: { id: 1, name: 'My Workspace', public: false, user: { id: 1, firebaseUserId: '123' } }
        });

        await processContract({ data: { contractId: 2 } });

        expect(safeDestroy).toHaveBeenCalledTimes(1);
        expect(enqueue).not.toHaveBeenCalled();
    });

    describe('name and ABI edited while the job runs', () => {
        /**
         * Runs jobs against a contract kept in memory, queuing one more on each ABI change like the model hook does.
         * A queued job reads the contract as soon as it is queued, as a free worker does while another job still runs.
         * @param {Object} stored - Stored name and ABI, updated by the writes
         * @param {Object} [options]
         * @param {Function} [options.duringFirstJob] - Edit made while the first job runs
         * @param {Object} [options.sameCode] - Local contract with the same code
         * @returns {Promise<number>} Number of jobs run, at most 10
         */
        const runQueue = async (stored, { duringFirstJob, sameCode } = {}) => {
            const queue = [{ ...stored }];
            let jobs = 0;
            db.getContractByHashedBytecode.mockReset().mockResolvedValue(sameCode || null);
            db.storeContractData.mockImplementation(async (_, __, address, data) => {
                if (address !== '0x123')
                    return;
                if (data.name)
                    stored.name = data.name;
                if (data.abi && JSON.stringify(data.abi) !== JSON.stringify(stored.abi)) {
                    stored.abi = data.abi;
                    queue.push({ ...stored });
                }
            });
            while (queue.length && jobs < 10) {
                const read = queue.shift();
                const first = ++jobs === 1;
                jest.spyOn(Contract, 'findByPk').mockResolvedValueOnce({
                    id: 2,
                    address: '0x123',
                    name: read.name,
                    abi: read.abi,
                    workspace: { id: 1, name: 'My Workspace', public: true, networkId: '1', user: { id: 1, firebaseUserId: '123' } }
                });
                ContractConnector.mockImplementation(() => ({
                    isErc20: jest.fn().mockResolvedValue(false),
                    isErc721: jest.fn().mockResolvedValue(false),
                    isErc1155: jest.fn().mockResolvedValue(false),
                    getBytecode: jest.fn().mockImplementation(async () => {
                        if (first && duringFirstJob) {
                            duringFirstJob(stored);
                            queue.push({ ...stored });
                        }
                        return '0x1234';
                    })
                }));
                await processContract({ data: { contractId: 2 } });
            }
            db.storeContractData.mockReset();
            return jobs;
        };

        it('Should keep a name and ABI edited while the job runs, and not queue itself again', async () => {
            const stored = { name: 'Old', abi: [{ old: 'function' }] };
            const edited = [{ edited: 'function' }];

            const jobs = await runQueue(stored, { duringFirstJob: contract => Object.assign(contract, { name: 'New', abi: edited }) });

            expect(stored).toEqual({ name: 'New', abi: edited });
            // The first job, then the one the edit queued
            expect(jobs).toEqual(2);
        });

        it('Should settle on the scanner ABI when the one copied from a local contract differs', async () => {
            const stored = { name: null, abi: null };

            const jobs = await runQueue(stored, { sameCode: { address: '0x456', abi: [{ other: 'function' }] } });

            expect(stored.abi).toEqual([{ my: 'function' }]);
            // The first job, then one for each of its two ABI writes
            expect(jobs).toEqual(3);
        });
    });
});
