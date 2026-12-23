/**
 * @fileoverview Token media, decoded values and messages coming from a chain are rendered as
 * images, links or text, never as markup.
 */
import flushPromises from 'flush-promises';

import ERC721Token from '@/components/ERC721Token.vue';
import ERC721TokenCard from '@/components/ERC721TokenCard.vue';
import ERC721TokenTransferModal from '@/components/ERC721TokenTransferModal.vue';
import ExplorerDex from '@/components/ExplorerDex.vue';
import FormattedSolVar from '@/components/FormattedSolVar.vue';
import TokenTransfers from '@/components/TokenTransfers.vue';
import { useExplorerStore } from '@/stores/explorer';

vi.mock('vue-router', () => ({ useRouter: vi.fn(() => ({ push: vi.fn() })) }));
vi.mock('@web3-onboard/wagmi', () => ({ writeContract: vi.fn(() => Promise.resolve('0xfeed')) }));

const MARKUP = '<img src=x onerror="mark()">';
const QUOTED = 'https://example.com/a" data-added="1';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const SVG = '<svg viewBox="0 0 2 2"><rect width="2" height="2"/></svg>';

const token = metadata => ({
    tokenId: '1',
    owner: '0x123',
    metadata,
    // What the API builds from the metadata
    attributes: {
        name: 'Token #1',
        image_data: metadata.image_data || `<img src="${metadata.image}" />`,
        properties: [], levels: [], boosts: [], stats: [], dates: []
    }
});

const views = {
    'token page': async metadata => {
        vi.spyOn(server, 'getErc721TokenById').mockResolvedValueOnce({ data: token(metadata) });
        const wrapper = mount(ERC721Token, {
            props: { hash: '0x123', tokenId: '1' },
            global: { stubs: ['ERC721-Token-Transfer-Modal', 'Hash-Link', 'ERC721-Token-Transfers'] }
        });
        await flushPromises();
        // The raw metadata panel is not part of this check
        return wrapper.find('.v-col-md-5');
    },
    'token card': async metadata => {
        vi.spyOn(server, 'getErc721TokenByIndex').mockResolvedValueOnce({ data: token(metadata) });
        const wrapper = mount(ERC721TokenCard, {
            props: { contractAddress: '0xabc', contract: {}, tokenIndex: 0 },
            global: { stubs: ['Hash-Link'] }
        });
        await flushPromises();
        return wrapper;
    },
    'transfer list': async metadata => {
        vi.spyOn(server, 'getErc721TokenById').mockResolvedValue({ data: token(metadata) });
        const wrapper = mount(TokenTransfers, {
            props: { headers: [{ title: 'Token', key: 'token' }], transfers: [], count: 1 },
            global: { stubs: ['Hash-Link'] }
        });
        await wrapper.setProps({ transfers: [{ token: '0xabc', tokenId: '1', amount: 1, contract: { patterns: ['erc721'] } }] });
        await flushPromises();
        return wrapper;
    }
};

// Vuetify's image component only creates its <img> once visible, so read its source prop
const sources = wrapper => [...new Set([
    ...wrapper.findAll('img').map(image => image.attributes('src')),
    ...wrapper.findAllComponents({ name: 'VImg' }).map(image => image.props('src'))
].filter(Boolean))];

describe.each(Object.keys(views))('Token image in the %s', view => {
    it.each(['image_data', 'image'])('Should ignore markup in %s that is not an image address', async field => {
        const wrapper = await views[view]({ [field]: MARKUP });

        expect(wrapper.html()).not.toContain('onerror');
        expect(sources(wrapper)).toEqual([]);
    });

    it('Should not let a quoted address add an attribute', async () => {
        const wrapper = await views[view]({ image: QUOTED });

        expect(wrapper.find('[data-added]').exists()).toBe(false);
        expect(sources(wrapper)).toEqual([QUOTED]);
    });

    it.each([
        ['https', 'https://example.com/a.png', /^https:\/\/example\.com\/a\.png$/],
        ['ipfs', 'ipfs://Qm123', /^https:\/\/(ipfs\.io|gateway\.pinata\.cloud)\/ipfs\/Qm123$/],
        ['base64 png', PNG, /^data:image\/png;base64,/],
        ['base64 svg', 'data:image/svg+xml;base64,PHN2Zy8+', /^data:image\/svg\+xml;base64,/],
        ['img markup', '<img src="https://example.com/b.png">', /^https:\/\/example\.com\/b\.png$/],
        ['protocol-relative', '//example.com/c.png', /^https:\/\/example\.com\/c\.png$/]
    ])('Should display a %s image', async (_, image, expected) => {
        const wrapper = await views[view]({ image });

        expect(sources(wrapper)).toHaveLength(1);
        expect(sources(wrapper)[0]).toMatch(expected);
    });
});

describe.each(['token page', 'token card'])('SVG token image data in the %s', view => {
    it.each([
        ['without', SVG],
        ['with', SVG.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')]
    ])('Should display svg %s a namespace as an image', async (_, image_data) => {
        const wrapper = await views[view]({ image_data });

        expect(wrapper.find('svg[viewBox="0 0 2 2"]').exists()).toBe(false);
        expect(sources(wrapper)[0]).toMatch(/^data:image\/svg\+xml;charset=utf-8,.*xmlns/);
    });
});

describe('Token background color', () => {
    it('Should ignore a value that is not a hex color', async () => {
        const data = token({ image: 'https://example.com/a.png' });
        data.attributes.image_data = 'https://example.com/a.png';
        data.attributes.background_color = 'fff; width: 1px';
        vi.spyOn(server, 'getErc721TokenByIndex').mockResolvedValueOnce({ data });

        const wrapper = mount(ERC721TokenCard, {
            props: { contractAddress: '0xabc', contract: {}, tokenIndex: 0 },
            global: { stubs: ['Hash-Link'] }
        });
        await flushPromises();

        expect(wrapper.html()).not.toContain('width: 1px');
    });
});

describe('Token page background color', () => {
    const cardColor = async background_color => {
        const data = token({ image: 'https://example.com/a.png' });
        data.attributes.background_color = background_color;
        vi.spyOn(server, 'getErc721TokenById').mockResolvedValueOnce({ data });

        const wrapper = mount(ERC721Token, {
            props: { hash: '0x123', tokenId: '1' },
            global: { stubs: ['ERC721-Token-Transfer-Modal', 'Hash-Link', 'ERC721-Token-Transfers'] }
        });
        await flushPromises();

        return wrapper.find('.v-col-md-5').findComponent({ name: 'VCard' }).props('color');
    };

    it('Should ignore a value that is not a hex color', async () => {
        expect(await cardColor('fff; width: 1px')).toEqual('');
    });

    it('Should apply a color sent as a number', async () => {
        expect(await cardColor(112233)).toEqual('#112233');
    });
});

describe('Decoded string value', () => {
    const decoded = value => mount(FormattedSolVar, { props: { input: { type: 'string' }, value } });

    it('Should show markup as text', () => {
        const wrapper = decoded(MARKUP);

        expect(wrapper.text()).toContain(MARKUP);
        expect(wrapper.find('img').exists()).toBe(false);
    });

    it('Should show markup found inside JSON as text', async () => {
        const wrapper = decoded(JSON.stringify({ [MARKUP]: MARKUP }));
        await flushPromises();

        expect(wrapper.text()).toContain('<img src=x');
        expect(wrapper.find('img').exists()).toBe(false);
    });

    it('Should show text that only mentions an address as text', () => {
        const wrapper = decoded('see ipfs://Qm123');

        expect(wrapper.find('a[href]').exists()).toBe(false);
        expect(wrapper.text()).toContain('see ipfs://Qm123');
    });

    it('Should display svg that opens with an XML declaration as an image', () => {
        const wrapper = decoded(`<?xml version="1.0"?>\n<!-- c -->\n${SVG}`);

        expect(wrapper.find('img').attributes('src')).toMatch(/^data:image\/svg\+xml/);
    });

    it('Should not let a quoted address add an attribute', () => {
        const wrapper = decoded(QUOTED);

        expect(wrapper.find('[data-added]').exists()).toBe(false);
        expect(wrapper.find('a[href]').attributes('rel')).toEqual('noopener noreferrer');
    });
});

describe('Messages', () => {
    it('Should show a revert reason as text in the DEX', async () => {
        const pinia = createTestingPinia();
        const wrapper = mount(ExplorerDex, {
            global: {
                plugins: [pinia],
                stubs: ['Create-Explorer-Dex-Modal', 'ExplorerDexTokenSelectionModal', 'ExplorerDexParametersModal', 'WalletConnectorMirror', 'Hash-Link']
            }
        });
        // Set after mount, so that no wallet provider is needed
        useExplorerStore(pinia).v2Dex = { routerAddress: '0x123' };
        await wrapper.setData({ errorMessage: `Error: ${MARKUP}` });
        await flushPromises();

        expect(wrapper.findComponent({ name: 'VAlert' }).text()).toEqual(`Error: ${MARKUP}`);
        expect(wrapper.find('img').exists()).toBe(false);
    });

    const openModal = async () => {
        const wrapper = mount(ERC721TokenTransferModal, { global: { stubs: ['Hash-Link', 'WalletConnectorMirror'] } });
        wrapper.vm.open({ address: '0xabc', token: { tokenId: '1', owner: '0x123', attributes: {} } });
        await flushPromises();
        return wrapper;
    };

    it('Should show a revert reason as text in the transfer modal', async () => {
        vi.spyOn(server, 'impersonateAccount').mockRejectedValueOnce({ message: MARKUP });
        const wrapper = await openModal();
        wrapper.vm.$.setupState.transferToken();
        await flushPromises();

        expect(wrapper.text()).toContain(MARKUP);
        expect(wrapper.find('img').exists()).toBe(false);
    });

    it('Should link to the sent transaction in the transfer modal', async () => {
        const wrapper = await openModal();
        wrapper.vm.$.setupState.transferWithInjectedWallet();
        await flushPromises();

        const link = wrapper.find('a[href="/transaction/0xfeed"]');
        expect(link.text()).toEqual('0xfeed');
        expect(wrapper.find('.v-alert').text()).toEqual('Transfer transaction sent: 0xfeed');
    });
});
