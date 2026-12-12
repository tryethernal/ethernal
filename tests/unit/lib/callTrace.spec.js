import { ethers } from 'ethers';
import { parseCallTrace } from '@/lib/callTrace.js';

describe('parseCallTrace', () => {
    const A = '0x00000000000000000000000000000000000000a1';
    const B = '0x00000000000000000000000000000000000000b2';
    const C = '0x00000000000000000000000000000000000000c3';
    const D = '0x00000000000000000000000000000000000000d4';
    const E = '0x00000000000000000000000000000000000000e5';
    const F = '0x00000000000000000000000000000000000000f6';

    // Shape returned by debug_traceTransaction with { tracer: 'callTracer' } (Anvil, Geth)
    const callTrace = {
        type: 'CALL', from: A, to: B, value: '0x0', input: '0x1234', output: '0x',
        calls: [
            {
                type: 'STATICCALL', from: B, to: C.toUpperCase().replace('0X', '0x'), input: '0xaa', output: '0x01',
                calls: [
                    { type: 'DELEGATECALL', from: C, to: D, input: '0xbb', output: '0x' }
                ]
            },
            { type: 'CALL', from: B, to: E, value: '0xde0b6b3a7640000', input: '0x', output: '0x' },
            { type: 'CREATE', from: B, to: F, value: '0x0', input: '0x6080', output: '0x6001' }
        ]
    };

    const provider = {
        getCode: vi.fn(async address => address == C ? '0xabcd' : '0x')
    };

    it('Should flatten nested calls, excluding the root call, with their depth', async () => {
        const result = await parseCallTrace(callTrace, provider);
        const abcdHash = ethers.utils.keccak256('0xabcd');

        expect(result).toEqual([
            { op: 'STATICCALL', address: C, value: null, input: '0xaa', returnData: '0x01', depth: 1, contractHashedBytecode: abcdHash },
            { op: 'DELEGATECALL', address: D, value: null, input: '0xbb', returnData: '0x', depth: 2, contractHashedBytecode: null },
            { op: 'CALL', address: E, value: '1000000000000000000', input: '0x', returnData: '0x', depth: 1, contractHashedBytecode: null },
            { op: 'CREATE', address: F, value: null, input: '0x6080', returnData: '0x6001', depth: 1, contractHashedBytecode: null }
        ]);
    });

    it('Should return an empty list when the transaction made no sub-calls', async () => {
        const result = await parseCallTrace({ type: 'CALL', from: A, to: B, value: '0x0', input: '0x', output: '0x' }, provider);
        expect(result).toEqual([]);
    });

    describe('failed calls', () => {
        // The backend turns every positive step value into a native-token transfer, so a call that
        // did not happen must be kept in the trace (with its revert data) but carry no value.
        const root = calls => ({ type: 'CALL', from: A, to: B, value: '0x0', input: '0x', output: '0x', calls });

        it('Should keep a reverted call in the trace but not report its value', async () => {
            const result = await parseCallTrace(root([
                { type: 'CALL', from: B, to: E, value: '0x64', input: '0x', output: '0x08c379a0', error: 'execution reverted' }
            ]), provider);

            expect(result).toEqual([
                { op: 'CALL', address: E, value: null, input: '0x', returnData: '0x08c379a0', depth: 1, contractHashedBytecode: null }
            ]);
        });

        it('Should not report the value of calls under a reverted parent, even those that succeeded', async () => {
            const result = await parseCallTrace(root([
                {
                    type: 'CALL', from: B, to: C, value: '0x0', input: '0x', output: '0x', error: 'execution reverted',
                    calls: [
                        { type: 'CALL', from: C, to: D, value: '0x64', input: '0x', output: '0x',
                          calls: [{ type: 'CALL', from: D, to: E, value: '0x1', input: '0x', output: '0x' }] }
                    ]
                },
                // A sibling outside the reverted subtree keeps its value
                { type: 'CALL', from: B, to: F, value: '0x2', input: '0x', output: '0x' }
            ]), provider);

            expect(result.map(s => [s.address, s.depth, s.value])).toEqual([
                [C, 1, null],
                [D, 2, null],
                [E, 3, null],
                [F, 1, '2']
            ]);
        });

        it('Should not report any value when the whole transaction failed', async () => {
            const result = await parseCallTrace({
                ...root([{ type: 'CALL', from: B, to: E, value: '0x64', input: '0x', output: '0x' }]),
                error: 'execution reverted'
            }, provider);

            expect(result.map(s => s.value)).toEqual([null]);
        });

        it('Should still report the value of a successful call', async () => {
            const result = await parseCallTrace(root([
                { type: 'CALL', from: B, to: E, value: '0x64', input: '0x', output: '0x' }
            ]), provider);

            expect(result.map(s => s.value)).toEqual(['100']);
        });
    });
});
