// These tests drive the connectors against a localhost RPC; the private-address guard itself is covered in rpcGuard.test.js
process.env.SELF_HOSTED = 'true';

require('../mocks/lib/trace');
require('../mocks/lib/ethers');
require('../mocks/lib/queue');

jest.mock('../../lib/rpcCapabilityCache', () => ({
    isTraceDisabled: jest.fn().mockResolvedValue(false),
    markTraceUnsupported: jest.fn().mockResolvedValue(undefined),
    markTraceSlow: jest.fn().mockResolvedValue(undefined),
    recordTraceTimeout: jest.fn().mockResolvedValue(undefined),
    recordTraceSuccess: jest.fn().mockResolvedValue(undefined),
}));

const ethers = require('ethers');
const { processTrace, parseTrace } = require('../../lib/trace');
const { bulkEnqueue } = require('../../lib/queue');
const rpcCapabilityCache = require('../../lib/rpcCapabilityCache');
const { ContractConnector, Tracer, ERC721Connector, ProviderConnector } = require('../../lib/rpc');

afterEach(() => jest.clearAllMocks());

describe('ERC721Connector', () => {
    const host = 'http://localhost:8545', address = '0x123';

    it('Should not all allow token fetching if instance is not enumerable', async () => {
        jest.spyOn(ethers, 'Contract').mockReturnValueOnce({
            supportsInterface: jest.fn().mockResolvedValue(false)
        });
        const connector = new ERC721Connector(host, address);
        expect(async () => {
            await connector.fetchAndStoreAllTokens(1);
        }).rejects.toThrow(new Error('This method is only available on ERC721 implemeting the Enumerable interface'));
    });

    it('Should not all allow token fetching if instance does not implement totalSupply', async () => {
        jest.spyOn(ethers, 'Contract').mockReturnValueOnce({
            supportsInterface: jest.fn().mockResolvedValue(true),
            totalSupply: jest.fn().mockResolvedValue(null)
        });
        const connector = new ERC721Connector(host, address);
        expect(async () => {
            await connector.fetchAndStoreAllTokens(1);
        }).rejects.toThrow(new Error(`totalSupply() doesn't seem to be implemented. Can't enumerate tokens`));
    });

    it('Should queue fetching for each token if instance is enumerable', async () => {
        jest.spyOn(ethers, 'Contract').mockReturnValueOnce({
            supportsInterface: jest.fn().mockResolvedValue(true),
            totalSupply: jest.fn().mockResolvedValue('2'),
            tokenByIndex: jest.fn().mockResolvedValueOnce('1').mockResolvedValueOnce('2')
        });
        const connector = new ERC721Connector(host, address);
        
        await connector.fetchAndStoreAllTokens(1);

        expect(bulkEnqueue).toHaveBeenCalledWith('reloadErc721Token', [
            { name: `reloadErc721Token-1-0x123-1`, data: { workspaceId: 1, address: '0x123', tokenId: '1' }},
            { name: `reloadErc721Token-1-0x123-2`, data: { workspaceId: 1, address: '0x123', tokenId: '2' }},
        ]);
    });
});

describe('ContractConnector', () => {
    it('Should create an instance with a provider and a contract', () => {
        const connector = new ContractConnector('http://localhost:8545', '0x123', [{ fun: 'fun' }]);
        
        expect(connector.provider).toEqual(expect.objectContaining({ send: expect.anything() }));
        expect(connector.contract).toEqual(expect.objectContaining({
            name: expect.anything(),
            functions: expect.any(Object)
        }));
    });

    it('Should return the response when calling a read method', async () => {
        const connector = new ContractConnector('http://localhost:8545', '0x123', [{ fun: 'fun' }]);
        const res = await connector.callReadMethod('name', { 0: '0x123' }, { from: '0x123' });

        expect(res).toEqual('Ethernal');
    });
});

describe('Tracer', () => {
    it('Should create an instance with a provider', () => {
        const tracer = new Tracer('http://localhost:8545', {});
        expect(tracer.provider).toEqual(expect.objectContaining({ send: expect.anything() }));
    });

    it('Should set a parsed trace on the instance', async () => {
        const tracer = new Tracer('http://localhost:8545', {});
        await tracer.process({ hash: '0x123' });
        expect(tracer.parsedTrace).toEqual([{ op: 'CALL' }, { op: 'CALLSTATIC' }]);
    });

    it('Should throw an error if debug_traceTransaction is not available', () => {
        const rejectingProvider = {
            send: () => {
                return new Promise((_, rejects) => rejects('debug_traceTransaction is not available'));
            }
        };
        jest.spyOn(ethers.providers, 'JsonRpcProvider')
            .mockReturnValueOnce(rejectingProvider)
            .mockReturnValueOnce(rejectingProvider);

        const tracer = new Tracer('http://localhost:8543');

        return expect(tracer.process({ hash: '0x123' }))
            .rejects
            .toEqual('debug_traceTransaction is not available');
    });

    it('Should persist the trace in the db', async () => {
        const tracer = new Tracer('http://localhost:8546', {});

        await tracer.process({ hash: '0x123' });
        await tracer.saveTrace('123', 'hardhat');

        expect(processTrace).toHaveBeenCalledWith('123', 'hardhat', '0x123', [{ op: 'CALL' }, { op: 'CALLSTATIC' }], {});
    });

    it('Should not persist the trace in the db if it is invalid', async () => {
        const tracer = new Tracer('http://localhost:8545', {});
        parseTrace.mockResolvedValueOnce({ invalid: 'trace' });

        await tracer.process({ hash: '0x123' });
        await tracer.saveTrace('123', 'hardhat');

        expect(processTrace).not.toHaveBeenCalled();
    });

    it('Should throw RATE_LIMITED for HTTP 429 errors', async () => {
        const tracer = new Tracer('http://localhost:8545', {});
        const error = new Error('Too Many Requests');
        error.status = 429;
        jest.spyOn(tracer.provider, 'send').mockRejectedValueOnce(error);

        await expect(tracer.process({ hash: '0x123' })).rejects.toMatchObject({
            code: 'RATE_LIMITED',
            message: 'Rate limited by RPC provider'
        });
    });

    it('Should throw RATE_LIMITED for Hyperliquid rate limit errors', async () => {
        const tracer = new Tracer('http://localhost:8545', {});
        const error = new Error('rate limit exceeded');
        error.url = 'https://rpc.hyperliquid-testnet.xyz/evm';
        jest.spyOn(tracer.provider, 'send').mockRejectedValueOnce(error);

        await expect(tracer.process({ hash: '0x123' })).rejects.toMatchObject({
            code: 'RATE_LIMITED',
            message: 'Rate limited by RPC provider'
        });
    });

    it('Should throw TRANSIENT_RPC_ERROR for generic Hyperliquid failed response errors', async () => {
        const tracer = new Tracer('http://localhost:8545', {});
        const error = new Error('failed response (url="https://rpc.hyperliquid-testnet.xyz/evm", requestBody="{...}")');
        jest.spyOn(tracer.provider, 'send').mockRejectedValueOnce(error);

        await expect(tracer.process({ hash: '0x123' })).rejects.toMatchObject({
            code: 'TRANSIENT_RPC_ERROR',
            message: 'Transient RPC error (failed response)'
        });
    });

    describe('callTracer values (geth tracer)', () => {
        const A = '0x00000000000000000000000000000000000000a1';
        const B = '0x00000000000000000000000000000000000000b2';
        const C = '0x00000000000000000000000000000000000000c3';
        /**
         * Builds a callTracer frame.
         * @param {Object} [overrides={}] - Fields that replace the defaults (a successful CALL to A with value 0x1)
         * @returns {Object} callTracer frame
         */
        const call = (overrides = {}) => ({ type: 'CALL', to: A, value: '0x1', input: '0x', output: '0x', ...overrides });

        /**
         * Runs a geth Tracer on a stubbed callTracer result.
         * @param {Object} root - Root frame fields (the transaction itself), merged into a CALL frame
         * @returns {Promise<Array<Object>>} The parsed trace steps
         */
        const traceWith = async root => {
            const tracer = new Tracer('http://localhost:8545', {}, 'geth');
            tracer.traceProvider = { send: jest.fn().mockResolvedValue({ type: 'CALL', ...root }) };
            tracer.provider = { getCode: jest.fn().mockResolvedValue('0x') };
            await tracer.process({ hash: '0x123' });
            return tracer.parsedTrace;
        };

        it('Should keep the value of a successful call', async () => {
            const steps = await traceWith({ calls: [call({ value: '0xde0b6b3a7640000' })] });

            expect(steps).toHaveLength(1);
            expect(steps[0]).toMatchObject({ op: 'CALL', address: A, depth: 1 });
            expect(steps[0].value).toBeDefined();
            expect(Number(steps[0].value)).toEqual(1000000000000000000);
        });

        it('Should keep a value above 2^53 wei exact, as a decimal string (1.5 ETH + 1 wei)', async () => {
            const steps = await traceWith({ calls: [call({ value: '0x14d1120d7b160001' })] });

            expect(steps[0].value).toBe('1500000000000000001');
        });

        it('Should keep a value with many significant digits exact', async () => {
            // 123456789012345678901234567890 wei, well past 2^53 (and past 1e21, where a JS number turns into e-notation)
            const hex = ethers.BigNumber.from('123456789012345678901234567890').toHexString();
            const steps = await traceWith({ calls: [call({ value: hex })] });

            expect(steps[0].value).toBe('123456789012345678901234567890');
        });

        it('Should keep a value just above 2^53 exact', async () => {
            // 2^53 + 1 = 9007199254740993
            const steps = await traceWith({ calls: [call({ value: '0x20000000000001' })] });

            expect(steps[0].value).toBe('9007199254740993');
        });

        it('Should keep a zero value as "0" and leave a missing value out', async () => {
            const steps = await traceWith({ calls: [call({ value: '0x0' }), call({ value: undefined })] });

            expect(steps.map(s => s.value)).toEqual(['0', undefined]);
        });

        it('Should keep a reverted call in the trace but without a value', async () => {
            const steps = await traceWith({ calls: [call({ error: 'execution reverted', output: '0x08c379a0' })] });

            expect(steps).toHaveLength(1);
            expect(steps[0]).toMatchObject({ op: 'CALL', address: A, depth: 1, returnData: '0x08c379a0' });
            expect(steps[0].value).toBeUndefined();
        });

        it('Should drop the value of calls under a reverted call, but not of its siblings', async () => {
            const steps = await traceWith({ calls: [
                call({ to: A, error: 'execution reverted', calls: [call({ to: B, calls: [call({ to: C })] })] }),
                call({ to: C })
            ]});

            expect(steps.map(s => [s.address, s.depth, s.value === undefined])).toEqual([
                [A, 1, true], [B, 2, true], [C, 3, true], [C, 1, false]
            ]);
        });

        it('Should drop every value when the transaction itself failed', async () => {
            const steps = await traceWith({ error: 'execution reverted', calls: [call({ to: A, calls: [call({ to: B })] })] });

            expect(steps).toHaveLength(2);
            expect(steps.every(s => s.value === undefined)).toBe(true);
        });

        it('Should not give a value to DELEGATECALL and STATICCALL', async () => {
            const steps = await traceWith({ calls: [
                call({ type: 'DELEGATECALL', to: A, value: '0x5' }),
                call({ type: 'STATICCALL', to: B, value: '0x5' }),
                call({ type: 'CALL', to: C, value: '0x5' })
            ]});

            expect(steps.map(s => [s.op, s.value === undefined])).toEqual([
                ['DELEGATECALL', true], ['STATICCALL', true], ['CALL', false]
            ]);
        });

        it('Should not give a value to a delegate call whose caller was a successful call', async () => {
            const steps = await traceWith({ calls: [call({ to: A, value: '0x5', calls: [call({ type: 'DELEGATECALL', to: B, value: '0x5' })] })] });

            expect(steps.map(s => s.value === undefined)).toEqual([false, true]);
        });
    });

    describe('rpcCapabilityCache integration', () => {
        it('Should short-circuit and not call the RPC when the host is cached as disabled (other tracer)', async () => {
            rpcCapabilityCache.isTraceDisabled.mockResolvedValueOnce(true);
            const tracer = new Tracer('http://localhost:8545', {});
            const sendSpy = jest.spyOn(tracer.traceProvider, 'send');

            await tracer.process({ hash: '0x123' });

            expect(sendSpy).not.toHaveBeenCalled();
            expect(tracer.error).toEqual({
                message: 'RPC endpoint does not support debug_traceTransaction or is unreachable',
            });
        });

        it('Should short-circuit and not call the RPC when the host is cached as disabled (geth tracer)', async () => {
            rpcCapabilityCache.isTraceDisabled.mockResolvedValueOnce(true);
            const tracer = new Tracer('http://localhost:8545', {}, 'geth');
            const sendSpy = jest.spyOn(tracer.traceProvider, 'send');

            await tracer.process({ hash: '0x123' });

            expect(sendSpy).not.toHaveBeenCalled();
            expect(tracer.error).toEqual({
                message: 'RPC endpoint does not support debug_traceTransaction or is unreachable',
            });
        });

        it('Should mark the host unsupported when the RPC returns "Method not enabled"', async () => {
            const tracer = new Tracer('https://pre-rpc.bt.io/', {});
            const error = new Error('debug_traceTransaction is not enabled');
            jest.spyOn(tracer.traceProvider, 'send').mockRejectedValueOnce(error);

            await tracer.process({ hash: '0x123' });

            expect(rpcCapabilityCache.markTraceUnsupported).toHaveBeenCalledWith('https://pre-rpc.bt.io/');
        });

        it('Should mark the host unsupported when the inner error message says "does not exist"', async () => {
            const tracer = new Tracer('https://pre-rpc.bt.io/', {});
            const error = { error: { message: 'debug_traceTransaction does not exist' } };
            jest.spyOn(tracer.traceProvider, 'send').mockRejectedValueOnce(error);

            await tracer.process({ hash: '0x123' });

            expect(rpcCapabilityCache.markTraceUnsupported).toHaveBeenCalledWith('https://pre-rpc.bt.io/');
        });

        it('Should record a timeout against the host when withTimeout fires', async () => {
            const tracer = new Tracer('https://pre-rpc.bt.io/', {});
            const error = new Error('Timed out after 30000 ms.');
            jest.spyOn(tracer.traceProvider, 'send').mockRejectedValueOnce(error);

            await expect(tracer.process({ hash: '0x123' })).rejects.toBeDefined();

            expect(rpcCapabilityCache.recordTraceTimeout).toHaveBeenCalledWith('https://pre-rpc.bt.io/');
            expect(rpcCapabilityCache.markTraceUnsupported).not.toHaveBeenCalled();
        });

        it('Should record a successful trace so the timeout counter resets', async () => {
            const tracer = new Tracer('http://localhost:8545', {});

            await tracer.process({ hash: '0x123' });

            expect(rpcCapabilityCache.recordTraceSuccess).toHaveBeenCalledWith('http://localhost:8545');
        });

        it('Should swallow Substrate DispatchError (-32603) as a benign per-tx error and not throw (regression: gh#1298)', async () => {
            const tracer = new Tracer('http://localhost:8545', {});
            const error = { error: { code: -32603, message: 'DispatchError: Other("")' } };
            jest.spyOn(tracer.traceProvider, 'send').mockRejectedValueOnce(error);

            await tracer.process({ hash: '0x123' });

            expect(tracer.error).toEqual({
                code: 'Error code "-32603".',
                message: 'DispatchError: Other("")',
                error: error
            });
            expect(rpcCapabilityCache.markTraceUnsupported).not.toHaveBeenCalled();
            expect(rpcCapabilityCache.recordTraceSuccess).not.toHaveBeenCalled();
        });
    });
});

describe('ProviderConnector raw reads keep wei amounts exact', () => {
    // 2e18 + 1 wei: above 2^53 (~0.009 ETH), so a JS number cannot hold it
    const exactHex = '0x1bc16d674ec80001';
    const exactDecimal = '2000000000000000001';

    /**
     * Builds a connector whose providers answer every call with `result`.
     * @param {*} result - What eth_getBlockByNumber / eth_getTransactionReceipt return
     * @returns {ProviderConnector} Connector with stubbed providers
     */
    const connectorReturning = result => {
        const connector = new ProviderConnector('http://localhost:8545');
        connector.blockProvider = { send: jest.fn().mockResolvedValue(result) };
        connector.provider = { send: jest.fn().mockResolvedValue(result) };
        return connector;
    };

    it('Should keep the block base fee exact', async () => {
        const block = await connectorReturning({ number: '0x10', baseFeePerGas: exactHex, transactions: [] }).fetchRawBlockWithTransactions(16);

        expect(block).toMatchObject({ number: 16, baseFeePerGas: exactDecimal });
    });

    it('Should hand the block\'s transactions over untouched, so storage can read their wei amounts exactly', async () => {
        const tx = { hash: '0xabc', value: exactHex, gasPrice: exactHex };
        const block = await connectorReturning({ number: '0x10', transactions: [tx] }).fetchRawBlockWithTransactions(16);

        expect(block.transactions).toEqual([tx]);
    });

    it('Should keep a receipt\'s effective gas price exact and its gas used a number', async () => {
        const receipt = await connectorReturning({ effectiveGasPrice: exactHex, gasUsed: '0x5208', status: '0x1' }).fetchTransactionReceipt('0xabc');

        expect(receipt).toEqual({ effectiveGasPrice: exactDecimal, gasUsed: 21000, status: 1 });
    });

    it('Should keep a batch receipt\'s effective gas price exact', async () => {
        const connector = new ProviderConnector('http://localhost:8545');
        const originalFetch = global.fetch;
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => [{ id: 0, result: { effectiveGasPrice: exactHex, gasUsed: '0x5208' } }]
        });

        let receipts;
        try {
            receipts = await connector.fetchTransactionReceiptsBatch(['0xabc']);
        } finally {
            global.fetch = originalFetch;
        }

        expect(receipts).toEqual([{ effectiveGasPrice: exactDecimal, gasUsed: 21000 }]);
    });
});

describe('ProviderConnector rate limits', () => {
    const failingWith = error => {
        const connector = new ProviderConnector('http://localhost:8545');
        connector.blockProvider = { send: jest.fn().mockRejectedValue(error) };
        connector.provider = { send: jest.fn().mockRejectedValue(error) };
        return connector;
    };
    // How ethers reports a JSON-RPC error, and an HTTP 429 once its retries are spent
    const jsonLimit = Object.assign(new Error('processing response error'), { error: { code: -32029, message: 'rate limit reached' } });
    const http429 = Object.assign(new Error('failed response (code=SERVER_ERROR)'), { code: 'SERVER_ERROR' });

    it.each([['a JSON rate limit error', jsonLimit], ['an HTTP 429', http429]])(
        'Should report %s as rate limited for blocks and receipts, not drop it', async (_, error) => {
            await expect(failingWith(error).fetchRawBlockWithTransactions(1)).rejects.toThrow('Rate limited');
            await expect(failingWith(error).fetchTransactionReceipt('0xabc')).rejects.toThrow('Rate limited');
        });
});
