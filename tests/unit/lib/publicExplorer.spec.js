/**
 * @fileoverview Tests for the credentials chosen on a public explorer page: which pages count as public
 * explorer pages, and how a workspace request is made anonymous.
 */
import { isPublicExplorerPage, anonymizeWorkspaceRequest } from '@/lib/publicExplorer';

describe('isPublicExplorerPage', () => {
    it('Should be true when an explorer with a public workspace is loaded', () => {
        expect(isPublicExplorerPage({ id: 1, workspace: { public: true } })).toBe(true);
    });

    it('Should be false when no explorer is loaded', () => {
        expect(isPublicExplorerPage({ id: null, workspace: {} })).toBe(false);
    });

    it('Should be false for an explorer without workspace information (owner pages)', () => {
        expect(isPublicExplorerPage({ id: 1, workspace: {} })).toBe(false);
    });

    it('Should be false for a private workspace', () => {
        expect(isPublicExplorerPage({ id: 1, workspace: { public: false } })).toBe(false);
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
