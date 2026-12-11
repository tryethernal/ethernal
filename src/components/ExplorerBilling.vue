<template>
    <v-card class="flex-grow-1">
        <Update-Explorer-Plan-Modal ref="updateExplorerPlanModal" />
        <Explorer-Quota-Management-Modal ref="explorerQuotaManagementModal" />
        <v-card-text v-if="explorer.stripeSubscription">
            <div>
                Plan: <b>{{ explorer.stripeSubscription.stripePlan.name }}</b>
                <template v-if="planPrice > 0"> &middot; {{ formatPrice(planPrice) }} / month</template>
            </div>
            <div>
                Status: <b :class="{'success--text': activeSubscription, 'warning--text': pendingCancelation }">{{ formattedExplorerStatus }}</b>
                <template v-if="(trial || trialWithCard || pendingCancelation) && endDate"> &middot; ends {{ endDate }}</template>
            </div>
            <div v-if="trial && planPrice > 0">
                First charge: {{ formatPrice(planPrice) }} on {{ endDate }}, if a payment method is added
            </div>
            <div v-else-if="trialWithCard && planPrice > 0">
                First charge: {{ formatPrice(planPrice) }} on {{ endDate }}
            </div>
            <div>
                Monthly Transaction Quota:
                <template v-if="explorer.stripeSubscription.cycleEndsAt">
                    <b>{{ explorer.stripeSubscription.transactionQuota.toLocaleString() }} / {{ transactionQuota > 0 ? transactionQuota.toLocaleString() : '&#8734;' }}</b> <template v-if="explorer.stripeSubscription.cycleEndsAt > 0">(Resetting {{ $dt.format(explorer.stripeSubscription.cycleEndsAt, 'MMM. d') }})</template><template v-if="activeSubscription && hasTxLimit"> | <a href="#" @click="openExplorerQuotaManagementModal()">Manage Quota</a></template>
                </template>
                <template v-else><b>Unlimited</b></template>
            </div>
            <v-btn v-if="!sso" class="mt-2" color="primary" @click="openUpdateExplorerPlanModal()">Update Plan</v-btn>
            <v-btn class="mt-2 ml-2" v-if="trial && !sso" :loading="stripePortalLoading" color="primary" @click="openStripePortal()">Add Payment Method</v-btn>
        </v-card-text>
        <v-card-text v-else>
            <v-btn color="primary" @click="openUpdateExplorerPlanModal()">Choose a Plan</v-btn>
        </v-card-text>
    </v-card>
</template>

/**
 * @fileoverview Explorer billing component.
 * Displays subscription status, plan management, and quota usage.
 * @component ExplorerBilling
 *
 * @prop {Object} explorer - The explorer data object
 * @prop {boolean} [sso=false] - Whether user is authenticated via SSO
 * @emits updated - Emitted when billing settings change
 */
<script setup>
import { ref, computed, inject } from 'vue';
import { formatPrice } from '../lib/trialPlans';
import UpdateExplorerPlanModal from './UpdateExplorerPlanModal.vue';
import ExplorerQuotaManagementModal from './ExplorerQuotaManagementModal.vue';

const props = defineProps({
  explorer: { type: Object, required: true },
  sso: { type: Boolean, default: false }
});
const emit = defineEmits(['updated']);

const updateExplorerPlanModal = ref(null);
const explorerQuotaManagementModal = ref(null);
const stripePortalLoading = ref(false);

const $server = inject('$server');

const transactionQuota = computed(() => {
  if (!props.explorer || !props.explorer.stripeSubscription)
    return 0;
  return props.explorer.stripeSubscription.stripeQuotaExtension
    ? props.explorer.stripeSubscription.stripePlan.capabilities.txLimit + props.explorer.stripeSubscription.stripeQuotaExtension.quota
    : props.explorer.stripeSubscription.stripePlan.capabilities.txLimit;
});

const trial = computed(() => props.explorer.stripeSubscription && props.explorer.stripeSubscription.status === 'trial');
const trialWithCard = computed(() => props.explorer.stripeSubscription && props.explorer.stripeSubscription.status === 'trial_with_card');
const activeSubscription = computed(() => props.explorer.stripeSubscription && props.explorer.stripeSubscription.status === 'active');
const pendingCancelation = computed(() => props.explorer.stripeSubscription && props.explorer.stripeSubscription.status === 'pending_cancelation');
const hasTxLimit = computed(() => {
  return props.explorer.stripeSubscription.stripePlan.capabilities.txLimit && props.explorer.stripeSubscription.stripePlan.capabilities.txLimit > 0;
});

const planPrice = computed(() => props.explorer.stripeSubscription ? props.explorer.stripeSubscription.stripePlan.price : 0);
const endDate = computed(() => {
  const subscription = props.explorer.stripeSubscription;
  if (!subscription || !subscription.cycleEndsAt || new Date(subscription.cycleEndsAt).getTime() <= 0) return null;
  return new Date(subscription.cycleEndsAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
});

const formattedExplorerStatus = computed(() => {
  if (activeSubscription.value) return 'Active';
  else if (pendingCancelation.value) return 'Pending Cancelation';
  else if (trial.value || trialWithCard.value) return 'Trial';
  else return 'N/A';
});

function openStripePortal() {
  stripePortalLoading.value = true;
  $server.createStripePortalSession(`http://${document.location.host}/explorers/${props.explorer.id}`)
    .then(({ data }) => document.location.href = data.url)
    .catch(() => stripePortalLoading.value = false);
}

function openUpdateExplorerPlanModal() {
  updateExplorerPlanModal.value.open({
    explorerId: props.explorer.id,
    currentPlanSlug: props.explorer.stripeSubscription && props.explorer.stripeSubscription.stripePlan.slug,
    pendingCancelation: pendingCancelation.value,
    isTrialing: trial.value || trialWithCard.value,
    cycleEndsAt: props.explorer.stripeSubscription && props.explorer.stripeSubscription.cycleEndsAt
  }).then(refresh => {
    if (refresh)
      emit('updated');
  });
}

function openExplorerQuotaManagementModal() {
  explorerQuotaManagementModal.value.open({
    explorerId: props.explorer.id,
    subscription: props.explorer.stripeSubscription
  }).then(() => emit('updated'));
}
</script>
