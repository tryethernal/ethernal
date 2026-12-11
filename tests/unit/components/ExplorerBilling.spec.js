import flushPromises from 'flush-promises';

import ExplorerBilling from '@/components/ExplorerBilling.vue';

describe('ExplorerBilling.vue', () => {
    it('Should display trial without card message', async () => {
        const wrapper = mount(ExplorerBilling, {
            global: {
                stubs: ['Update-Explorer-Plan-Modal', 'Explorer-Quota-Management-Modal'],
            },
            props: {
                explorer: {
                    stripeSubscription: {
                        transactionQuota: 10,
                        status: 'trial',
                        cycleEndsAt: new Date(2023, 7, 28),
                        stripePlan: { name: 'Explorer 500', capabilities: { txLimit: 20 }}
                    }
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display explorer billing status', async () => {
        const wrapper = mount(ExplorerBilling, {
            global: {
                stubs: ['Update-Explorer-Plan-Modal', 'Explorer-Quota-Management-Modal'],
            },
            props: {
                explorer: {
                    stripeSubscription: {
                        transactionQuota: 10,
                        status: 'active',
                        cycleEndsAt: new Date(2023, 7, 28),
                        stripePlan: { name: 'Explorer 500', capabilities: { txLimit: 20 }}
                    }
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display button to start subscription', async () => {
        const wrapper = mount(ExplorerBilling, {
            global: {
                stubs: ['Update-Explorer-Plan-Modal', 'Explorer-Quota-Management-Modal'],
            },
            props: {
                explorer: {
                    stripeSubscription: null
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should not display update button if sso', async () => {
        const wrapper = mount(ExplorerBilling, {
            global: {
                stubs: ['Update-Explorer-Plan-Modal', 'Explorer-Quota-Management-Modal'],
            },
            props: {
                sso: true,
                explorer: {
                    stripeSubscription: {
                        transactionQuota: 10,
                        status: 'active',
                        cycleEndsAt: new Date(2023, 7, 28),
                        stripePlan: { name: 'Explorer 500', capabilities: { txLimit: 20 }}
                    }
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    describe('price and first charge', () => {
        const mountBilling = (subscription) => mount(ExplorerBilling, {
            global: { stubs: ['Update-Explorer-Plan-Modal', 'Explorer-Quota-Management-Modal'] },
            props: {
                explorer: {
                    stripeSubscription: {
                        transactionQuota: 10,
                        cycleEndsAt: '2026-12-18T10:00:00.000Z',
                        stripePlan: { name: 'Team', price: 150, capabilities: { txLimit: 100000 }},
                        ...subscription
                    }
                }
            }
        });

        it('Should show the price, the end of the trial and the first charge, if a payment method is added, for a trial without a card', () => {
            const text = mountBilling({ status: 'trial' }).text();

            expect(text).toContain('Plan: Team · $150 / month');
            expect(text).toContain('Status: Trial · ends Dec 18, 2026');
            expect(text).toContain('First charge: $150 on Dec 18, 2026, if a payment method is added');
            expect(text).not.toContain('keep the explorer up');
        });

        it('Should show the first charge without the condition for a trial with a card', () => {
            const text = mountBilling({ status: 'trial_with_card' }).text();

            expect(text).toContain('First charge: $150 on Dec 18, 2026');
            expect(text).not.toContain('if a payment method is added');
        });

        it('Should show the monthly price of an active plan, and no first charge', () => {
            const text = mountBilling({ status: 'active' }).text();

            expect(text).toContain('Plan: Team · $150 / month');
            expect(text).not.toContain('First charge');
        });

        it('Should show when a cancelled plan ends', () => {
            expect(mountBilling({ status: 'pending_cancelation' }).text()).toContain('Status: Pending Cancelation · ends Dec 18, 2026');
        });

        it('Should not show a price for a free plan', () => {
            const text = mountBilling({ status: 'active', stripePlan: { name: 'Starter', price: 0, capabilities: { txLimit: 0 }}}).text();

            expect(text).toContain('Plan: Starter');
            expect(text).not.toContain('/ month');
        });

        it('Should offer to choose a plan when there is no plan', () => {
            const wrapper = mount(ExplorerBilling, {
                global: { stubs: ['Update-Explorer-Plan-Modal', 'Explorer-Quota-Management-Modal'] },
                props: { explorer: { stripeSubscription: null, syncStoppedAt: '2026-12-18T10:00:00.000Z' }}
            });

            expect(wrapper.text()).toContain('Choose a Plan');
            expect(wrapper.text()).not.toContain('Start Subscription');
        });
    });
});
