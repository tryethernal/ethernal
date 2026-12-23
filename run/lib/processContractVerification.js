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
 * Strips metadata from bytecode, handling nested contract bytecodes.
 * @param {string} baseBytecode - The base bytecode to strip
 * @param {Array<Object>} includedBytecodes - Array of nested contract bytecode info
 * @returns {string} Bytecode with metadata removed
 * @private
 */
const stripBytecodeMetadata = (baseBytecode, includedBytecodes) => {
    let baseBytecodeCopy = baseBytecode;
    for (let i = 0; i < includedBytecodes.length; i++) {
        const includedBytecodeIndex = baseBytecodeCopy.indexOf(includedBytecodes[i].data);
        if (includedBytecodeIndex > -1) {
            baseBytecodeCopy = removeMetadata(baseBytecodeCopy.substring(0, includedBytecodeIndex)) + baseBytecodeCopy.substring(includedBytecodeIndex + includedBytecodes[i].metadataLength);
        }
    }
    const strippedBytecode = removeMetadata(baseBytecodeCopy);
    return strippedBytecode
}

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

/**
 * Reads a CBOR item head (major type + argument) at the given offset.
 * Only definite-length heads with an argument of up to 4 bytes are accepted, and the argument must use
 * its shortest encoding. Anything else (indefinite lengths, 8-byte arguments, non-minimal encodings) returns null.
 * @param {Buffer} bytes - CBOR bytes
 * @param {number} offset - Offset of the item head
 * @returns {{major: number, value: number, next: number}|null} Parsed head, or null if invalid
 * @private
 */
const readCborHead = (bytes, offset) => {
    if (offset >= bytes.length)
        return null;

    const major = bytes[offset] >> 5;
    const info = bytes[offset] & 0x1f;
    if (info < 24)
        return { major, value: info, next: offset + 1 };

    const size = { 24: 1, 25: 2, 26: 4 }[info];
    if (!size || offset + 1 + size > bytes.length)
        return null;

    const value = bytes.readUIntBE(offset + 1, size);
    const minimum = { 1: 24, 2: 0x100, 4: 0x10000 }[size];
    if (value < minimum)
        return null;

    return { major, value, next: offset + 1 + size };
};

/**
 * Checks that hex-encoded bytes are exactly one complete CBOR map, as emitted by solc: 1 to 5 entries,
 * keys are distinct text strings from the Solidity metadata set (ipfs, bzzr0, bzzr1, solc, experimental),
 * ipfs / bzzr0 / bzzr1 values are byte strings, solc is a byte string or text string, experimental is a boolean,
 * and no byte is left over after the map.
 * @param {string} hex - Candidate metadata section (without the trailing 2 length bytes)
 * @returns {boolean} True if the bytes are a valid Solidity metadata map
 * @private
 */
const isSolidityMetadata = (hex) => {
    if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex))
        return false;

    const bytes = Buffer.from(hex, 'hex');
    const mapHead = readCborHead(bytes, 0);
    if (!mapHead || mapHead.major !== 5 || mapHead.value < 1 || mapHead.value > METADATA_VALUE_KINDS.size)
        return false;

    const seenKeys = new Set();
    let offset = mapHead.next;
    for (let i = 0; i < mapHead.value; i++) {
        const keyHead = readCborHead(bytes, offset);
        if (!keyHead || keyHead.major !== 3 || keyHead.next + keyHead.value > bytes.length)
            return false;

        const key = bytes.toString('utf8', keyHead.next, keyHead.next + keyHead.value);
        const kind = METADATA_VALUE_KINDS.get(key);
        if (!kind || seenKeys.has(key))
            return false;
        seenKeys.add(key);

        const valueHead = readCborHead(bytes, keyHead.next + keyHead.value);
        if (!valueHead)
            return false;

        if (kind === 'bool') {
            if (valueHead.major !== 7 || (valueHead.value !== 20 && valueHead.value !== 21))
                return false;
            offset = valueHead.next;
        }
        else {
            const isBytes = valueHead.major === 2;
            const isText = valueHead.major === 3;
            if (!(isBytes || (isText && kind === 'bytesOrText')) || valueHead.next + valueHead.value > bytes.length)
                return false;
            offset = valueHead.next + valueHead.value;
        }
    }

    return offset === bytes.length;
};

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
 * Strips metadata from bytecode, repeating while the result still ends with a metadata marker.
 * The number of passes is bounded (one per included bytecode, plus one) and the loop stops as soon as
 * a pass leaves the bytecode unchanged, so it always terminates.
 * @param {string} bytecode - The bytecode to strip
 * @param {Array<Object>} includedBytecodes - Array of nested contract bytecode info
 * @returns {string} Lowercased bytecode with metadata removed
 * @private
 */
const stripAllBytecodeMetadata = (bytecode, includedBytecodes) => {
    let stripped = stripBytecodeMetadata(bytecode, includedBytecodes).toLowerCase();
    for (let i = 0; i < includedBytecodes.length + 1 && stripped.endsWith('0033'); i++) {
        const next = stripBytecodeMetadata(stripped, includedBytecodes).toLowerCase();
        if (next === stripped)
            break;
        stripped = next;
    }
    return stripped;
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

/**
 * @returns {Error} Refusal to replace an existing verification, flagged for the API routes
 * @private
 */
const alreadyVerifiedError = () => Object.assign(new Error('This contract is already verified.'), { alreadyVerified: true });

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
 * metadata hash equals the deployment data) and the stored one is not.
 * @param {Object} db - Database interface (firebase.js)
 * @param {Object} payload - Verification payload
 * @param {Object} payload.code - Source code object with sources and optional libraries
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
    const linker = require('solc/linker');
    const code = payload.code;

    if (!code.sources)
        throw new Error('Missing source code.');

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
    if (previousVerification && previousVerification.exactMatch)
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

    let bytecode = parsedCompiledCode.contracts[contractFile][contractName].evm.bytecode.object;
    if (typeof code.libraries == 'object' && Object.keys(code.libraries).length > 0) {
        const linkedBytecode = linker.linkBytecode(bytecode, code.libraries);
        bytecode = linkedBytecode;
    }

    if (!bytecode.startsWith('0x'))
        bytecode = `0x${bytecode}`;

    const includedBytecodes = [];
    for (const [name, data] of Object.entries(parsedCompiledCode.contracts[contractFile])) {
        if (name != contractName && data.evm.bytecode.object.length > 0) {
            const includedBytecode = data.evm.bytecode.object;
            includedBytecodes.push({ data: removeMetadata(includedBytecode), metadataLength: getMetadataSectionLength(includedBytecode) });
        }
    }

    let compiledRuntimeBytecodeWithoutMetadata = stripAllBytecodeMetadata(bytecode, includedBytecodes);

    const MISMATCH_ERROR = "Compiled bytecode doesn't match runtime bytecode. Make sure you uploaded the correct source code, linked all the libraries and provided the constructor arguments.";

    /**
     * Stores the verification data and the contract name / ABI once the bytecode matched.
     * @param {string} verifiedConstructorArguments - Constructor arguments that were checked against the chain ('' if none could be checked)
     * @returns {Promise<{verificationSucceded: boolean}>} Verification result
     * @private
     */
    const storeVerifiedContract = async (verifiedConstructorArguments, exactMatch) => {
        if (previousVerification && !exactMatch)
            throw alreadyVerifiedError();

        const verificationData = {
            compilerVersion, constructorArguments: verifiedConstructorArguments, runs, contractName,
            evmVersion: evmVersion || VALID_EVM_VERSIONS[VALID_EVM_VERSIONS.length - 1],
            sources: getUsedSources(parsedCompiledCode.contracts[contractFile][contractName].metadata, code.sources, imports),
            libraries: code.libraries,
            exactMatch,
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

        const deployedBytecodeOutput = parsedCompiledCode.contracts[contractFile][contractName].evm.deployedBytecode || {};
        let compiledRuntimeBytecode = deployedBytecodeOutput.object || '';
        if (!compiledRuntimeBytecode.length)
            throw new Error(MISMATCH_ERROR);

        if (typeof code.libraries == 'object' && Object.keys(code.libraries).length > 0)
            compiledRuntimeBytecode = linker.linkBytecode(compiledRuntimeBytecode, code.libraries);
        compiledRuntimeBytecode = compiledRuntimeBytecode.replace(/^0x/, '');

        // Both sides are masked at the slots solc reports for the immutables, before the metadata is stripped (offsets include it)
        const immutableReferences = deployedBytecodeOutput.immutableReferences;
        const maskedCompiled = maskImmutableReferences(compiledRuntimeBytecode, immutableReferences);
        const maskedOnChain = maskImmutableReferences(onChainCode.slice(2), immutableReferences);
        if (maskedCompiled === null || maskedOnChain === null)
            throw new Error(MISMATCH_ERROR);

        // Runtime code embeds the creation bytecode of the contracts it creates (`new Product()`), which is what
        // includedBytecodes holds, so the same list is used here. Metadata is only stripped when the strict validator accepts it.
        const compiledWithoutMetadata = stripAllBytecodeMetadata(maskedCompiled, includedBytecodes);
        const onChainWithoutMetadata = stripAllBytecodeMetadata(maskedOnChain, includedBytecodes);

        if (compiledWithoutMetadata !== onChainWithoutMetadata)
            throw new Error(MISMATCH_ERROR);

        // Constructor arguments are not part of the runtime code, so they cannot be checked here: any provided arguments
        // are not recorded (an empty string is stored), so nothing unverified is stored as verified.
        return storeVerifiedContract('', false);
    }

    const deploymentData = deploymentTx.data.toLowerCase().replace(/^0x/, '');
    if (constructorArguments && !deploymentData.endsWith(constructorArguments.toLowerCase()))
        throw new Error('Constructor arguments do not match the deployment transaction.');

    // Constructor arguments are removed once, by length, from the deployment data only.
    let deployedRuntimeBytecodeWithoutMetadata = stripAllBytecodeMetadata(deploymentTx.data.slice(0, deploymentTx.data.length - constructorArguments.length), includedBytecodes);

    if (!deployedRuntimeBytecodeWithoutMetadata.startsWith('0x'))
        deployedRuntimeBytecodeWithoutMetadata = '0x' + deployedRuntimeBytecodeWithoutMetadata;

    if (!compiledRuntimeBytecodeWithoutMetadata.startsWith('0x'))
        compiledRuntimeBytecodeWithoutMetadata = '0x' + compiledRuntimeBytecodeWithoutMetadata;

    if (compiledRuntimeBytecodeWithoutMetadata === deployedRuntimeBytecodeWithoutMetadata)
        return storeVerifiedContract(constructorArguments, `${bytecode}${constructorArguments}`.toLowerCase() === deploymentTx.data.toLowerCase());
    else
        throw new Error(MISMATCH_ERROR);
}
