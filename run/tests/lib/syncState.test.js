/**
 * @fileoverview Tests for lib/syncState: an explorer is frozen (no new L2 deposits) only when its plan has ended,
 * i.e. it carries the not-syncing marker and has no subscription.
 */

require('../mocks/models');

const { isExplorerSyncing } = require('../../lib/syncState');

const explorer = overrides => ({ shouldSync: true, syncStoppedAt: null, stripeSubscription: { id: 1 }, ...overrides });

describe('isExplorerSyncing', () => {
    it('Should be frozen when the marker is set and there is no subscription', () => {
        expect(isExplorerSyncing(explorer({ syncStoppedAt: new Date(), stripeSubscription: null }))).toBe(false);
    });

    it('Should not be frozen by sync being off alone (RPC auto-disable, manual stop)', () => {
        expect(isExplorerSyncing(explorer({ shouldSync: false }))).toBe(true);
    });

    it('Should not be frozen when there is no subscription but no marker either', () => {
        expect(isExplorerSyncing(explorer({ stripeSubscription: null }))).toBe(true);
    });

    it('Should count as syncing when there is a subscription, even if the marker is still set', () => {
        expect(isExplorerSyncing(explorer({ syncStoppedAt: new Date() }))).toBe(true);
    });

    it('Should not count a missing explorer as syncing', () => {
        expect(isExplorerSyncing(null)).toBe(false);
    });
});
