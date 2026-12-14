<!--
    @fileoverview Workspace setup step for onboarding wizard (private path).
    Collects workspace name, RPC URL, and chain. Validates RPC from browser.
    @component OnboardingWorkspaceSetup
    @emits workspace-info-ready - Emitted with { name, rpcServer, chain, networkId }
    @emits back - Emitted when user clicks back
-->
<template>
    <div class="workspace-setup">
        <div class="step-label">Step 2 of 4</div>
        <h2 class="step-title">Set up your workspace</h2>
        <p class="step-subtitle">Connect to your local or remote node. We'll detect the network automatically.</p>

        <v-alert type="warning" class="mb-4 safari-warning" v-if="isUsingSafari" density="compact">
            Safari blocks CORS requests to localhost. Use another browser to connect to a local chain.
        </v-alert>

        <div class="detect-row" v-if="!chainInfo">
            <a href="#" class="detect-link" @click.prevent="detectNetwork">Detect Networks</a>
            <v-tooltip location="top">
                <template v-slot:activator="{ props }">
                    <v-icon size="14" color="#64748b" v-bind="props">mdi-help-circle-outline</v-icon>
                </template>
                Sends RPC requests to 127.0.0.1 on http/ws ports 7545, 8545, 9545.
            </v-tooltip>
        </div>
        <ul v-if="detectedNetworks.length" class="detected-list">
            <li v-for="(address, idx) in detectedNetworks" :key="idx">
                {{ address }} <a href="#" class="detect-link" @click.prevent="rpcServer = address">Use</a>
            </li>
        </ul>
        <div v-if="noNetworks" class="no-networks">
            {{ detectReason ? detectMessages[detectReason] : 'No networks detected. Make sure your node is running on port 7545, 8545, or 9545.' }}
        </div>

        <v-form @submit.prevent="validate" v-model="formValid">
            <div class="field-group">
                <label class="field-label">Workspace Name</label>
                <v-text-field
                    v-model="workspaceName"
                    placeholder="e.g. My Dev Workspace"
                    variant="outlined"
                    rounded="lg"
                    density="comfortable"
                    :rules="[v => !!v || 'Name is required']"
                    :disabled="loading"
                    bg-color="rgba(255,255,255,0.03)"
                    hide-details="auto"
                />
            </div>

            <div class="field-group">
                <label class="field-label">RPC Server URL</label>
                <v-text-field
                    v-model="rpcServer"
                    placeholder="ws://localhost:8545"
                    variant="outlined"
                    rounded="lg"
                    density="comfortable"
                    :rules="[v => !!v || 'RPC URL is required', v => isUrlValid(v) || 'Must be a valid URL']"
                    :disabled="loading"
                    :error-messages="rpcError"
                    bg-color="rgba(255,255,255,0.03)"
                    hide-details="auto"
                />
            </div>

            <div class="field-group">
                <label class="field-label">Chain</label>
                <v-select
                    v-model="chain"
                    :items="availableChains"
                    item-title="name"
                    item-value="slug"
                    variant="outlined"
                    rounded="lg"
                    density="comfortable"
                    :disabled="loading"
                    bg-color="rgba(255,255,255,0.03)"
                    hide-details="auto"
                    class="onboarding-select"
                />
            </div>

            <v-slide-y-transition>
                <div v-if="chainInfo" class="chain-confirmed">
                    <v-icon size="16" color="#22C55E">mdi-check-circle</v-icon>
                    <span>Connected — Network ID: {{ chainInfo.networkId }}</span>
                </div>
            </v-slide-y-transition>

            <div v-if="permissionPending" id="lna-asking" class="lna-asking" role="status">
                <v-icon size="16" color="#3D95CE">mdi-information-outline</v-icon>
                <span>Your browser is asking whether Ethernal can connect to nodes on your computer. Choose <strong>Allow</strong> in the prompt near the address bar to continue.</span>
            </div>

            <v-slide-y-transition>
                <div v-if="failureReason" id="rpc-failure" class="cors-warning" role="alert">
                    <v-icon size="16" color="#F59E0B">mdi-alert</v-icon>
                    <span>
                        {{ failureMessages[failureReason] }}
                        <span class="cli-fallback">
                            Or skip the browser: install the <a href="https://github.com/tryethernal/ethernal-cli" target="_blank" rel="noopener">CLI</a>
                            (<code>npm install -g ethernal</code>) and run <code>ethernal listen</code> after signing up.
                        </span>
                    </span>
                </div>
            </v-slide-y-transition>

            <div class="step-actions">
                <button type="button" class="back-btn" @click="$emit('back')" :disabled="loading">
                    <v-icon size="16">mdi-arrow-left</v-icon> Back
                </button>
                <v-btn
                    color="#3D95CE"
                    size="large"
                    rounded="lg"
                    :type="failureReason ? 'button' : 'submit'"
                    :loading="loading"
                    :disabled="!formValid"
                    class="continue-btn"
                    @click="failureReason ? continueAnyway() : null"
                >
                    {{ failureReason ? 'Continue Anyway' : 'Continue' }}
                    <v-icon end>mdi-arrow-right</v-icon>
                </v-btn>
            </div>
        </v-form>
        <div class="setup-footer">
            Already have an account? <a href="#" class="wizard-link" @click.prevent="$emit('signin')">Sign in</a>
        </div>
    </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, inject } from 'vue';
import { useEnvStore } from '@/stores/env';
import { getAddressSpace, queryLnaPermission, classifyRpcFailure } from '@/lib/localNetworkAccess';

const props = defineProps({
    initialName: { type: String, default: '' },
    initialRpc: { type: String, default: '' }
});

const emit = defineEmits(['workspace-info-ready', 'back', 'signin']);

const envStore = useEnvStore();
const $server = inject('$server');

const workspaceName = ref(props.initialName);
const rpcServer = ref(props.initialRpc);
const chain = ref('ethereum');
const formValid = ref(false);
const loading = ref(false);
const rpcError = ref('');
const chainInfo = ref(null);
const failureReason = ref(null);
const permissionPending = ref(false);
const detectedNetworks = ref([]);
const noNetworks = ref(false);
const detectReason = ref(null);
const availableChains = ref([]);

const permissionMessages = {
    permission_denied: 'Your browser is blocking Ethernal from reaching your local network. Open Site settings for this page (click the icon at the left of the address bar), set Local network and Loopback network to Allow, then edit the URL above to try again.',
    permission_not_granted: 'Your browser asked to let Ethernal connect to your local network and it wasn\'t allowed. Edit the URL above to be asked again, and choose Allow.'
};

// Detect Networks has no URL to edit: the retry is clicking Detect Networks again.
const detectMessages = {
    permission_denied: 'Your browser is blocking Ethernal from reaching your local network. Open Site settings for this page (click the icon at the left of the address bar), set Local network and Loopback network to Allow, then click Detect Networks again.',
    permission_not_granted: 'Your browser asked to let Ethernal connect to your local network and it wasn\'t allowed. Click Detect Networks again to be asked again, and choose Allow.'
};

const failureMessages = {
    ...permissionMessages,
    unreachable: 'We couldn\'t reach a node at this address. Make sure it\'s running and accepts requests from this site (CORS). You can continue anyway, but syncing blocks from your browser needs this to work.',
    rpc_error: 'We couldn\'t validate this RPC. You can continue anyway but you might need to allow CORS requests if you want to sync blocks from your browser.'
};

/**
 * Sends a PostHog event when analytics is loaded.
 * @param {string} event - Event name
 * @param {Object} props - Event properties (never include the RPC URL, it can hold credentials)
 */
function track(event, props = {}) {
    if (window.posthog) window.posthog.capture(event, props);
}

onMounted(() => {
    availableChains.value = Object.values(envStore.chains).map((c) => ({
        name: c.name,
        slug: c.slug
    }));
});

const isUsingSafari = computed(() => !!window.GestureEvent);

function isUrlValid(url) {
    try {
        const parsed = new URL(url);
        return ['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol);
    } catch {
        return false;
    }
}

/**
 * Probes the usual local node ports. Triggered by a click, so the browser can show its
 * local network permission prompt; explains the prompt while it is open and says so
 * when access is blocked instead of reporting "no networks".
 */
async function detectNetwork() {
    noNetworks.value = false;
    detectReason.value = null;
    const permissionBefore = await queryLnaPermission('loopback');
    permissionPending.value = permissionBefore === 'prompt';
    try {
        const res = await $server.searchForLocalChains();
        detectedNetworks.value = res;
        if (!res.length) {
            noNetworks.value = true;
            const reason = classifyRpcFailure('loopback', await queryLnaPermission('loopback'));
            detectReason.value = reason === 'unreachable' ? null : reason;
        }
        track('onboarding:rpc_detect', {
            found: res.length,
            reason: res.length ? null : (detectReason.value || 'none'),
            permission_before: permissionBefore
        });
    } finally {
        permissionPending.value = false;
    }
}

/**
 * Checks the RPC from the browser. Triggered by a click, so the browser can show its
 * local network permission prompt (the request stays pending until the user answers).
 * Tracks the outcome and, on failure, the reason, so drop-off at this step is measurable.
 */
async function validate() {
    if (!formValid.value) return;
    loading.value = true;
    rpcError.value = '';
    chainInfo.value = null;
    failureReason.value = null;

    const space = getAddressSpace(rpcServer.value);
    const permissionBefore = await queryLnaPermission(space);
    permissionPending.value = permissionBefore === 'prompt';
    const eventProps = {
        target_space: space,
        rpc_protocol: new URL(rpcServer.value).protocol.slice(0, -1),
        permission_before: permissionBefore
    };

    try {
        const data = await $server.initRpcServer(rpcServer.value);
        chainInfo.value = data;
        track('onboarding:rpc_check', { ...eventProps, outcome: 'success' });

        emit('workspace-info-ready', {
            name: workspaceName.value,
            rpcServer: rpcServer.value,
            chain: chain.value,
            networkId: data.networkId || null
        });
    } catch {
        const permissionAfter = await queryLnaPermission(space);
        failureReason.value = classifyRpcFailure(space, permissionAfter);
        track('onboarding:rpc_check', {
            ...eventProps,
            outcome: 'failed',
            reason: failureReason.value,
            permission_after: permissionAfter
        });
    } finally {
        loading.value = false;
        permissionPending.value = false;
    }
}

function continueAnyway() {
    track('onboarding:rpc_continue_anyway', { reason: failureReason.value });
    emit('workspace-info-ready', {
        name: workspaceName.value,
        rpcServer: rpcServer.value,
        chain: chain.value,
        networkId: null
    });
}

watch(rpcServer, () => {
    failureReason.value = null;
});
</script>

<style scoped>
.step-label {
    font-size: 12px;
    color: #3D95CE;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    margin-bottom: 8px;
}

.step-title {
    font-size: 24px;
    font-weight: 700;
    color: #fff;
    margin-bottom: 6px;
}

.step-subtitle {
    font-size: 14px;
    color: #64748b;
    margin-bottom: 28px;
}

.detect-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 16px;
}

.detect-link {
    color: #3D95CE;
    font-size: 13px;
    text-decoration: none;
}

.detect-link:hover {
    text-decoration: underline;
}

.detected-list {
    list-style: none;
    padding: 0;
    margin: 0 0 16px;
    font-size: 13px;
    color: #94a3b8;
}

.detected-list li {
    padding: 4px 0;
}

.no-networks {
    font-size: 13px;
    color: #64748b;
    margin-bottom: 16px;
}

.field-group {
    margin-bottom: 20px;
}

.field-label {
    font-size: 13px;
    color: #94a3b8;
    display: block;
    margin-bottom: 6px;
    font-weight: 500;
}

.chain-confirmed {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    background: rgba(34, 197, 94, 0.08);
    border: 1px solid rgba(34, 197, 94, 0.2);
    border-radius: 8px;
    margin-bottom: 20px;
    color: #22C55E;
    font-size: 13px;
    font-weight: 500;
}

.cors-warning {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    background: rgba(245, 158, 11, 0.08);
    border: 1px solid rgba(245, 158, 11, 0.2);
    border-radius: 8px;
    margin-bottom: 20px;
    color: #F59E0B;
    font-size: 13px;
    font-weight: 500;
}

.lna-asking {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    background: rgba(61, 149, 206, 0.08);
    border: 1px solid rgba(61, 149, 206, 0.2);
    border-radius: 8px;
    margin-bottom: 20px;
    color: #5DAAE0;
    font-size: 13px;
    font-weight: 500;
}

.cli-fallback {
    display: block;
    margin-top: 6px;
    font-weight: 400;
}

.cli-fallback a {
    color: inherit;
    text-decoration: underline;
}

.step-actions {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 28px;
}

.action-btns {
    display: flex;
    gap: 8px;
}

.back-btn {
    background: none;
    border: none;
    color: #64748b;
    font-size: 13px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 8px 0;
    transition: color 0.2s;
}

.back-btn:hover:not(:disabled) {
    color: #94a3b8;
}

.back-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
}

.continue-btn {
    text-transform: none;
    font-weight: 600;
    letter-spacing: 0;
}

:deep(.v-field__input) {
    color: #fff !important;
}

:deep(.v-field__input::placeholder) {
    color: #64748b !important;
    opacity: 1 !important;
}

:deep(.v-field__append-inner .v-icon) {
    color: #64748b !important;
}

:deep(.onboarding-select .v-select__selection-text) {
    color: #fff !important;
}

.setup-footer {
    font-size: 13px;
    color: #475569;
    margin-top: 24px;
    text-align: center;
}

.wizard-link {
    color: #3D95CE;
    text-decoration: none;
}

.wizard-link:hover {
    text-decoration: underline;
}
</style>

<style>
.onboarding-select .v-field__append-inner .v-icon {
    color: #64748b !important;
}

.v-select__content .v-list {
    background: #1e293b !important;
    border: 1px solid #334155 !important;
    border-radius: 12px !important;
}

.v-select__content .v-list-item {
    color: #cbd5e1 !important;
}

.v-select__content .v-list-item:hover {
    background: rgba(61, 149, 206, 0.12) !important;
}

.v-select__content .v-list-item--active {
    background: rgba(61, 149, 206, 0.15) !important;
    color: #3D95CE !important;
}
</style>
