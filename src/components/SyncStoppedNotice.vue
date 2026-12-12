<!--
    Notice shown above every page of a public explorer that stopped syncing (unpaid trial ended or paid
    plan cancelled). Text only: no link, no button, no date. It is static text, not a live region or a modal.
    The bar follows the height of its text, so it wraps on narrow screens and with larger text.
-->
<template>
    <v-system-bar :height="height" class="sync-stopped-notice">
        <div ref="text">This explorer is not synchronizing blocks.</div>
    </v-system-bar>
</template>

/**
 * @fileoverview Public notice for an explorer that stopped syncing.
 * @component SyncStoppedNotice
 */
<script setup>
import { ref, watch, onBeforeUnmount } from 'vue';

const MIN_HEIGHT = 40;
const VERTICAL_PADDING = 20;

const text = ref(null);
const height = ref(MIN_HEIGHT);
let observer = null;

watch(text, (element) => {
    if (observer) observer.disconnect();
    if (!element || typeof ResizeObserver === 'undefined') return;
    // Vuetify's system bar needs a numeric height to offset the layout, so the bar's height follows the wrapped text
    observer = new ResizeObserver(() => {
        height.value = Math.max(MIN_HEIGHT, Math.ceil(element.getBoundingClientRect().height) + VERTICAL_PADDING);
    });
    observer.observe(element);
});

onBeforeUnmount(() => {
    if (observer) observer.disconnect();
});
</script>
<style>
/* Tonal warning, not the primary colour, so the text passes contrast (11.6:1 light, 11.0:1 dark) */
.sync-stopped-notice {
    background-color: #FDEBD9 !important;
    color: #4A2500 !important;
    border-bottom: 1px solid #F3C59A;
    font-size: 14px;
    line-height: 20px;
    font-weight: 500;
    text-align: left;
    white-space: normal;
}
.sync-stopped-notice.v-theme--dark {
    background-color: #3B2A14 !important;
    color: #FFE2BF !important;
    border-bottom-color: #5C4122;
}
</style>
