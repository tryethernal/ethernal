<template>
    <section class="cta-section">
        <div class="cta-glow"></div>
        <v-container style="max-width: 800px; position: relative; z-index: 1;" class="text-center">
            <h2 class="font-heading mb-5" :style="{ fontSize: 'clamp(2rem, 4vw, 3rem)', fontWeight: 700, color: 'var(--text-primary)', letterSpacing: '-0.02em' }">
                {{ title }}
            </h2>
            <p class="mb-10" :style="{ color: 'var(--text-secondary)', maxWidth: '520px', margin: '0 auto', lineHeight: 1.7, fontSize: '1.1rem' }">
                {{ subtitle }}
            </p>
            <div class="d-flex justify-center ga-4 flex-wrap">
                <v-btn
                    size="x-large"
                    class="btn-primary cta-btn"
                    :href="ctaUrl"
                    rounded="xl"
                    @click="trackCta('get_started')"
                >
                    {{ primaryLabel }}
                    <v-icon end size="18">mdi-arrow-right</v-icon>
                </v-btn>
                <v-btn
                    size="x-large"
                    class="btn-outline cta-btn"
                    href="https://doc.tryethernal.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    rounded="xl"
                    @click="trackCta('read_docs')"
                >
                    Read the Docs
                </v-btn>
            </div>
        </v-container>
    </section>
</template>

<script setup>
import { computed } from 'vue';

/**
 * @prop {string} chain - Chain slug passed to the app onboarding (public flow).
 * @prop {string} flow - Onboarding flow: 'public' (hosted public explorer) or 'private' (local dev workspace).
 * @prop {string} title - Section heading. Defaults to the public-explorer copy.
 * @prop {string} subtitle - Section sub-heading. Defaults to the public-explorer copy.
 * @prop {string} primaryLabel - Label of the primary button.
 * @prop {string} campaign - Optional utm_campaign. When set, utm_source=landing and utm_medium=footer_cta are added to the link.
 */
const props = defineProps({
    chain: { type: String, default: '' },
    flow: { type: String, default: 'public' },
    title: { type: String, default: 'Ready to launch your explorer?' },
    subtitle: { type: String, default: 'Deploy a fully-featured block explorer for your EVM chain in under 5 minutes. No credit card required.' },
    primaryLabel: { type: String, default: 'Get Started Free' },
    campaign: { type: String, default: '' }
});

const ctaUrl = computed(() => {
    let url = `${__APP_URL__}/auth?flow=${props.flow}`;
    if (props.chain) url += `&chain=${props.chain}`;
    if (props.campaign) url += `&utm_source=landing&utm_medium=footer_cta&utm_campaign=${encodeURIComponent(props.campaign)}`;
    return url;
});

function trackCta(ctaType) {
    if (window.posthog) window.posthog.capture('landing:cta_click', {
        cta_type: ctaType,
        cta_position: 'footer_cta',
        flow: props.flow,
        chain: props.chain || null
    });
}
</script>

<style scoped>
.cta-section {
    padding: 120px 0;
    position: relative;
    overflow: hidden;
    border-top: 1px solid var(--drawer-divider);
}

.cta-glow {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: 700px;
    height: 500px;
    background: radial-gradient(circle at center, rgba(61, 149, 206, 0.15) 0%, transparent 60%);
    pointer-events: none;
}

.cta-btn {
    padding: 14px 32px !important;
    font-size: 16px !important;
    height: auto !important;
    min-height: 56px !important;
}
</style>
