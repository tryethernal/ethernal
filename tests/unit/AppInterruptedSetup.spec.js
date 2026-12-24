/**
 * @fileoverview Tests for where the app sends a signed-in user who has no workspace yet, for instance a
 * self-hosted admin who stopped the setup before creating the explorer.
 */
import App from '@/App.vue';
import { useEnvStore } from '@/stores/env';

vi.mock('vue-router', () => ({ useRoute: () => ({ path: window.location.pathname, query: {} }) }));
vi.mock('@metamask/detect-provider', () => ({ default: vi.fn().mockResolvedValue(null) }));

const ORIGIN = 'https://ethernal.test';
const HOST = 'ethernal.test';
const WORKSPACE = { id: 1, name: 'My Explorer', public: true };

const location = { assign: vi.fn(), replace: vi.fn() };

/**
 * Loads the app on an address, then follows its full page redirects like a browser would.
 * @param {string} path - Address opened first
 * @param {Object} options
 * @param {boolean} options.selfHosted - Whether the app was built for a self-hosted install
 * @returns {Promise<string[]>} The addresses the app navigated to, at most five
 */
const visit = async (path, { selfHosted }) => {
    const visited = [];
    let pathname = path;
    while (pathname && visited.length < 5) {
        location.assign.mockClear();
        Object.assign(location, { origin: ORIGIN, host: HOST, pathname, search: '' });
        const pinia = createTestingPinia({ stubActions: false });
        useEnvStore(pinia).isSelfHosted = selfHosted;
        const wrapper = mount(App, { shallow: true, global: { plugins: [pinia], provide: { $pusher: { init: vi.fn() }}}});
        await flushPromises();
        wrapper.unmount();

        const next = location.assign.mock.calls[0]?.[0];
        pathname = next && new URL(next, ORIGIN).pathname;
        // The setup page is another app (see main.js): this one is never loaded there
        if (next) visited.push(pathname);
        if (pathname === '/setup') break;
    }
    return visited;
};

const signedIn = (currentWorkspace) => {
    localStorage.setItem('apiToken', 'session');
    server.getCurrentUser.mockResolvedValue({ data: { firebaseUserId: 'uid', currentWorkspace }});
};

beforeAll(() => vi.stubGlobal('location', location));
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    server.searchExplorer.mockResolvedValue({ data: {} });
    server.getCurrentUser = vi.fn();
});

describe('App.vue for a self-hosted user without a workspace', () => {
    it('Should go to the setup page after signing in', async () => {
        signedIn(null);

        expect(await visit('/overview', { selfHosted: true })).toEqual(['/setup']);
    });

    it('Should end on the setup page when opening the sign-in page', async () => {
        signedIn(null);

        expect(await visit('/auth', { selfHosted: true })).toEqual(['/overview', '/setup']);
    });
});

describe('App.vue sign-in that stays as it was', () => {
    it('Should keep a self-hosted user with an explorer in the app', async () => {
        signedIn(WORKSPACE);

        expect(await visit('/overview', { selfHosted: true })).toEqual([]);
        expect(await visit('/auth', { selfHosted: true })).toEqual(['/overview']);
    });

    it('Should keep a hosted user with a workspace in the app', async () => {
        signedIn(WORKSPACE);

        expect(await visit('/overview', { selfHosted: false })).toEqual([]);
        expect(await visit('/auth', { selfHosted: false })).toEqual(['/overview']);
    });

    it('Should send a hosted user without a workspace to the sign-in page', async () => {
        signedIn(null);

        expect(await visit('/overview', { selfHosted: false })).toEqual(['/auth']);
    });

    it('Should leave a hosted user without a workspace on the sign-in page', async () => {
        signedIn(null);

        expect(await visit('/auth', { selfHosted: false })).toEqual([]);
    });

    it('Should send a signed out self-hosted visitor to the sign-in page', async () => {
        server.getCurrentUser.mockRejectedValue({ response: { status: 401 } });

        expect((await visit('/overview', { selfHosted: true }))[0]).toEqual('/auth');
    });
});
