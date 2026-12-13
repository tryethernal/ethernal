/**
 * @fileoverview Tests for the credentials chosen on a public explorer page: which pages count as public
 * explorer pages, and how a workspace request is made anonymous.
 */
import { createPinia, setActivePinia } from 'pinia';
import { useExplorerStore } from '@/stores/explorer';
import { isPublicExplorerPage, anonymizeWorkspaceRequest } from '@/lib/publicExplorer';

describe('isPublicExplorerPage', () => {
    beforeEach(() => setActivePinia(createPinia()));

    it('Should be true once the public explorer setup has marked the page', () => {
        const explorerStore = useExplorerStore();
        explorerStore.updateExplorer({ id: 1, workspace: { public: true } });
        explorerStore.markPublicPage();

        expect(isPublicExplorerPage(explorerStore)).toBe(true);
    });

    it('Should be false when nothing has marked the page, even if the store holds an explorer of a public workspace (owner pages)', () => {
        const explorerStore = useExplorerStore();
        explorerStore.updateExplorer({ id: 1, workspace: { public: true } });

        expect(isPublicExplorerPage(explorerStore)).toBe(false);
    });

    it('Should be false when no explorer store is given', () => {
        expect(isPublicExplorerPage(null)).toBe(false);
    });
});

describe('anonymizeWorkspaceRequest', () => {
    it('Should remove the Bearer token, the user id and the workspace name from the params', () => {
        const config = { headers: { Authorization: 'Bearer abc' }, params: { firebaseUserId: 'uid', workspace: 'ws', page: 2 } };

        expect(anonymizeWorkspaceRequest(config)).toBe(true);
        expect(config.params).toEqual({ page: 2 });
        expect(config.headers).toEqual({});
    });

    it('Should remove them from the data payload too', () => {
        const config = { headers: {}, data: { data: { firebaseUserId: null, workspace: null, address: '0x1' } } };

        expect(anonymizeWorkspaceRequest(config)).toBe(true);
        expect(config.data).toEqual({ data: { address: '0x1' } });
    });

    it('Should leave requests that are not workspace-scoped untouched', () => {
        const config = { headers: { Authorization: 'Bearer abc' }, data: { data: { token: 't', stripePlanSlug: 'p' } } };

        expect(anonymizeWorkspaceRequest(config)).toBe(false);
        expect(config.headers).toEqual({ Authorization: 'Bearer abc' });
        expect(config.data).toEqual({ data: { token: 't', stripePlanSlug: 'p' } });
    });
});
