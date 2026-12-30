/**
 * @fileoverview Solidity contract verification processor.
 * Compiles source code and compares bytecode against deployed contracts.
 * @module lib/processContractVerification
 */
const ethers = require('ethers');
const { getProvider } = require('./rpc');
const { withTimeout } = require('./utils');
const solcCompiler = require('./solcCompiler');

/** Maximum time (ms) to wait for the RPC server when reading the code of a contract. */
const GET_CODE_TIMEOUT = 10 * 1000;
/** PUSH32 opcode: solc reserves each immutable as a PUSH32 whose 32 value bytes are zeros in compiled runtime code. */
const PUSH32 = 0x7f;
const IMMUTABLE_LENGTH = 32;

/**
 * Allowed keys of the Solidity metadata CBOR map and the kind of value each one carries.
 * @private
 */
const METADATA_VALUE_KINDS = new Map([
    ['ipfs', 'bytes'],
    ['bzzr0', 'bytes'],
    ['bzzr1', 'bytes'],
    ['solc', 'bytesOrText'],
    ['experimental', 'bool']
]);

/** How every metadata section starts: a map of 1 to 5 entries, then one of the known keys as a text string. */
const METADATA_START = new RegExp(`a[1-5](?:${[...METADATA_VALUE_KINDS.keys()]
    .map(key => (0x60 + key.length).toString(16) + Buffer.from(key).toString('hex')).join('|')})`);

/**
 * Reads a CBOR item head (major type + argument) at the given position of a hex string.
 * Only definite-length heads with an argument of up to 4 bytes are accepted, and the argument must use
 * its shortest encoding. Anything else (indefinite lengths, 8-byte arguments, non-minimal encodings) returns null.
 * @param {string} hex - Hex string holding the CBOR bytes
 * @param {number} offset - Position (in hex characters) of the item head
 * @returns {{major: number, value: number, next: number}|null} Parsed head (next is in hex characters), or null if invalid
 * @private
 */
const readCborHead = (hex, offset) => {
    // A head is at most 5 bytes. Decoding stops at the first character that is not hex.
    const bytes = Buffer.from(hex.slice(offset, offset + 10), 'hex');
    if (!bytes.length)
        return null;

    const major = bytes[0] >> 5;
    const info = bytes[0] & 0x1f;
    if (info < 24)
        return { major, value: info, next: offset + 2 };

    const size = { 24: 1, 25: 2, 26: 4 }[info];
    if (!size || 1 + size > bytes.length)
        return null;

    const value = bytes.readUIntBE(1, size);
    const minimum = { 1: 24, 2: 0x100, 4: 0x10000 }[size];
    if (value < minimum)
        return null;

    return { major, value, next: offset + (1 + size) * 2 };
};

/**
 * Reads one CBOR map, as emitted by solc, at the given position: 1 to 5 entries, keys are distinct text strings from
 * the Solidity metadata set (ipfs, bzzr0, bzzr1, solc, experimental), ipfs / bzzr0 / bzzr1 values are byte strings,
 * solc is a byte string or text string, experimental is a boolean. The map itself says where it ends, and nothing
 * beyond it is read. The content of the string values is skipped: callers check that it is hex.
 * @param {string} hex - Hex string holding the map
 * @param {number} offset - Position (in hex characters) of the map
 * @returns {number|null} Position (in hex characters) right after the map, or null if there is no valid map
 * @private
 */
const getMetadataMapEnd = (hex, offset) => {
    const mapHead = readCborHead(hex, offset);
    if (!mapHead || mapHead.major !== 5 || mapHead.value < 1 || mapHead.value > METADATA_VALUE_KINDS.size)
        return null;

    const seenKeys = new Set();
    let position = mapHead.next;
    for (let i = 0; i < mapHead.value; i++) {
        const keyHead = readCborHead(hex, position);
        if (!keyHead || keyHead.major !== 3 || keyHead.next + keyHead.value * 2 > hex.length)
            return null;

        const keyEnd = keyHead.next + keyHead.value * 2;
        const key = Buffer.from(hex.slice(keyHead.next, keyEnd), 'hex').toString('utf8');
        const kind = METADATA_VALUE_KINDS.get(key);
        if (!kind || seenKeys.has(key))
            return null;
        seenKeys.add(key);

        const valueHead = readCborHead(hex, keyEnd);
        if (!valueHead)
            return null;

        if (kind === 'bool') {
            if (valueHead.major !== 7 || (valueHead.value !== 20 && valueHead.value !== 21))
                return null;
            position = valueHead.next;
        }
        else {
            const isBytes = valueHead.major === 2;
            const isText = valueHead.major === 3;
            if (!(isBytes || (isText && kind === 'bytesOrText')) || valueHead.next + valueHead.value * 2 > hex.length)
                return null;
            position = valueHead.next + valueHead.value * 2;
        }
    }

    return position;
};

/**
 * Checks that a hex string is exactly one complete Solidity metadata map, with no byte left over.
 * @param {string} hex - Candidate metadata section (without the trailing 2 length bytes)
 * @returns {boolean} True if the bytes are a valid Solidity metadata map
 * @private
 */
const isSolidityMetadata = (hex) => /^[0-9a-fA-F]+$/.test(hex) && getMetadataMapEnd(hex, 0) === hex.length;

/**
 * Returns the size (in hex characters, including the 2 length bytes) of the CBOR metadata section
 * at the end of the bytecode, or 0 if the end of the bytecode is not Solidity metadata.
 * Metadata is only recognized when the length is non-zero, fits in the bytecode and the whole section
 * (exactly the declared number of bytes before the length) is one complete, well-formed Solidity metadata CBOR map.
 * @param {string} bytecode - Contract bytecode (no 0x prefix required, but tolerated by callers)
 * @returns {number} Number of hex characters to strip, or 0 if there is no valid metadata
 * @private
 */
const getMetadataSectionLength = (bytecode) => {
    if (bytecode.length < 4)
        return 0;

    // Last 2 bytes contains metadata length
    const metadataLength = parseInt(bytecode.slice(bytecode.length - 4), 16) * 2;
    if (!(metadataLength > 0) || metadataLength + 4 > bytecode.length)
        return 0;

    const section = bytecode.slice(bytecode.length - 4 - metadataLength, bytecode.length - 4);
    if (!isSolidityMetadata(section))
        return 0;

    return metadataLength + 4;
};

/**
 * Returns the size (in hex characters, including the 2 length bytes) of the metadata section starting at the given
 * position, or 0 if there is none: a valid Solidity metadata map immediately followed by its own length.
 * @param {string} bytecode - Lowercased bytecode
 * @param {number} offset - Position (in hex characters) where the section would start
 * @returns {number} Number of hex characters of the section, or 0
 * @private
 */
const getLeadingMetadataSectionLength = (bytecode, offset) => {
    const end = getMetadataMapEnd(bytecode, offset);
    if (end === null)
        return 0;

    const length = (end - offset) / 2;
    if (length > 0xffff || bytecode.slice(end, end + 4) !== length.toString(16).padStart(4, '0'))
        return 0;

    return isSolidityMetadata(bytecode.slice(offset, end)) ? length * 2 + 4 : 0;
};

/**
 * Removes CBOR-encoded metadata from the end of bytecode.
 * Bytecode that does not end with valid metadata is returned unchanged.
 * @param {string} bytecode - Contract bytecode
 * @returns {string} Bytecode without metadata section
 * @private
 */
const removeMetadata = (bytecode) => {
    return bytecode.slice(0, bytecode.length - getMetadataSectionLength(bytecode));
};

/**
 * Lists the metadata sections ending the codes of this compilation: a code embedding one of these contracts holds its
 * section.
 * @param {Array<string>} codes - Lowercased codes of the contracts
 * @returns {Set<string>} Sections, each one with its 2 length bytes
 * @private
 */
const getMetadataSections = (codes) =>
    new Set(codes.map(code => code.slice(code.length - getMetadataSectionLength(code))).filter(Boolean));

/**
 * Compares a deployed code with the compiled one. Only metadata may differ, as it changes between builds of the same
 * code: the closing section, and the sections of nested contracts. The latter are found in the compiled code, and the
 * deployed code must have a section of the same size at the same position. Everything else must be equal.
 * The compiled code is scanned once.
 * @param {string} compiled - Compiled code
 * @param {string} deployed - Code on chain
 * @param {Set<string>} sections - Metadata sections this compilation produced
 * @returns {boolean} True if the codes only differ in metadata
 * @private
 */
const isSameCode = (compiled, deployed, sections) => {
    const expected = removeMetadata(compiled.toLowerCase().replace(/^0x/, ''));
    const actual = removeMetadata(deployed.toLowerCase().replace(/^0x/, ''));
    // Compiler settings are the same for all contracts, so there are very few different sizes
    const sizes = [...new Set([...sections].map(section => section.length))];
    const starts = new RegExp(METADATA_START, 'g');

    let copied = 0;
    let match;
    while ((match = starts.exec(expected))) {
        const { index } = match;
        const size = index % 2 === 0 && sizes.find(length => sections.has(expected.slice(index, index + length)));
        if (!size) {
            starts.lastIndex = index + 1;
            continue;
        }
        if (expected.slice(copied, index) !== actual.slice(copied, index) || getLeadingMetadataSectionLength(actual, index) !== size)
            return false;
        copied = starts.lastIndex = index + size;
    }
    return expected.slice(copied) === actual.slice(copied);
};

/**
 * Zeroes the immutable slots of runtime bytecode, so the code on chain (where the constructor wrote the immutable values)
 * can be compared with the compiled code (where solc leaves zeros).
 * Only slots that solc itself reports are touched, and each one must be exactly what solc generates for an immutable:
 * 32 bytes, entirely inside the code, right after a PUSH32 opcode. Anything else means the code cannot be the compiled one.
 * Offsets refer to the full runtime code, so this must run before the metadata is stripped.
 * The work is a single pass over the slots (at most one fill each) on a byte buffer: no string rebuilding.
 * @param {string} bytecode - Runtime bytecode as hex, without 0x prefix
 * @param {Object<string, Array<{start: number, length: number}>>} [immutableReferences] - solc's evm.deployedBytecode.immutableReferences (offsets and lengths in bytes)
 * @returns {string|null} Lowercased hex with the immutable slots zeroed, or null if the bytecode is not whole-byte hex or a reference is not a valid immutable slot of it
 * @private
 */
const maskImmutableReferences = (bytecode, immutableReferences) => {
    if (!/^([0-9a-fA-F]{2})*$/.test(bytecode))
        return null;

    const bytes = Buffer.from(bytecode, 'hex');
    for (const references of Object.values(immutableReferences || {})) {
        // Every occurrence of the same immutable must hold the same value, as the constructor writes one value to all of them
        let firstValue = null;
        for (const { start, length } of references) {
            if (length !== IMMUTABLE_LENGTH || start + length > bytes.length || bytes[start - 1] !== PUSH32)
                return null;
            const value = Buffer.from(bytes.subarray(start, start + length));
            if (firstValue === null)
                firstValue = value;
            else if (!firstValue.equals(value))
                return null;
        }
        for (const { start, length } of references)
            bytes.fill(0, start, start + length);
    }
    return bytes.toString('hex');
};

/** Far above what a real project submits: linking takes time for each library and each character of its name */
const MAX_LIBRARIES = 1000;
const MAX_LIBRARY_NAME_LENGTH = 1000;

/**
 * Refuses more libraries, or longer names, than any real project has.
 * @param {Object} libraries - Submitted addresses, in the formats of linkLibraries
 * @returns {number} How many there are; a file without any counts as one, as it is read too
 * @throws {Error} If there are too many libraries or a name is too long
 * @private
 */
const checkLibraries = (libraries) => {
    const tooMany = () => new Error(`Too many libraries: the maximum is ${MAX_LIBRARIES}.`);
    const keys = Object.keys(libraries);
    if (keys.length > MAX_LIBRARIES)
        throw tooMany();

    let count = 0;
    for (const key of keys) {
        const value = libraries[key];
        const names = value && typeof value == 'object' && !Array.isArray(value) ? Object.keys(value).map(name => key.length + 1 + name.length) : [key.length];
        count += names.length || 1;
        if (count > MAX_LIBRARIES)
            throw tooMany();
        if (key.length > MAX_LIBRARY_NAME_LENGTH || names.some(length => length > MAX_LIBRARY_NAME_LENGTH))
            throw new Error(`Library name too long: the maximum is ${MAX_LIBRARY_NAME_LENGTH} characters, file name included.`);
    }
    return count;
};

/** Same bounds as for libraries: far above what a real project submits */
const MAX_REMAPPINGS = 1000;
const MAX_REMAPPING_LENGTH = 1000;

/**
 * Refuses anything that isn't a reasonably sized list of import remappings. Their syntax is checked by solc.
 * @param {*} remappings - Submitted import remappings, as in standard JSON input ("prefix=target")
 * @throws {Error} If it is not an array of strings, or there are too many or too long ones
 * @private
 */
const checkRemappings = (remappings) => {
    if (!Array.isArray(remappings) || remappings.some(remapping => typeof remapping != 'string'))
        throw new Error('Invalid remappings: they must be an array of strings.');
    if (remappings.length > MAX_REMAPPINGS)
        throw new Error(`Too many remappings: the maximum is ${MAX_REMAPPINGS}.`);
    if (remappings.some(remapping => remapping.length > MAX_REMAPPING_LENGTH))
        throw new Error(`Remapping too long: the maximum is ${MAX_REMAPPING_LENGTH} characters.`);
};

/**
 * Links compiled codes with the submitted libraries, with the same rules as solc's linker (solc/linker linkBytecode):
 * same placeholders, address checks and precedence. That linker is not used, as it hashes every submitted name on each
 * call and rebuilds the code for each occurrence. Here each code is scanned once, and only the names that can match one
 * of its placeholders are kept and hashed: a `__$hash$__` placeholder can only be for a library of the compilation.
 * @param {Object} libraries - Submitted addresses: {name: address}, {"file:name": address} or {file: {name: address}}
 * @param {Object} contracts - solc's output contracts, by file then name
 * @param {Array<string>} codes - Codes to link
 * @returns {Array<string>} The codes with the placeholders of the submitted libraries replaced
 * @throws {Error} If a library has no address or an invalid one
 * @private
 */
const linkLibraries = (libraries, contracts, codes) => {
    const entries = Object.entries(libraries);
    for (const [key, value] of entries)
        if (value == null)
            throw new Error(`No address provided for library ${key}`);

    // A placeholder holds 36 characters between underscores: the start of a name, or the hash of one
    const placeholders = /__(.{36})__/gs;
    const wanted = new Set(codes.flatMap(code => Array.from(code.matchAll(placeholders), match => match[1])));
    // A longer name can't be a submitted one (see checkLibraries), and comparing very long names is slow
    const compiled = new Set();
    for (const [file, names] of Object.entries(contracts))
        for (const name of Object.keys(names)) {
            if (name.length <= MAX_LIBRARY_NAME_LENGTH)
                compiled.add(name);
            if (file.length + 1 + name.length <= MAX_LIBRARY_NAME_LENGTH)
                compiled.add(`${file}:${name}`);
        }

    /** Lists every name solc's linker would read, in its order, with the address given for it. */
    const forEachName = (callback) => {
        for (const [key, value] of entries) {
            // Standard JSON format: {"lib.sol": {"L": "0x..."}}
            if (typeof value == 'object' && !Array.isArray(value)) {
                for (const [name, address] of Object.entries(value)) {
                    callback(name, address);
                    callback(`${key}:${name}`, address);
                }
                continue;
            }
            // Old compilers did not use file names
            const parsed = key.match(/^[^:]+:(.+)$/);
            if (parsed)
                callback(parsed[1], value);
            callback(key, value);
        }
    };
    const isInvalid = address => !address.startsWith('0x') || address.length > 42;

    // A name given twice keeps its first position and its last address, as in solc's linker
    const candidates = new Map();
    const faulty = new Set();
    forEachName((name, address) => {
        if (typeof address != 'string' || isInvalid(address))
            faulty.add(name);
        if (compiled.has(name) || wanted.has(name.slice(0, 36).padEnd(36, '_')))
            candidates.set(name, address);
    });

    // Only the last address of a name counts
    if (faulty.size) {
        const given = new Map();
        forEachName((name, address) => faulty.has(name) && given.set(name, address));
        for (const [name, address] of given)
            if (isInvalid(address))
                throw new Error(`Invalid address specified for ${name}`);
    }

    // The first name matching a placeholder wins
    const addresses = new Map();
    const addPlaceholder = (label, address) => addresses.has(label) || addresses.set(label, address);
    for (const [name, address] of candidates) {
        const hex = address.slice(2).padStart(40, '0');
        addPlaceholder(name.slice(0, 36).padEnd(36, '_'), hex);
        if (compiled.has(name))
            addPlaceholder(`$${ethers.utils.id(name).slice(2, 36)}$`, hex);
    }

    return codes.map(code => code.replace(placeholders, (placeholder, label) => addresses.get(label) ?? placeholder));
};

/**
 * @returns {Error} Refusal to replace an existing verification, flagged for the API routes
 * @private
 */
const alreadyVerifiedError = () => Object.assign(new Error('This contract is already verified.'), { alreadyVerified: true });

/**
 * Use the ABI wire types: external functions occupy 24 bytes and Solidity strings
 * need not contain valid UTF-8. Preserve array dimensions and tuple layouts.
 * @param {Object} input - Compiler ABI input
 * @returns {Object} Input for the ethers decoder
 */
const wireType = ({ type, components }) => ({
    type: type.replace(/^function\b/, 'bytes24').replace(/^string\b/, 'bytes'),
    components: components?.map(wireType)
});

/**
 * Ethers permits trailing data. A complete suffix must decode, but removing
 * its last byte must run out of data. Re-encoding instead would require
 * canonical offsets and reject valid dynamic arguments with reordered tails.
 * @param {Array<Object>} inputs - Compiled constructor inputs
 * @param {string} args - Unprefixed hex from the deployment
 * @returns {boolean} Whether the constructor uses the full suffix
 */
const matchesConstructorInputs = (inputs, args) => {
    if (!inputs.length || !args.length)
        return !inputs.length && !args.length;

    const types = inputs.map(wireType);
    const coder = ethers.utils.defaultAbiCoder;
    try {
        const values = coder.decode(types, `0x${args}`);
        if (ethers.utils.checkResultErrors(values).length)
            return false;
    } catch (error) {
        if (['BUFFER_OVERRUN', 'NUMERIC_FAULT', 'INVALID_ARGUMENT'].includes(error.code))
            return false;
        throw error;
    }

    try {
        coder.decode(types, `0x${args.slice(0, -2)}`);
        return false;
    } catch (error) {
        if (error.code === 'BUFFER_OVERRUN')
            return true;
        throw error;
    }
};

/**
 * Keeps the files the compiled contract was built from, as listed in its compiler metadata.
 * Very old compilers give no metadata: every submitted file is kept then.
 * @param {string} [metadata] - Contract metadata returned by solc (JSON)
 * @param {Object} sources - Submitted sources, by path
 * @param {Object} imports - Contents of imported files that are not part of the sources, by path
 * @returns {Object} Sources to store, by path
 * @private
 */
const getUsedSources = (metadata, sources, imports) => {
    if (!metadata)
        return sources;
    return Object.fromEntries(Object.keys(JSON.parse(metadata).sources)
        .map(file => [file, sources[file] || { content: imports[file].contents }]));
};

/**
 * Verifies a smart contract by compiling source code and comparing bytecode.
 * When no deployment transaction is indexed for the address (e.g. the contract was created by another contract,
 * such as a token factory), the compiled runtime bytecode is compared with the code read from the explorer's RPC server instead.
 * A verified contract is only verified again when the new result is an exact match (creation code including the compiler's
 * metadata hash equals the deployment data) and the stored one is not. Older records without a match label are kept.
 * @param {Object} db - Database interface (firebase.js)
 * @param {Object} payload - Verification payload
 * @param {Object} payload.code - Source code object with sources and optional libraries and import remappings
 * @param {string} payload.compilerVersion - Solidity compiler version (e.g., "v0.8.19+commit.7dd6d404")
 * @param {string} payload.contractAddress - Address of deployed contract
 * @param {string} [payload.constructorArguments] - ABI-encoded constructor arguments
 * @param {Object} payload.publicExplorerParams - User and workspace identifiers
 * @param {string} payload.contractName - Name of the contract to verify
 * @param {boolean} [payload.optimizer] - Whether optimizer was enabled
 * @param {number} [payload.runs] - Number of optimizer runs
 * @param {string} [payload.evmVersion] - Target EVM version
 * @param {boolean} [payload.viaIR] - Whether IR compilation pipeline was used
 * @param {Object} [options]
 * @param {AbortSignal} [options.signal] - Cancels the compilation
 * @returns {Promise<{verificationSucceded: boolean}>} Verification result
 * @throws {Error} If verification fails for any reason
 */
module.exports = async function(db, payload, { signal } = {}) {
    const VALID_EVM_VERSIONS = ['homestead', 'tangerineWhistle', 'spuriousDragon', 'byzantium', 'constantinople', 'petersburg', 'istanbul', 'berlin', 'london', 'paris', 'shanghai', 'cancun'];
    const code = payload.code;

    if (!code.sources)
        throw new Error('Missing source code.');

    const hasLibraries = typeof code.libraries == 'object' && checkLibraries(code.libraries) > 0;
    const remappings = code.remappings ?? [];
    checkRemappings(remappings);

    const imports = payload.code.imports || {};
    const compilerVersion = payload.compilerVersion;
    const contractAddress = payload.contractAddress;
    const rawConstructorArguments = payload.constructorArguments ?? '';
    if (typeof rawConstructorArguments != 'string' || !/^(0x)?([0-9a-fA-F]{2})*$/.test(rawConstructorArguments))
        throw new Error('Invalid constructor arguments: they must be an even-length hexadecimal string.');
    const constructorArguments = rawConstructorArguments.replace(/^0x/, '');
    const publicExplorerParams = payload.publicExplorerParams;
    const contractName = payload.contractName;
    const optimizer = payload.optimizer || false;
    const runs = payload.runs;
    const evmVersion = payload.evmVersion;
    const viaIR = payload.viaIR || null;

    const user = await db.getUserById(publicExplorerParams.userId);
    const workspace = await db.getWorkspaceById(publicExplorerParams.workspaceId);

    if (workspace.userId != user.id)
        throw new Error("Workspace / User mismatch");

    if (evmVersion && VALID_EVM_VERSIONS.indexOf(evmVersion) === -1)
        throw new Error(`Invalid EVM version "${evmVersion}". Valid versions are: ${VALID_EVM_VERSIONS.join(', ')}.`);

    if (optimizer && parseInt(runs) < 0)
        throw new Error('"runs" must be greater than 0.')

    const existing = await db.getContractByWorkspaceId(publicExplorerParams.workspaceId, contractAddress);
    const previousVerification = existing && existing.verification;
    if (previousVerification && (previousVerification.exactMatch || previousVerification.partialMatch == null))
        throw alreadyVerifiedError();

    const inputs = {
        language: 'Solidity',
        sources: code.sources,
        settings: {
            outputSelection: {
                '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences', 'metadata'] }
            },
            optimizer: {
                enabled: optimizer,
                runs: optimizer ? runs : undefined
            },
            evmVersion: evmVersion
        }
    };

    // If it's false, we don't want to set it at all
    if (viaIR === true)
        inputs['settings']['viaIR'] = true;
    if (remappings.length)
        inputs.settings.remappings = remappings;

    const { output: compiledCode, missingImports } = await solcCompiler.compile({
        version: compilerVersion, input: JSON.stringify(inputs), imports, signal
    });

    if (missingImports.length)
        throw new Error(`Missing following imports: ${missingImports.join(', ')}`);

    const parsedCompiledCode = JSON.parse(compiledCode);

    if (parsedCompiledCode.errors) {
        for (let error of parsedCompiledCode.errors)
            if (error.severity && error.severity != 'warning')
                throw error;
    }

    let contractFile;
    if (payload.contractFile)
        contractFile = payload.contractFile;
    else {
        const files = Object.keys(code.sources);
        files.forEach(f => {
            // solc lists no entry for a file without contracts (only constants or structs, for instance)
            if (parsedCompiledCode.contracts[f]?.[payload.contractName]) {
                contractFile = f;
                return;
            }
        })
    }
    if (!contractFile || !parsedCompiledCode.contracts[contractFile][contractName])
        throw new Error(`Couldn't find contract "${contractName}" in the uploaded files.`);

    const abi = parsedCompiledCode.contracts[contractFile][contractName].abi;
    const constructorInputs = abi?.find(entry => entry.type === 'constructor')?.inputs || [];

    const { bytecode: creationOutput } = parsedCompiledCode.contracts[contractFile][contractName].evm;
    const deployedBytecodeOutput = parsedCompiledCode.contracts[contractFile][contractName].evm.deployedBytecode || {};
    const compiledCodes = [creationOutput.object, deployedBytecodeOutput.object || ''];
    const [creationCode, runtimeCode] = hasLibraries
        ? linkLibraries(code.libraries, parsedCompiledCode.contracts, compiledCodes)
        : compiledCodes;

    let bytecode = creationCode;
    const runtimeBytecode = runtimeCode.replace(/^0x/, '');

    if (!bytecode.startsWith('0x'))
        bytecode = `0x${bytecode}`;

    // Codes the compiler can embed in the verified one, from any file: the creation code (new C()) and runtime code
    // (type(C).runtimeCode) of the other contracts, and its own runtime code, which sits inside its creation code.
    // Only their metadata sections are read, which hold no library placeholder: they don't need linking.
    const nestedCodes = runtimeBytecode ? [runtimeBytecode] : [];
    for (const [file, contracts] of Object.entries(parsedCompiledCode.contracts)) {
        for (const [name, data] of Object.entries(contracts)) {
            if (file === contractFile && name === contractName)
                continue;
            for (const object of [data.evm.bytecode.object, data.evm.deployedBytecode?.object])
                nestedCodes.push(object || '');
        }
    }
    const metadataSections = getMetadataSections(nestedCodes.map(object => object.toLowerCase()));

    const MISMATCH_ERROR = "Compiled bytecode doesn't match runtime bytecode. Make sure you uploaded the correct source code, linked all the libraries and provided the constructor arguments.";

    /**
     * Stores the verification data and the contract name / ABI once the bytecode matched.
     * @param {string} verifiedConstructorArguments - Constructor arguments that were checked against the chain ('' if none could be checked)
     * @param {boolean} exactMatch - Whether the entire creation transaction matched
     * @param {boolean} metadataDiffers - Whether the compared code differed in metadata
     * @param {boolean} uncheckedConstructor - Runtime code could not confirm inputs or immutable values
     * @returns {Promise<{verificationSucceded: boolean}>} Verification result
     * @private
     */
    const storeVerifiedContract = async (verifiedConstructorArguments, exactMatch, metadataDiffers = !exactMatch, uncheckedConstructor = false) => {
        if (previousVerification && !exactMatch)
            throw alreadyVerifiedError();

        const verificationData = {
            compilerVersion, constructorArguments: verifiedConstructorArguments, runs, contractName,
            evmVersion: evmVersion || VALID_EVM_VERSIONS[VALID_EVM_VERSIONS.length - 1],
            sources: getUsedSources(parsedCompiledCode.contracts[contractFile][contractName].metadata, code.sources, imports),
            libraries: code.libraries,
            exactMatch,
            partialMatch: metadataDiffers || uncheckedConstructor,
            uncheckedConstructor,
            contractData: { name: contractName, abi: abi }
        };
        const stored = await db.storeContractVerificationData(publicExplorerParams.workspaceId, contractAddress, verificationData);
        // Another verification was stored in the meantime: nothing was written
        if (!stored.id)
            throw alreadyVerifiedError();
        return { verificationSucceded: true };
    };

    const deploymentTx = await db.getContractDeploymentTxByAddress(publicExplorerParams.userId, publicExplorerParams.workspaceId, contractAddress);
    if (!deploymentTx) {
        // No transaction has this address as receipt.contractAddress: the contract was most likely created by another
        // contract (a factory). Only mark it verified if the compiled runtime code equals the code that is on chain.
        if (typeof contractAddress != 'string' || !ethers.utils.isAddress(contractAddress))
            throw new Error('Invalid contract address.');

        // getProvider refuses private / internal RPC URLs (SSRF guard)
        const onChainCode = await withTimeout(getProvider(workspace.rpcServer).getCode(contractAddress, 'latest'), GET_CODE_TIMEOUT);
        if (typeof onChainCode != 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(onChainCode))
            throw new Error('Invalid code returned by the RPC server.');
        if (onChainCode === '0x')
            throw new Error("This contract cannot be verified at the moment because the deployment transaction hasn't been indexed.");

        if (!runtimeBytecode.length)
            throw new Error(MISMATCH_ERROR);

        // Both sides are masked at the slots solc reports for the immutables, before the comparison (offsets include the metadata)
        const immutableReferences = deployedBytecodeOutput.immutableReferences;
        const maskedCompiled = maskImmutableReferences(runtimeBytecode, immutableReferences);
        const maskedOnChain = maskImmutableReferences(onChainCode.slice(2), immutableReferences);
        if (maskedCompiled === null || maskedOnChain === null)
            throw new Error(MISMATCH_ERROR);

        // Runtime code embeds the code of the contracts it creates (`new Product()`), so the same sections are used here
        if (!isSameCode(maskedCompiled, maskedOnChain, metadataSections))
            throw new Error(MISMATCH_ERROR);

        // Constructor arguments are not part of the runtime code, so they cannot be checked here: any provided arguments
        // are not recorded (an empty string is stored), so nothing unverified is stored as verified.
        const unchecked = constructorInputs.length > 0 || Object.values(immutableReferences || {}).some(slots => slots.length > 0);
        return storeVerifiedContract('', false, maskedCompiled !== maskedOnChain, unchecked);
    }

    const deploymentData = deploymentTx.data.toLowerCase().replace(/^0x/, '');
    if (constructorArguments && !deploymentData.endsWith(constructorArguments.toLowerCase()))
        throw new Error('Constructor arguments do not match the deployment transaction.');

    // Constructor arguments are removed once, by length, from the deployment data only. What is left must be as long as
    // the compiled code: a closing metadata section of another size would move where the arguments start.
    const deployedCode = deploymentTx.data.slice(0, deploymentTx.data.length - constructorArguments.length);

    if (deployedCode.length < bytecode.length || !isSameCode(bytecode, deployedCode.slice(0, bytecode.length), metadataSections))
        throw new Error(MISMATCH_ERROR);

    if (deployedCode.length > bytecode.length || !matchesConstructorInputs(constructorInputs, constructorArguments))
        throw new Error("Compiled bytecode doesn't match runtime bytecode. The deployment has extra data after the contract code. Check the constructor arguments.");

    return storeVerifiedContract(constructorArguments, `${bytecode}${constructorArguments}`.toLowerCase() === deploymentTx.data.toLowerCase());
}
