/**
 * @fileoverview Tests for OnboardingWizard: the plan step shows trial-start failures and lets the user retry.
 */
import OnboardingWizard from '@/components/OnboardingWizard.vue';
import OnboardingExplorerLive from '@/components/OnboardingExplorerLive.vue';

vi.mock('vue-router', () => ({
    useRouter: () => ({ push: vi.fn() }),
    useRoute: () => ({ query: {} })
}));

beforeAll(() => {
    // The user store reads localStorage to know if someone is logged in; nobody is here.
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
    // jsdom has no canvas; the success modal draws confetti on one.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        new Proxy({}, { get: () => vi.fn() })
    );
});

afterAll(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/**
 * Mounts the wizard and moves it to the plan step with a created explorer.
 * @returns {Promise<object>} The mounted wrapper
 */
const mountWizardOnPlanStep = async () => {
    const wrapper = mount(OnboardingWizard, {
        global: {
            plugins: [createTestingPinia()]
        }
    });
    await flushPromises();
    wrapper.vm.view = 'wizard';
    wrapper.vm.selectedPath = 'public';
    wrapper.vm.createdExplorer = { id: 7, name: 'My Explorer', slug: 'my-explorer' };
    wrapper.vm.currentStep = 3;
    await flushPromises();
    return wrapper;
};

describe('OnboardingWizard.vue plan selection', () => {
    beforeEach(() => {
        vi.spyOn(server, 'startTrial').mockReset();
    });

    it('Should start the trial and show the success modal', async () => {
        server.startTrial.mockResolvedValueOnce();
        const wrapper = await mountWizardOnPlanStep();

        wrapper.findComponent(OnboardingExplorerLive).vm.$emit('plan-selected', { planSlug: 'explorer-150', isTrial: true });
        await flushPromises();

        expect(server.startTrial).toHaveBeenCalledWith(7, 'explorer-150', 'onboarding');
        expect(wrapper.vm.showSuccessModal).toBe(true);
    });

    it('Should show the error and not the success modal if the trial cannot be started', async () => {
        server.startTrial.mockRejectedValueOnce({ response: { data: `You've already used your trial.` }});
        const wrapper = await mountWizardOnPlanStep();

        wrapper.findComponent(OnboardingExplorerLive).vm.$emit('plan-selected', { planSlug: 'explorer-150', isTrial: true });
        await flushPromises();

        expect(wrapper.vm.showSuccessModal).toBe(false);
        expect(wrapper.findComponent(OnboardingExplorerLive).text()).toContain(`You've already used your trial.`);
    });

    it('Should let the user retry after a failure', async () => {
        server.startTrial
            .mockRejectedValueOnce(new Error('Network Error'))
            .mockResolvedValueOnce();
        const wrapper = await mountWizardOnPlanStep();
        const plans = wrapper.findComponent(OnboardingExplorerLive);

        plans.vm.$emit('plan-selected', { planSlug: 'explorer-150', isTrial: true });
        await flushPromises();
        expect(wrapper.vm.showSuccessModal).toBe(false);
        expect(plans.text()).toContain('Could not start your trial. Please try again.');

        plans.vm.$emit('plan-selected', { planSlug: 'explorer-150', isTrial: true });
        await flushPromises();
        expect(server.startTrial).toHaveBeenCalledTimes(2);
        expect(wrapper.vm.showSuccessModal).toBe(true);
    });

    it('Should not show an HTML error page from the server', async () => {
        server.startTrial.mockRejectedValueOnce({ response: { status: 500, data: '<!DOCTYPE html><html><body>Internal Server Error</body></html>' }});
        const wrapper = await mountWizardOnPlanStep();

        wrapper.findComponent(OnboardingExplorerLive).vm.$emit('plan-selected', { planSlug: 'explorer-150', isTrial: true });
        await flushPromises();

        const text = wrapper.findComponent(OnboardingExplorerLive).text();
        expect(text).toContain('Could not start your trial. Please try again.');
        expect(text).not.toContain('DOCTYPE');
    });

    it('Should not start a trial for the free plan', async () => {
        const wrapper = await mountWizardOnPlanStep();

        wrapper.findComponent(OnboardingExplorerLive).vm.$emit('plan-selected', { planSlug: 'free', isTrial: false });
        await flushPromises();

        expect(server.startTrial).not.toHaveBeenCalled();
        expect(wrapper.vm.showSuccessModal).toBe(true);
    });
});
