import Explorer from '@/components/ExplorerGeneral.vue';
import { createRouter, createWebHistory } from 'vue-router';
import { createTestingPinia } from '@pinia/testing';

function getRouterWithQuery(query = {}) {
    const router = createRouter({
        history: createWebHistory(),
        routes: [{ path: '/', component: { template: '<div></div>' } }]
    });
    // Push initial route with query if needed
    router.push({ path: '/', query });
    return router;
}

const mockWorkspace = { name: 'Test Workspace', rpcServer: 'http://localhost:8545', networkId: 1 };

describe('ExplorerGeneral.vue', () => {
    it('Should display inactive subscription message', async() => {
        server.getWorkspaces.mockResolvedValueOnce({ data: [{ id: 1 }]});
        server.getExplorer.mockResolvedValueOnce({ data: { id: 1, slug: 'test', domains: [], workspace: mockWorkspace }});
        const router = getRouterWithQuery();
        await router.isReady();
        const wrapper = mount(Explorer, {
            global: {
                stubs: ['Explorer-Settings', 'Explorer-Billing', 'Explorer-Domains-List', 'Explorer-Branding', 'Explorer-Danger-Zone', 'Explorer-Sync'],
                plugins: [router, createTestingPinia()]
            },
            props: {
                id: 1
            }
        });
        await flushPromises();
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display trial message', async() => {
        server.getWorkspaces.mockResolvedValueOnce({ data: [{ id: 1 }]});
        server.getExplorer.mockResolvedValueOnce({ data: { id: 1, slug: 'test', domains: [], workspace: mockWorkspace, stripeSubscription: { isTrialing: true, cycleEndsAt: '2026-12-18T10:00:00.000Z', stripePlan: { name: 'Team', price: 150, capabilities: {}}}}});
        const router = getRouterWithQuery();
        await router.isReady();
        const wrapper = mount(Explorer, {
            global: {
                stubs: ['Explorer-Settings', 'Explorer-Billing', 'Explorer-Domains-List', 'Explorer-Branding', 'Explorer-Danger-Zone', 'Explorer-Sync'],
                plugins: [router, createTestingPinia()]
            },
            props: {
                id: 1
            }
        });
        await flushPromises();
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display the explorer page', async () => {
        server.getWorkspaces.mockResolvedValueOnce({ data: [{ id: 1 }]});
        server.getExplorer.mockResolvedValueOnce({ data: { id: 1, slug: 'test', domains: [{ domain: 'a.test.com' }], workspace: mockWorkspace, stripeSubscription: { stripePlan: { capabilities: {}}}}});
        const router = getRouterWithQuery();
        await router.isReady();
        const wrapper = mount(Explorer, {
            global: {
                stubs: ['Explorer-Settings', 'Explorer-Billing', 'Explorer-Domains-List', 'Explorer-Branding', 'Explorer-Danger-Zone', 'Explorer-Sync'],
                plugins: [router, createTestingPinia()]
            },
            props: {
                id: 1
            }
        });
        await flushPromises();
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display loading', async () => {
        server.getWorkspaces.mockResolvedValueOnce({ data: [{ id: 1 }]});
        server.getExplorer.mockResolvedValueOnce({ data: { id: 1, domains: [], workspace: mockWorkspace }});
        const router = getRouterWithQuery({ status: 'success' });
        await router.isReady();
        const wrapper = mount(Explorer, {
            global: {
                stubs: ['Explorer-Settings', 'Explorer-Billing', 'Explorer-Domains-List', 'Explorer-Branding', 'Explorer-Danger-Zone', 'Explorer-Sync'],
                plugins: [router, createTestingPinia()]
            },
            props: {
                id: 1
            }
        });
        await flushPromises();
        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should not display danger zone if SSO', async () => {
        server.getWorkspaces.mockResolvedValueOnce({ data: [{ id: 1 }]});
        server.getExplorer.mockResolvedValueOnce({ data: { id: 1, slug: 'test', domains: [{ domain: 'a.test.com' }], workspace: mockWorkspace, stripeSubscription: { stripePlan: { capabilities: {}}}}});
        const router = getRouterWithQuery();
        await router.isReady();
        const wrapper = mount(Explorer, {
            global: {
                stubs: ['Explorer-Settings', 'Explorer-Billing', 'Explorer-Domains-List', 'Explorer-Branding', 'Explorer-Danger-Zone', 'Explorer-Sync'],
                plugins: [router, createTestingPinia()]
            },
            props: {
                id: 1,
                sso: true
            }
        });
        await flushPromises();
        expect(wrapper.html()).toMatchSnapshot();
    });

    describe('alerts', () => {
        const mountWith = async (explorerFields) => {
            server.getWorkspaces.mockResolvedValueOnce({ data: [{ id: 1 }]});
            server.getExplorer.mockResolvedValueOnce({ data: { id: 1, slug: 'test', domains: [], workspace: mockWorkspace, ...explorerFields }});
            const router = getRouterWithQuery();
            await router.isReady();
            const wrapper = mount(Explorer, {
                global: {
                    stubs: ['Explorer-Settings', 'Explorer-Billing', 'Explorer-Domains-List', 'Explorer-Branding', 'Explorer-Danger-Zone', 'Explorer-Sync'],
                    plugins: [router, createTestingPinia()]
                },
                props: { id: 1 }
            });
            await flushPromises();
            return wrapper;
        };

        it('Should show the plan, the price and the trial end date during a trial, and no longer say the explorer stops running', async () => {
            const wrapper = await mountWith({ stripeSubscription: { isTrialing: true, cycleEndsAt: '2026-12-18T10:00:00.000Z', stripePlan: { name: 'Team', price: 150, capabilities: {}}}});

            expect(wrapper.text()).toContain('Your Team trial ends on Dec 18, 2026.');
            expect(wrapper.text()).toContain('Add a payment method to keep syncing: Team is $150 / month from Dec 18, 2026. Without one, your explorer stays online but stops synchronizing blocks.');
            expect(wrapper.text()).not.toContain('keep it running');
        });

        it('Should say the trial ended, and that the explorer is online but not syncing, for an explorer whose trial ended', async () => {
            const wrapper = await mountWith({ stripeSubscription: null, syncStoppedAt: '2026-12-18T10:00:00.000Z', syncStoppedReason: 'trial_ended' });

            expect(wrapper.text()).toContain('Your trial has ended.');
            expect(wrapper.text()).toContain('Your explorer is still online, but it is not synchronizing blocks. Choose a plan to resume syncing: the blocks you missed will be synced too, and your branding comes back on plans that include it.');
            expect(wrapper.text()).not.toContain('custom domain');
            expect(wrapper.text()).not.toContain('This explorer is not active');
        });

        it('Should say the plan ended for an explorer whose paid plan ended', async () => {
            const wrapper = await mountWith({ stripeSubscription: null, syncStoppedAt: '2026-12-18T10:00:00.000Z', syncStoppedReason: 'plan_ended' });

            expect(wrapper.text()).toContain('Your plan has ended.');
            expect(wrapper.text()).not.toContain('Your trial has ended.');
        });

        it('Should keep "not active" for an explorer that is switched off without the marker', async () => {
            const wrapper = await mountWith({ stripeSubscription: null, syncStoppedAt: null });

            expect(wrapper.text()).toContain('This explorer is not active. To activate it, start a subscription.');
            expect(wrapper.text()).not.toContain('is still online');
        });

        it('Should spell "subscription" right while the subscription is being activated', async () => {
            server.getWorkspaces.mockResolvedValueOnce({ data: [{ id: 1 }]});
            server.getExplorer.mockResolvedValueOnce({ data: { id: 1, slug: 'test', domains: [], workspace: mockWorkspace, stripeSubscription: null }});
            const router = getRouterWithQuery({ status: 'success' });
            await router.isReady();
            const wrapper = mount(Explorer, {
                global: {
                    stubs: ['Explorer-Settings', 'Explorer-Billing', 'Explorer-Domains-List', 'Explorer-Branding', 'Explorer-Danger-Zone', 'Explorer-Sync'],
                    plugins: [router, createTestingPinia()]
                },
                props: { id: 1 }
            });
            await flushPromises();

            expect(wrapper.text()).toContain('Your subscription is being activated.');
            wrapper.unmount();
        });
    });
});
