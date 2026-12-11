/**
 * @fileoverview Jest config for the opt-in end-to-end checks in this folder.
 * Unlike the default config it has no setup file: Redis, queues and models are real.
 */
module.exports = {
    rootDir: '../..',
    testMatch: ['<rootDir>/tests/e2e/**/*.e2e.js'],
    testTimeout: 60000,
    forceExit: true
};
