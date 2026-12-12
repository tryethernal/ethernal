import { isTracingEnabled, shouldPushTraces, isTraceUnsupportedError } from '@/lib/tracing.js';

describe('isTracingEnabled', () => {
    it.each(['hardhat', 'other', 'geth', true])('Should be on for %p', value => {
        expect(isTracingEnabled(value)).toBe(true);
    });

    it.each(['disabled', null, undefined, '', false])('Should be off for %p', value => {
        expect(isTracingEnabled(value)).toBe(false);
    });
});

describe('shouldPushTraces', () => {
    it.each(['hardhat', 'other'])('Should push for "%s"', value => {
        expect(shouldPushTraces(value)).toBe(true);
    });

    it.each(['disabled', 'geth', null, undefined, true])('Should not push for %p', value => {
        expect(shouldPushTraces(value)).toBe(false);
    });
});

describe('isTraceUnsupportedError', () => {
    // What ethers v5 throws for a JSON-RPC error: a wrapper carrying the node's own error
    const wrapped = (code, message) => Object.assign(new Error(`processing response error (body="${message}")`), {
        code: 'SERVER_ERROR',
        error: Object.assign(new Error(message), { code })
    });

    it.each([
        ['a plain message', new Error('the method debug_traceTransaction does not exist/is not available')],
        ['a missing tracer', new Error('callTracer is not supported')],
        ['an unknown tracer', new Error('tracer not found')],
        ['an ethers-wrapped method-not-found', wrapped(-32601, 'Method not found')],
        ['a bare method-not-found code', Object.assign(new Error('nope'), { code: -32601 })],
    ])('Should be true for %s', (_name, error) => {
        expect(isTraceUnsupportedError(error)).toBe(true);
    });

    it.each([
        ['a timeout', new Error('timeout')],
        ['a dropped connection', new Error('socket hang up')],
        ['a transaction the node does not know yet', wrapped(-32000, 'transaction not found')],
        ['a server error', wrapped(-32603, 'Internal error')],
        ['nothing', undefined]
    ])('Should be false for %s', (_name, error) => {
        expect(isTraceUnsupportedError(error)).toBe(false);
    });
});
