/**
 * @fileoverview Tests for the redirect OnboardingWizard performs when opened with apiToken and path.
 */
import OnboardingWizard from '@/components/OnboardingWizard.vue';

const ORIGIN = 'https://app.ethernal.test';
let query = {};

vi.mock('vue-router', () => ({
    useRouter: () => ({ push: vi.fn() }),
    useRoute: () => ({ query })
}));

const assign = vi.fn();

beforeAll(() => {
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
});

beforeEach(() => {
    assign.mockReset();
    vi.stubGlobal('location', { origin: ORIGIN, host: 'app.ethernal.test', search: '', assign });
});

afterAll(() => vi.unstubAllGlobals());

/**
 * Opens the wizard with the given query and returns where the browser would navigate.
 * @param {object} params - Query parameters besides apiToken
 * @returns {string} The absolute destination URL
 */
const destinationFor = (params) => {
    query = { apiToken: 'token', ...params };
    mount(OnboardingWizard, { shallow: true, global: { plugins: [createTestingPinia()] } });
    expect(assign).toHaveBeenCalledTimes(1);
    return new URL(assign.mock.calls[0][0], `${ORIGIN}/auth`).href;
};

describe('OnboardingWizard.vue post-login redirect', () => {
    it.each([
        ['/explorers/5', `${ORIGIN}/explorers/5`],
        ['/transactions', `${ORIGIN}/transactions`],
        ['/transactions?page=2', `${ORIGIN}/transactions?page=2`]
    ])('Should go to %s', (path, expected) => {
        expect(destinationFor({ path })).toBe(expected);
    });

    it.each([
        ['/transactions', `${ORIGIN}/transactions?explorerToken=abc.def`],
        ['/transactions?page=2', `${ORIGIN}/transactions?page=2&explorerToken=abc.def`]
    ])('Should add explorerToken to %s', (path, expected) => {
        expect(destinationFor({ path, explorerToken: 'abc.def' })).toBe(expected);
    });

    it.each([
        '//example.com',
        '\\\\example.com',
        '/\\example.com',
        'https://example.com',
        'javascript:alert(1)',
        'http://['
    ])('Should go to the overview for %s', (path) => {
        expect(destinationFor({ path })).toBe(`${ORIGIN}/overview`);
    });

    it('Should keep explorerToken when going to the overview instead', () => {
        expect(destinationFor({ path: '//example.com', explorerToken: 'abc.def' }))
            .toBe(`${ORIGIN}/overview?explorerToken=abc.def`);
    });

    it.each([
        ['.example.com', `${ORIGIN}/.example.com`],
        ['@example.com', `${ORIGIN}/@example.com`],
        [':1@example.com', `${ORIGIN}/:1@example.com`],
        ['/.//example.com', `${ORIGIN}//example.com`]
    ])('Should stay on the current origin for %s', (path, expected) => {
        expect(destinationFor({ path })).toBe(expected);
    });
});
