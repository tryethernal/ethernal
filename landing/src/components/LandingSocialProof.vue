<template>
    <section class="landing-section">
        <v-container style="max-width: 1200px;">
            <div class="text-center mb-14" style="max-width: 700px; margin: 0 auto;">
                <h2 class="font-heading mb-4" :style="{ fontSize: 'clamp(1.8rem, 4vw, 2.8rem)', fontWeight: 700, color: 'var(--text-primary)', letterSpacing: '-0.02em' }">
                    Trusted by <span class="gradient-text">teams building on EVM</span>
                </h2>
                <p :style="{ color: 'var(--text-secondary)', maxWidth: '560px', margin: '0 auto', lineHeight: 1.7, fontSize: '1.05rem' }">
                    See how organizations are using Ethernal to power their blockchain infrastructure.
                </p>
            </div>

            <v-row>
                <v-col
                    v-for="testimonial in testimonials"
                    :key="testimonial.name"
                    cols="12"
                    md="4"
                >
                    <div class="testimonial-card">
                        <p class="testimonial-quote">
                            "{{ testimonial.quote }}"
                        </p>
                        <div class="d-flex align-center ga-4 mt-auto">
                            <picture>
                                <source :srcset="testimonial.avatarWebp" type="image/webp" />
                                <img
                                    :src="testimonial.avatar"
                                    :alt="testimonial.name"
                                    class="testimonial-avatar"
                                    width="48"
                                    height="48"
                                    loading="lazy"
                                    decoding="async"
                                />
                            </picture>
                            <div>
                                <div :style="{ color: 'var(--text-primary)', fontSize: '15px', fontWeight: 600 }">{{ testimonial.name }}</div>
                                <div :style="{ color: 'var(--text-muted)', fontSize: '13px' }">{{ testimonial.role }}</div>
                            </div>
                        </div>
                    </div>
                </v-col>
            </v-row>
        </v-container>
    </section>
</template>

<script setup>
const testimonials = [
    {
        quote: 'Ethernal is exactly what we needed for our L2. Set up took 10 minutes and our community had a fully branded explorer the same day.',
        name: 'Alex C.',
        role: 'CTO, DeFi Protocol',
        avatar: '/avatars/alex.png',
        avatarWebp: '/avatars/alex.webp'
    },
    {
        quote: 'We replaced our custom-built explorer with Ethernal. The transaction tracing alone saved our team hours of debugging every week.',
        name: 'Sarah K.',
        role: 'Lead Engineer, Web3 Startup',
        avatar: '/avatars/sarah.png',
        avatarWebp: '/avatars/sarah.webp'
    },
    {
        quote: 'The self-hosted option was the deciding factor. We run it on our own infra with Docker and have full control over our data.',
        name: 'James P.',
        role: 'DevOps, Enterprise Chain',
        avatar: '/avatars/james.png',
        avatarWebp: '/avatars/james.webp'
    }
];
</script>

<style scoped>
.testimonial-card {
    background: var(--glass-bg);
    backdrop-filter: blur(12px);
    border: 1px solid var(--border-subtle);
    border-radius: 16px;
    padding: 32px;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 24px;
    transition: border-color 0.3s;
}

.testimonial-card:hover {
    border-color: rgba(61, 149, 206, 0.3);
}

.testimonial-quote {
    color: var(--text-secondary);
    font-size: 15px;
    line-height: 1.75;
    font-style: italic;
    flex-grow: 1;
    margin: 0;
}

.testimonial-avatar {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    flex-shrink: 0;
    object-fit: cover;
    border: 2px solid var(--border-subtle);
}
</style>
