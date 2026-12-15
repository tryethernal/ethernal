/**
 * @fileoverview Follows the browser's Local Network Access permission for the current workspace's RPC server.
 * @module composables/useLocalNetworkPermission
 */
import { ref, watch, onBeforeUnmount } from 'vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { getAddressSpace, watchLnaPermission } from '@/lib/localNetworkAccess';

/**
 * Keeps a `permission` ref in sync with the Local Network Access permission that applies to the current workspace's
 * RPC server. The permission is only watched for a private workspace with browser sync on; otherwise (and in
 * browsers without the permission) it reads 'unsupported'. The listener is removed when the component unmounts.
 *
 * @returns {{ permission: import('vue').Ref<'granted'|'prompt'|'denied'|'unsupported'>, getWatchId: function(): number }}
 *   permission: the current state. getWatchId: id of the current watch, which changes whenever the watch is reset,
 *   so a caller with a pending request can tell its answer has become stale.
 */
export function useLocalNetworkPermission() {
    const currentWorkspaceStore = useCurrentWorkspaceStore();
    const permission = ref('unsupported');

    let stopWatching = null;
    let watchId = 0;

    /**
     * Removes the permission listener, resets the state, and invalidates pending permission reads.
     */
    function stop() {
        watchId++;
        if (stopWatching) stopWatching();
        stopWatching = null;
        permission.value = 'unsupported';
    }

    watch(
        () => [currentWorkspaceStore.public, currentWorkspaceStore.browserSyncEnabled, currentWorkspaceStore.rpcServer],
        async ([isPublic, browserSyncEnabled, rpcServer]) => {
            stop();
            if (isPublic || browserSyncEnabled !== true || !rpcServer) return;

            const id = watchId;
            const unsubscribe = await watchLnaPermission(getAddressSpace(rpcServer), state => {
                if (id === watchId) permission.value = state;
            });
            // Conditions changed while the permission was being read: drop this watcher
            if (id !== watchId) return unsubscribe();
            stopWatching = unsubscribe;
        },
        { immediate: true }
    );

    onBeforeUnmount(stop);

    return { permission, getWatchId: () => watchId };
}
