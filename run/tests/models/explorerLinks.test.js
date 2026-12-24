/**
 * @fileoverview Custom link addresses are limited to web and email addresses whenever the explorer is saved.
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
const cases = require('../fixtures/linkUrlCases.json');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Explorer = require('../../models/explorer')(sequelize, DataTypes);

const written = [];
const queryInterface = sequelize.getQueryInterface();
// Both stubs record the written values
queryInterface.insert = jest.fn(async (instance, table, values) => {
    written.push(values);
    return [instance, 1];
});
queryInterface.update = jest.fn(async (instance, table, values) => {
    written.push(values);
    return [instance, 1];
});

/**
 * Builds an explorer as if it had been read from the database.
 * @param {Object} [attributes] - Attributes overriding the defaults
 * @returns {Object} Explorer instance
 */
const storedExplorer = (attributes = {}) => Explorer.build(
    { id: 3, slug: 'my-chain', isDemo: false, themes: {}, ...attributes },
    { isNewRecord: false, raw: true }
);

/**
 * Reads the themes of the last write query.
 * @returns {Object} Themes as written
 */
const lastWrittenThemes = () => {
    const { themes } = written[written.length - 1];
    return typeof themes === 'string' ? JSON.parse(themes) : themes;
};

/**
 * Builds a custom link.
 * @param {*} url - Address of the link
 * @returns {Object} Link
 */
const link = (url) => ({ name: 'Custom', url, icon: 'mdi-test', uid: 7 });

/**
 * Saves one custom link through the branding settings.
 * @param {*} url - Submitted address
 * @returns {Promise<Array>} Links as written
 */
const save = async (url) => {
    await storedExplorer().safeUpdateBranding({ links: [link(url)] });
    return lastWrittenThemes().links;
};

beforeEach(() => written.length = 0);

describe('Explorer custom links on save', () => {
    it.each(cases.kept)('Should keep %s', async (name, url) => {
        expect(await save(url)).toEqual([link(url)]);
    });

    it.each([null, ''])('Should keep the address %p of a new link', async (url) => {
        expect(await save(url)).toEqual([link(url)]);
    });

    it.each(cases.refused)('Should empty %s', async (name, url) => {
        expect(await save(url)).toEqual([link('')]);
    });

    it.each(cases.nonStrings)('Should empty the address %j', async (url) => {
        expect(await save(url)).toEqual([link('')]);
    });

    it.each([null, 'https://example.com', { url: 'javascript:alert(1)' }, 5])('Should save links that are %j as is', async (links) => {
        await storedExplorer().update({ themes: { links } });

        expect(lastWrittenThemes()).toEqual({ links });
    });

    it('Should leave entries that are not links as is', async () => {
        const links = [null, 'text', 5, { name: 'No address' }];

        await storedExplorer().update({ themes: { links } });

        expect(lastWrittenThemes().links).toEqual(links);
    });

    it('Should clean both the banner and the links', async () => {
        await storedExplorer().update({ themes: { banner: '<script>x</script>Hi', links: [link('javascript:alert(1)')] } });

        expect(lastWrittenThemes()).toEqual({ banner: 'Hi', links: [link('')] });
    });

    it('Should clean the links of a new explorer', async () => {
        await Explorer.safeCreateExplorer({ slug: 'new', themes: { links: [link('javascript:alert(1)')] } });

        expect(lastWrittenThemes().links).toEqual([link('')]);
    });

    it('Should clean stored links when another setting is saved', async () => {
        await storedExplorer({ themes: { links: [link('javascript:alert(1)')] } }).safeUpdateBranding({ logo: 'https://example.com/logo.png' });

        expect(lastWrittenThemes().links).toEqual([link('')]);
    });
});
