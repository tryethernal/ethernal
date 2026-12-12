/**
 * @fileoverview Call trace parser (callTracer).
 * Pure ES module (no require) so it can be bundled into the block syncer web worker.
 * @module lib/callTrace
 */

import { ethers } from 'ethers';

const BYTECODE_TIMEOUT_MS = 3000;
// Calls that move no native token, whatever value the tracer reports for them
const VALUELESS_OPS = ['DELEGATECALL', 'STATICCALL'];

/**
 * Hashes the bytecode deployed at an address.
 *
 * @param {ethers.providers.Provider} provider - Provider used to fetch the bytecode
 * @param {string} address - Contract address
 * @returns {Promise<string|null>} keccak256 of the bytecode, or null for an EOA or when it can't be fetched in time
 */
const getBytecodeHash = async (provider, address) => {
    let timer;
    try {
        const bytecode = await Promise.race([
            provider.getCode(address),
            new Promise((_, reject) => timer = setTimeout(() => reject(new Error('getCode timed out')), BYTECODE_TIMEOUT_MS))
        ]);
        return bytecode != '0x' ? ethers.utils.keccak256(bytecode) : null;
    } catch(_error) {
        // Optional data: losing it must not lose the trace
        return null;
    } finally {
        clearTimeout(timer);
    }
};

/**
 * Flattens a callTracer result (debug_traceTransaction with { tracer: 'callTracer' })
 * into the list of steps expected by POST /api/transactions/:hash/trace.
 * The root call is the transaction itself, so only its sub-calls are returned, starting at depth 1
 * (same as the backend's Tracer). Works with Anvil, which can't produce the structLogs `parseTrace` needs.
 *
 * Failed calls (frame with `error`) stay in the trace, with their revert data, but carry no value, and neither do
 * the calls under them: the backend records every positive step value as a native-token transfer, and a reverted
 * call, or anything under it, moved nothing. The same goes for every call when the transaction itself failed.
 * DELEGATECALL and STATICCALL carry no value either: a delegate call reports the value it inherits from its caller
 * but moves nothing (same as the backend's structLogs parser), and a static call can't send any.
 *
 * Each callee's bytecode is optional: it only identifies the contract. When it can't be fetched (error, or no answer
 * within BYTECODE_TIMEOUT_MS) the step is kept with a null hash.
 *
 * @param {Object} trace - callTracer result
 * @param {ethers.providers.Provider} provider - Provider used to fetch each callee's bytecode
 * @returns {Promise<Array<Object>>} Steps: { op, address, value, input, returnData, depth, contractHashedBytecode }
 */
export const parseCallTrace = async (trace, provider) => {
    const steps = [];

    const walk = async (calls, depth, reverted) => {
        for (const call of calls || []) {
            // A CREATE that failed has no resulting contract address, nothing to record
            if (!call.to)
                continue;

            const address = call.to.toLowerCase();
            const failed = reverted || !!call.error;
            const movesValue = !VALUELESS_OPS.includes(String(call.type).toUpperCase());
            const value = call.value && movesValue && !failed ? ethers.BigNumber.from(call.value) : ethers.constants.Zero;
            steps.push({
                op: call.type,
                address,
                value: value.isZero() ? null : value.toString(),
                input: call.input,
                returnData: call.output,
                depth,
                contractHashedBytecode: await getBytecodeHash(provider, address)
            });
            await walk(call.calls, depth + 1, failed);
        }
    };

    await walk(trace.calls, 1, !!trace.error);
    return steps;
};
