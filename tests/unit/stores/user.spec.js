/**
 * @fileoverview Tests for the PostHog identity handling in the user store's updateUser(null) branch.
 * A logged-out page load must keep the anonymous id shared with the landing/blog (cross-subdomain cookie);
 * only an identified user being dropped (logout, expired session) resets the analytics identity.
 */
import { createPinia, setActivePinia } from 'pinia';

import { useEnvStore } from '@/stores/env';
import { useUserStore } from '@/stores/user';

/**
 * Installs a fake PostHog client on window.
 * @param {string|undefined} userState - Value returned for the '$user_state' property
 * @returns {{ reset: Function, get_property: Function }} The fake client
 */
const installPostHog = (userState) => {
    window.posthog = {
        reset: vi.fn(),
        identify: vi.fn(),
        get_property: vi.fn((key) => key === '$user_state' ? userState : undefined)
    };
    return window.posthog;
};

describe('user store updateUser(null)', () => {
    let store;

    beforeEach(() => {
        setActivePinia(createPinia());
        useEnvStore().hasAnalyticsEnabled = true;
        store = useUserStore();
    });

    afterEach(() => {
        delete window.posthog;
    });

    it('Should not reset PostHog when the visitor is anonymous', () => {
        const posthog = installPostHog('anonymous');

        store.updateUser(null);

        expect(posthog.get_property).toHaveBeenCalledWith('$user_state');
        expect(posthog.reset).not.toHaveBeenCalled();
    });

    it('Should not reset PostHog when the user state is unknown', () => {
        const posthog = installPostHog(undefined);

        store.updateUser(null);

        expect(posthog.reset).not.toHaveBeenCalled();
    });

    it('Should reset PostHog once when an identified user is dropped', () => {
        const posthog = installPostHog('identified');

        store.updateUser(null);

        expect(posthog.reset).toHaveBeenCalledTimes(1);
    });

    it('Should still clear the local session when the visitor is anonymous', () => {
        installPostHog('anonymous');
        localStorage.setItem('apiToken', 'token');

        store.updateUser(null);

        expect(localStorage.getItem('apiToken')).toBeNull();
    });

    it('Should not touch PostHog when analytics is disabled', () => {
        const posthog = installPostHog('identified');
        useEnvStore().hasAnalyticsEnabled = false;

        store.updateUser(null);

        expect(posthog.reset).not.toHaveBeenCalled();
    });
});
