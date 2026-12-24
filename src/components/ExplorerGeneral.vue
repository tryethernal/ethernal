<template>
    <template v-if="justCreated">
        <v-card>
            <v-card-text>
                <v-progress-circular
                    class="mr-2"
                    indeterminate
                    size="16"
                    width="2"
                    color="primary"></v-progress-circular>
                Your subscription is being activated. The explorer will be ready soon.
            </v-card-text>
        </v-card>
    </template>
    <template v-else-if="explorer">
        <v-alert class="my-2 trial-alert" type="warning" variant="tonal" v-if="explorer.stripeSubscription && explorer.stripeSubscription.isTrialing">
            <div class="font-weight-bold">Your {{ explorer.stripeSubscription.stripePlan.name }} trial ends on {{ trialEndDate }}.</div>
            Add a payment method to keep syncing: {{ explorer.stripeSubscription.stripePlan.name }} is {{ formatPrice(explorer.stripeSubscription.stripePlan.price) }} / month from {{ trialEndDate }}. Without one, your explorer stays online but stops synchronizing blocks.
        </v-alert>
        <v-alert class="my-2 trial-alert" type="warning" variant="tonal" v-if="!explorer.stripeSubscription && explorer.syncStoppedAt">
            <div class="font-weight-bold">{{ explorer.syncStoppedReason == 'plan_ended' ? 'Your plan has ended.' : 'Your trial has ended.' }}</div>
            Your explorer is still online, but it is not synchronizing blocks. Choose a plan to resume syncing: the blocks you missed will be synced too, and your branding comes back on plans that include it.
        </v-alert>
        <v-alert class="my-2" text type="error" v-if="!explorer.stripeSubscription && !explorer.syncStoppedAt">
            This explorer is not active. To activate it, start a subscription.
        </v-alert>
        <div class="text-body-2 mt-4">
            <span class="text-caption">Explorer URL: <a :href="'//' + explorerDomain" target="_blank">{{ installUrl(explorerDomain) }}</a></span><br>
            <span class="text-caption">Workspace: {{ explorer.workspace.name }} - {{ shortRpcUrl(explorer.workspace.rpcServer) }} ({{ explorer.workspace.networkId }})</span>
        </div>
        <v-row class="mt-2">
            <v-col cols="6">
                <h4>Settings</h4>
                <Explorer-Settings :key="JSON.stringify(capabilities)" :explorer="explorer" @updated="() => loadExplorer(id)"/>
            </v-col>
            <v-col cols="6">
                <h4>Sync</h4>
                <Explorer-Sync :explorer="explorer" />
                <template v-if="!envStore.isSelfHosted">
                    <h4 class="mt-2">Billing</h4>
                    <Explorer-Billing :explorer="explorer" @updated="() => loadExplorer(id)" :sso="sso" />
                </template>
                <h4 class="mt-2">Domain Aliases</h4>
                <Explorer-Domains-List :key="JSON.stringify(capabilities)" :explorer="explorer" :disabled="!explorer.stripeSubscription || !explorer.stripeSubscription.stripePlan.capabilities.customDomain" @updated="() => loadExplorer(id)" />
            </v-col>
        </v-row>
        <v-row>
            <v-col>
                <h4>Branding</h4>
                <Explorer-Branding :key="JSON.stringify(capabilities)" :explorer="explorer" :disabled="!explorer.stripeSubscription || !explorer.stripeSubscription.stripePlan.capabilities.branding" @updated="() => loadExplorer(id)" />
            </v-col>
        </v-row>
        <v-row v-if="!sso">
            <v-col cols="6">
                <h4 class="text-error">Danger Zone</h4>
                <Explorer-Danger-Zone :key="JSON.stringify(capabilities)" :explorer="explorer" />
            </v-col>
        </v-row>
    </template>
    <template v-else>
        <v-skeleton-loader type="list-item-three-line"></v-skeleton-loader>
    </template>
</template>

/**
 * @fileoverview Explorer general settings page component.
 * Main configuration page for an explorer including settings, sync status, billing,
 * domains, branding, and danger zone sections.
 * @component ExplorerGeneral
 *
 * @prop {string|number} id - The explorer ID
 * @prop {boolean} [sso=false] - Whether user is authenticated via SSO
 */
<script setup>
import { ref, computed, watch, onBeforeUnmount, inject } from 'vue';
import { useRoute } from 'vue-router';
import { useEnvStore } from '../stores/env';
import { shortRpcUrl } from '../lib/utils';
import { installUrl } from '@/lib/installUrl';
import { formatPrice } from '@/lib/trialPlans';
import ExplorerSettings from './ExplorerSettings.vue';
import ExplorerSync from './ExplorerSync.vue';
import ExplorerBilling from './ExplorerBilling.vue';
import ExplorerDomainsList from './ExplorerDomainsList.vue';
import ExplorerBranding from './ExplorerBranding.vue';
import ExplorerDangerZone from './ExplorerDangerZone.vue';

const props = defineProps({
    id: {
        type: [String, Number],
        required: true
    },
    sso: {
        type: Boolean,
        default: false
    }
});

const explorer = ref(null);
const capabilities = ref({});
const refreshInterval = ref(null);
const explorerDomain = ref(null);

const envStore = useEnvStore();
const route = useRoute();
const $server = inject('$server');

function loadExplorer(id) {
    $server.getExplorer(id)
        .then(({ data }) => {
            explorer.value = data;
            if (explorer.value.stripeSubscription) {
                if (refreshInterval.value)
                    clearInterval(refreshInterval.value);
                capabilities.value = explorer.value.stripeSubscription.stripePlan.capabilities;
            }
            explorerDomain.value = explorer.value.domains.length ?
                explorer.value.domains[0].domain :
                window.location.hostname == 'app.tryethernal.com' ? `${explorer.value.slug}.tryethernal.com` : `${explorer.value.slug}.${envStore.mainDomain}`; // SaaS app is setup differently than self-hosted, so we have to rely on this workaround
        })
        .catch(console.log);
}

const trialEndDate = computed(() => {
    if (!explorer.value || !explorer.value.stripeSubscription)
        return '';
    return new Date(explorer.value.stripeSubscription.cycleEndsAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
});

const justCreated = computed(() => {
    if (!explorer.value)
        return false;
    return !explorer.value.stripeSubscription && route.query.status == 'success';
});

watch(() => props.id, (id) => {
    loadExplorer(id);
    if (route.query.status == 'success') {
        if (refreshInterval.value) clearInterval(refreshInterval.value);
        refreshInterval.value = setInterval(() => loadExplorer(id), 3000);
    }
}, { immediate: true });

onBeforeUnmount(() => {
    if (refreshInterval.value) clearInterval(refreshInterval.value);
});
</script>
<style>
/* The warning colour fails contrast as text on its own tint: keep the text high-emphasis */
.trial-alert {
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
}
</style>
