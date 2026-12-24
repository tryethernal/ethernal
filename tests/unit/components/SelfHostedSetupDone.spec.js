import SelfHostedSetupDone from '@/components/SelfHostedSetupDone.vue';

const stubs = [];

describe('SelfHostedSetupDone.vue', () => {
    // These cases are about an install served over https; tests/unit/installLinks.spec.js covers http.
    const originalLocation = window.location;
    beforeAll(() => vi.stubGlobal('location', new URL('https://localhost:3000/setup')));
    afterAll(() => vi.stubGlobal('location', originalLocation));

    it('shows explorer domain if present', async () => {
        const wrapper = mount(SelfHostedSetupDone, {
            props: {
                explorer: { id: 1, domains: [{ domain: 'myexplorer.com' }] }
            },
            global: {
                stubs
            }
        });
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('shows slug-based url if no domain', async () => {
        const wrapper = mount(SelfHostedSetupDone, {
            props: {
                explorer: { id: 2, slug: 'slug' }
            },
            global: {
                stubs
            }
        });
        expect(wrapper.html()).toMatchSnapshot();
    });

    it.each([
        'slug.127.0.0.1',
        'slug.203.0.113.7:8080',
        'slug.2001:db8::1'
    ])('replaces the dead link with what is needed on an IP install (%s)', (domain) => {
        const wrapper = mount(SelfHostedSetupDone, {
            props: { explorer: { id: 3, slug: 'slug', domain } },
            global: { stubs }
        });

        expect(wrapper.text()).toContain('It needs a domain with wildcard DNS, or a custom domain added in Explorer Settings.');
        expect(wrapper.html()).not.toContain(`https://${domain}`);
    });

    it.each([
        'slug.example.com',
        'slug.example.com:8443'
    ])('keeps the link on a domain install (%s)', (domain) => {
        const wrapper = mount(SelfHostedSetupDone, {
            props: { explorer: { id: 4, slug: 'slug', domain } },
            global: { stubs }
        });

        expect(wrapper.find(`a[href="https://${domain}"]`).exists()).toBe(true);
    });

    it('links to a custom domain on an IP install', () => {
        const wrapper = mount(SelfHostedSetupDone, {
            props: { explorer: { id: 5, domain: 'slug.127.0.0.1', domains: [{ domain: 'myexplorer.com' }] } },
            global: { stubs }
        });

        expect(wrapper.find('a[href="https://myexplorer.com"]').exists()).toBe(true);
    });
});
