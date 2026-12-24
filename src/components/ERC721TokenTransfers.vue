<template>
    <Token-Transfers
        :transfers="transfers"
        :headers="headers"
        :loading="loading"
        :count="transferCount"
        :withCount="!!tokenId"
        :noDataText="errorMessage"
        :address="address"
        @update:options="getTransfers"
    />
</template>

/**
 * @fileoverview ERC-721 token transfers component.
 * Wrapper for TokenTransfers that fetches and displays NFT transfers
 * for a collection or specific token ID.
 * @component ERC721TokenTransfers
 *
 * @prop {string} address - The NFT contract address
 * @prop {string} [tokenId] - Optional token ID to filter transfers
 * @prop {Array} [headers] - Custom table headers configuration
 */
<script setup>
import { ref } from 'vue';
import { inject } from 'vue';
import TokenTransfers from './TokenTransfers.vue';
import { timeoutMessage, estimateRowCount } from '@/lib/utils';

const props = defineProps({
    address: {
        type: String,
        required: true
    },
    tokenId: {
        type: String,
        default: null
    },
    headers: {
        type: Array,
        default: () => [
            { title: 'Transaction Hash', key: 'transactionHash', sortable: false },
            { title: 'Method', key: 'methodDetails', sortable: false },
            { title: 'Block', key: 'blockNumber', sortable: true },
            { title: 'Age', key: 'timestamp', sortable: true },
            { title: 'From', key: 'src', sortable: false },
            { title: 'To', key: 'dst', sortable: false },
            { title: 'Token', key: 'token', sortable: false },
            { title: 'Amount', key: 'amount', sortable: false }
        ]
    }
});

// Inject server instance
const $server = inject('$server');

// Reactive state
const loading = ref(false);
const transfers = ref([]);
const transferCount = ref(0);
const errorMessage = ref();

// Methods
const getTransfers = async ({ page, itemsPerPage, sortBy } = {}) => {
    if (!page || !itemsPerPage || !sortBy || !sortBy.length) {
        return;
    }

    loading.value = true;
    errorMessage.value = undefined;
    try {
        const { data } = props.tokenId ?
            await $server.getErc721TokenTransfers(
                props.address,
                props.tokenId
            ) :
            await $server.getTokenTransfers(
                props.address,
                {
                    page,
                    itemsPerPage,
                    orderBy: sortBy[0].key,
                    order: sortBy[0].order
                }
            );

        transfers.value = data.items || [];
        // The collection endpoint gives no total
        transferCount.value = data.total || estimateRowCount(page, itemsPerPage, data.items?.length || 0);
    } catch (error) {
        console.error('Error fetching transfers:', error);
        errorMessage.value = timeoutMessage(error);
        if (errorMessage.value)
            transfers.value = [];
    } finally {
        loading.value = false;
    }
};
</script>
