/**
 * @fileoverview Transaction trace parser.
 * Parses EVM trace structLogs into human-readable call operations.
 * Handles CALL, CALLCODE, DELEGATECALL, STATICCALL, CREATE, CREATE2 opcodes.
 * @module lib/trace
 */

const ethers = require('ethers');

export const parseTrace = async (from, trace, provider) => {
    const opCodes = ['CALL', 'CALLCODE', 'DELEGATECALL', 'STATICCALL', 'CREATE', 'CREATE2'];
    const filteredData = trace.structLogs.filter(log => opCodes.indexOf(log.op) > -1 || log.pc == 1507);
    const parsedOps = [];

    for (const log of filteredData) {
        switch(log.op) {
            case 'CALL':
            case 'CALLCODE': {
                let input = '', out = '';

                const inputSize = parseInt(log.stack[log.stack.length - 5], 16) * 2;
                if (inputSize > 0) {
                    const inputStart = parseInt(log.stack[log.stack.length - 4], 16) * 2;
                    input = `0x${log.memory.join('').slice(inputStart, inputStart + inputSize)}`;
                }

                const deeperLogs = trace.structLogs.filter(returnLog => returnLog.pc == log.pc + 1);

                if (deeperLogs.length) {
                    const outLog = trace.structLogs[trace.structLogs.indexOf(deeperLogs[0]) - 1];
                    const outSize = parseInt(outLog.stack[outLog.stack.length - 2], 16) * 2;

                    if (outSize > 0 && outLog.memory) {
                        const outLogMemory = Buffer.from(outLog.memory.join(''));
                        const outStart = parseInt(outLog.stack[outLog.stack.length - 1], 16) * 2;
                        out = `0x${outLogMemory.slice(outStart, outStart + outSize)}`;
                    }
                }

                const address = `0x${log.stack[log.stack.length - 2].slice(-40)}`.toLowerCase();
                const value = ethers.BigNumber.from(log.stack[log.stack.length - 3]).toString();
                const bytecode = await provider.getCode(address);
                parsedOps.push({
                    value,
                    op: log.op,
                    address: address,
                    input: input == '0x' ? '' : input,
                    returnData: out == '0x' ? '' : out,
                    depth: log.depth,
                    contractHashedBytecode: bytecode != '0x' ? ethers.utils.keccak256(bytecode) : ''
                })
                break;
            }
            case 'DELEGATECALL':
            case 'STATICCALL': {
                let input = '', out = '';

                const inputSize = parseInt(log.stack[log.stack.length - 4], 16) * 2;
                if (inputSize > 0) {
                    const inputStart = parseInt(log.stack[log.stack.length - 3], 16) * 2;
                    input = `0x${log.memory.join('').slice(inputStart, inputStart + inputSize)}`;
                }

                const deeperLogs = trace.structLogs.filter(returnLog => returnLog.pc == log.pc + 1);

                if (deeperLogs.length) {
                    const outLog = trace.structLogs[trace.structLogs.indexOf(deeperLogs[0]) - 1];
                    const outSize = parseInt(outLog.stack[outLog.stack.length - 2], 16) * 2;

                    if (outSize > 0 && outLog.memory) {
                        const outLogMemory = Buffer.from(outLog.memory.join(''));
                        const outStart = parseInt(outLog.stack[outLog.stack.length - 1], 16) * 2;
                        out = `0x${outLogMemory.slice(outStart, outStart + outSize)}`;
                    }
                }

                const address = `0x${log.stack[log.stack.length - 2].slice(-40)}`.toLowerCase();
                const bytecode = await provider.getCode(address);
                parsedOps.push({
                    op: log.op,
                    value: null,
                    address: address,
                    input: input == '0x' ? '' : input,
                    returnData: out == '0x' ? '' : out,
                    depth: log.depth,
                    contractHashedBytecode: ethers.utils.keccak256(bytecode)
                })
                break;
            }
            case 'CREATE':
            case 'CREATE2': {
                const stackCopy = [...log.stack];
                stackCopy.pop();
                const p = parseInt(stackCopy.pop().valueOf(), 16) * 2;
                const n = parseInt(stackCopy.pop().valueOf(), 16) * 2;
                const s = `0x${stackCopy.pop()}`;

                const creationBytecode = `0x${log.memory.join('').slice(p, p + n)}`;
                const hashedCreationBytecode = ethers.utils.keccak256(creationBytecode);

                const address = ethers.utils.getCreate2Address(from, s, hashedCreationBytecode);

                const runtimeBytecode = await provider.getCode(address);
                const contractHashedBytecode = ethers.utils.keccak256(runtimeBytecode);

                parsedOps.push({
                    op: log.op,
                    address: address,
                    depth: log.depth,
                    contractHashedBytecode: contractHashedBytecode
                });
                break;
            }
            default:
        }
    }

    return parsedOps;
};
