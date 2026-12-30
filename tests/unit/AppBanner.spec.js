/**
 * @fileoverview The banner of a public explorer is cleaned before it is displayed.
 */
import App from '@/App.vue';
import cases from '../../run/tests/fixtures/bannerCases.json';

vi.mock('vue-router', () => ({ useRoute: () => ({ path: '/', query: {} }) }));
vi.mock('@metamask/detect-provider', () => ({ default: vi.fn().mockResolvedValue(null) }));

/**
 * Loads the app on a public explorer.
 * @param {*} banner - Stored banner
 * @param {boolean} [isDemo=false] - Whether the explorer is a demo
 * @returns {Promise<Object>} Mounted app
 */
const openExplorer = async (banner, isDemo = false) => {
    server.searchExplorer.mockResolvedValue({
        data: { explorer: { id: 1, isDemo, mainDomain: 'ethernal.test', name: 'Chain', themes: { banner }, workspace: {} } }
    });
    const wrapper = mount(App, {
        shallow: true,
        global: {
            plugins: [createTestingPinia()],
            provide: { $pusher: { init: vi.fn() } },
            stubs: {
                VApp: { template: '<div><slot /></div>' },
                VSystemBar: { template: '<div class="banner"><slot /></div>' }
            }
        }
    });
    await flushPromises();
    return wrapper;
};

const shownBanner = async (banner, isDemo) => {
    const wrapper = await openExplorer(banner, isDemo);
    const bar = wrapper.find('.banner');
    const html = bar.exists() ? bar.element.innerHTML : null;
    wrapper.unmount();
    return html;
};

describe('App.vue explorer banner', () => {
    // The page serialises a bare "&" as an entity, whatever was assigned to it
    const onPage = (html) => {
        const element = document.createElement('div');
        element.innerHTML = html;
        return element.innerHTML;
    };

    it.each(cases.kept)('Should show %s', async (name, input, expected) => {
        expect(await shownBanner(input)).toEqual(onPage(expected));
    });

    it.each(cases.cleaned)('Should clean %s', async (name, input, expected) => {
        expect(await shownBanner(input)).toEqual(onPage(expected));
    });

    it.each(cases.demo)('Should handle the %s on a demo explorer', async (name, input, expected) => {
        const publicBanner = name === 'demo banner' ?
            'This is a demo explorer and is limited to 5,000 txs.&nbsp;<a href="#">click here</a>.' : expected;
        expect(await shownBanner(input, true)).toEqual(onPage(publicBanner));
    });

    it.each([...cases.nonStrings, ''])('Should show no banner for %p', async (value) => {
        expect(await shownBanner(value)).toBeNull();
    });

    it('keeps the previous demo notice without a claim action', async () => {
        const wrapper = await openExplorer(cases.demo[0][1], true);
        expect(wrapper.find('.banner').html()).not.toContain('data-jwt');
        document.body.appendChild(wrapper.element);
        const open = vi.fn();
        wrapper.findComponent({ ref: 'demoExplorerMigrationModal' }).vm.open = open;

        wrapper.element.querySelector('.banner a').click();

        expect(open).not.toHaveBeenCalled();
        wrapper.unmount();
    });
});
