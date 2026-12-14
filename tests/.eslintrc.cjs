module.exports = {
    root: true,
    env: {
        node: true,
        jest: true
    },
    parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module'
    },
    globals: {
        mount: 'readonly',
        createTestingPinia: 'readonly',
        flushPromises: 'readonly',
        server: 'readonly',
        pusher: 'readonly',
        fromWei: 'readonly',
        vi: 'readonly'
    }
}; 