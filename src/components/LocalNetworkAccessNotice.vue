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
import { ref, computed } from 'vue';
import { useCurrentWorkspaceStore } from '@/stores/currentWorkspace';
import { requestLnaPermission } from '@/lib/localNetworkAccess';
import { useLocalNetworkPermission } from '@/composables/useLocalNetworkPermission';

// Each message reads as reason, steps, ending. The ending is true because browser sync restarts as soon as access
// is allowed: see the permission watch in RpcConnector.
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

const currentWorkspaceStore = useCurrentWorkspaceStore();

// Restarting browser sync when access is allowed is not done here: this notice only lives on the dashboard, so it
// would miss access allowed from another page. RpcConnector, which stays mounted, does it.
const { permission, getWatchId } = useLocalNetworkPermission();
const connecting = ref(false);
const message = computed(() => messages[permission.value]);

/**
 * Click handler of the "Connect to local node" button (only shown while the permission is 'prompt').
 * Requests the local RPC from the page, in response to the click, so the browser shows its permission prompt.
 * Browser sync is restarted by RpcConnector once access is granted.
 */
async function connect() {
    const id = getWatchId();
    connecting.value = true;
    try {
        const state = await requestLnaPermission(currentWorkspaceStore.rpcServer);
        // Workspace or sync setting changed meanwhile: this answer is stale
        if (id !== getWatchId()) return;
        permission.value = state;
    } finally {
        connecting.value = false;
    }
}
</script>

<style scoped>
.lna-sync-notice {
    margin-bottom: 16px;
}
</style>
