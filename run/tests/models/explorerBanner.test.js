/**
 * @fileoverview The explorer banner is cleaned whenever it is saved, whichever model method writes it.
 *
 * The model is built against an unconnected Sequelize instance: only the two write queries are
 * stubbed, so validation, hooks and change detection run as they do in production.
 */

jest.mock('../../lib/logger');
jest.mock('../../lib/analytics');
jest.mock('../../lib/queue', () => ({
    enqueue: jest.fn().mockResolvedValue(),
    bulkEnqueue: jest.fn().mockResolvedValue()
}));

const { Sequelize, DataTypes } = require('sequelize');
const cases = require('../fixtures/bannerCases.json');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Explorer = require('../../models/explorer')(sequelize, DataTypes);

const written = [];
const queryInterface = sequelize.getQueryInterface();
queryInterface.insert = jest.fn(async (instance, table, values) => {
    written.push(values);
    return [instance, 1];
});
queryInterface.update = jest.fn(async (instance, table, values) => {
    written.push(values);
    return [instance, 1];
});

const storedExplorer = (attributes = {}) => Explorer.build(
    { id: 3, slug: 'my-chain', isDemo: false, themes: {}, ...attributes },
    { isNewRecord: false, raw: true }
);

const lastWrittenThemes = () => {
    const { themes } = written[written.length - 1];
    return typeof themes === 'string' ? JSON.parse(themes) : themes;
};

const save = async (banner, attributes) => {
    const explorer = storedExplorer(attributes);
    await explorer.safeUpdateBranding({ banner });
    return lastWrittenThemes().banner;
};

beforeEach(() => written.length = 0);

describe('Explorer banner on save', () => {
    it.each(cases.kept)('Should keep %s', async (name, input, expected) => {
        expect(await save(input)).toEqual(expected);
    });

    it.each(cases.cleaned)('Should clean %s', async (name, input, expected) => {
        expect(await save(input)).toEqual(expected);
    });

    it.each(cases.demo)('Should handle the %s on a demo explorer', async (name, input, expected) => {
        expect(await save(input, { isDemo: true })).toEqual(expected);
    });

    it.each(cases.nonStrings.filter(value => value !== null))('Should store an empty banner instead of %p', async (value) => {
        expect(await save(value)).toEqual('');
    });

    it.each(['', null])('Should save the banner %p as is', async (value) => {
        const explorer = storedExplorer({ themes: { banner: 'old' } });

        await explorer.safeUpdateBranding({ banner: value });

        expect(lastWrittenThemes().banner).toEqual(value);
    });

    it('Should save a banner of 2,000 characters', async () => {
        expect(await save('a'.repeat(2000))).toHaveLength(2000);
    });

    it.each([
        ['one character too long', 'a'.repeat(2001)],
        ['very long with nested tags', '<b>'.repeat(33000)]
    ])('Should refuse a banner %s without parsing or storing it', async (name, banner) => {
        jest.isolateModules(() => {
            const createPurifier = jest.fn();
            jest.doMock('dompurify', () => createPurifier);
            const { sanitizeBanner } = require('../../lib/sanitizeBanner');

            expect(() => sanitizeBanner(banner)).toThrow(`The banner can't be longer than 2,000 characters.`);
            expect(createPurifier).not.toHaveBeenCalled();
            jest.dontMock('dompurify');
        });

        await expect(save(banner)).rejects.toThrow(`The banner can't be longer than 2,000 characters.`);
        expect(written).toHaveLength(0);
    });

    it('Should refuse a banner that cleaning makes too long', async () => {
        await expect(save(`<b>${'& '.repeat(400)}</b>`)).rejects.toThrow(`The banner can't be longer than 2,000 characters.`);
        expect(written).toHaveLength(0);
    });

    it('Should let other settings change once the longest banner is saved', async () => {
        const banner = await save(`<b>abc${'&'.repeat(398)}</b>`);
        expect(banner).toHaveLength(2000);

        await storedExplorer({ themes: { banner } }).safeUpdateBranding({ logo: 'https://example.com/logo.png' });

        expect(lastWrittenThemes()).toEqual({ banner, logo: 'https://example.com/logo.png' });
    });

    it('Should not change a cleaned banner when it is saved again', async () => {
        const once = await save('Fish & chips < 5');
        const twice = await save(once, { themes: { banner: 'old' } });

        expect(twice).toEqual('Fish &amp; chips &lt; 5');
    });

    it.each([
        ['<b>a\udc00\udc00</b>', '<b>a\ufffd\ufffd</b>'],
        ['<b>a&#xDC00;&#xDC00;</b>', '<b>a\ufffd\ufffd</b>'],
        ['<b>\ud83d\ude00</b>', '<b>\ud83d\ude00</b>']
    ])('Should save a banner holding the characters %j', async (input, expected) => {
        expect(await save(input)).toEqual(expected);
    });

    it('Should keep the other branding settings', async () => {
        const explorer = storedExplorer({ themes: { logo: 'https://example.com/logo.png' } });

        await explorer.safeUpdateBranding({ banner: '<script>x</script>Hi' });

        expect(lastWrittenThemes()).toEqual({ logo: 'https://example.com/logo.png', banner: 'Hi' });
    });

    it('Should clean the banner when themes are updated directly', async () => {
        await storedExplorer().update({ themes: { banner: '<script>x</script>Hi' } });

        expect(lastWrittenThemes().banner).toEqual('Hi');
    });

    it('Should keep the demo banner set right after a demo explorer is created', async () => {
        const [, banner] = cases.demo[0];
        const explorer = await Explorer.create({ slug: 'demo', isDemo: true, themes: { default: {} } });

        await explorer.safeUpdateBranding({ banner });

        expect(lastWrittenThemes().banner).toEqual(banner);
    });

    it('Should clean the banner of a new explorer', async () => {
        await Explorer.safeCreateExplorer({ slug: 'new', themes: { banner: '<script>x</script>Hi' } });

        expect(lastWrittenThemes().banner).toEqual('Hi');
    });
});
