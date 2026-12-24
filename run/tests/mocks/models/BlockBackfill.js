/**
 * @fileoverview BlockBackfill model mock.
 */
const BlockBackfill = {
    findOne: jest.fn(),
    findOrCreate: jest.fn(),
    update: jest.fn(),
    destroy: jest.fn()
};

module.exports = { BlockBackfill };
