/**
 * @fileoverview OnboardingWizard: the private setup step makes no tracing or any-node promise.
 */
import OnboardingWizard from '@/components/OnboardingWizard.vue';
import OnboardingPathSelector from '@/components/OnboardingPathSelector.vue';

const mockRoute = { query: {} };
const mockRouter = { push: vi.fn(), replace: vi.fn() };

vi.mock('vue-router', () => ({
    useRoute: vi.fn(() => mockRoute),
    useRouter: vi.fn(() => mockRouter)
}));

describe('OnboardingWizard.vue', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockRoute.query = {};
        sessionStorage.clear();
        window.history.pushState({}, '', '/auth?flow=private');
    });

    afterEach(() => {
        window.history.pushState({}, '', '/');
    });

    it('Should not promise tracing or any-node support on the private setup step', async () => {
        const wrapper = mount(OnboardingWizard, {
            global: {
                stubs: ['OnboardingWorkspaceSetup', 'OnboardingExplorerSetup', 'OnboardingSignup', 'OnboardingExplorerLive']
            }
        });
        await flushPromises();

        wrapper.findComponent(OnboardingPathSelector).vm.$emit('path-selected', 'private');
        await flushPromises();

        const desc = wrapper.find('.wizard-context-desc');
        expect(desc.text()).toBe('Connect to Hardhat or Anvil for local development.');
        expect(wrapper.text()).not.toContain('tracing');
        expect(wrapper.text()).not.toContain('any local node');
    });
});
