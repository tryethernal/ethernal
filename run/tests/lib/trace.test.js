require('../mocks/models');
require('../mocks/lib/firebase');

const ethers = require('ethers');
const { parseTrace } = require('../../lib/trace');
const Trace = require('../fixtures/Trace.json');

afterEach(() => jest.clearAllMocks());

describe('parseTrace', () => {
    let from, provider;

    beforeEach(async () => {
        from = '0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f';
        provider = {
            getCode: () => {
                return new Promise((resolve) => resolve('0xabcd'));
            }
        };
    });

    it('Should return the processed trace', async () => {
        const result = await parseTrace(from, Trace, provider);
        expect(result).toMatchSnapshot();
    });

    describe('CALL value precision (structLogs)', () => {
        const target = '0x00000000000000000000000000000000000000a1';

        /**
         * Builds a one-CALL structLogs trace. The stack lists the CALL arguments last-pushed first,
         * so gas is the top (last) element, then address, value, argsOffset, argsSize, retOffset, retSize.
         * @param {string} valueWord - 32-byte hex word (no 0x) of the value argument
         * @returns {Object} structLogs trace
         */
        const traceWithValue = valueWord => ({
            structLogs: [{
                op: 'CALL',
                pc: 10,
                depth: 1,
                memory: [],
                stack: ['0', '0', '0', '0', valueWord, target.slice(2).padStart(64, '0'), 'ffff']
            }]
        });

        it('Should keep a value above 2^53 wei exact (1.5 ETH + 1 wei)', async () => {
            const result = await parseTrace('0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f', traceWithValue('14d1120d7b160001'.padStart(64, '0')), provider);

            expect(result).toHaveLength(1);
            expect(result[0].value).toBe('1500000000000000001');
        });

        it('Should keep a value with many significant digits exact', async () => {
            // 123456789012345678901234567890 wei
            const hex = ethers.BigNumber.from('123456789012345678901234567890').toHexString().slice(2).padStart(64, '0');
            const result = await parseTrace('0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f', traceWithValue(hex), provider);

            expect(result[0].value).toBe('123456789012345678901234567890');
        });

        it('Should record no value for a zero value', async () => {
            const result = await parseTrace('0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f', traceWithValue('0'.padStart(64, '0')), provider);

            expect(result[0].value).toBeUndefined();
        });
    });
});
