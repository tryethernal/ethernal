/**
 * @fileoverview Tests for the TransactionTraceEmbedded component.
 * The embedded trace finds its explorer by host: the search endpoint no longer returns the admin user id
 * nor the workspace name, so the trace must load without them.
 */
import { VApp } from 'vuetify/components';
import { h } from 'vue';
import TransactionTraceEmbedded from '@/components/TransactionTraceEmbedded.vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { useExplorerStore } from '@/stores/explorer';

describe('TransactionTraceEmbedded.vue', () => {
    // The search endpoint no longer returns the admin user id nor the workspace name
    const explorer = {
        id: 1,
        name: 'My Explorer',
        workspace: { id: 12, public: true, storageEnabled: true }
    };

    it('Should load the transaction trace from the explorer found by host, without admin or workspace name', async () => {
        vi.spyOn(server, 'searchExplorer').mockResolvedValueOnce({ data: { explorer }});
        vi.spyOn(server, 'getTransaction').mockResolvedValueOnce({ data: { traceSteps: [] }});

        const wrapper = mount(VApp, {
            global: { plugins: [createTestingPinia({ stubActions: false })] },
            slots: { default: { render: () => h(TransactionTraceEmbedded, { hash: '0xabc' }) } }
        });
        await flushPromises();

        expect(server.searchExplorer).toHaveBeenCalledWith(window.location.host);
        expect(server.getTransaction).toHaveBeenCalledWith('0xabc');
        expect(useCurrentWorkspaceStore().id).toEqual(12);
        // The explorer is resolved by host: the page is a public explorer page
        expect(useExplorerStore().isPublicPage).toBe(true);
        expect(wrapper.text()).toContain('Trace not available.');
    });
});
