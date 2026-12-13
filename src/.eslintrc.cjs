module.exports = {
    extends: [
        'plugin:vue/base',
        'plugin:vuetify/base'
    ],
    rules: {
        'vue/multi-word-component-names': 'off',
        // Vuetify 2 leftovers that are not a pure rename (the fix changes rendering or event timing).
        // Kept visible as warnings until each one is reviewed.
        'vuetify/no-deprecated-colors': 'warn',
        'vuetify/no-deprecated-events': 'warn',
        'vuetify/no-deprecated-props': 'warn'
    },
    overrides: [
        {
            // Vue 3 evaluates v-if before v-for, and this v-if only reads the outer loop variable, so it is correct.
            // Wrapping it would break the v-if / v-else-if / v-else chain.
            files: ['components/ContractReadMethod.vue'],
            rules: {
                'vue/no-use-v-if-with-v-for': 'off'
            }
        }
    ]
}
