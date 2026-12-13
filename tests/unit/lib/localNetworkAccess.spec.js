/**
 * @fileoverview Tests for the Local Network Access helpers (address space, permission query, failure classification).
 */
import { getAddressSpace, queryLnaPermission, watchLnaPermission, requestLnaPermission, classifyRpcFailure } from '@/lib/localNetworkAccess';

describe('localNetworkAccess', () => {
    const setPermissions = (permissions) => Object.defineProperty(navigator, 'permissions', { value: permissions, configurable: true });

    const originalLocation = window.location;
    const originalFetch = globalThis.fetch;
    const setPageUrl = (href) => vi.stubGlobal('location', { href });

    beforeEach(() => {
        setPageUrl('https://app.tryethernal.com/auth');
    });

    afterEach(() => {
        delete navigator.permissions;
        vi.stubGlobal('location', originalLocation);
    });

    describe('getAddressSpace', () => {
        it.each([
            ['http://localhost:8545', 'loopback'],
            ['ws://localhost:8545', 'loopback'],
            ['http://anvil.localhost:8545', 'loopback'],
            ['http://127.0.0.1:8545', 'loopback'],
            ['http://127.1.2.3:8545', 'loopback'],
            ['http://[::1]:8545', 'loopback'],
            ['http://192.168.1.20:8545', 'local'],
            ['http://10.0.0.5:8545', 'local'],
            ['http://172.16.4.4:8545', 'local'],
            ['http://169.254.1.1:8545', 'local'],
            ['http://[fd00::1]:8545', 'local'],
            ['ws://devbox.local:8545', 'local'],
            ['https://rpc.example.com', 'public'],
            ['http://8.8.8.8:8545', 'public'],
            ['not a url', null]
        ])('classifies %s as %s', (url, expected) => {
            expect(getAddressSpace(url)).toBe(expected);
        });
    });

    describe('queryLnaPermission', () => {
        it('queries loopback-network for loopback targets, never the legacy combined name', async () => {
            const query = vi.fn().mockResolvedValue({ state: 'prompt' });
            setPermissions({ query });

            expect(await queryLnaPermission('loopback')).toBe('prompt');
            expect(query).toHaveBeenCalledTimes(1);
            expect(query).toHaveBeenCalledWith({ name: 'loopback-network' });
        });

        it('queries local-network for LAN targets', async () => {
            const query = vi.fn().mockResolvedValue({ state: 'denied' });
            setPermissions({ query });

            expect(await queryLnaPermission('local')).toBe('denied');
            expect(query).toHaveBeenCalledWith({ name: 'local-network' });
        });

        it('returns unsupported, without querying, for public targets', async () => {
            const query = vi.fn();
            setPermissions({ query });

            expect(await queryLnaPermission('public')).toBe('unsupported');
            expect(query).not.toHaveBeenCalled();
        });

        it.each([
            ['http://localhost:8080/auth'],
            ['http://127.0.0.1:8080/auth'],
            ['http://app.ethernal.localhost:8080/auth'],
            ['http://192.168.1.20:8080/auth'],
            ['http://explorer.local:8080/auth']
        ])('returns unsupported, without querying, when the page itself is on a local origin (%s)', async (href) => {
            const query = vi.fn().mockResolvedValue({ state: 'denied' });
            setPermissions({ query });
            setPageUrl(href);

            expect(await queryLnaPermission('loopback')).toBe('unsupported');
            expect(await queryLnaPermission('local')).toBe('unsupported');
            expect(query).not.toHaveBeenCalled();
        });

        it('returns unsupported when the browser does not know the permission name (Firefox, Safari)', async () => {
            setPermissions({ query: vi.fn().mockRejectedValue(new TypeError('not a valid PermissionName')) });

            expect(await queryLnaPermission('loopback')).toBe('unsupported');
        });

        it('returns unsupported when the Permissions API is missing', async () => {
            delete navigator.permissions;

            expect(await queryLnaPermission('loopback')).toBe('unsupported');
        });
    });

    describe('watchLnaPermission', () => {
        const fakeStatus = (state) => {
            const listeners = new Set();
            return {
                state,
                listeners,
                addEventListener: (type, listener) => listeners.add(listener),
                removeEventListener: (type, listener) => listeners.delete(listener)
            };
        };

        it('reports the current state, then every change, until stopped', async () => {
            const status = fakeStatus('prompt');
            const query = vi.fn().mockResolvedValue(status);
            setPermissions({ query });
            const onChange = vi.fn();

            const stop = await watchLnaPermission('loopback', onChange);
            expect(query).toHaveBeenCalledWith({ name: 'loopback-network' });
            expect(onChange).toHaveBeenLastCalledWith('prompt');

            status.state = 'granted';
            status.listeners.forEach(listener => listener());
            expect(onChange).toHaveBeenLastCalledWith('granted');

            stop();
            expect(status.listeners.size).toBe(0);
        });

        it('reports unsupported, without listening, when there is no permission to watch', async () => {
            setPermissions({ query: vi.fn().mockRejectedValue(new TypeError('not a valid PermissionName')) });
            const onChange = vi.fn();

            const stop = await watchLnaPermission('loopback', onChange);

            expect(onChange).toHaveBeenCalledTimes(1);
            expect(onChange).toHaveBeenCalledWith('unsupported');
            expect(() => stop()).not.toThrow();
        });
    });

    describe('requestLnaPermission', () => {
        /**
         * Stubs the permission query with the given state.
         * @param {'granted'|'prompt'|'denied'} state - Permission state to return
         */
        const stubState = (state) => setPermissions({ query: vi.fn().mockResolvedValue({ state, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });

        afterEach(() => vi.stubGlobal('fetch', originalFetch));

        it('Should request the node declaring its address space, without CORS, and return the new permission', async () => {
            const fetchMock = vi.fn().mockResolvedValue({});
            vi.stubGlobal('fetch', fetchMock);
            stubState('granted');

            const state = await requestLnaPermission('http://localhost:8545');

            expect(fetchMock).toHaveBeenCalledWith('http://localhost:8545/', { mode: 'no-cors', targetAddressSpace: 'loopback', signal: expect.any(AbortSignal) });
            expect(state).toBe('granted');
        });

        it('Should not wait for a slow node once the prompt is answered, and cancel the request', async () => {
            let signal;
            vi.stubGlobal('fetch', vi.fn().mockImplementation((_url, options) => {
                signal = options.signal;
                return new Promise(() => {});
            }));
            const status = { state: 'prompt', listeners: [], addEventListener: vi.fn((_e, l) => status.listeners.push(l)), removeEventListener: vi.fn() };
            setPermissions({ query: vi.fn().mockResolvedValue(status) });

            const pending = requestLnaPermission('http://localhost:8545');
            await vi.waitFor(() => expect(status.listeners).toHaveLength(1));
            status.state = 'granted';
            status.listeners.forEach(l => l());

            await expect(pending).resolves.toBe('granted');
            expect(signal.aborted).toBe(true);
        });

        it('Should declare the local address space for a node on the LAN', async () => {
            const fetchMock = vi.fn().mockResolvedValue({});
            vi.stubGlobal('fetch', fetchMock);
            stubState('granted');

            await requestLnaPermission('http://192.168.1.20:8545');

            expect(fetchMock).toHaveBeenCalledWith('http://192.168.1.20:8545/', { mode: 'no-cors', targetAddressSpace: 'local', signal: expect.any(AbortSignal) });
        });

        it('Should request a websocket RPC over http, and without credentials', async () => {
            const fetchMock = vi.fn().mockResolvedValue({});
            vi.stubGlobal('fetch', fetchMock);
            stubState('granted');

            await requestLnaPermission('ws://user:pass@localhost:8546/path');

            expect(fetchMock).toHaveBeenCalledWith('http://localhost:8546/path', { mode: 'no-cors', targetAddressSpace: 'loopback', signal: expect.any(AbortSignal) });
        });

        it('Should report the permission when the request fails because it was refused', async () => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
            stubState('denied');

            expect(await requestLnaPermission('http://localhost:8545')).toBe('denied');
        });

        it('Should report the permission as still not granted when the prompt was dismissed', async () => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
            stubState('prompt');

            expect(await requestLnaPermission('http://localhost:8545')).toBe('prompt');
        });
    });

    describe('classifyRpcFailure', () => {
        it.each([
            ['loopback', 'denied', 'permission_denied'],
            ['local', 'denied', 'permission_denied'],
            ['loopback', 'prompt', 'permission_not_granted'],
            ['loopback', 'granted', 'unreachable'],
            ['loopback', 'unsupported', 'unreachable'],
            ['public', 'unsupported', 'rpc_error']
        ])('%s target with permission %s is %s', (space, permission, expected) => {
            expect(classifyRpcFailure(space, permission)).toBe(expected);
        });
    });
});
