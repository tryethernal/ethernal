require('../mocks/lib/firebase');
require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/rpc');
const db = require('../../lib/firebase');
const { getProvider } = require('../../lib/rpc');

jest.mock('solc', () => ({
    loadRemoteVersion: jest.fn((compiler, cb) => {
        cb(null, {
            compile: jest.fn().mockReturnValue(JSON.stringify({
                contracts: {
                    source: {
                        MyContract: {
                            evm: {
                                bytecode: {
                                    object: '12341234123412341234123412341234000100011110001'
                                }
                            }
                        }
                    }
                }
            }))
        })
    })
}));
const solc = require('solc');

// The compiler runs in another process (see solcCompiler.test.js): here it is replaced by the solc mock above
jest.mock('../../lib/solcCompiler', () => ({
    compile: jest.fn(({ version, input, imports }) => new Promise((resolve, reject) => {
        require('solc').loadRemoteVersion(version, (error, compiler) => {
            if (error)
                return reject(error);
            const missingImports = [];
            const output = compiler.compile(input, { import: path => {
                if (!imports[path]) {
                    missingImports.push(path);
                    return { content: null };
                }
                return imports[path];
            } });
            resolve({ output, missingImports });
        });
    }))
}));

const solcCompiler = require('../../lib/solcCompiler');
const processContractVerification = require('../../lib/processContractVerification');

afterEach(() => jest.clearAllMocks()); 

// Builders for the CBOR metadata section solc appends to runtime bytecode (hex strings, no 0x prefix).
const hexOfText = (text) => Buffer.from(text, 'utf8').toString('hex');
const ipfsEntry = (fill) => '64' + hexOfText('ipfs') + '5822' + '1220' + fill.repeat(32);
const bzzr0Entry = (fill) => '65' + hexOfText('bzzr0') + '5820' + fill.repeat(32);
const bzzr1Entry = (fill) => '65' + hexOfText('bzzr1') + '5820' + fill.repeat(32);
const solcEntry = '64' + hexOfText('solc') + '43' + '000814';
// CBOR map body followed by its 2-byte length, like solc emits.
const withLength = (body) => body + (body.length / 2).toString(16).padStart(4, '0');
// Real solc >= 0.6 metadata: {"ipfs": <34 bytes>, "solc": <3 bytes>}, 51 bytes + 2 length bytes (0x0033).
const metadata = (fill) => withLength('a2' + ipfsEntry(fill) + solcEntry);

describe('processContractVerification', () => {
    jest.spyOn(db, 'getWorkspaceById').mockResolvedValue({ id: 1, userId: 1, name: 'test' });
    jest.spyOn(db, 'getUserById').mockResolvedValue({ id: 1, firebaseUserId: '123' });
    jest.spyOn(db, 'storeContractVerificationData').mockResolvedValue({ id: 1 });

    it('Should rethrow compiler errors', async () => {
        jest.spyOn(solc, 'loadRemoteVersion').mockImplementationOnce((compiler, cb) => {
            cb(null, {
                compile: jest.fn().mockReturnValue(JSON.stringify({ errors: [{ severity: 'error', message: 'error' }] }))
            })
        });

        const message = {
            code: {
                sources: { source: 'source' },
                imports: { 'Import.sol': { contents: 'import' }}
            },
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract'
        };

        await expect(async () => {
            await processContractVerification(db, message); 
        }).rejects.toEqual({ severity: 'error', message: 'error' });
    });

    it('Should handle imports', async () => {
        jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x12341234123412341234123412341234000100011110001' });

        jest.spyOn(solc, 'loadRemoteVersion').mockImplementationOnce((compiler, cb) => {
            cb(null, {
                compile: jest.fn((inputs, importsObj) => {
                    importsObj.import('Import.sol');
                    return JSON.stringify({
                        contracts: {
                            source: {
                                MyContract: {
                                    evm: {
                                        bytecode: {
                                            object: '12341234123412341234123412341234000100011110001'
                                        }
                                    }
                                }
                            }
                        }
                    });
                })
            })
        });

        const message = {
            compilerVersion: '1',
            code: {
                sources: { source: 'source' },
                imports: { 'Import.sol': { contents: 'import' }}
            },
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract'
        };

        await processContractVerification(db, message); 
        expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', {
            compilerVersion: '1',
            constructorArguments: '',
            contractName: 'MyContract',
            evmVersion: 'cancun',
            sources: message.code.sources,
            libraries: undefined,
            runs: undefined,
            exactMatch: expect.any(Boolean),
            partialMatch: false,
            uncheckedConstructor: false,
            contractData: expect.objectContaining({ name: 'MyContract' })
        });
    });

    it('Should throw an error if imports are missing', async () => {
        jest.spyOn(solc, 'loadRemoteVersion').mockImplementationOnce((compiler, cb) => {
            cb(null, {
                compile: jest.fn((inputs, importsObj) => {
                    importsObj.import('Import.sol');
                })
            })
        });

        const message = {
            code: {
                sources: { source: 'source' },
                imports: { import: { contents: 'import' }}
            },
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract'
        };

        await expect(async () => {
            await processContractVerification(db, message); 
        }).rejects.toEqual(new Error(`Missing following imports: Import.sol`));
    });

    it('Should throw an error if it cannot load the compiler', async () => {
        jest.spyOn(solc, 'loadRemoteVersion').mockImplementationOnce((compiler, cb) => {
            cb(new Error('Invalid compiler'), null);
        });
        const message = {
            code: {
                sources: { source: 'source' },
                imports: { import: { contents: 'import' }}
            },
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract'
        };

        await expect(async () => {
            await processContractVerification(db, message); 
        }).rejects.toEqual(new Error('Invalid compiler'));
    });

    it('Should throw an error if evmVersion is invalid', async () => {
        const message = {
            code: {
                sources: { source: 'source' },
                imports: { import: { contents: 'import' }}
            },
            evmVersion: 'Saint Même le Tenu',
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract'
        };

        await expect(async () => {
            await processContractVerification(db, message); 
        }).rejects.toEqual(new Error(`Invalid EVM version "Saint Même le Tenu". Valid versions are: homestead, tangerineWhistle, spuriousDragon, byzantium, constantinople, petersburg, istanbul, berlin, london, paris, shanghai, cancun.`));
    });

    it('Should throw an error if there is a user / workspace mismatch', async () => {
        jest.spyOn(db, 'getWorkspaceById').mockResolvedValueOnce({ id: 1, userId: 2, name: 'test' });
        
        const message = {
            code: {
                sources: { source: 'source' },
                imports: { import: { contents: 'import' }}
            },
            optimizer: true,
            runs: -1,
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract'
        };

        await expect(async () => {
            await processContractVerification(db, message); 
        }).rejects.toEqual(new Error('Workspace / User mismatch'));
    });

    it('Should throw an error with a negative number of runs', async () => {
        const message = {
            code: {
                sources: { source: 'source' },
                imports: { import: { contents: 'import' }}
            },
            optimizer: true,
            runs: -1,
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract'
        };

        await expect(async () => {
            await processContractVerification(db, message); 
        }).rejects.toEqual(new Error('"runs" must be greater than 0.'));
    });

    it('Should throw an error if there is no source code', async () => {
        const message = {
            code: {}
        };

        await expect(async () => {
            await processContractVerification(db, message); 
        }).rejects.toEqual(new Error('Missing source code.'));
    });

    it('Should link bytecode if libraries are passed', async () => {
        jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x12341234123412341234123412341234000100011110001' });

        const message = {
            compilerVersion: '1',
            evmVersion: 'berlin',
            runs: 200,
            code: {
                sources: { source: 'source' },
                imports: { import: { contents: 'import' }},
                libraries: {
                    MyLibrary: '0xabcd'
                }
            },
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract'
        };

        await processContractVerification(db, message);
        expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', expect.objectContaining({ contractData: expect.objectContaining({ name: 'MyContract' }) }));
        expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', {
            compilerVersion: '1',
            constructorArguments: '',
            contractName: 'MyContract',
            evmVersion: 'berlin',
            sources: message.code.sources,
            libraries: { MyLibrary: '0xabcd' },
            runs: 200,
            exactMatch: expect.any(Boolean),
            partialMatch: false,
            uncheckedConstructor: false,
            contractData: expect.objectContaining({ name: 'MyContract' })
        });
    });

    const uintArgument = 'abcd'.padStart(64, '0');
    /** Compile a constructor with a single word of deployment data. */
    const mockUintConstructor = () => {
        const object = '60806040';
        const abi = [{ type: 'constructor', inputs: [{ type: 'uint256' }] }];
        solcCompiler.compile.mockResolvedValueOnce({
            output: JSON.stringify({ contracts: { source: { MyContract: { abi, evm: { bytecode: { object } } } } } }),
            missingImports: []
        });
        db.getContractDeploymentTxByAddress.mockResolvedValueOnce({ data: '0x' + object + uintArgument.toUpperCase() });
    };

    it('Should append constructor arguments properly', async () => {
        mockUintConstructor();

        const message = {
            compilerVersion: '1',
            evmVersion: 'berlin',
            runs: 200,
            code: {
                sources: { source: 'source' },
                imports: { import: { contents: 'import' }}
            },
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract',
            constructorArguments: uintArgument
        };

        await processContractVerification(db, message);
        expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', expect.objectContaining({ contractData: expect.objectContaining({ name: 'MyContract' }) }));
        expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', {
            compilerVersion: '1',
            constructorArguments: uintArgument,
            contractName: 'MyContract',
            evmVersion: 'berlin',
            sources: message.code.sources,
            libraries: undefined,
            runs: 200,
            exactMatch: expect.any(Boolean),
            partialMatch: false,
            uncheckedConstructor: false,
            contractData: expect.objectContaining({ name: 'MyContract' })
        });
    });

    it('Should accept 0x-prefixed constructor arguments and store them without the prefix', async () => {
        mockUintConstructor();

        const message = {
            compilerVersion: '1',
            evmVersion: 'berlin',
            runs: 200,
            code: {
                sources: { source: 'source' },
                imports: { import: { contents: 'import' }}
            },
            publicExplorerParams: {
                userId: 1,
                workspaceId: 1
            },
            contractAddress: '0x123',
            contractName: 'MyContract',
            constructorArguments: '0x' + uintArgument
        };

        await processContractVerification(db, message);
        expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', expect.objectContaining({
            constructorArguments: uintArgument
        }));
    });

    it.each([
        ['odd length', '00abc'],
        ['non-hex characters', '00abzz'],
        ['not a string', { length: 2 }],
        ['false', false],
        ['zero', 0]
    ])('Should reject constructor arguments that are not even-length hex (%s)', async (_, constructorArguments) => {
        const message = {
            compilerVersion: '1',
            code: { sources: { source: 'source' } },
            publicExplorerParams: { userId: 1, workspaceId: 1 },
            contractAddress: '0x123',
            contractName: 'MyContract',
            constructorArguments
        };

        await expect(processContractVerification(db, message)).rejects.toThrow('Invalid constructor arguments');
    });

    it('Should reject constructor arguments that do not match the deployment transaction (longer than the data)', async () => {
        jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x1234' });

        const message = {
            compilerVersion: '1',
            code: { sources: { source: 'source' } },
            publicExplorerParams: { userId: 1, workspaceId: 1 },
            contractAddress: '0x123',
            contractName: 'MyContract',
            constructorArguments: 'aa'.repeat(10)
        };

        await expect(processContractVerification(db, message)).rejects.toThrow('Constructor arguments do not match the deployment transaction');
    });

    // NOTE: before the fix this call never returned (synchronous infinite loop), so jest's own timeout cannot
    // interrupt it. Run this file under an external timeout when checking for regressions.
    it('Should terminate and not verify a factory contract when the constructor arguments end with a metadata marker', async () => {
        // Runtime code embedding a second metadata blob, followed by its own trailing metadata.
        const compiled = 'cc'.repeat(10) + metadata('dd') + metadata('ee');
        const nested = 'ff'.repeat(8) + metadata('aa');
        const maliciousArguments = metadata('aa');

        jest.spyOn(solc, 'loadRemoteVersion').mockImplementationOnce((compiler, cb) => {
            cb(null, {
                compile: jest.fn().mockReturnValue(JSON.stringify({
                    contracts: {
                        source: {
                            Factory: { abi: [], evm: { bytecode: { object: compiled }}},
                            Product: { abi: [], evm: { bytecode: { object: nested }}}
                        }
                    }
                }))
            });
        });
        jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x' + '99'.repeat(10) + metadata('88') + maliciousArguments });

        const message = {
            compilerVersion: '1',
            code: { sources: { source: 'source' } },
            publicExplorerParams: { userId: 1, workspaceId: 1 },
            contractAddress: '0x123',
            contractName: 'Factory',
            constructorArguments: maliciousArguments
        };

        await expect(processContractVerification(db, message)).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
        expect(db.storeContractVerificationData).not.toHaveBeenCalled();
    }, 5000);

    describe('metadata stripping', () => {
        const baseMessage = (contractName = 'MyContract') => ({
            compilerVersion: '1',
            code: { sources: { source: 'source' } },
            publicExplorerParams: { userId: 1, workspaceId: 1 },
            contractAddress: '0x123',
            contractName
        });
        const mockCompiledBytecode = (object) => {
            jest.spyOn(solc, 'loadRemoteVersion').mockImplementationOnce((compiler, cb) => {
                cb(null, {
                    compile: jest.fn().mockReturnValue(JSON.stringify({
                        contracts: { source: { MyContract: { abi: [], evm: { bytecode: { object }}}}}
                    }))
                });
            });
        };

        it('Should strip real metadata so builds differing only by metadata verify', async () => {
            mockCompiledBytecode('60806040' + metadata('11'));
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x60806040' + metadata('22') });

            await expect(processContractVerification(db, baseMessage())).resolves.toEqual({ verificationSucceded: true });
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', expect.objectContaining({ partialMatch: true }));
        });

        it('Should explain extra deployment data after the compiled code', async () => {
            const code = '60806040' + metadata('11');
            mockCompiledBytecode(code);
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x' + code + metadata('22') });

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow('extra data after the contract code');
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it.each([
            ['ipfs + solc', (fill) => 'a2' + ipfsEntry(fill) + solcEntry],
            ['bzzr1 + solc', (fill) => 'a2' + bzzr1Entry(fill) + '64' + hexOfText('solc') + '43' + '000508'],
            ['bzzr0 + solc', (fill) => 'a2' + bzzr0Entry(fill) + '64' + hexOfText('solc') + '43' + '000417'],
            ['ipfs + experimental + solc', (fill) => 'a3' + ipfsEntry(fill) + '6c' + hexOfText('experimental') + 'f5' + solcEntry],
            ['ipfs + solc as text string', (fill) => 'a2' + ipfsEntry(fill) + '64' + hexOfText('solc') + '69' + hexOfText('0.8.0-dev')]
        ])('Should strip real solc metadata (%s)', async (name, body) => {
            mockCompiledBytecode('60806040' + withLength(body('11')));
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x60806040' + withLength(body('22')) });

            await expect(processContractVerification(db, baseMessage())).resolves.toEqual({ verificationSucceded: true });
        });

        it.each([
            ['garbage body behind a map header', (fill) => 'a2' + fill.repeat(50)],
            ['map declaring more entries than present', (fill) => 'a2' + ipfsEntry(fill)],
            ['truncated byte string', (fill) => 'a1' + '64' + hexOfText('ipfs') + '5822' + '1220' + fill.repeat(10)],
            ['bytes left over after the map', (fill) => 'a2' + ipfsEntry(fill) + solcEntry + fill.repeat(2)],
            ['unknown key', (fill) => 'a2' + ipfsEntry(fill) + '63' + hexOfText('foo') + '43' + '000814'],
            ['ipfs as text string', (fill) => 'a2' + '64' + hexOfText('ipfs') + '62' + fill.repeat(2) + solcEntry],
            ['experimental that is not a boolean', (fill) => 'a3' + ipfsEntry(fill) + '6c' + hexOfText('experimental') + '01' + solcEntry],
            ['solc as integer', (fill) => 'a2' + ipfsEntry(fill) + '64' + hexOfText('solc') + '01'],
            ['duplicate keys', (fill) => 'a2' + '64' + hexOfText('solc') + '43' + fill.repeat(3) + '64' + hexOfText('solc') + '43' + fill.repeat(3)],
            ['key that is a byte string', (fill) => 'a1' + '44' + hexOfText('ipfs') + '41' + fill],
            ['nested map as value', (fill) => 'a1' + '64' + hexOfText('solc') + 'a0' + fill.repeat(3)],
            ['non-minimal length encoding', (fill) => 'a1' + '7804' + hexOfText('solc') + '43' + fill.repeat(3)],
            ['indefinite-length map', (fill) => 'bf' + ipfsEntry(fill) + solcEntry + 'ff']
        ])('Should not strip a section with a valid-looking start but invalid CBOR (%s)', async (name, body) => {
            // Identical code in front, different bodies behind. If the body were stripped the builds would
            // wrongly verify; it is real code (or garbage) so it must be compared.
            mockCompiledBytecode('60806040' + withLength(body('11')));
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x60806040' + withLength(body('22')) });

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should not strip a tail ending in 0033 that is not CBOR metadata', async () => {
            // Same first 98 chars, different tail. The tail looks like a 51-byte metadata blob but does not start
            // with a CBOR map header, so it is real code and must be compared.
            const head = 'c1'.repeat(49);
            mockCompiledBytecode(head + 'cc'.repeat(51) + '0033');
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x' + head + 'dd'.repeat(51) + '0033' });

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should not strip when the declared metadata length exceeds the bytecode', async () => {
            mockCompiledBytecode('aa'.repeat(10) + '0033');
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x' + 'bb'.repeat(10) + '0033' });

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
        });

        it('Should not strip when the declared metadata length is zero', async () => {
            const head = 'aa'.repeat(10);
            mockCompiledBytecode(head + '0000');
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x' + head + metadata('22') });

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
        });
    });

    describe('constructor arguments', () => {
        const message = (constructorArguments) => ({
            compilerVersion: '1',
            code: { sources: { source: 'source' } },
            publicExplorerParams: { userId: 1, workspaceId: 1 },
            contractAddress: '0x123',
            contractName: 'MyContract',
            constructorArguments
        });

        it('Should reject same-length arguments that differ from the deployment data', async () => {
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x1234123412341234123412341234123400010001111000100abcd' });

            await expect(processContractVerification(db, message('00abce'))).rejects.toThrow('Constructor arguments do not match the deployment transaction');
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should match constructor arguments case-insensitively', async () => {
            mockUintConstructor();

            await processContractVerification(db, message(uintArgument));
            expect(db.storeContractVerificationData).toHaveBeenCalled();
        });

        it('Should allow empty and null arguments', async () => {
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValue({ data: '0x12341234123412341234123412341234000100011110001' });

            await processContractVerification(db, message(''));
            await processContractVerification(db, message(null));
            await processContractVerification(db, message(undefined));
            expect(db.storeContractVerificationData).toHaveBeenCalledTimes(3);
        });
    });

    describe('contracts without an indexed deployment transaction (e.g. created by a factory)', () => {
        const RPC_SERVER = 'https://rpc.example.com';
        const ADDRESS = '0x' + 'ab'.repeat(20);
        // PUSH32 <value>: how solc reserves an immutable slot (the 32 value bytes are zeros in compiled code).
        const push32 = (valueByte) => '7f' + valueByte.repeat(32);
        let getCode;

        /**
         * Builds a verification message for a contract created by another contract.
         * @param {Object} [extra={}] - Fields that override or extend the defaults.
         * @returns {Object} The message passed to processContractVerification.
         */
        const baseMessage = (extra = {}) => ({
            compilerVersion: '1',
            code: { sources: { source: 'source' } },
            publicExplorerParams: { userId: 1, workspaceId: 1 },
            contractAddress: ADDRESS,
            contractName: 'MyContract',
            ...extra
        });

        /**
         * Makes the next compilation return MyContract with the given bytecode.
         * @param {string} creationObject - Creation bytecode, without 0x.
         * @param {string} deployedObject - Runtime bytecode, without 0x.
         * @param {Object} [immutableReferences={}] - solc's immutableReferences of the runtime bytecode.
         * @returns {void}
         */
        const mockCompiledContract = (creationObject, deployedObject, immutableReferences = {}) => {
            jest.spyOn(solc, 'loadRemoteVersion').mockImplementationOnce((compiler, cb) => {
                cb(null, {
                    compile: jest.fn().mockReturnValue(JSON.stringify({
                        contracts: { source: { MyContract: { abi: [], evm: {
                            bytecode: { object: creationObject },
                            deployedBytecode: { object: deployedObject, immutableReferences }
                        }}}}
                    }))
                });
            });
        };

        /**
         * Makes the explorer's RPC return the given code for the contract address.
         * @param {string|Promise} onChainCode - Code at the address (with 0x), or the pending promise to return.
         * @returns {void}
         */
        const mockOnChainCode = (onChainCode) => {
            getCode = jest.fn().mockReturnValue(Promise.resolve(onChainCode));
            getProvider.mockReturnValueOnce({ getCode });
        };

        beforeEach(() => {
            jest.spyOn(db, 'getWorkspaceById').mockResolvedValueOnce({ id: 1, userId: 1, name: 'test', rpcServer: RPC_SERVER });
            jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce(null);
        });

        it('Should verify against the on-chain runtime code, ignoring metadata, and store no constructor arguments', async () => {
            mockCompiledContract('6080604052' + 'aa'.repeat(4) + '6080604052' + metadata('11'), '6080604052' + metadata('11'));
            mockOnChainCode('0x6080604052' + metadata('22'));

            await expect(processContractVerification(db, baseMessage({ constructorArguments: '00abcd' }))).resolves.toEqual({ verificationSucceded: true });
            expect(getProvider).toHaveBeenCalledWith(RPC_SERVER);
            expect(getCode).toHaveBeenCalledWith(ADDRESS, 'latest');
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, ADDRESS, {
                compilerVersion: '1',
                constructorArguments: '',
                contractName: 'MyContract',
                evmVersion: 'cancun',
                sources: { source: 'source' },
                libraries: undefined,
                runs: undefined,
                exactMatch: false,
                partialMatch: true,
                uncheckedConstructor: false,
                contractData: expect.objectContaining({ name: 'MyContract' })
            });
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, ADDRESS, expect.objectContaining({ contractData: { name: 'MyContract', abi: [] } }));
        });

        it('Should ignore the value of immutables when comparing with the on-chain code', async () => {
            const compiledRuntime = '6080604052' + push32('00') + '5050' + metadata('11');
            const onChainRuntime = '0x6080604052' + push32('ab') + '5050' + metadata('22');
            mockCompiledContract('6080604052', compiledRuntime, { '12': [{ start: 6, length: 32 }] });
            mockOnChainCode(onChainRuntime);

            await expect(processContractVerification(db, baseMessage())).resolves.toEqual({ verificationSucceded: true });
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, ADDRESS, expect.objectContaining({ constructorArguments: '' }));
        });

        it('Should mark unchecked immutables as partial even with identical metadata', async () => {
            mockCompiledContract('6080', '6080' + push32('00') + metadata('11'), { '7': [{ start: 3, length: 32 }] });
            mockOnChainCode('0x6080' + push32('ab') + metadata('11'));

            await processContractVerification(db, baseMessage());
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, ADDRESS, expect.objectContaining({ exactMatch: false, partialMatch: true, uncheckedConstructor: true }));
        });

        it('Should not ignore differences outside the immutable slots', async () => {
            const compiledRuntime = '6080604052' + push32('00') + '5050' + metadata('11');
            const onChainRuntime = '0x6080604052' + push32('ab') + '5151' + metadata('22');
            mockCompiledContract('6080604052', compiledRuntime, { '12': [{ start: 6, length: 32 }] });
            mockOnChainCode(onChainRuntime);

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should ignore the value of an immutable referenced several times', async () => {
            const compiledRuntime = '6080604052' + push32('00') + '50' + push32('00') + metadata('11');
            const onChainRuntime = '0x6080604052' + push32('cd') + '50' + push32('cd') + metadata('22');
            mockCompiledContract('6080604052', compiledRuntime, { '7': [{ start: 6, length: 32 }, { start: 6 + 33 + 1, length: 32 }] });
            mockOnChainCode(onChainRuntime);

            await expect(processContractVerification(db, baseMessage())).resolves.toEqual({ verificationSucceded: true });
        });

        it('Should reject different values for occurrences of the same immutable', async () => {
            const compiledRuntime = '6080604052' + push32('00') + '50' + push32('00') + metadata('11');
            const onChainRuntime = '0x6080604052' + push32('cd') + '50' + push32('ef') + metadata('22');
            mockCompiledContract('6080604052', compiledRuntime, { '7': [{ start: 6, length: 32 }, { start: 6 + 33 + 1, length: 32 }] });
            mockOnChainCode(onChainRuntime);

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        const validRuntime = '6080604052' + push32('00') + '5050';
        it.each([
            ['is not 32 bytes long', validRuntime, { '1': [{ start: 6, length: 31 }] }],
            ['does not follow a PUSH32', validRuntime, { '1': [{ start: 5, length: 32 }] }],
            ['goes past the end of the code', validRuntime, { '1': [{ start: 1000, length: 32 }] }],
            ['is cut by the end of the code', '6080604052' + '7f' + '00'.repeat(20), { '1': [{ start: 6, length: 32 }] }],
            ['has a negative offset', validRuntime, { '1': [{ start: -1, length: 32 }] }],
            ['has a fractional offset', validRuntime, { '1': [{ start: 6.5, length: 32 }] }]
        ])('Should reject an immutable reference that %s', async (_label, runtime, immutableReferences) => {
            // The on-chain code is identical to the compiled one: only the invalid reference can make this fail
            mockCompiledContract('6080604052', runtime, immutableReferences);
            mockOnChainCode('0x' + runtime);

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should link libraries into the runtime bytecode', async () => {
            const placeholder = '__MyLibrary'.padEnd(40, '_');
            mockCompiledContract('6080604052', `1234${placeholder}1234`);
            mockOnChainCode('0x1234' + 'abcd'.padStart(40, '0') + '1234');

            await expect(processContractVerification(db, baseMessage({ code: { sources: { source: 'source' }, libraries: { MyLibrary: '0xabcd' } } }))).resolves.toEqual({ verificationSucceded: true });
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, ADDRESS, expect.objectContaining({ libraries: { MyLibrary: '0xabcd' } }));
        });

        it('Should throw the mismatch error if the runtime code does not match', async () => {
            mockCompiledContract('6080604052', '6080604052' + metadata('11'));
            mockOnChainCode('0x6080604053' + metadata('11'));

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode. Make sure you uploaded the correct source code, linked all the libraries and provided the constructor arguments.");
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
            expect(db.storeContractData).not.toHaveBeenCalled();
        });

        it('Should not strip a tail that only looks like metadata from the on-chain code', async () => {
            // Ends with 0x0033 like real metadata, but is not a CBOR map: the strict validator must leave it, so the codes differ.
            mockCompiledContract('6080604052', '6080604052' + metadata('11'));
            mockOnChainCode('0x6080604052' + 'dd'.repeat(51) + '0033');

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should throw the mismatch error if the compiled contract has no runtime bytecode', async () => {
            mockCompiledContract('', '');
            mockOnChainCode('0x6080604052');

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("Compiled bytecode doesn't match runtime bytecode");
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should keep the not indexed error if there is no code at the address', async () => {
            mockCompiledContract('6080604052', '6080604052' + metadata('11'));
            mockOnChainCode('0x');

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow("This contract cannot be verified at the moment because the deployment transaction hasn't been indexed.");
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should reject a malformed on-chain code response', async () => {
            mockCompiledContract('6080604052', '6080604052');
            mockOnChainCode('0x60806040zz');

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow('Invalid code returned by the RPC server');
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should not query the RPC server with something that is not an address', async () => {
            mockCompiledContract('6080604052', '6080604052');

            await expect(processContractVerification(db, baseMessage({ contractAddress: 'vitalik.eth' }))).rejects.toThrow('Invalid contract address');
            expect(getProvider).not.toHaveBeenCalled();
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should not verify when the RPC URL is refused by the SSRF guard', async () => {
            mockCompiledContract('6080604052', '6080604052');
            getProvider.mockImplementationOnce(() => { throw new Error('RPC URL blocked: internal hostname'); });

            await expect(processContractVerification(db, baseMessage())).rejects.toThrow('RPC URL blocked');
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should give up when the RPC server does not answer in time', async () => {
            jest.useFakeTimers();
            try {
                mockCompiledContract('6080604052', '6080604052');
                getCode = jest.fn().mockReturnValue(new Promise(() => {}));
                getProvider.mockReturnValueOnce({ getCode });

                const verification = processContractVerification(db, baseMessage());
                const outcome = verification.then(() => null, (error) => error);
                // Let the verification reach the RPC call (and arm its timer) before moving the clock.
                for (let i = 0; i < 100 && !getCode.mock.calls.length; i++)
                    await Promise.resolve();
                expect(getCode).toHaveBeenCalled();
                await jest.advanceTimersByTimeAsync(10000);
                expect((await outcome).message).toBe('Timed out after 10000 ms.');
                expect(db.storeContractVerificationData).not.toHaveBeenCalled();
            } finally {
                jest.useRealTimers();
            }
        });
    });

    it('Should not read on-chain code when the deployment transaction is indexed', async () => {
        jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x12341234123412341234123412341234000100011110001' });

        await processContractVerification(db, {
            compilerVersion: '1',
            code: { sources: { source: 'source' } },
            publicExplorerParams: { userId: 1, workspaceId: 1 },
            contractAddress: '0x123',
            contractName: 'MyContract'
        });
        expect(getProvider).not.toHaveBeenCalled();
        expect(db.storeContractVerificationData).toHaveBeenCalled();
    });

    describe('a contract that is already verified', () => {
        const CREATION = '60806040' + metadata('11');
        const message = () => ({
            compilerVersion: '1',
            code: { sources: { source: 'source' } },
            publicExplorerParams: { userId: 1, workspaceId: 1 },
            contractAddress: '0x123',
            contractName: 'MyContract'
        });
        const verifiedAs = (exactMatch, partialMatch = !exactMatch) => jest.spyOn(db, 'getContractByWorkspaceId').mockResolvedValueOnce({ verification: { exactMatch, partialMatch } });
        const deployed = (data) => jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data: '0x' + data });
        const compiled = () => jest.spyOn(solc, 'loadRemoteVersion').mockImplementationOnce((_version, cb) => cb(null, {
            compile: jest.fn().mockReturnValue(JSON.stringify({ contracts: { source: { MyContract: { abi: [], evm: { bytecode: { object: CREATION } } } } } }))
        }));

        it.each([null, false])('Should leave older verifications alone (exact: %s)', async (exactMatch) => {
            verifiedAs(exactMatch, null);
            await expect(processContractVerification(db, message())).rejects.toMatchObject({ alreadyVerified: true });
            expect(solc.loadRemoteVersion).not.toHaveBeenCalled();
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should refuse before compiling when the stored verification is exact', async () => {
            verifiedAs(true);

            await expect(processContractVerification(db, message())).rejects.toMatchObject({ alreadyVerified: true });
            expect(solc.loadRemoteVersion).not.toHaveBeenCalled();
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it.each([[false], [null]])('Should refuse a non exact result when the stored one is not exact (%s)', async (stored) => {
            compiled();
            verifiedAs(stored);
            deployed('60806040' + metadata('22'));

            await expect(processContractVerification(db, message())).rejects.toMatchObject({ alreadyVerified: true });
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });

        it('Should replace a non exact verification with an exact one', async () => {
            compiled();
            verifiedAs(false);
            deployed(CREATION);

            await expect(processContractVerification(db, message())).resolves.toEqual({ verificationSucceded: true });
            expect(db.storeContractVerificationData).toHaveBeenCalledWith(1, '0x123', expect.objectContaining({ exactMatch: true, contractData: { name: 'MyContract', abi: [] } }));
        });

        it('Should report a refusal when nothing could be stored', async () => {
            compiled();
            deployed(CREATION);
            db.storeContractVerificationData.mockResolvedValueOnce({ id: null });

            await expect(processContractVerification(db, message())).rejects.toMatchObject({ alreadyVerified: true });
        });
    });
});
