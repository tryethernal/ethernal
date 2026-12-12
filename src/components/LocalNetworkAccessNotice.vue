<template>
    <v-alert
        v-if="message"
        id="lna-sync-notice"
        class="lna-sync-notice"
        type="warning"
        variant="tonal"
        role="status"
        title="Ethernal can't sync from your local node"
    >
        {{ message }}
    </v-alert>
</template>

/**
 * @fileoverview Notice for a private workspace's dashboard when browser sync can't reach the local node because
 * the browser's Local Network Access permission is blocked or hasn't been granted yet.
 * Hidden on public explorers, when browser sync is off, when the permission is granted, when the node is not on
 * the local network and in browsers without the permission (Firefox, Safari). It follows the permission, so it
 * disappears as soon as access is allowed.
 * @component LocalNetworkAccessNotice
 */
<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { getAddressSpace, watchLnaPermission } from '@/lib/localNetworkAccess';

const messages = {
    denied: 'Your browser is blocking Ethernal from reaching your local network, so blocks from your node can\'t be synced and this dashboard stays empty. Open Site settings for this page (lock icon in the address bar), set Local network and Loopback network to Allow, then reload the page.',
    prompt: 'Your browser hasn\'t allowed Ethernal to connect to nodes on your computer yet, so blocks can\'t be synced and this dashboard stays empty. Choose Allow in the prompt near the address bar. If there is no prompt, open Site settings for this page (lock icon in the address bar), set Local network and Loopback network to Allow, then reload the page.'
};

const currentWorkspaceStore = useCurrentWorkspaceStore();

const permission = ref('unsupported');
const message = computed(() => messages[permission.value]);

let stopWatching = null;
let watchId = 0;

/**
 * Removes the permission listener, clears the notice, and invalidates pending permission reads.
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
</script>

<style scoped>
.lna-sync-notice {
    margin-bottom: 16px;
}
</style>
