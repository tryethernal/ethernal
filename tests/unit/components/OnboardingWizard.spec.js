/**
 * @fileoverview Tests for OnboardingWizard: the plan step shows trial-start failures and lets the user retry.
 */
import OnboardingWizard from '@/components/OnboardingWizard.vue';
import OnboardingExplorerLive from '@/components/OnboardingExplorerLive.vue';
import OnboardingSignup from '@/components/OnboardingSignup.vue';
import { useEnvStore } from '@/stores/env';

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

describe('OnboardingWizard.vue explorer link', () => {
    // Not vi.unstubAllGlobals(): tests/setup.js provides mount, server and the like as stubbed globals.
    const originalLocation = window.location;
    afterEach(() => {
        vi.stubGlobal('location', originalLocation);
    });

    it.each([
        ['the hosted app', 'https://app.tryethernal.com/auth', 'tryethernal.com', 'my-explorer.tryethernal.com', 'https://my-explorer.tryethernal.com'],
        ['a self-hosted https install', 'https://scan.example.com/auth', 'scan.example.com', 'my-explorer.scan.example.com', 'https://my-explorer.scan.example.com'],
        ['a self-hosted http install on a port', 'http://scan.example.com:8080/auth', 'scan.example.com:8080', 'my-explorer.scan.example.com:8080', 'http://my-explorer.scan.example.com:8080'],
        ['the domain sent by the server', 'https://app.example.com/auth', 'app.example.com', 'my-explorer.example.com', 'https://my-explorer.example.com'],
        ['a response without a domain', 'http://scan.example.com:8080/auth', 'scan.example.com:8080', undefined, 'http://my-explorer.scan.example.com:8080']
    ])('Should show and open the explorer for %s', async (_, page, mainDomain, domain, expected) => {
        vi.stubGlobal('location', new URL(page));
        const wrapper = await mountWizardOnPlanStep();
        useEnvStore().mainDomain = mainDomain;
        wrapper.vm.createdExplorer = { id: 7, name: 'My Explorer', slug: 'my-explorer', domain };
        wrapper.vm.showSuccessModal = true;
        await flushPromises();

        const link = wrapper.find('.success-modal-explorer-link');
        expect(link.attributes('href')).toEqual(expected);
        expect(link.text()).toEqual(expected);
        wrapper.unmount();
    });

    it.each([
        ['an IPv4 address', 'http://203.0.113.7/auth', '203.0.113.7', 'my-explorer.203.0.113.7'],
        ['an IPv4 address on a port', 'http://203.0.113.7:8080/auth', '203.0.113.7:8080', 'my-explorer.203.0.113.7:8080'],
        ['an IPv4 address over https', 'https://203.0.113.7/auth', '203.0.113.7', undefined]
    ])('Should say what is needed instead of showing a dead link on %s', async (_, page, mainDomain, domain) => {
        vi.stubGlobal('location', new URL(page));
        const wrapper = await mountWizardOnPlanStep();
        useEnvStore().mainDomain = mainDomain;
        wrapper.vm.createdExplorer = { id: 7, name: 'My Explorer', slug: 'my-explorer', domain };
        wrapper.vm.showSuccessModal = true;
        await flushPromises();

        expect(wrapper.find('.success-modal-explorer-link').exists()).toBe(false);
        expect(wrapper.find('.success-modal-content').text()).toContain('It needs a domain with wildcard DNS, or a custom domain added in Explorer Settings.');
        wrapper.unmount();
    });
});

describe('OnboardingWizard.vue last step', () => {
    /**
     * Mounts the wizard on the account step and reports a completed signup.
     * @param {Object} options
     * @param {boolean} options.selfHosted - Whether the app was built for a self-hosted install
     * @param {string} [options.path] - "public" (explorer) or "private" (workspace)
     * @returns {Promise<object>} The mounted wrapper
     */
    const signUp = async ({ selfHosted, path = 'public' }) => {
        const pinia = createTestingPinia();
        useEnvStore(pinia).isSelfHosted = selfHosted;
        const wrapper = mount(OnboardingWizard, {
            global: { plugins: [pinia], stubs: ['OnboardingSignup'], provide: { $pusher: { init: vi.fn() }}}
        });
        await flushPromises();
        wrapper.vm.view = 'wizard';
        wrapper.vm.selectedPath = path;
        wrapper.vm.currentStep = 2;
        await flushPromises();
        wrapper.findComponent(OnboardingSignup).vm.$emit('signup-complete', {
            token: 'token',
            user: { id: 1 },
            explorer: path === 'public' ? { id: 7, name: 'My Explorer', slug: 'my-explorer' } : undefined
        });
        await flushPromises();
        return wrapper;
    };

    it('Should offer no plan on a self-hosted install and go straight to the success screen', async () => {
        const wrapper = await signUp({ selfHosted: true });

        expect(wrapper.findComponent(OnboardingExplorerLive).exists()).toBe(false);
        expect(wrapper.text()).not.toContain('Choose a plan');
        expect(wrapper.vm.showSuccessModal).toBe(true);
        wrapper.unmount();
    });

    it('Should still offer the plans on the hosted service', async () => {
        const wrapper = await signUp({ selfHosted: false });

        expect(wrapper.findComponent(OnboardingExplorerLive).exists()).toBe(true);
        expect(wrapper.text()).toContain('Choose a plan to unlock more features');
        expect(wrapper.vm.showSuccessModal).toBe(false);
        wrapper.unmount();
    });

    it('Should keep the workspace screen on a self-hosted private signup', async () => {
        const wrapper = await signUp({ selfHosted: true, path: 'private' });

        expect(wrapper.text()).toContain('Your workspace is ready.');
        expect(wrapper.vm.showSuccessModal).toBe(false);
        wrapper.unmount();
    });
});

describe('OnboardingWizard.vue side panel', () => {
    const HOSTED_LINES = ['Free tier available, no credit card needed', 'No credit card required', '7-day free trial on paid plans', 'Cancel anytime'];

    /**
     * Returns the side panel text of the first and the account steps.
     * @param {boolean} selfHosted - Whether the app was built for a self-hosted install
     * @returns {Promise<string[]>} Text of the two panels
     */
    const panels = async (selfHosted) => {
        const texts = [];
        for (const step of [0, 2]) {
            const pinia = createTestingPinia();
            useEnvStore(pinia).isSelfHosted = selfHosted;
            const wrapper = mount(OnboardingWizard, {
                global: { plugins: [pinia], stubs: ['OnboardingPathSelector', 'OnboardingSignup'] }
            });
            await flushPromises();
            wrapper.vm.view = 'wizard';
            wrapper.vm.currentStep = step;
            await flushPromises();
            texts.push(wrapper.find('.wizard-context-panel').text());
            wrapper.unmount();
        }
        return texts;
    };

    it('Should not mention the hosted offer on a self-hosted install', async () => {
        const [first, account] = await panels(true);

        for (const line of HOSTED_LINES)
            expect(first + account).not.toContain(line);
        expect(first).toContain('Custom domain and branding');
        expect(account).toContain('Create your account to launch your explorer.');
    });

    it('Should keep the hosted wording on the hosted service', async () => {
        const [first, account] = await panels(false);

        expect(first).toContain(HOSTED_LINES[0]);
        for (const line of HOSTED_LINES.slice(1))
            expect(account).toContain(line);
    });
});
