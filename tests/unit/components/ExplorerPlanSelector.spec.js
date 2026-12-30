import ExplorerPlanSelector from '@/components/ExplorerPlanSelector.vue';
const plans = [
    { slug: '50', price: 10, capabilities: { skipBilling: false } },
    { slug: '100', price: 100, capabilities: { skipBilling: false } }
];

beforeAll(() => {
    vi.stubGlobal('location', { assign: vi.fn() });
    vi.stubGlobal('confirm', vi.fn().mockImplementation(() => true));
});

afterAll(() => {
    vi.unstubAllGlobals();
});

describe('ExplorerPlanSelector.vue', () => {
    beforeEach(() => {
        vi.spyOn(server, 'getExplorerPlans').mockResolvedValue({ data: plans });
    });

    it('Should display plans', async () => {
        const wrapper = mount(ExplorerPlanSelector, {
            global: {
                stubs: ['Explorer-Plan-Card']
            }
        });
        await flushPromises();
        expect(wrapper.html()).toMatchSnapshot();
    });

    it.each([undefined, 'demo-token'])('starts a crypto subscription with demo proof when present (%s)', async demoToken => {
        vi.spyOn(server, 'startCryptoSubscription').mockResolvedValueOnce();
        const wrapper = mount(ExplorerPlanSelector, {
            props: {
                explorerId: 1, demoToken
            },
            global: {
                stubs: ['Explorer-Plan-Card'],
                plugins: [createTestingPinia({
                    initialState: {
                        user: {
                            cryptoPaymentEnabled: true
                        },
                        env: { mainDomain: 'ethernal.local:8080' }
                    }
                })],
            }
        });
        await flushPromises();
        wrapper.vm.onPlanSelected('50');
        expect(server.startCryptoSubscription).toHaveBeenCalledWith('50', 1, demoToken);
    });

    it.each([undefined, 'demo-token'])('starts checkout with demo proof when present (%s)', async demoToken => {
        vi.spyOn(server, 'createStripeExplorerCheckoutSession').mockResolvedValueOnce({ data: { url: 'stripe.com' }});
        const wrapper = mount(ExplorerPlanSelector, {
            props: {
                explorerId: 1, demoToken
            },
            global: {
                stubs: ['Explorer-Plan-Card'],
                plugins: [createTestingPinia({
                    initialState: {
                        user: {
                            cryptoPaymentEnabled: false
                        },
                        env: { mainDomain: 'app.ethernal.local:8080' }
                    }
                })],
            }
        });
        await flushPromises();
        wrapper.vm.onPlanSelected('50');
        expect(server.createStripeExplorerCheckoutSession)
            .toHaveBeenCalledWith(1, '50', 'http://app.ethernal.local:8080/explorers/1?justCreated=true', 'http://app.ethernal.local:8080/explorers/1', demoToken);
    });

    it('Should update a subscription', async () => {
        vi.spyOn(server, 'updateExplorerSubscription').mockResolvedValueOnce();
        const wrapper = mount(ExplorerPlanSelector, {
            global: {
                stubs: ['Explorer-Plan-Card'],
                plugins: [createTestingPinia({
                    initialState: {
                        user: {
                            cryptoPaymentEnabled: true
                        },
                        env: { mainDomain: 'ethernal.local:8080' }
                    }
                })],
            },
            props: {
                explorerId: 1,
                currentPlanSlug: '100',
                pendingCancelation: false,
            },
        });
        await flushPromises();
        wrapper.vm.onPlanSelected('50');
        expect(server.updateExplorerSubscription).toHaveBeenCalledWith(1, '50');
        expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('This plan is cheaper'));
    });

    it('Should cancel a subscription', async () => {
        vi.spyOn(server, 'cancelExplorerSubscription').mockResolvedValueOnce();
        const wrapper = mount(ExplorerPlanSelector, {
            global: {
                stubs: ['Explorer-Plan-Card'],
                plugins: [createTestingPinia({
                    initialState: {
                        user: {
                            cryptoPaymentEnabled: false
                        },
                        env: { mainDomain: 'ethernal.local:8080' }
                    }
                })],
            },
            props: {
                explorerId: 1,
                currentPlanSlug: '100',
                pendingCancelation: false,
            },
        });
        await flushPromises();
        wrapper.vm.onPlanSelected()
        expect(server.cancelExplorerSubscription).toHaveBeenCalledWith(1);
        expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('If you cancel now'));
    });

    describe('Free plan', () => {
        const withFreePlan = [{ slug: 'free', price: 0, capabilities: {} }, ...plans];
        const mountSelector = props => mount(ExplorerPlanSelector, {
            props,
            global: {
                stubs: ['Explorer-Plan-Card'],
                plugins: [createTestingPinia({
                    initialState: {
                        user: { cryptoPaymentEnabled: false, canTrial: false },
                        env: { mainDomain: 'ethernal.local:8080' }
                    }
                })],
            }
        });

        beforeEach(() => {
            vi.spyOn(server, 'getExplorerPlans').mockResolvedValue({ data: withFreePlan });
            window.location.assign.mockClear();
            server.createExplorerSubscription.mockReset();
            server.migrateDemoExplorerToFreePlan.mockReset();
        });

        it('Should subscribe an explorer the user owns to the free plan', async () => {
            vi.spyOn(server, 'createExplorerSubscription').mockResolvedValueOnce();
            const wrapper = mountSelector({ explorerId: 1 });
            await flushPromises();
            wrapper.vm.onPlanSelected('free');
            await flushPromises();
            expect(server.createExplorerSubscription).toHaveBeenCalledWith(1, 'free');
            expect(server.migrateDemoExplorerToFreePlan).not.toHaveBeenCalled();
        });

        it('Should migrate a demo explorer to the free plan with its demo token', async () => {
            vi.spyOn(server, 'migrateDemoExplorerToFreePlan').mockResolvedValueOnce();
            const wrapper = mountSelector({ explorerId: 1, demoToken: 'demo-token' });
            await flushPromises();
            wrapper.vm.onPlanSelected('free');
            await flushPromises();
            expect(server.migrateDemoExplorerToFreePlan).toHaveBeenCalledWith('demo-token');
            expect(server.createExplorerSubscription).not.toHaveBeenCalled();
            expect(window.location.assign).toHaveBeenCalledWith('//ethernal.local:8080/explorers/1');
        });

        it('Should show the error and stay on the picker if the demo migration fails', async () => {
            vi.spyOn(server, 'migrateDemoExplorerToFreePlan').mockRejectedValueOnce({ response: { data: 'Invalid token.' }});
            const wrapper = mountSelector({ explorerId: 1, demoToken: 'demo-token' });
            await flushPromises();
            wrapper.vm.onPlanSelected('free');
            await flushPromises();
            expect(wrapper.text()).toContain('Invalid token.');
            expect(window.location.assign).not.toHaveBeenCalled();
        });
    });

    describe('cancel confirmation', () => {
        const mountSelector = async (props) => {
            const wrapper = mount(ExplorerPlanSelector, {
                global: {
                    stubs: ['Explorer-Plan-Card'],
                    plugins: [createTestingPinia({ initialState: { user: { cryptoPaymentEnabled: false }, env: { mainDomain: 'ethernal.local:8080' }}})],
                },
                props: { explorerId: 1, currentPlanSlug: '100', pendingCancelation: false, ...props },
            });
            await flushPromises();
            return wrapper;
        };

        beforeEach(() => {
            vi.spyOn(server, 'cancelExplorerSubscription').mockResolvedValue();
            window.confirm.mockClear();
        });

        it('Should say a cancelled trial keeps syncing until its end date, then stays online but stops syncing', async () => {
            const wrapper = await mountSelector({ isTrialing: true, cycleEndsAt: '2026-12-18T10:00:00.000Z' });
            wrapper.vm.onPlanSelected();

            expect(window.confirm).toHaveBeenCalledWith(
                "This will cancel your trial and you won't be charged. Your explorer keeps syncing until the end of the trial (Dec 18, 2026). After that, it stays online but stops synchronizing blocks.\n\nAre you sure you want to cancel?"
            );
        });

        it('Should say a cancelled paid plan keeps syncing until the end of the billing period, with the real date', async () => {
            const wrapper = await mountSelector({ isTrialing: false, cycleEndsAt: '2027-01-03T10:00:00.000Z' });
            wrapper.vm.onPlanSelected();

            const message = window.confirm.mock.calls[0][0];
            expect(message).toEqual(
                'If you cancel now, your explorer keeps syncing until the end of the current billing period (Jan 3, 2027). After that, it stays online with its data but stops synchronizing blocks. Choose a plan any time to resume.\n\nAre you sure you want to cancel?'
            );
            expect(message).not.toContain('2023');
            expect(message).not.toContain('accessible publicly');
        });

        it('Should not print a date when the end of the period is unknown', async () => {
            const wrapper = await mountSelector({ isTrialing: false, cycleEndsAt: null });
            wrapper.vm.onPlanSelected();

            expect(window.confirm.mock.calls[0][0]).toContain('until the end of the current billing period. After that');
        });
    });

    it('Should start a trial', async () => {
        vi.spyOn(server, 'startTrial').mockResolvedValueOnce();
        const wrapper = mount(ExplorerPlanSelector, {
            global: {
                stubs: ['Explorer-Plan-Card'],
                plugins: [createTestingPinia({
                    initialState: {
                        user: {
                            canTrial: true
                        },
                        env: { mainDomain: 'ethernal.local:8080' }
                    }
                })],
            },
            props: {
                explorerId: 1,
                currentPlanSlug: null,
                pendingCancelation: false,
            }
        });
        await flushPromises();
        wrapper.vm.onPlanSelected('100')
        expect(server.startTrial).toHaveBeenCalledWith(1, '100');
    });
});
