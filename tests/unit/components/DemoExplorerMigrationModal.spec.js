import flushPromises from 'flush-promises';
import { createTestingPinia } from '@pinia/testing';

import DemoExplorerMigrationModal from '@/components/DemoExplorerMigrationModal.vue';
import { useUserStore } from '@/stores/user';

const plans = [
    { slug: 'free', name: 'Starter', price: 0, capabilities: { txLimit: 0 }},
    { slug: 'explorer-500', name: 'App Chain', price: 500, capabilities: { txLimit: 5000000, customDomain: true, nativeToken: true, adsEnabled: false, branding: true, totalSupply: true, statusPage: true }},
    { slug: 'explorer-150', name: 'Team', price: 150, capabilities: { txLimit: 100000, customDomain: true, nativeToken: true, adsEnabled: false }},
    { slug: 'enterprise', name: 'Enterprise', price: null, capabilities: {}}
];

const mountModal = async ({ plansResult } = {}) => {
    if (plansResult instanceof Error)
        server.getExplorerPlans.mockRejectedValueOnce(plansResult);
    else
        server.getExplorerPlans.mockResolvedValueOnce({ data: plansResult || plans });

    const wrapper = mount(DemoExplorerMigrationModal, {
        attachTo: document.body,
        global: {
            plugins: [createTestingPinia({ initialState: { env: { mainDomain: 'ethernal.local' }}})]
        }
    });
    wrapper.vm.open('jwt');
    await flushPromises();
    return wrapper;
};

/** The dialog content is teleported to the body. */
const body = () => document.body;
const radio = (slug) => body().querySelector(`input[type=radio][value="${slug}"]`);
const buttonLabels = () => [...body().querySelectorAll('button')].map(b => b.textContent.trim().replace(/\s+/g, ' '));

describe('DemoExplorerMigrationModal.vue', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = '';
    });

    it('Should say the trial is 7 days and needs no card', async () => {
        await mountModal();

        expect(body().textContent).toContain('7-day free trial, no card needed.');
    });

    it('Should offer Team and App Chain only, with the prices from the stored plans', async () => {
        await mountModal();

        expect(radio('explorer-150')).not.toBeNull();
        expect(radio('explorer-500')).not.toBeNull();
        expect(radio('free')).toBeNull();
        expect(radio('enterprise')).toBeNull();
        const text = body().textContent.replace(/\s+/g, ' ');
        expect(text).toContain('Team');
        expect(text).toContain('$150 / month after the trial');
        expect(text).toContain('$500 / month after the trial');
        expect(text).toContain('100,000 transactions a month');
        expect(text).toContain('Everything in Team');
    });

    it('Should follow a price change in the database', async () => {
        await mountModal({ plansResult: plans.map(p => p.slug == 'explorer-150' ? { ...p, price: 175 } : p) });

        expect(body().textContent.replace(/\s+/g, ' ')).toContain('$175 / month after the trial');
        expect(body().textContent).not.toContain('$150');
    });

    it('Should preselect Team', async () => {
        await mountModal();

        expect(radio('explorer-150').checked).toBe(true);
        expect(radio('explorer-500').checked).toBe(false);
    });

    it('Should use a native radio group with a visible label', async () => {
        await mountModal();

        const group = body().querySelector('[role=radiogroup]');
        expect(group).not.toBeNull();
        expect(body().textContent).toContain('Choose your trial plan');
        expect(radio('explorer-150').getAttribute('aria-describedby')).toEqual('plan-limits-explorer-150');
        expect(body().querySelector('#plan-limits-explorer-150')).not.toBeNull();
    });

    it('Should name the plan in the sign-up button and follow the radio', async () => {
        const wrapper = await mountModal();

        wrapper.vm.$.setupState.email = 'owner@example.com';
        wrapper.vm.$.setupState.mode = 'signUp';
        await flushPromises();
        expect(buttonLabels()).toContain('Sign up and start Team trial');

        radio('explorer-500').click();
        await flushPromises();
        expect(buttonLabels()).toContain('Sign up and start App Chain trial');
    });

    it('Should start the trial on the chosen plan', async () => {
        server.signUp.mockResolvedValueOnce({ data: { user: { apiToken: 'token' }}});
        server.migrateDemoExplorer.mockResolvedValueOnce({ data: { explorerId: 7, trialEndsAt: '2026-12-18T10:00:00.000Z' }});
        const wrapper = await mountModal();
        const state = wrapper.vm.$.setupState;

        state.email = 'owner@example.com';
        state.mode = 'signUp';
        state.password = 'a-password';
        state.selectedPlanSlug = 'explorer-500';
        state.valid = true;
        await flushPromises();
        state.signUp();
        await flushPromises();

        expect(server.migrateDemoExplorer).toHaveBeenCalledWith('jwt', 'explorer-500');
    });

    it('Should report the demo migration source and public flow when signing up', async () => {
        server.signUp.mockResolvedValueOnce({ data: { user: { apiToken: 'token' }}});
        server.migrateDemoExplorer.mockResolvedValueOnce({ data: { explorerId: 7, trialEndsAt: '2026-12-18T10:00:00.000Z' }});
        const wrapper = await mountModal();
        const state = wrapper.vm.$.setupState;

        state.email = 'owner@example.com';
        state.password = 'a-password';
        state.mode = 'signUp';
        state.signUp();
        await flushPromises();

        expect(server.signUp).toHaveBeenCalledWith('owner@example.com', 'a-password', undefined, { source: 'demo_migration', flow: 'public' });
    });

    it('Should confirm the plan, its price and the end of the trial once the trial started', async () => {
        server.signUp.mockResolvedValueOnce({ data: { user: { apiToken: 'token' }}});
        server.migrateDemoExplorer.mockResolvedValueOnce({ data: { explorerId: 7, trialEndsAt: '2026-12-18T10:00:00.000Z' }});
        const wrapper = await mountModal();
        const state = wrapper.vm.$.setupState;
        state.mode = 'signUp';
        state.signUp();
        await flushPromises();

        const text = body().textContent.replace(/\s+/g, ' ');
        const summary = [...body().querySelectorAll('.trial-summary dt, .trial-summary dd')].map(e => e.textContent.trim());
        expect(text).toContain('Your explorer is now ready!');
        expect(summary).toEqual(['Plan', 'Team trial, then $150 / month', 'Trial ends', 'Dec 18, 2026']);
        expect(text).toContain('Add a payment method before Dec 18, 2026 to keep syncing. Without one, your explorer stays online but stops synchronizing blocks.');
        expect(buttonLabels()).toContain('Continue To Dashboard');
    });

    it('Should say "in 7 days" when the server returns no end date', async () => {
        server.signUp.mockResolvedValueOnce({ data: { user: { apiToken: 'token' }}});
        server.migrateDemoExplorer.mockResolvedValueOnce({ data: { explorerId: 7 }});
        const wrapper = await mountModal();
        const state = wrapper.vm.$.setupState;
        state.mode = 'signUp';
        state.signUp();
        await flushPromises();

        expect(body().querySelector('.trial-summary dd:last-of-type').textContent.trim()).toEqual('in 7 days');
    });

    it('Should keep the plan, the email and the password when the trial cannot start', async () => {
        server.signUp.mockResolvedValueOnce({ data: { user: { apiToken: 'token' }}});
        server.migrateDemoExplorer.mockRejectedValueOnce({ response: { data: "You've already used your trial." }});
        const wrapper = await mountModal();
        const state = wrapper.vm.$.setupState;
        state.email = 'owner@example.com';
        state.password = 'a-password';
        state.mode = 'signUp';
        state.selectedPlanSlug = 'explorer-500';
        state.signUp();
        await flushPromises();

        expect(body().textContent).toContain("You've already used your trial.");
        expect(state.selectedPlanSlug).toEqual('explorer-500');
        expect(state.email).toEqual('owner@example.com');
        expect(state.password).toEqual('a-password');
    });

    describe('when the plans cannot be loaded', () => {
        it('Should say so and never let a trial start without a shown price', async () => {
            await mountModal({ plansResult: new Error('network') });

            const text = body().textContent.replace(/\s+/g, ' ');
            expect(text).toContain("We couldn't load the plans. Close this window and open it again.");
            expect(text).toContain('Plans are needed to continue.');
            expect(radio('explorer-150')).toBeNull();
            const continueButton = [...body().querySelectorAll('button')].find(b => b.textContent.trim() == 'Continue');
            expect(continueButton.disabled).toBe(true);
        });

        it('Should treat a response with no trial plan as a failure', async () => {
            await mountModal({ plansResult: [plans[0]] });

            expect(body().textContent).toContain("We couldn't load the plans.");
        });
    });

    it('Should explain why Continue is disabled while the plans load', async () => {
        server.getExplorerPlans.mockReturnValueOnce(new Promise(() => {}));
        const wrapper = mount(DemoExplorerMigrationModal, {
            attachTo: document.body,
            global: { plugins: [createTestingPinia()] }
        });
        wrapper.vm.open('jwt');
        await flushPromises();

        expect(body().textContent).toContain('Waiting for the plans to load.');
        const continueButton = [...body().querySelectorAll('button')].find(b => b.textContent.trim() == 'Continue');
        expect(continueButton.disabled).toBe(true);
    });

    it('Should keep the "Need more time?" block', async () => {
        await mountModal();

        expect(body().textContent).toContain('Need more time?');
    });

    describe('links to the app', () => {
        const assign = vi.fn();

        beforeEach(() => {
            vi.stubGlobal('location', { assign });
            server.createSigninHandoff.mockReset().mockResolvedValue({});
        });

        afterAll(() => vi.unstubAllGlobals());

        /** Signs up, starts the trial and clicks "Continue To Dashboard". */
        const continueToDashboard = async () => {
            server.signUp.mockResolvedValueOnce({ data: { user: { apiToken: 'session-token' }}});
            server.migrateDemoExplorer.mockResolvedValueOnce({ data: { explorerId: 7 }});
            const wrapper = await mountModal();
            wrapper.vm.$.setupState.signUp();
            await flushPromises();
            [...body().querySelectorAll('button')].find(b => b.textContent.trim() == 'Continue To Dashboard').click();
            await flushPromises();
        };

        /** Signs in with an account that has already used its trial. */
        const signInWithoutTrial = async () => {
            server.signIn.mockResolvedValueOnce({ data: { user: { apiToken: 'session-token', canTrial: false }}});
            const wrapper = await mountModal();
            wrapper.vm.$.setupState.signIn();
            await flushPromises();
        };

        it('Should open the new explorer through the hand-off', async () => {
            await continueToDashboard();

            expect(server.createSigninHandoff).toHaveBeenCalledTimes(1);
            expect(assign).toHaveBeenCalledWith('//app.ethernal.local/auth?handoff=1&path=%2Fexplorers%2F7');
        });

        it('stays on the app when signing in from the email', async () => {
            window.location.host = 'ethernal.local';
            await signInWithoutTrial();
            expect(assign).toHaveBeenCalledWith('/transactions?explorerToken=jwt');
            expect(server.createSigninHandoff).not.toHaveBeenCalled();
        });

        it('Should open the demo claim through the hand-off when the trial is used', async () => {
            await signInWithoutTrial();

            expect(useUserStore().updateUser).toHaveBeenCalledWith({ apiToken: 'session-token', canTrial: false });
            expect(useUserStore().updateUser.mock.invocationCallOrder[0]).toBeLessThan(server.createSigninHandoff.mock.invocationCallOrder[0]);
            expect(assign).toHaveBeenCalledWith('//app.ethernal.local/auth?handoff=1&path=%2Ftransactions&explorerToken=jwt');
        });

        it.each([
            ['the new explorer', continueToDashboard, '//app.ethernal.local/auth?handoff=1&path=%2Fexplorers%2F7'],
            ['the demo claim', signInWithoutTrial, '//app.ethernal.local/auth?handoff=1&path=%2Ftransactions&explorerToken=jwt']
        ])('Should still open %s when the hand-off cannot be created', async (_, run, expected) => {
            server.createSigninHandoff.mockRejectedValueOnce(new Error('network'));

            await run();

            expect(assign).toHaveBeenCalledWith(expected);
        });
    });
});
