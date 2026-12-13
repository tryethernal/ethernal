'use strict';

/**
 * Lets a workspace have no network id.
 * A private workspace created while its node couldn't be reached has no known chain id: it is left empty (instead of
 * guessing Ethereum mainnet) until the browser reads the real id from the node.
 * Dropping NOT NULL only changes the column definition: no existing row is read or changed, and no backfill is done.
 */
module.exports = {
  async up (queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE workspaces ALTER COLUMN "networkId" DROP NOT NULL');
  },

  // Fails (and changes nothing) if a workspace without a network id exists: those rows are not touched
  async down (queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE workspaces ALTER COLUMN "networkId" SET NOT NULL');
  }
};
