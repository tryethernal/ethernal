/**
 * @fileoverview Call trace parser (callTracer).
 * Pure ES module (no require) so it can be bundled into the block syncer web worker.
 * @module lib/callTrace
 */

import { ethers } from 'ethers';

/**
 * Flattens a callTracer result (debug_traceTransaction with { tracer: 'callTracer' })
 * into the list of steps expected by POST /api/transactions/:hash/trace.
 * The root call is the transaction itself, so only its sub-calls are returned, starting at depth 1
 * (same as the backend's Tracer). Works with Anvil, which can't produce the structLogs `parseTrace` needs.
 *
 * Failed calls (frame with `error`) stay in the trace, with their revert data, but carry no value, and neither do
 * the calls under them: the backend records every positive step value as a native-token transfer, and a reverted
 * call, or anything under it, moved nothing. The same goes for every call when the transaction itself failed.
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
            const bytecode = await provider.getCode(address);
            const failed = reverted || !!call.error;
            const value = call.value && !failed ? ethers.BigNumber.from(call.value) : ethers.constants.Zero;
            steps.push({
                op: call.type,
                address,
                value: value.isZero() ? null : value.toString(),
                input: call.input,
                returnData: call.output,
                depth,
                contractHashedBytecode: bytecode != '0x' ? ethers.utils.keccak256(bytecode) : null
            });
            await walk(call.calls, depth + 1, failed);
        }
    };

    await walk(trace.calls, 1, !!trace.error);
    return steps;
};
