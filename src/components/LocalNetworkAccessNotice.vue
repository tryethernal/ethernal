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
        <div v-if="permission === 'prompt'" class="mt-3">
            <v-btn
                id="lna-connect-button"
                color="primary"
                variant="flat"
                :loading="connecting"
                @click="connect"
            >Connect to local node</v-btn>
        </div>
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
import { ref, computed, watch, onBeforeUnmount, inject } from 'vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { getAddressSpace, watchLnaPermission, requestLnaPermission } from '@/lib/localNetworkAccess';

// Each message reads as reason, steps, ending. The ending is true because the permission is watched: see the
// watch on `permission` below, which restarts browser sync as soon as access is allowed.
const ENDING = 'Syncing resumes on its own.';
const messages = {
    denied: [
        'Your browser is blocking Ethernal from reaching your local network, so blocks from your node can\'t be synced and this dashboard stays empty.',
        'Open Site settings for this page (click the icon at the left of the address bar) and set Local network and Loopback network to Allow.',
        ENDING
    ].join(' '),
    prompt: [
        'Your browser hasn\'t allowed Ethernal to connect to nodes on your computer yet, so blocks can\'t be synced and this dashboard stays empty.',
        'Choose Allow in the prompt near the address bar. If there is no prompt, open Site settings for this page (click the icon at the left of the address bar) and set Local network and Loopback network to Allow.',
        ENDING
    ].join(' ')
};

const $server = inject('$server');
const currentWorkspaceStore = useCurrentWorkspaceStore();

const permission = ref('unsupported');
const connecting = ref(false);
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

// Once access goes from blocked or not-yet-allowed to granted, however it happens (the Connect button, the browser's
// prompt, Site settings), restart browser sync: its worker started before the permission existed, and its
// requests may have been refused. Reading 'granted' right after the notice was set up is not a change: sync is
// already running with access.
watch(permission, (state, previous) => {
    if (state !== 'granted' || (previous !== 'denied' && previous !== 'prompt')) return;
    currentWorkspaceStore.stopBrowserSync();
    currentWorkspaceStore.startBrowserSync();
    // The node can be read now: correct the network id saved while it couldn't be
    currentWorkspaceStore.refreshNetworkId($server);
});

/**
 * Click handler of the "Connect to local node" button (only shown while the permission is 'prompt').
 * Requests the local RPC from the page, in response to the click, so the browser shows its permission prompt.
 * Browser sync is restarted by the watch on `permission` once access is granted.
 */
async function connect() {
    const id = watchId;
    connecting.value = true;
    try {
        const state = await requestLnaPermission(currentWorkspaceStore.rpcServer);
        // Workspace or sync setting changed meanwhile: this answer is stale
        if (id !== watchId) return;
        permission.value = state;
    } finally {
        connecting.value = false;
    }
}

onBeforeUnmount(stop);
</script>

<style scoped>
.lna-sync-notice {
    margin-bottom: 16px;
}
</style>
