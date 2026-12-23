/**
 * @fileoverview Tests that OnboardingWizard does nothing with apiToken and path in the address.
 */
import OnboardingWizard from '@/components/OnboardingWizard.vue';
import { useUserStore } from '@/stores/user';

vi.mock('vue-router', () => ({
    useRouter: () => ({ push: vi.fn() }),
    useRoute: () => ({ query: { apiToken: 'from-the-address', path: '/explorers/5' } })
}));

const location = { origin: 'https://app.ethernal.test', host: 'app.ethernal.test', search: '', assign: vi.fn(), replace: vi.fn() };

beforeAll(() => vi.stubGlobal('location', location));
afterAll(() => vi.unstubAllGlobals());

describe('OnboardingWizard.vue with an old link', () => {
    it('Should neither sign in nor navigate', async () => {
        const wrapper = mount(OnboardingWizard, { shallow: true, global: { plugins: [createTestingPinia()] } });
        await flushPromises();

        expect(useUserStore().updateUser).not.toHaveBeenCalled();
        expect(location.assign).not.toHaveBeenCalled();
        expect(location.replace).not.toHaveBeenCalled();
        expect(wrapper.vm.$.setupState.view).toEqual('signin');
    });
});
