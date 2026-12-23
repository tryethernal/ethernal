/**
 * Verification with the real bundled compiler: only the compiler process is replaced, by an in-process call.
 */
require('../mocks/lib/firebase');
require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/rpc');
jest.mock('../../lib/solcCompiler', () => ({
    compile: async ({ input, imports }) => ({
        output: require('solc').compile(input, { import: path => imports[path] || { content: null } }),
        missingImports: []
    })
}));

const solc = require('solc');
const linker = require('solc/linker');
const db = require('../../lib/firebase');
const processContractVerification = require('../../lib/processContractVerification');

const sources = {
    'src/Token.sol': { content: 'pragma solidity ^0.8.0; import "./Base.sol"; import {Math} from "./Math.sol"; import "./Constants.sol"; contract Token is Base { function f(uint a) public pure returns (uint) { return Math.twice(a) + LIMIT; } }' },
    'src/Base.sol': { content: 'pragma solidity ^0.8.0; abstract contract Base { uint public x; }' },
    'src/Math.sol': { content: 'pragma solidity ^0.8.0; library Math { function twice(uint a) external pure returns (uint) { return a * 2; } }' },
    'src/Constants.sol': { content: 'pragma solidity ^0.8.0; uint constant LIMIT = 10;' },
    'Unrelated.sol': { content: 'pragma solidity ^0.8.0; contract Other {}' }
};
const libraries = { 'src/Math.sol': { Math: '0x' + '11'.repeat(20) } };

/** Creation code a deployment tool would send for Token. */
const deployedCode = () => {
    const output = JSON.parse(solc.compile(JSON.stringify({
        language: 'Solidity', sources,
        settings: { optimizer: { enabled: false }, outputSelection: { '*': { '*': ['evm.bytecode.object'] } } }
    })));
    return '0x' + linker.linkBytecode(output.contracts['src/Token.sol'].Token.evm.bytecode.object, libraries);
};

const verify = async (data, payload = {}) => {
    jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValueOnce({ data });
    await processContractVerification(db, {
        compilerVersion: 'v1', contractName: 'Token', contractAddress: '0x123', code: { sources, libraries },
        publicExplorerParams: { userId: 1, workspaceId: 1 }, ...payload
    });
    return db.storeContractVerificationData.mock.calls[0][2];
};

describe('processContractVerification with the real compiler', () => {
    jest.setTimeout(60000);

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(db, 'getWorkspaceById').mockResolvedValue({ id: 1, userId: 1 });
        jest.spyOn(db, 'getUserById').mockResolvedValue({ id: 1 });
        jest.spyOn(db, 'storeContractVerificationData').mockResolvedValue({ id: 1 });
    });

    it('Should store every file the contract is built from, and no other', async () => {
        const stored = await verify(deployedCode());

        expect(Object.keys(stored.sources).sort()).toEqual(['src/Base.sol', 'src/Constants.sol', 'src/Math.sol', 'src/Token.sol']);
        expect(stored.sources['src/Base.sol']).toEqual(sources['src/Base.sol']);
    });

    it('Should also store used files provided as imports', async () => {
        const { 'src/Base.sol': base, ...others } = sources;
        const stored = await verify(deployedCode(), { code: { sources: others, libraries, imports: { 'src/Base.sol': { contents: base.content } } } });

        expect(stored.sources['src/Base.sol']).toEqual(base);
    });

    it('Should count the code as exact only if the metadata hash matches', async () => {
        const code = deployedCode();
        // Changes the last byte of the metadata IPFS hash, which sits just before the solc version entry
        const at = code.lastIndexOf('64736f6c6343') - 2;
        const other = code.slice(0, at) + (code.slice(at, at + 2) === '00' ? '01' : '00') + code.slice(at + 2);

        expect((await verify(other)).exactMatch).toBe(false);
        db.storeContractVerificationData.mockClear();
        expect((await verify(code)).exactMatch).toBe(true);
    });
});
