import flushPromises from 'flush-promises';

import ExplorerBranding from '@/components/ExplorerBranding.vue';

describe('ExplorerBranding.vue', () => {
    it('Should display branding options', async () => {
        const wrapper = mount(ExplorerBranding, {
            global: {
                stubs: ['New-Explorer-Link', 'v-color-picker'],
            },
            props: {
                disabled: false,
                explorer: {
                    id: 1,
                    themes: {
                        links: [{ icon: 'twitter', url: 'twitter.com', name: 'twitter', uid: 1 }],
                        light: {
                            primary: '#32a852'
                        }
                    }
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display upgrade message', async () => {
        const wrapper = mount(ExplorerBranding, {
            global: {
                stubs: ['New-Explorer-Link', 'v-color-picker'],
            },
            props: {
                disabled: true,
                explorer: {
                    id: 1,
                    themes: {
                        links: [{ icon: 'twitter', url: 'twitter.com', name: 'twitter', uid: 1 }],
                        light: {
                            primary: '#32a852'
                        }
                    }
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should search fonts when typing in the font field', async () => {
        const searchFont = vi.spyOn(server, 'searchFont').mockResolvedValue({ data: ['Roboto', 'Roboto Mono'] });
        const wrapper = mount(ExplorerBranding, {
            global: {
                stubs: ['New-Explorer-Link', 'v-color-picker'],
            },
            props: {
                disabled: false,
                explorer: {
                    id: 1,
                    themes: {
                        links: [],
                        light: {}
                    }
                }
            }
        });
        await flushPromises();

        wrapper.findComponent({ name: 'VAutocomplete' }).vm.$emit('update:search', 'Robo');
        await flushPromises();

        expect(searchFont).toHaveBeenCalledWith('Robo');
        expect(wrapper.vm.fonts).toStrictEqual(['Roboto', 'Roboto Mono']);
    });
});
