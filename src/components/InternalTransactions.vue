<template>
    <v-container fluid>
        <h2 class="text-h6 font-weight-medium">Contract Internal Transactions</h2>
        <v-divider class="my-4"></v-divider>
        <v-card>
            <v-card-text>
                <Trace-Steps-Table
                    :loading="loading"
                    :items="items"
                    :total-items="totalItems"
                    :no-data-text="errorMessage"
                    :dense="dense"
                    @update:options="fetchWorkspaceTraceSteps" />
            </v-card-text>
        </v-card>
    </v-container>
</template>

<script setup>
import { ref } from 'vue';
import { inject } from 'vue';
import TraceStepsTable from './TraceStepsTable.vue';
import { timeoutMessage } from '@/lib/utils';

defineProps({
    dense: Boolean,
});

// State
const loading = ref(false);
const items = ref([]);
const totalItems = ref(0);
const errorMessage = ref();
const $server = inject('$server');

const fetchWorkspaceTraceSteps = async ({ page, itemsPerPage }) => {
    loading.value = true;
    errorMessage.value = undefined;
    try {
        const { data } = await $server.getWorkspaceTransactionTraceSteps({ page, itemsPerPage });
        items.value = data.items;
        totalItems.value = items.value.length == itemsPerPage ?
            (page * itemsPerPage) + 1 :
            page * itemsPerPage;
    } catch (error) {
        console.error('Error fetching trace steps:', error);
        errorMessage.value = timeoutMessage(error);
        if (errorMessage.value)
            items.value = [];
    } finally {
        loading.value = false;
    }
};
</script>
