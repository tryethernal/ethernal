/**
 * @fileoverview Tests for the resolution of redirect targets taken from the address.
 */
import { sameOriginUrl } from '@/lib/sameOriginUrl';

const ORIGIN = 'https://app.ethernal.test';

beforeEach(() => vi.stubGlobal('location', { origin: ORIGIN }));
afterAll(() => vi.unstubAllGlobals());

describe('sameOriginUrl', () => {
    it.each([
        ['/explorers/5', `${ORIGIN}/explorers/5`],
        ['/transactions', `${ORIGIN}/transactions`],
        ['/transactions?page=2', `${ORIGIN}/transactions?page=2`]
    ])('Should go to %s', (path, expected) => {
        expect(sameOriginUrl(path)).toBe(expected);
    });

    it.each([
        ['/transactions', `${ORIGIN}/transactions?explorerToken=abc.def`],
        ['/transactions?page=2', `${ORIGIN}/transactions?page=2&explorerToken=abc.def`]
    ])('Should add explorerToken to %s', (path, expected) => {
        expect(sameOriginUrl(path, 'abc.def')).toBe(expected);
    });

    it.each([
        '//example.com',
        '\\\\example.com',
        '/\\example.com',
        'https://example.com',
        'javascript:alert(1)',
        `blob:${ORIGIN}/some-id`,
        'http://['
    ])('Should go to the overview for %s', (path) => {
        expect(sameOriginUrl(path)).toBe(`${ORIGIN}/overview`);
    });

    it('Should keep explorerToken when going to the overview instead', () => {
        expect(sameOriginUrl('//example.com', 'abc.def')).toBe(`${ORIGIN}/overview?explorerToken=abc.def`);
    });

    it.each([
        ['.example.com', `${ORIGIN}/.example.com`],
        ['@example.com', `${ORIGIN}/@example.com`],
        [':1@example.com', `${ORIGIN}/:1@example.com`],
        ['/.//example.com', `${ORIGIN}//example.com`]
    ])('Should stay on the current origin for %s', (path, expected) => {
        expect(sameOriginUrl(path)).toBe(expected);
    });
});
