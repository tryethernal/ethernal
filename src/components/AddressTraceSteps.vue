<template>
    <Trace-Steps-Table
        :loading="loading"
        :items="items"
        :total-items="totalItems"
        :no-data-text="errorMessage"
        :dense="dense"
        :highlight-address="address"
        @update:options="fetchAddressTraceSteps" />
</template>

/**
 * @fileoverview Address trace steps (internal transactions) component.
 * Displays a paginated table of internal transactions for an address.
 * @component AddressTraceSteps
 *
 * @prop {string} address - The Ethereum address to show internal transactions for
 * @prop {boolean} [dense] - Whether to use dense table styling
 */
<script setup>
import { ref } from 'vue';
import { inject } from 'vue';
import TraceStepsTable from './TraceStepsTable.vue';
import { timeoutMessage } from '@/lib/utils';

const props = defineProps({
    address: {
        type: String,
        required: true
    },
    dense: Boolean,
});

// State
const loading = ref(false);
const items = ref([]);
const totalItems = ref(0);
const errorMessage = ref();

const $server = inject('$server');

const fetchAddressTraceSteps = async ({ page, itemsPerPage }) => {
    loading.value = true;
    errorMessage.value = undefined;
    try {
        const { data } = await $server.getAddressInternalTransactions(props.address, page, itemsPerPage);
        items.value = data.items;
        totalItems.value = items.value.length == itemsPerPage ?
            (page * itemsPerPage) + 1 :
            page * itemsPerPage;
    } catch (error) {
        console.error('Error fetching address trace steps:', error);
        errorMessage.value = timeoutMessage(error);
        if (errorMessage.value)
            items.value = [];
    } finally {
        loading.value = false;
    }
};
</script>
