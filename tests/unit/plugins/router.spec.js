/**
 * @fileoverview Tests for the application routes.
 */
import { h } from 'vue';
import { RouterView } from 'vue-router';
import router from '@/plugins/router';

const stubs = ['TokenHeader', 'ERC721TokenTransfers', 'ERC20TokenHolders', 'ContractDetails', 'NFTGallery'];

describe('router', () => {
    it('Should show the collection on /nft/:address', async () => {
        const pinia = createTestingPinia();
        vi.spyOn(server, 'getContract').mockResolvedValueOnce({
            data: { address: '0x123', tokenName: 'Cool Cats', patterns: ['erc721'] }
        });
        vi.spyOn(server, 'getContractStats').mockResolvedValueOnce({ data: {} });

        router.push('/nft/0x123');
        await router.isReady();

        const wrapper = mount({ render: () => h(RouterView) }, {
            global: { plugins: [pinia, router], stubs }
        });
        await flushPromises();

        expect(server.getContract).toHaveBeenCalledWith('0x123');
        expect(wrapper.text()).toContain('Cool Cats');
        expect(wrapper.text()).not.toContain('No Contract Found');
        wrapper.unmount();
    });

    it('Should keep the address when redirecting /contract/:address', async () => {
        await router.push('/contract/0x123?a=1#code');

        expect(router.currentRoute.value.fullPath).toBe('/address/0x123?a=1#code');
    });
});
