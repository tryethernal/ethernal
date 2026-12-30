/**
 * @fileoverview Tests for what the app does on /auth when a sign-in was started on a demo explorer.
 */
import App from '@/App.vue';
import { useUserStore } from '@/stores/user';

vi.mock('vue-router', () => ({ useRoute: () => ({ path: '/auth', query: {} }) }));
vi.mock('@metamask/detect-provider', () => ({ default: vi.fn().mockResolvedValue(null) }));

const ORIGIN = 'https://app.ethernal.test';
const HOST = 'app.ethernal.test';

const location = { assign: vi.fn(), replace: vi.fn() };

/**
 * Loads the app on an /auth address.
 * @param {string} search - Query string of the address
 * @returns {Promise<void>}
 */
const openAuth = async (search) => {
    Object.assign(location, { origin: ORIGIN, host: HOST, pathname: '/auth', search });
    mount(App, { shallow: true, global: { plugins: [createTestingPinia({ stubActions: false })] } });
    await flushPromises();
};

const signedOut = () => server.getCurrentUser.mockRejectedValue({ response: { status: 401 } });
const signedInAs = (firebaseUserId, currentWorkspace) => server.getCurrentUser.mockResolvedValue({ data: { firebaseUserId, currentWorkspace } });
const session = () => localStorage.getItem('apiToken');

beforeAll(() => vi.stubGlobal('location', location));
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    server.searchExplorer.mockResolvedValue({ data: {} });
    server.exchangeSigninHandoff = vi.fn().mockResolvedValue({ data: { token: 'new-session', firebaseUserId: 'uid-b' } });
    server.getCurrentUser = vi.fn();
});

describe('App.vue sign-in hand-off', () => {
    it('opens the existing sign-in or signup dialog for a signed-out email recipient', async () => {
        signedOut();
        const open = vi.fn();
        Object.assign(location, { origin: ORIGIN, host: HOST, pathname: '/', search: '?explorerToken=demo.token' });
        mount(App, { shallow: true, global: {
            plugins: [createTestingPinia({ stubActions: false })],
            stubs: {
                VApp: { template: '<div><slot /></div>' },
                DemoExplorerMigrationModal: { template: '<div />', methods: { open } }
            }
        } });
        await flushPromises();
        expect(open).toHaveBeenCalledWith('demo.token');
        expect(location.assign).not.toHaveBeenCalled();
    });

    it('Should save the new session and go to the page when nobody is signed in', async () => {
        signedOut();

        await openAuth('?handoff=1&path=%2Fexplorers%2F7');

        expect(session()).toEqual('new-session');
        expect(location.replace).toHaveBeenCalledWith(`${ORIGIN}/explorers/7`);
        expect(location.assign).not.toHaveBeenCalled();
    });

    it('Should replace a session that is no longer valid', async () => {
        localStorage.setItem('apiToken', 'old-session');
        signedOut();

        await openAuth('?handoff=1&path=%2Fexplorers%2F7');

        expect(session()).toEqual('new-session');
        expect(location.replace).toHaveBeenCalledWith(`${ORIGIN}/explorers/7`);
    });

    it('Should keep the session of the same account and go to the page', async () => {
        localStorage.setItem('apiToken', 'old-session');
        signedInAs('uid-b');

        await openAuth('?handoff=1&path=%2Fexplorers%2F7');

        expect(session()).toEqual('old-session');
        expect(useUserStore().updateUser).not.toHaveBeenCalled();
        expect(location.replace).toHaveBeenCalledWith(`${ORIGIN}/explorers/7`);
    });

    it('Should switch from a different account to the one that just signed in', async () => {
        localStorage.setItem('apiToken', 'old-session');
        signedInAs('uid-a');

        await openAuth('?handoff=1&path=%2Ftransactions&explorerToken=demo.token');

        expect(useUserStore().updateUser.mock.calls).toEqual([[null], [{ apiToken: 'new-session' }]]);
        expect(session()).toEqual('new-session');
        expect(location.replace).toHaveBeenCalledWith(`${ORIGIN}/transactions?explorerToken=demo.token`);
    });

    it('Should exchange before loading the current user', async () => {
        signedOut();

        await openAuth('?handoff=1&path=%2Fexplorers%2F7');

        expect(server.exchangeSigninHandoff.mock.invocationCallOrder[0])
            .toBeLessThan(server.getCurrentUser.mock.invocationCallOrder[0]);
    });

    it('Should not leave the current origin', async () => {
        signedOut();

        await openAuth('?handoff=1&path=%2F%2Fexample.com');

        expect(location.replace).toHaveBeenCalledWith(`${ORIGIN}/overview`);
    });

    it('Should go to the overview, keeping only explorerToken, when the hand-off is refused and a user is signed in', async () => {
        localStorage.setItem('apiToken', 'old-session');
        server.exchangeSigninHandoff.mockRejectedValue({ response: { status: 401 } });
        signedInAs('uid-a');

        await openAuth('?handoff=1&path=%2Ftransactions&explorerToken=demo.token');

        expect(session()).toEqual('old-session');
        expect(location.assign).toHaveBeenCalledWith(`${ORIGIN}/overview?explorerToken=demo.token`);
        expect(location.replace).not.toHaveBeenCalled();
    });

    it('Should stay on the sign-in form when the hand-off is refused and nobody is signed in', async () => {
        server.exchangeSigninHandoff.mockRejectedValue({ response: { status: 401 } });
        signedOut();

        await openAuth('?handoff=1&path=%2Fexplorers%2F7');

        expect(session()).toBeNull();
        expect(location.assign).not.toHaveBeenCalled();
        expect(location.replace).not.toHaveBeenCalled();
    });

    it('Should not switch accounts when the current user cannot be loaded for another reason', async () => {
        server.getCurrentUser.mockRejectedValueOnce({ response: { status: 500 } });
        server.getCurrentUser.mockResolvedValue({ data: { firebaseUserId: 'uid-a' } });

        await openAuth('?handoff=1&path=%2Fexplorers%2F7');

        expect(session()).not.toEqual('new-session');
        expect(location.replace).not.toHaveBeenCalled();
    });

    it('Should ignore apiToken in an old link', async () => {
        signedOut();

        await openAuth('?apiToken=from-the-address&path=%2Fexplorers%2F7');

        expect(server.exchangeSigninHandoff).not.toHaveBeenCalled();
        expect(session()).toBeNull();
        expect(location.assign).not.toHaveBeenCalled();
        expect(location.replace).not.toHaveBeenCalled();
    });

    it('Should drop the parameters of an old link when a user is signed in', async () => {
        localStorage.setItem('apiToken', 'old-session');
        signedInAs('uid-a', { id: 1 });

        await openAuth('?apiToken=from-the-address&path=%2Fexplorers%2F7');

        expect(session()).toEqual('old-session');
        expect(location.assign).toHaveBeenCalledWith(`${ORIGIN}/overview`);
    });
});
