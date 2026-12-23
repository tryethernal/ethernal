/**
 * @fileoverview Image, link and color values built from chain and token metadata.
 */
import { toImageUrl, toLinkUrl, toHexColor } from '@/lib/safeMedia';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const decodeSvg = url => decodeURIComponent(url.replace('data:image/svg+xml;charset=utf-8,', ''));

describe('toImageUrl', () => {
    it('Should keep http(s) and data:image addresses', () => {
        expect(toImageUrl('https://example.com/a.png')).toEqual('https://example.com/a.png');
        expect(toImageUrl('http://image')).toEqual('http://image');
        expect(toImageUrl(PNG)).toEqual(PNG);
        expect(toImageUrl('data:image/svg+xml;base64,PHN2Zy8+')).toEqual('data:image/svg+xml;base64,PHN2Zy8+');
    });

    it('Should turn ipfs addresses into gateway addresses', () => {
        expect(toImageUrl('ipfs://Qm123/1.png')).toEqual('https://ipfs.io/ipfs/Qm123/1.png');
        expect(toImageUrl('ipfs://Qm123', 'https://gateway.pinata.cloud/ipfs/')).toEqual('https://gateway.pinata.cloud/ipfs/Qm123');
    });

    it('Should turn svg markup into a data address with a namespace', () => {
        const url = toImageUrl('<svg viewBox="0 0 2 2"><rect width="2" height="2"/></svg>');

        expect(url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
        expect(decodeSvg(url)).toContain('xmlns="http://www.w3.org/2000/svg"');
        expect(decodeSvg(url)).toContain('viewBox="0 0 2 2"');
    });

    it('Should not repeat the namespace of svg markup that has one', () => {
        const url = toImageUrl(`<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#a"/></svg>`);
        const svg = decodeSvg(url);

        expect(svg.match(/ xmlns="/g)).toHaveLength(1);
        expect(svg.match(/ xmlns:xlink="/g)).toHaveLength(1);
        expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror')).toBeNull();
    });

    it('Should not fail on an unpaired surrogate in svg markup', () => {
        expect(toImageUrl('<svg><text>\ud800</text></svg>')).toContain('data:image/svg+xml');
    });

    const parses = url => new DOMParser().parseFromString(decodeSvg(url), 'image/svg+xml').getElementsByTagName('parsererror').length === 0;

    it('Should keep svg markup with a double dash in a comment displayable', () => {
        const url = toImageUrl('<svg viewBox="0 0 2 2"><!-- a -- b --><g><!-- c -- --><rect width="2" height="2"/></g></svg>');

        expect(parses(url)).toBe(true);
        expect(decodeSvg(url)).not.toContain('<!--');
        expect(decodeSvg(url)).toContain('<rect width="2" height="2"');
    });

    it('Should drop attributes and elements with an undeclared prefix', () => {
        const url = toImageUrl('<svg viewBox="0 0 2 2" inkscape:version="1"><sodipodi:namedview/><rect sodipodi:role="line" width="2" height="2"/></svg>');

        expect(parses(url)).toBe(true);
        expect(decodeSvg(url)).not.toMatch(/inkscape|sodipodi/);
        expect(decodeSvg(url)).toContain('<rect width="2" height="2"');
    });

    it('Should keep attributes and elements with a declared prefix', () => {
        const url = toImageUrl('<svg xmlns:a="urn:a" a:x="1" xml:space="preserve"><g xmlns:b="urn:b"><b:note a:y="2"/></g></svg>');

        expect(parses(url)).toBe(true);
        for (const kept of ['a:x="1"', 'xml:space="preserve"', 'b:note', 'a:y="2"'])
            expect(decodeSvg(url)).toContain(kept);
    });

    it('Should return null for svg markup that cannot be parsed', () => {
        expect(toImageUrl('<svg><rect a"b="1"/></svg>')).toBeNull();
    });

    it('Should resolve an address without a protocol as https', () => {
        expect(toImageUrl('//example.com/a.png')).toEqual('https://example.com/a.png');
        expect(toImageUrl('<img src="//example.com/a.png">')).toEqual('https://example.com/a.png');
        expect(toImageUrl('//')).toBeNull();
    });

    it('Should only keep the source of img markup', () => {
        expect(toImageUrl('<img style="height: 100%" src="https://example.com/a.png" />')).toEqual('https://example.com/a.png');
        expect(toImageUrl('<img src="ipfs://Qm123">')).toEqual('https://ipfs.io/ipfs/Qm123');
        expect(toImageUrl('<img src="javascript:void(0)">')).toBeNull();
        expect(toImageUrl('<img src="<svg></svg>">')).toBeNull();
        expect(toImageUrl('<img>')).toBeNull();
    });

    it('Should return null for anything else', () => {
        for (const value of [null, undefined, 42, {}, '', 'picture.png', 'javascript:void(0)', 'data:text/html,a', '<div><img src="http://a"></div>', '<iframe src="http://a"></iframe>'])
            expect(toImageUrl(value)).toBeNull();
    });
});

describe('toLinkUrl', () => {
    it('Should keep http, https and ipfs addresses', () => {
        for (const value of ['https://www.tryethernal.com', 'http://a.b/c?d=1', 'ipfs://Qm123'])
            expect(toLinkUrl(value)).toEqual(value);
    });

    it('Should return null for text that is not such an address', () => {
        for (const value of [null, 12, 'hello', 'httpfoo', 'see ipfs://Qm123', 'javascript:void("ipfs://")', 'data:text/html,a'])
            expect(toLinkUrl(value)).toBeNull();
    });
});

describe('toHexColor', () => {
    it('Should keep 3 to 8 hex digits', () => {
        expect(toHexColor('fff')).toEqual('fff');
        expect(toHexColor('A1b2C3d4')).toEqual('A1b2C3d4');
    });

    it('Should accept hex digits sent as a number', () => {
        expect(toHexColor(112233)).toEqual('112233');
    });

    it('Should return null for anything else', () => {
        for (const value of [null, 12, {}, ['fff'], 'ff', 'fffffffff', '#fff', 'red', 'fff; width: 100%'])
            expect(toHexColor(value)).toBeNull();
    });
});
