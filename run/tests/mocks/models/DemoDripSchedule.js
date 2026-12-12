/**
 * @fileoverview Jest mock of the DemoDripSchedule model (one row per drip email to send).
 * Not connected to a database: each method is a bare jest.fn(), so tests choose what it resolves to.
 * Loaded through ./index.js, which replaces models/index.js.
 * @module tests/mocks/models/DemoDripSchedule
 */

const DemoDripSchedule = {
    bulkCreate: jest.fn(),
    findAll: jest.fn(),
    findByPk: jest.fn(),
    update: jest.fn()
};

module.exports = { DemoDripSchedule };
