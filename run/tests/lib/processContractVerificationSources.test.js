/**
 * Verification with the real bundled compiler: only the compiler process is replaced, by an in-process call.
 */
require('../mocks/lib/firebase');
require('../mocks/models');
require('../mocks/lib/queue');
require('../mocks/lib/rpc');
// Outputs are kept, as the byte by byte tests verify the same sources many times
const mockOutputs = new Map();
jest.mock('../../lib/solcCompiler', () => ({
    compile: async ({ input, imports }) => {
        const key = JSON.stringify([input, imports]);
        if (!mockOutputs.has(key))
            mockOutputs.set(key, require('solc').compile(input, { import: path => imports[path] || { content: null } }));
        return { output: mockOutputs.get(key), missingImports: [] };
    }
}));

const ethers = require('ethers');
const verifierParams = require('../../lib/verifierParams');
const solc = require('solc');
const linker = require('solc/linker');
const db = require('../../lib/firebase');
const solcCompiler = require('../../lib/solcCompiler');
const { getProvider } = require('../../lib/rpc');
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

describe('processContractVerification with compiler remappings', () => {
    jest.setTimeout(60000);

    const remapped = {
        'src/Vault.sol': { content: 'pragma solidity ^0.8.0; import "@dep/Base.sol"; contract Vault is Base {}' },
        'lib/dep/src/Base.sol': { content: 'pragma solidity ^0.8.0; abstract contract Base { uint public x; }' }
    };
    const remappings = ['@dep/=lib/dep/src/'];

    /** Creation code a deployment tool using the remappings would send for Vault. */
    const creationCode = () => {
        const output = JSON.parse(solc.compile(JSON.stringify({
            language: 'Solidity', sources: remapped,
            settings: { remappings, optimizer: { enabled: false }, outputSelection: { '*': { '*': ['evm.bytecode.object'] } } }
        })));
        return '0x' + output.contracts['src/Vault.sol'].Vault.evm.bytecode.object;
    };

    /** Payload of an Etherscan-compatible standard JSON input request. */
    const request = settings => verifierParams['solidity-standard-json-input']({
        contractaddress: '0x123', contractname: 'src/Vault.sol:Vault', compilerversion: 'v1',
        sourceCode: JSON.stringify({ language: 'Solidity', sources: remapped, settings })
    });

    /** For requests refused before the deployment transaction is read. */
    const submit = settings => processContractVerification(db, { ...request(settings), publicExplorerParams: { userId: 1, workspaceId: 1 } });

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(db, 'getWorkspaceById').mockResolvedValue({ id: 1, userId: 1 });
        jest.spyOn(db, 'getUserById').mockResolvedValue({ id: 1 });
        jest.spyOn(db, 'storeContractVerificationData').mockResolvedValue({ id: 1 });
    });

    it('Should resolve imports through the remappings of a standard JSON input', async () => {
        const stored = await verify(creationCode(), request({ remappings }));

        expect(Object.keys(stored.sources).sort()).toEqual(['lib/dep/src/Base.sol', 'src/Vault.sol']);
        // The metadata hash covers the remappings
        expect(stored.exactMatch).toBe(true);
    });

    it.each([
        ['none', {}],
        ['an empty list', { remappings: [] }]
    ])('Should leave the compiler input unchanged with %s', async (_label, settings) => {
        const compile = jest.spyOn(solcCompiler, 'compile');

        await expect(submit(settings)).rejects.toMatchObject({ message: expect.stringContaining('@dep/Base.sol') });

        expect(JSON.parse(compile.mock.calls[0][0].input).settings).not.toHaveProperty('remappings');
        compile.mockRestore();
    });

    it.each([
        ['a string', '@dep/=lib/', 'Invalid remappings'],
        ['an object', { a: 'b' }, 'Invalid remappings'],
        ['a list holding something else than strings', ['@dep/=lib/', 1], 'Invalid remappings'],
        ['more than 1,000 entries', Array(1001).fill('a/=b/'), 'Too many remappings'],
        ['an entry over 1,000 characters', ['a/=' + 'b'.repeat(998)], 'Remapping too long']
    ])('Should refuse %s before compiling', async (_label, value, message) => {
        const compile = jest.spyOn(solcCompiler, 'compile');

        await expect(submit({ remappings: value })).rejects.toThrow(message);

        expect(compile).not.toHaveBeenCalled();
        compile.mockRestore();
    });
});

describe('processContractVerification of contracts containing other contracts', () => {
    jest.setTimeout(300000);

    const PRAGMA = 'pragma solidity ^0.8.0; ';
    const CHILD = 'contract Child { uint public a = 1; } ';
    const OTHER = 'contract Other { uint public b = 2; } ';
    const PARENT = 'contract Parent { function f() public { new Child(); } }';

    const scenarios = {
        'one contract': { 'A.sol': CHILD + PARENT },
        'two contracts': { 'A.sol': CHILD + OTHER + 'contract Parent { function f() public { new Child(); new Other(); } }' },
        'a contract used twice': { 'A.sol': CHILD + 'contract Parent { constructor() { new Child(); } function f() public { new Child(); } }' },
        'two levels created by constructors': { 'A.sol': CHILD + 'contract Middle { constructor() { new Child(); } } contract Parent { constructor() { new Middle(); } }' },
        'two levels, inner declared first': { 'A.sol': CHILD + 'contract Middle { function g() public { new Child(); } } contract Parent { function f() public { new Middle(); new Child(); } }' },
        'two levels, outer declared first': { 'A.sol': 'contract Parent { function f() public { new Middle(); } } contract Middle { function g() public { new Child(); } } ' + CHILD },
        'imported contracts': { 'A.sol': 'import "B.sol"; contract Parent { function f() public { new Child(); new Other(); } }', 'B.sol': CHILD + OTHER },
        'runtime code of a contract': { 'A.sol': CHILD + 'contract Parent { function f() public pure returns (bytes memory) { return type(Child).runtimeCode; } }' },
        'a contract using a library': {
            'A.sol': 'library Lib { function one() external pure returns (uint) { return 1; } } contract Child { function g() public pure returns (uint) { return Lib.one(); } } ' + PARENT,
        }
    };
    const libraryAddresses = { 'a contract using a library': { 'A.sol': { Lib: '0x' + 'Ab'.repeat(20) } } };

    const toSources = (files, comment = '') => Object.fromEntries(Object.entries(files)
        .map(([name, content]) => [name, { content: PRAGMA + content + comment }]));

    /** Creation and runtime code of Parent, as built by a deployment tool. */
    const build = (sources, libraries = {}) => {
        const output = JSON.parse(solc.compile(JSON.stringify({
            language: 'Solidity', sources,
            settings: { optimizer: { enabled: false }, outputSelection: { '*': { '*': ['evm.bytecode.object', 'evm.deployedBytecode.object'] } } }
        })));
        const { evm } = output.contracts['A.sol'].Parent;
        return {
            creation: linker.linkBytecode(evm.bytecode.object, libraries),
            runtime: linker.linkBytecode(evm.deployedBytecode.object, libraries)
        };
    };

    /** Positions of the bytes that are not in a metadata section ({ipfs, solc}: 51 bytes and 2 length bytes). */
    const codePositions = (hex) => {
        const metadata = new Set();
        for (const { index } of hex.matchAll(/a264697066735822[0-9a-f]{68}64736f6c6343[0-9a-f]{6}0033/g))
            for (let i = index / 2; i < index / 2 + 53; i++)
                metadata.add(i);
        return [...Array(hex.length / 2).keys()].filter(i => !metadata.has(i));
    };

    const changeByte = (hex, position) => {
        const byte = (parseInt(hex.substr(position * 2, 2), 16) ^ 1).toString(16).padStart(2, '0');
        return hex.slice(0, position * 2) + byte + hex.slice(position * 2 + 2);
    };

    const paths = {
        'deployment transaction': {
            kind: 'creation',
            serve: code => db.getContractDeploymentTxByAddress.mockResolvedValue({ data: '0x' + code })
        },
        'on-chain code': {
            kind: 'runtime',
            serve: code => {
                db.getContractDeploymentTxByAddress.mockResolvedValue(null);
                getProvider.mockReturnValue({ getCode: async () => '0x' + code });
            }
        }
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(db, 'getWorkspaceById').mockResolvedValue({ id: 1, userId: 1 });
        jest.spyOn(db, 'getUserById').mockResolvedValue({ id: 1 });
        jest.spyOn(db, 'storeContractVerificationData').mockResolvedValue({ id: 1 });
        jest.spyOn(db, 'getContractDeploymentTxByAddress');
    });

    describe.each(Object.entries(scenarios))('with %s', (scenario, files) => {
        const libraries = libraryAddresses[scenario] || {};
        const run = () => processContractVerification(db, {
            compilerVersion: 'v1', contractName: 'Parent', contractAddress: '0x' + 'ab'.repeat(20),
            code: { sources: toSources(files), libraries }, publicExplorerParams: { userId: 1, workspaceId: 1 }
        });

        it.each(Object.keys(paths))('Should verify unchanged code and code differing only in metadata (%s)', async (path) => {
            const { kind, serve } = paths[path];
            for (const comment of ['', ' // another build']) {
                serve(build(toSources(files, comment), libraries)[kind]);
                await expect(run()).resolves.toEqual({ verificationSucceded: true });
            }
        });

        /** Positions for which the code returned by change(code, position) was verified. */
        const acceptedChanges = async (path, change) => {
            const { kind, serve } = paths[path];
            const code = build(toSources(files), libraries)[kind];
            const accepted = [];
            for (const position of codePositions(code)) {
                serve(change(code, position));
                await run().then(() => accepted.push(position), error => {
                    if (!error.message.startsWith("Compiled bytecode doesn't match"))
                        throw error;
                });
            }
            return accepted;
        };

        it.each(Object.keys(paths))('Should refuse any changed byte outside metadata (%s)', async (path) => {
            expect(await acceptedChanges(path, changeByte)).toEqual([]);
        });

        it.each(Object.keys(paths))('Should refuse code with 53 bytes missing at any position (%s)', async (path) => {
            const removeBytes = (code, position) => code.slice(0, position * 2) + code.slice((position + 53) * 2);

            expect(await acceptedChanges(path, removeBytes)).toEqual([]);
        });
    });

    /**
     * Verifies Parent, with the arguments the server would get from a client.
     * @param {Object} files - Source code, by file name
     * @param {string} [constructorArguments] - ABI-encoded constructor arguments
     * @returns {Promise<{verificationSucceded: boolean}>} Verification result
     */
    const runParent = (files, constructorArguments) => processContractVerification(db, {
        compilerVersion: 'v1', contractName: 'Parent', contractAddress: '0x' + 'ab'.repeat(20), constructorArguments,
        code: { sources: toSources(files), libraries: {} }, publicExplorerParams: { userId: 1, workspaceId: 1 }
    });
    const MISMATCH = "Compiled bytecode doesn't match";

    it.each([
        ['constructor(uint x) {}', true],
        ['uint public immutable x = block.number;', true],
        ['', false]
    ])('Should identify unchecked runtime values for "%s"', async (body, unchecked) => {
        const files = { 'A.sol': `contract Parent { ${body} }` };
        paths['on-chain code'].serve(build(toSources(files)).runtime);

        await runParent(files);
        const stored = db.storeContractVerificationData.mock.calls[0][2];
        expect(stored.partialMatch).toBe(unchecked);
        expect(!!stored.uncheckedConstructor).toBe(unchecked);
    });

    describe('constructor input coverage', () => {
        /** One ABI word, including offsets and lengths in bytes. */
        const word = value => value.toString(16).padStart(64, '0');
        const data = 'abcd'.padEnd(64, '0');
        it.each([
            ['uint x', word(12)],
            ['function() external callback', 'ab'.repeat(24) + '00'.repeat(8)],
            ['bytes memory b', word(32) + word(2) + data],
            // A gap before the tail and tails stored in reverse order are both decodable.
            ['bytes memory b', word(64) + word(0) + word(2) + data],
            ['bytes memory a, string memory b', word(128) + word(64) + word(1) + '41'.padEnd(64, '0') + word(2) + data],
            ['uint x, bytes memory b', word(1) + word(64) + word(2) + data]
        ])('Should accept complete arguments for %s (%s)', async (inputs, args) => {
            const files = { 'A.sol': `contract Parent { constructor(${inputs}) {} }` };
            paths['deployment transaction'].serve(build(toSources(files)).creation + args);
            await expect(runParent(files, args)).resolves.toEqual({ verificationSucceded: true });
        });

        it.each([
            ['', word(1)],
            ['uint x', word(1) + word(2)],
            ['bytes memory b', word(32) + word(2) + data + '01'],
            ['bytes memory b', word(32) + word(2)]
        ])('Should refuse unexplained constructor data for "%s"', async (inputs, args) => {
            const files = { 'A.sol': `contract Parent { constructor(${inputs}) {} }` };
            paths['deployment transaction'].serve(build(toSources(files)).creation + args);
            await expect(runParent(files, args)).rejects.toThrow('extra data after the contract code');
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });
    });

    /**
     * @param {string} declaration - Source of a contract named Child
     * @returns {string} Its runtime code without the metadata section
     */
    const childCode = (declaration) => {
        const output = JSON.parse(solc.compile(JSON.stringify({
            language: 'Solidity', sources: toSources({ 'A.sol': declaration }),
            settings: { optimizer: { enabled: false }, outputSelection: { '*': { '*': ['evm.deployedBytecode.object'] } } }
        })));
        const runtime = output.contracts['A.sol'].Child.evm.deployedBytecode.object;
        return runtime.slice(0, runtime.indexOf('a264697066735822'));
    };

    /**
     * @param {string} constant - Hex of a constant, long enough for the compiler to keep it in one piece
     * @returns {Object} Sources of a Child, and a Parent returning that constant
     */
    const withConstant = constant => ({ 'A.sol': CHILD + `contract Parent { function f() public pure returns (bytes memory) { return hex"${constant}"; } }` });

    /**
     * Lengthens the hash of the first metadata section of the code, the one following the nested contract.
     * @param {string} code - Hex code
     * @param {number} extra - Number of bytes added
     * @returns {string} Code with a longer, still valid, section
     */
    const lengthenNestedSection = (code, extra) => {
        const [section] = code.match(/a264697066735822[0-9a-f]{68}64736f6c6343[0-9a-f]{6}0033/);
        const size = 34 + extra;
        const head = size < 256 ? '58' + size.toString(16).padStart(2, '0') : '59' + size.toString(16).padStart(4, '0');
        const map = section.slice(0, 12) + head + section.slice(16, 84) + '00'.repeat(extra) + section.slice(84, -4);
        return code.replace(section, map + (map.length / 2).toString(16).padStart(4, '0'));
    };

    const nestedSectionChanges = {
        'longer by 1 byte': code => lengthenNestedSection(code, 1),
        'longer by 64 bytes': code => lengthenNestedSection(code, 64),
        'longer by 1000 bytes': code => lengthenNestedSection(code, 1000),
        'missing': code => code.replace(/a264697066735822[0-9a-f]{68}64736f6c6343[0-9a-f]{6}0033/, '')
    };

    describe.each(Object.keys(paths))('with another nested section (%s)', (path) => {
        it.each(Object.keys(nestedSectionChanges))('Should refuse code whose nested section is %s', async (change) => {
            const files = { 'A.sol': CHILD + PARENT };
            const { kind, serve } = paths[path];
            const code = build(toSources(files))[kind];
            const changed = nestedSectionChanges[change](code);
            expect(changed).not.toEqual(code);
            serve(changed);

            await expect(runParent(files)).rejects.toThrow(MISMATCH);
        });
    });

    it('Should accept on-chain code whose closing metadata section has another size', async () => {
        const files = { 'A.sol': 'contract Parent { uint public a = 1; }' };
        const output = JSON.parse(solc.compile(JSON.stringify({
            language: 'Solidity', sources: toSources(files),
            settings: { optimizer: { enabled: false }, metadata: { bytecodeHash: 'none' }, outputSelection: { '*': { '*': ['evm.deployedBytecode.object'] } } }
        })));
        paths['on-chain code'].serve(output.contracts['A.sol'].Parent.evm.deployedBytecode.object);

        await expect(runParent(files)).resolves.toEqual({ verificationSucceded: true });
    });

    describe('with another closing section (deployment transaction)', () => {
        // A closing section of another size would move where the constructor arguments start
        const files = { 'A.sol': 'contract Parent { address public owner; constructor(address o) { owner = o; } }' };
        const args = '00'.repeat(12) + 'a1'.repeat(20);

        it.each(['longer by 64 bytes', 'missing'])('Should refuse code whose closing section is %s', async (change) => {
            const code = build(toSources(files)).creation;
            const changed = nestedSectionChanges[change](code);
            expect(changed).not.toEqual(code);
            paths['deployment transaction'].serve(changed + args);

            await expect(runParent(files, args)).rejects.toThrow(MISMATCH);
            expect(db.storeContractVerificationData).not.toHaveBeenCalled();
        });
    });

    /**
     * Constants holding the code of Child followed by some bytes, deployed with one of those bytes changed.
     * `before` and `after` are what surrounds them in the constant.
     */
    const constants = {
        // {solc: 0.8.24}, then its length
        // Not one the compilation produced, so it is code like any other
        'a metadata section': { section: 'a164736f6c6343000818000a', changed: 'a164736f6c6343000819000a' },
        'a metadata section starting in the middle of a byte': { before: 'f', after: 'f', section: 'a164736f6c6343000818000a', changed: 'a164736f6c6343000819000a' },
        // {abcd: bytes}
        'a map with an unknown key': { section: 'a1646162636442' + '11220009', changed: 'a1646162636442' + '11230009' },
        // {solc: unsigned integer 2}, followed by 2 bytes
        'a map with a value of the wrong type': { section: 'a164736f6c6302aabb0009', changed: 'a164736f6c6302aabc0009' },
        'a map followed by one more byte': { section: 'a164736f6c634300081800000b', changed: 'a164736f6c634300081900000b' }
    };

    describe.each(Object.keys(paths))('with a constant holding the code of a contract (%s)', (path) => {
        it.each(Object.keys(constants))('Should refuse a changed byte in what follows it: %s', async (name) => {
            const { before = '', after = '', section, changed } = constants[name];
            const child = childCode(CHILD);
            const files = withConstant(before + child + section + after);
            const { kind, serve } = paths[path];
            const code = build(toSources(files))[kind];
            expect(code).toContain(child + section);
            serve(code.replace(child + section, child + changed));

            await expect(runParent(files)).rejects.toThrow(MISMATCH);
        });
    });

    it('Should stay fast with many contracts holding the same nested contract', async () => {
        const holder = `contract Child {} contract Holder { function d() public pure returns (bytes memory) { return hex"${'5b'.repeat(5000)}"; } function m() public { new Child(); } } `;
        const heirs = Array.from({ length: 600 }, (_, i) => `contract C${i} is Holder {} `).join('');
        const files = { 'A.sol': holder + heirs + 'contract Parent { uint public a = 1; }' };
        paths['deployment transaction'].serve(build(toSources(files)).creation);
        // The first run compiles, the timed one reuses the output
        await runParent(files);

        const start = Date.now();
        await expect(runParent(files)).resolves.toEqual({ verificationSucceded: true });
        expect(Date.now() - start).toBeLessThan(2000);
    });

    it('Should stay fast with a constant repeating the code of a small contract', async () => {
        const tiny = 'contract Child {} ';
        const unit = childCode(tiny) + 'a2';
        const files = { 'A.sol': tiny + `contract Parent { function f() public pure returns (bytes memory) { return hex"${unit.repeat(6000)}"; } }` };
        paths['deployment transaction'].serve(build(toSources(files)).creation);
        // The first run compiles, the timed one reuses the output
        await runParent(files);

        const start = Date.now();
        await expect(runParent(files)).resolves.toEqual({ verificationSucceded: true });
        expect(Date.now() - start).toBeLessThan(3000);
    });
});

describe('processContractVerification library linking', () => {
    jest.setTimeout(300000);

    // Compiler outputs are written here, to reach placeholder formats of other compiler versions and large sizes
    const legacy = name => `__${name.slice(0, 36).padEnd(36, '_')}__`;
    const hashed = name => `__$${ethers.utils.id(name).slice(2, 36)}$__`;
    const address = byte => '0x' + byte.repeat(20);
    const call = placeholder => `73${placeholder}63ffffffff`;

    const contract = (object = '') => ({ abi: [], evm: { bytecode: { object }, deployedBytecode: { object } } });

    /** Verifies "Main" of the given compiler output against the deployment data. */
    const verifyOutput = (contracts, libraries, data) => {
        jest.spyOn(solcCompiler, 'compile').mockResolvedValueOnce({ output: JSON.stringify({ contracts }), missingImports: [] });
        // Not "once": a refused library leaves this one unread
        jest.spyOn(db, 'getContractDeploymentTxByAddress').mockResolvedValue({ data: '0x' + data });
        return processContractVerification(db, {
            compilerVersion: 'v1', contractName: 'Main', contractAddress: '0x123', code: { sources: { 'Main.sol': {} }, libraries },
            publicExplorerParams: { userId: 1, workspaceId: 1 }
        });
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(db, 'getWorkspaceById').mockResolvedValue({ id: 1, userId: 1 });
        jest.spyOn(db, 'getUserById').mockResolvedValue({ id: 1 });
        jest.spyOn(db, 'storeContractVerificationData').mockResolvedValue({ id: 1 });
    });

    const LONG = 'contracts/a/rather/long/path/to/Libraries.sol';
    const formats = {
        'a hashed placeholder, library by file': [hashed('src/L.sol:L'), { 'src/L.sol': { L: address('Ab') } }],
        'a hashed placeholder, library by full name': [hashed('src/L.sol:L'), { 'src/L.sol:L': address('12') }],
        'a hashed placeholder, library without file name': [hashed('src/L.sol:L'), { L: address('12') }],
        'a name placeholder': [legacy('L'), { L: address('12') }],
        'a name placeholder, library by file': [legacy('L'), { 'src/L.sol': { L: address('12') } }],
        'a name placeholder, library by full name': [legacy('L'), { 'src/L.sol:L': address('12') }],
        'a file:name placeholder': [legacy('src/L.sol:L'), { 'src/L.sol': { L: address('12') } }],
        'the same name in two files': [legacy('L'), { 'src/L.sol': { L: address('12') }, 'src/N.sol': { L: address('34') } }],
        'a truncated placeholder': [legacy(`${LONG}:L`), { [LONG]: { L: address('12') } }],
        'a truncated placeholder, truncated name submitted': [legacy(`${LONG}:L`), { [LONG.slice(0, 36)]: address('12') }],
        'two names truncated to the same placeholder': [legacy(`${LONG}:L`), { [`${LONG}:M`]: address('34'), [`${LONG}:L`]: address('12') }],
        'a name with underscores': [legacy('src/L.sol:_My__Lib_'), { 'src/L.sol': { _My__Lib_: address('12') } }],
        'a non ASCII name': [hashed('src/é.sol:L'), { 'src/é.sol': { L: address('12') } }],
        'a short address': [hashed('src/L.sol:L'), { 'src/L.sol': { L: '0xabcd' } }],
        'no address for the library': [hashed('src/L.sol:L'), { 'src/M.sol': { M: address('12') } }]
    };
    const compiledLibraries = {
        'src/L.sol': { L: contract(), _My__Lib_: contract() },
        [LONG]: { L: contract() },
        'src/é.sol': { L: contract() }
    };

    it.each(Object.keys(formats))('Should link the same bytes as solc with %s', async (format) => {
        const [placeholder, libraries] = formats[format];
        const code = `6080${call(placeholder)}${call(placeholder)}00`;
        const contracts = { ...compiledLibraries, 'Main.sol': { Main: contract(code) } };

        await expect(verifyOutput(contracts, libraries, linker.linkBytecode(code, libraries))).resolves.toEqual({ verificationSucceded: true });
    });

    it.each([
        ['missing address', { L: null }],
        ['address without 0x', { L: '12'.repeat(20) }],
        ['address too long', { 'src/L.sol': { L: address('12') + '00' } }]
    ])('Should refuse a library with a %s as solc does', async (_label, libraries) => {
        let expected;
        try { linker.linkBytecode('', libraries); } catch (error) { expected = error.message; }
        expect(expected).toBeDefined();

        await expect(verifyOutput({ 'Main.sol': { Main: contract('6080') } }, libraries, '6080')).rejects.toThrow(expected);
    });

    it('Should accept a wrong address replaced by a later one as solc does', async () => {
        const libraries = { 'src/L.sol': { L: 'wrong' }, L: address('12'), 'src/L.sol:L': address('34') };
        const code = `6080${call(legacy('L'))}00`;

        await expect(verifyOutput({ 'Main.sol': { Main: contract(code) } }, libraries, linker.linkBytecode(code, libraries)))
            .resolves.toEqual({ verificationSucceded: true });
    });

    const manyLibraries = count => ({ 'L.sol': Object.fromEntries(Array.from({ length: count }, (_, i) => [`L${i}`, address('12')])) });

    it('Should stay fast with many contracts and many libraries', async () => {
        const others = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`I${i}`, contract()]));
        const contracts = { 'Main.sol': { Main: contract('6080') }, 'I.sol': others };
        const libraries = manyLibraries(1000);

        const start = Date.now();
        await expect(verifyOutput(contracts, libraries, '6080')).resolves.toEqual({ verificationSucceded: true });
        expect(Date.now() - start).toBeLessThan(3000);
    });

    it('Should stay fast with many contracts in a file with a very long name', async () => {
        const others = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`I${i}`, contract()]));
        const contracts = { 'Main.sol': { Main: contract('6080') }, ['a'.repeat(20000)]: others };

        const start = Date.now();
        await expect(verifyOutput(contracts, manyLibraries(1), '6080')).resolves.toEqual({ verificationSucceded: true });
        expect(Date.now() - start).toBeLessThan(2000);
    });

    it.each([
        ['more than 1,000 libraries', manyLibraries(1001), 'Too many libraries'],
        ['more than 1,000 libraries in several files', { ...manyLibraries(1000), M: address('12') }, 'Too many libraries'],
        ['more than 1,000 files without libraries', Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`L${i}.sol`, {}])), 'Too many libraries'],
        ['files without libraries next to 1,000 libraries', { ...manyLibraries(1000), 'M.sol': {} }, 'Too many libraries'],
        ['a library name over 1,000 characters', { ['L'.repeat(1001)]: address('12') }, 'Library name too long'],
        ['a file and library name over 1,000 characters', { ['a'.repeat(999)]: { L: address('12') } }, 'Library name too long']
    ])('Should refuse %s before compiling', async (_label, libraries, message) => {
        const compile = jest.spyOn(solcCompiler, 'compile');
        compile.mockClear();

        await expect(processContractVerification(db, {
            compilerVersion: 'v1', contractName: 'Main', contractAddress: '0x123', code: { sources: { 'Main.sol': {} }, libraries },
            publicExplorerParams: { userId: 1, workspaceId: 1 }
        })).rejects.toThrow(message);
        expect(compile).not.toHaveBeenCalled();
    });

    it('Should link a library whose file and name reach 1,000 characters', async () => {
        const file = 'a'.repeat(998);
        const code = `6080${call(hashed(`${file}:L`))}00`;
        const libraries = { [file]: { L: address('12') } };

        await expect(verifyOutput({ [file]: { L: contract() }, 'Main.sol': { Main: contract(code) } }, libraries, linker.linkBytecode(code, libraries)))
            .resolves.toEqual({ verificationSucceded: true });
    });

    it('Should stay fast with many library calls in one contract', async () => {
        const unit = placeholder => call(placeholder) + '5b'.repeat(100);
        const code = unit(hashed('L.sol:L0')).repeat(6000);
        const linked = unit('12'.repeat(20)).repeat(6000);
        const contracts = { 'L.sol': { L0: contract() }, 'Main.sol': { Main: contract(code) } };

        const start = Date.now();
        await expect(verifyOutput(contracts, manyLibraries(1), linked)).resolves.toEqual({ verificationSucceded: true });
        expect(Date.now() - start).toBeLessThan(2000);
    });
});
