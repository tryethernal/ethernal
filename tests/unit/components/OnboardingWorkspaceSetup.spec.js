/**
 * @fileoverview Tests for OnboardingWorkspaceSetup: RPC check, Local Network Access messages and tracking.
 */
import OnboardingWorkspaceSetup from '@/components/OnboardingWorkspaceSetup.vue';
import flushPromises from 'flush-promises';

const stubs = ['v-tooltip'];

/**
 * Replaces navigator.permissions for the current test.
 * @param {object} permissions - Fake Permissions API object
 */
const setPermissions = (permissions) => Object.defineProperty(navigator, 'permissions', { value: permissions, configurable: true });

/**
 * Makes every permission query resolve to the given state.
 * @param {string} state - 'granted' | 'prompt' | 'denied'
 */
const stubPermission = (state) => setPermissions({ query: vi.fn().mockResolvedValue({ state }) });

/**
 * Mounts the component with an RPC URL and waits for its initial work.
 * @param {string} [rpc] - Initial RPC URL
 * @returns {Promise<object>} The mounted wrapper
 */
const mountSetup = async (rpc = 'http://127.0.0.1:8545') => {
    const wrapper = mount(OnboardingWorkspaceSetup, {
        props: { initialName: 'My workspace', initialRpc: rpc },
        global: { stubs }
    });
    await flushPromises();
    wrapper.vm.formValid = true;
    await flushPromises();
    return wrapper;
};

/**
 * Submits the setup form and waits for pending promises.
 * @param {object} wrapper - Mounted component wrapper
 */
const submit = async (wrapper) => {
    await wrapper.find('form').trigger('submit');
    await flushPromises();
};

const originalLocation = window.location;

/**
 * Returns the captured onboarding:rpc_check PostHog calls.
 * @returns {Array} Matching capture calls
 */
const rpcCheckEvents = () => window.posthog.capture.mock.calls.filter(([name]) => name === 'onboarding:rpc_check');

describe('OnboardingWorkspaceSetup.vue', () => {
    beforeEach(() => {
        vi.stubGlobal('location', { href: 'https://app.tryethernal.com/auth' });
        window.posthog.capture.mockClear();
        vi.spyOn(server, 'initRpcServer').mockReset();
    });

    afterEach(() => {
        delete navigator.permissions;
        vi.stubGlobal('location', originalLocation);
    });

    it('Should tell the user the browser is asking for access while the permission prompt is open', async () => {
        stubPermission('prompt');
        let answerPrompt;
        server.initRpcServer.mockReturnValueOnce(new Promise((resolve) => { answerPrompt = resolve; }));
        const wrapper = await mountSetup();

        await submit(wrapper);
        expect(wrapper.find('#lna-asking').exists()).toBe(true);
        expect(wrapper.find('#lna-asking').text()).toContain('Allow');

        answerPrompt({ networkId: 31337 });
        await flushPromises();
        expect(wrapper.find('#lna-asking').exists()).toBe(false);
    });

    it('Should not show the permission message for a remote RPC', async () => {
        stubPermission('prompt');
        server.initRpcServer.mockReturnValueOnce(new Promise(() => {}));
        const wrapper = await mountSetup('https://rpc.example.com');

        await submit(wrapper);
        expect(wrapper.find('#lna-asking').exists()).toBe(false);
    });

    it('Should explain how to unblock and offer the CLI when the browser blocks local network access', async () => {
        stubPermission('denied');
        server.initRpcServer.mockRejectedValueOnce(new Error('Failed to fetch'));
        const wrapper = await mountSetup();

        await submit(wrapper);

        const message = wrapper.find('#rpc-failure').text();
        expect(message).toContain('blocking');
        expect(message).toContain('Site settings');
        expect(message).toContain('icon at the left of the address bar');
        expect(message).not.toMatch(/padlock|lock icon/);
        expect(message).toContain('ethernal listen');
        expect(wrapper.text()).toContain('Continue Anyway');
        expect(rpcCheckEvents()).toEqual([['onboarding:rpc_check', expect.objectContaining({
            outcome: 'failed',
            reason: 'permission_denied',
            target_space: 'loopback',
            rpc_protocol: 'http',
            permission_before: 'denied',
            permission_after: 'denied'
        })]]);
    });

    it('Should say so when the permission prompt was dismissed without an answer', async () => {
        stubPermission('prompt');
        server.initRpcServer.mockRejectedValueOnce(new Error('Failed to fetch'));
        const wrapper = await mountSetup();

        await submit(wrapper);

        expect(wrapper.find('#rpc-failure').text()).toContain('Allow');
        expect(rpcCheckEvents()[0][1]).toMatchObject({ outcome: 'failed', reason: 'permission_not_granted', permission_before: 'prompt', permission_after: 'prompt' });
    });

    it('Should not blame the permission when it was granted but the node does not answer', async () => {
        stubPermission('granted');
        server.initRpcServer.mockRejectedValueOnce(new Error('Failed to fetch'));
        const wrapper = await mountSetup();

        await submit(wrapper);

        const message = wrapper.find('#rpc-failure').text();
        expect(message).not.toContain('blocking');
        expect(message).toContain('running');
        expect(message).toContain('ethernal listen');
        expect(rpcCheckEvents()[0][1]).toMatchObject({ outcome: 'failed', reason: 'unreachable' });
    });

    it('Should keep the generic failure (with CLI fallback) in browsers without the permission', async () => {
        setPermissions({ query: vi.fn().mockRejectedValue(new TypeError('invalid')) });
        server.initRpcServer.mockRejectedValueOnce(new Error('Failed to fetch'));
        const wrapper = await mountSetup();

        await submit(wrapper);

        expect(wrapper.find('#rpc-failure').text()).toContain('ethernal listen');
        expect(rpcCheckEvents()[0][1]).toMatchObject({ outcome: 'failed', reason: 'unreachable', permission_before: 'unsupported', permission_after: 'unsupported' });
    });

    it('Should track a successful check and move on', async () => {
        stubPermission('granted');
        server.initRpcServer.mockResolvedValueOnce({ networkId: 31337 });
        const wrapper = await mountSetup();

        await submit(wrapper);

        expect(server.initRpcServer).toHaveBeenCalledWith('http://127.0.0.1:8545');
        expect(wrapper.emitted()['workspace-info-ready'][0][0]).toMatchObject({ rpcServer: 'http://127.0.0.1:8545', networkId: 31337 });
        expect(rpcCheckEvents()).toEqual([['onboarding:rpc_check', expect.objectContaining({
            outcome: 'success',
            target_space: 'loopback',
            rpc_protocol: 'http',
            permission_before: 'granted'
        })]]);
        expect(JSON.stringify(window.posthog.capture.mock.calls)).not.toContain('127.0.0.1');
    });

    it('Should track when the user continues despite a failed check', async () => {
        stubPermission('denied');
        server.initRpcServer.mockRejectedValueOnce(new Error('Failed to fetch'));
        const wrapper = await mountSetup();
        await submit(wrapper);

        await wrapper.find('.continue-btn').trigger('click');

        expect(wrapper.emitted()['workspace-info-ready']).toBeTruthy();
        expect(window.posthog.capture).toHaveBeenCalledWith('onboarding:rpc_continue_anyway', { reason: 'permission_denied' });
    });

    it('Should explain that detection is blocked instead of saying no network was found', async () => {
        stubPermission('denied');
        vi.spyOn(server, 'searchForLocalChains').mockResolvedValueOnce([]);
        const wrapper = await mountSetup('');

        await wrapper.find('.detect-link').trigger('click');
        await flushPromises();

        expect(wrapper.find('.no-networks').text()).toContain('blocking');
        expect(wrapper.find('.no-networks').text()).not.toContain('No networks detected');
        expect(wrapper.find('.no-networks').text()).toContain('click Detect Networks again');
        expect(wrapper.find('.no-networks').text()).toContain('icon at the left of the address bar');
        expect(wrapper.find('.no-networks').text()).not.toMatch(/padlock|lock icon/);
        expect(wrapper.find('.no-networks').text()).not.toContain('edit the URL');
        expect(window.posthog.capture).toHaveBeenCalledWith('onboarding:rpc_detect', expect.objectContaining({ found: 0, reason: 'permission_denied' }));
    });

    it('Should keep the plain message when detection finds nothing and access is allowed', async () => {
        stubPermission('granted');
        vi.spyOn(server, 'searchForLocalChains').mockResolvedValueOnce([]);
        const wrapper = await mountSetup('');

        await wrapper.find('.detect-link').trigger('click');
        await flushPromises();

        expect(wrapper.find('.no-networks').text()).toContain('No networks detected');
    });

    it('Should tell the user to click Detect Networks again when the prompt was dismissed during detection', async () => {
        stubPermission('prompt');
        vi.spyOn(server, 'searchForLocalChains').mockResolvedValueOnce([]);
        const wrapper = await mountSetup('');

        await wrapper.find('.detect-link').trigger('click');
        await flushPromises();

        expect(wrapper.find('.no-networks').text()).toContain('Click Detect Networks again');
        expect(wrapper.find('.no-networks').text()).not.toContain('URL');
    });

    it('Should keep the edit-the-URL retry advice on the Continue step', async () => {
        stubPermission('denied');
        server.initRpcServer.mockRejectedValueOnce(new Error('Failed to fetch'));
        const wrapper = await mountSetup();

        await submit(wrapper);

        expect(wrapper.find('#rpc-failure').text()).toContain('edit the URL above');
    });

    it('Should not blame the permission for a stopped node when the page itself is served from localhost', async () => {
        vi.stubGlobal('location', { href: 'http://localhost:8080/auth' });
        stubPermission('denied');
        server.initRpcServer.mockRejectedValueOnce(new Error('Failed to fetch'));
        const wrapper = await mountSetup();

        await submit(wrapper);

        const message = wrapper.find('#rpc-failure').text();
        expect(message).not.toContain('blocking');
        expect(message).toContain('running');
        expect(rpcCheckEvents()[0][1]).toMatchObject({ outcome: 'failed', reason: 'unreachable', permission_before: 'unsupported' });
    });

    it('Should report no networks, not a permission problem, when detecting from a page served on localhost', async () => {
        vi.stubGlobal('location', { href: 'http://localhost:8080/auth' });
        stubPermission('denied');
        vi.spyOn(server, 'searchForLocalChains').mockResolvedValueOnce([]);
        const wrapper = await mountSetup('');

        await wrapper.find('.detect-link').trigger('click');
        await flushPromises();

        expect(wrapper.find('.no-networks').text()).toContain('No networks detected');
        expect(window.posthog.capture).toHaveBeenCalledWith('onboarding:rpc_detect', expect.objectContaining({ found: 0, reason: 'none' }));
    });
});
