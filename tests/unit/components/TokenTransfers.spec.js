import flushPromises from 'flush-promises';

import TokenTransfers from '@/components/TokenTransfers.vue';

describe('TokenTransfers.vue', () => {
    it('Should display erc721 token transfers', async () => {
        const wrapper = mount(TokenTransfers, {
            props: {
                headers: [
                    { title: 'Type', key: 'type' },
                    { title: 'From', key: 'src' },
                    { title: 'To', key: 'dst' },
                    { title: 'Token', key: 'token' },
                    { title: 'Amount', key: 'amount' }
                ],
                transfers: [
                    {
                        token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
                        src: '0xC056255e6B1E6001852f9f20587A964cb89418e7',
                        dst: '0x4f6742bADB049791CD9A37ea913f2BAC38d01279',
                        tokenId: "1",
                        amount: 1

                    },
                    {
                        token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
                        src: '0xC056255e6B1E6001852f9f20587A964cb89418e7',
                        dst: '0x4f6742bADB049791CD9A37ea913f2BAC38d01279',
                        tokenId: "2",
                        amount: 1
                    }
                ],
                count: 2
            },
            global: {
                stubs: ['Hash-Link']
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display fomatted amounts if info is present on token contract', async () => {
        const wrapper = mount(TokenTransfers, {
            props: {
                headers: [
                    { title: 'From', key: 'src' },
                    { title: 'To', key: 'dst' },
                    { title: 'Amount', key: 'amount' }
                ],
                transfers: [
                    {
                        token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
                        src: '0xC056255e6B1E6001852f9f20587A964cb89418e7',
                        dst: '0x4f6742bADB049791CD9A37ea913f2BAC38d01279',
                        amount: '100000000000000000',
                        contract: { tokenDecimals: 18, tokenSymbol: 'ETL', tokenName: 'Ethernal', patterns: ['erc20'] }
                    },
                    {
                        token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
                        src: '0xC056255e6B1E6001852f9f20587A964cb89418e7',
                        dst: '0x4f6742bADB049791CD9A37ea913f2BAC38d01279',
                        amount: '100000000000000000',
                        contract: { tokenDecimals: 18, tokenSymbol: 'ETL', tokenName: 'Ethernal', patterns: ['erc20'] }
                    }
                ],
                count: 2
            },
            global: {
                stubs: ['Hash-Link']
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });
});

describe('TokenTransfers.vue NFT thumbnail', () => {
    const nft = tokenId => ({ token: '0xabc', tokenId, amount: 1, contract: { patterns: ['erc721'] } });

    // images: metadata image value by token id
    const mountTransfers = async images => {
        vi.spyOn(server, 'getErc721TokenById').mockImplementation((_, tokenId) => Promise.resolve({ data: { metadata: { image: images[tokenId] } } }));
        const wrapper = mount(TokenTransfers, {
            props: { headers: [{ title: 'Token', key: 'token' }], transfers: [], count: 1 },
            global: { stubs: ['Hash-Link'] }
        });
        await wrapper.setProps({ transfers: Object.keys(images).map(nft) });
        await flushPromises();
        return wrapper;
    };

    it.each([
        ['https', 'https://example.com/a.png'],
        ['ipfs', 'ipfs://Qm123'],
        ['svg', 'https://example.com/a.svg'],
        ['missing', null]
    ])('Should give a %s image thumbnail a 50px square', async (_, image) => {
        const wrapper = await mountTransfers({ 1: image });

        const thumbnail = wrapper.find('.token-cell .v-img');
        if (image) {
            expect(thumbnail.element.style.width).toEqual('50px');
            expect(thumbnail.element.style.height).toEqual('50px');
        }
        else {
            // Rows without an image keep their placeholder as it was
            expect(thumbnail.element.style.maxWidth).toEqual('50px');
            expect(thumbnail.element.style.width).toEqual('');
            expect(thumbnail.text()).toEqual('');
            expect(thumbnail.find('.v-icon').exists()).toBe(true);
        }
    });

    it('Should keep the frame of a link image that fails to load, with the image hidden', async () => {
        const wrapper = await mountTransfers({ 1: 'https://example.com/missing.png' });

        await wrapper.find('.token-cell img').trigger('error');

        // Vuetify hides the <img> unless it loaded
        expect(wrapper.find('.token-cell img').element.style.display).toEqual('none');
        expect(wrapper.find('.token-cell .v-img').element.style.width).toEqual('50px');
    });

    it('Should keep showing <img> markup in its frame', async () => {
        const wrapper = await mountTransfers({ 1: '<img src="https://example.com/b.png">' });

        const image = wrapper.find('.image-container img');
        expect(image.attributes('src')).toEqual('https://example.com/b.png');
        expect(image.element.style.visibility).toEqual('');
    });

    it('Should hide <img> markup that fails to load, until the row shows another image', async () => {
        const images = { 1: '<img src="https://example.com/missing.png">' };
        const wrapper = await mountTransfers(images);

        await wrapper.find('.image-container img').trigger('error');
        expect(wrapper.find('.image-container img').element.style.visibility).toEqual('hidden');

        images[1] = '<img src="https://example.com/b.png">';
        await wrapper.setProps({ transfers: [nft('1')] });
        await flushPromises();

        expect(wrapper.find('.image-container img').element.style.visibility).toEqual('');
    });
});
