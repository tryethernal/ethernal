import path from 'path';
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// Snapshots contain formatted dates, and CI runs in Europe/Paris. Pin the zone before vitest
// spawns its workers (they inherit process.env) so the suite gives the same result on any machine.
process.env.TZ = 'Europe/Paris';

export default defineConfig({
    plugins: [vue()],
    test: {
        env: false,
        environment: 'jsdom',
        globals: true,
        globalSetup: ['./tests/globalSetup.js'],
        setupFiles: ['./tests/setup.js'],
        include: ['tests/**/*.spec.js'],
        exclude: ['run/**', 'node_modules/**'],
        server: {
            deps: {
                inline: ['vuetify', '@web3-onboard/wagmi', /@scalar\//]
            }
        }
    },
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src')
        },
        // As in vite.config.js: App.vue imports components without the .vue extension
        extensions: ['.mjs', '.js', '.ts', '.jsx', '.tsx', '.json', '.vue'],
        dedupe: ['vue']
    }
});
