/**
 * @fileoverview Tests of the chain list check: which installs apply it, and which chains it refuses.
 */
const axios = require('axios');
const { isChainAllowed } = require('../../lib/chains');

const LIST = 'export default {\n  "1101": "Polygon zkEVM",\n};\n';
const originalSelfHosted = process.env.SELF_HOSTED;
let get;

beforeEach(() => {
    delete process.env.SELF_HOSTED;
    get = jest.spyOn(axios, 'get').mockResolvedValue({ data: LIST });
});

afterEach(() => get.mockRestore());

afterAll(() => {
    if (originalSelfHosted === undefined) delete process.env.SELF_HOSTED; else process.env.SELF_HOSTED = originalSelfHosted;
});

describe('isChainAllowed', () => {
    it('Self-hosted: allows a listed chain without downloading the list', async () => {
        process.env.SELF_HOSTED = 'true';

        expect(await isChainAllowed(1101)).toBe(true);
        expect(get).not.toHaveBeenCalled();
    });

    it('Hosted: refuses a listed chain and allows the others', async () => {
        expect(await isChainAllowed(1101)).toBe(false);
        expect(await isChainAllowed(31337)).toBe(true);
        expect(get).toHaveBeenCalled();
    });
});
