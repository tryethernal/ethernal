const mocks = vi.hoisted(() => ({
    provider: {},
    api: { syncBlock: vi.fn(), syncTransaction: vi.fn(), syncTrace: vi.fn() },
    parseCallTrace: vi.fn()
}));

vi.mock('ethers', () => ({
    ethers: {
        providers: {
            JsonRpcProvider: vi.fn().mockImplementation(function() { return mocks.provider; }),
            WebSocketProvider: vi.fn().mockImplementation(function() { return mocks.provider; })
        }
    }
}));
vi.mock('@/workers/api', () => ({ default: vi.fn().mockImplementation(function() { return mocks.api; }) }));
vi.mock('@/lib/callTrace', () => ({ parseCallTrace: mocks.parseCallTrace }));

describe('blockSyncer.worker', () => {
    let onMessage;
    let onBlock;

    const block = { number: 1, transactions: [{ hash: '0xaa' }, { hash: '0xbb' }] };

    /**
     * Starts the worker the way the app does and delivers one block.
     * @param {string|null} tracing - Workspace tracing value passed to the worker
     */
    const syncBlock = async tracing => {
        onMessage({ data: { rpcServer: 'http://localhost:8545', apiToken: 'token', workspace: 'anvil', tracing }});
        await onBlock(1);
    };

    beforeAll(async () => {
        const addEventListener = vi.spyOn(globalThis, 'addEventListener');
        await import('@/workers/blockSyncer.worker.js');
        onMessage = addEventListener.mock.calls.find(([name]) => name == 'message')[1];
    });

    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'log').mockImplementation(() => {});
        mocks.provider.on = vi.fn((name, handler) => { if (name == 'block') onBlock = handler; });
        mocks.provider.getBlockWithTransactions = vi.fn().mockResolvedValue(block);
        mocks.provider.getTransactionReceipt = vi.fn().mockResolvedValue({ status: 1 });
        mocks.provider.send = vi.fn().mockResolvedValue({ type: 'CALL' });
        mocks.api.syncBlock.mockResolvedValue();
        mocks.api.syncTransaction.mockResolvedValue();
        mocks.api.syncTrace.mockResolvedValue();
        mocks.parseCallTrace.mockResolvedValue([{ op: 'CALL' }]);
    });

    it.each(['hardhat', 'other'])('Should push the trace of each transaction when tracing is "%s"', async tracing => {
        await syncBlock(tracing);

        expect(mocks.provider.send).toHaveBeenCalledWith('debug_traceTransaction', ['0xaa', { tracer: 'callTracer' }]);
        expect(mocks.provider.send).toHaveBeenCalledWith('debug_traceTransaction', ['0xbb', { tracer: 'callTracer' }]);
        expect(mocks.api.syncTrace).toHaveBeenCalledWith('0xaa', [{ op: 'CALL' }]);
        expect(mocks.api.syncTrace).toHaveBeenCalledWith('0xbb', [{ op: 'CALL' }]);
    });

    it.each(['disabled', null, undefined])('Should not request any trace when tracing is %p', async tracing => {
        await syncBlock(tracing);

        expect(mocks.provider.send).not.toHaveBeenCalled();
        expect(mocks.api.syncTrace).not.toHaveBeenCalled();
        expect(mocks.api.syncTransaction).toHaveBeenCalledTimes(2);
    });

    it('Should still sync every transaction when the node rejects the trace call', async () => {
        mocks.provider.send = vi.fn().mockRejectedValue(new Error('the method debug_traceTransaction does not exist'));

        await syncBlock('hardhat');

        expect(mocks.api.syncTransaction).toHaveBeenCalledTimes(2);
        expect(mocks.provider.send).toHaveBeenCalledTimes(2);
        expect(mocks.api.syncTrace).not.toHaveBeenCalled();
    });
});
