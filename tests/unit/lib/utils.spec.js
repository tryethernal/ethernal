import { sanitize, getProvider, processMethodCallParam, shortRpcUrl, BNtoSignificantDigits, estimateRowCount } from '@/lib/utils.js';
const Web3 = require('web3');
const ethers = require('ethers');
const BigNumber = ethers.BigNumber;

describe('BNtoSignificantDigits', () => {
    it('Should return null if null', () => {
        expect(BNtoSignificantDigits(null)).toEqual(null);
    });

    it('Should return formatted BN', () => {
        expect(BNtoSignificantDigits(BigNumber.from('1004000000000000000'))).toEqual(1.004);
    });
});

describe('shortRpcUrl', () => {
    it('Should return origin if valid', () => {
        expect(shortRpcUrl('https://explorer.protocol.com/key')).toEqual('https://explorer.protocol.com');
    });

    it('Should return rpc if not valid', () => {
        expect(shortRpcUrl('invalidurl')).toEqual('invalidurl');
    })
});

describe('sanitize', () => {
    it('Should clear null keys', () => {
        const obj = {
            a: 1,
            b: null,
        };
        expect(sanitize(obj)).toEqual({ a: 1 });
    });
});

describe('getProvider', () => {
    it('Should return a websocket provider when ws url', () => {
        const provider = getProvider('ws://localhost:8545');
        expect(provider instanceof Web3.providers.WebsocketProvider).toBe(true);
    });

    it('Should return a websocket provider when wss url', () => {
        const provider = getProvider('wss://localhost:8545');
        expect(provider instanceof Web3.providers.WebsocketProvider).toBe(true);
    });

    it('Should return a http provider when http url', () => {
        const provider = getProvider('http://localhost:8545');
        expect(provider instanceof Web3.providers.HttpProvider).toBe(true);
    });

    it('Should return a http provider when https url', () => {
        const provider = getProvider('https://localhost:8545');
        expect(provider instanceof Web3.providers.HttpProvider).toBe(true);
    });
});

describe('processMethodCallParam', () => {
    it('Should return a javascript array if input is array of addresses', () => {
        const result = processMethodCallParam('[0xeb4220df353ecf892314f341d36868924221dc6f,0x01c1def3b91672704716159c9041aeca392ddffb]', 'address[]');
        expect(Array.isArray(result)).toBe(true);
    });

    it('Should return a parsed array if input is array of json', () => {
        const result = processMethodCallParam('[{"targetURI": "blink:polygon:mumbai:0x60Ae865ee4C725cd04353b5AAb364553f56ceF82:0x8635-0x0b","tagStrings": ["#love","#hate"],"recordType":"bookmark","enrich":false } ]', 'tuple[]');
        expect(Array.isArray(result)).toBe(true);
        expect(typeof result[0]).toEqual('object');
    });

    it('Should return a javascript array if input is string and array type', () => {
        const result = processMethodCallParam('[1,2]', 'uint256[]');
        expect(Array.isArray(result)).toBe(true);
    });

    it('Should return the same input type is not known', () => {
        const result = processMethodCallParam('test', 'string');
        expect(result).toBe('test');
    })
});

describe('estimateRowCount', () => {
    it.each([
        ['is nothing for an empty first page', 1, 10, 0, 0],
        ['is the rows of a first page that is not full', 1, 10, 3, 3],
        ['allows a next page after a full one', 1, 10, 10, 11],
        ['counts the earlier pages', 3, 10, 3, 23],
        ['allows a next page after a later full one', 3, 25, 25, 76],
        ['keeps the earlier pages on an empty page past the end', 3, 10, 0, 20]
    ])('%s', (_, page, itemsPerPage, rows, count) => {
        expect(estimateRowCount(page, itemsPerPage, rows)).toEqual(count);
    });
});
