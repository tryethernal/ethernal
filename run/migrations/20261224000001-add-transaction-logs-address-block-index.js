/**
 * @fileoverview Index for the events of a contract listed in block order.
 * Built CONCURRENTLY so that writes continue, hence no migration transaction.
 * The index may already have been built by hand: a valid one is left untouched. An invalid one is what a
 * failed concurrent build leaves behind, and IF NOT EXISTS would keep it, so it is dropped and rebuilt.
 * No migration turns transaction_logs into a hypertable, where CONCURRENTLY is not supported.
 * @module migrations/20261224000001-add-transaction-logs-address-block-index
 */

'use strict';

const INDEX = 'idx_transaction_logs_workspace_address_blocknumber';

module.exports = {
    /**
     * Creates the index, unless a valid one is already there.
     * @param {Object} queryInterface - Sequelize query interface
     * @returns {Promise<void>}
     * @throws {Error} If the index is still being built by another session
     */
    async up(queryInterface) {
        const [[leftover]] = await queryInterface.sequelize.query(
            `SELECT i.indisvalid AS valid,
                EXISTS (SELECT 1 FROM pg_stat_progress_create_index p WHERE p.relid = i.indrelid) AS building
            FROM pg_index i WHERE i.indexrelid = to_regclass('${INDEX}')`
        );

        if (leftover && !leftover.valid) {
            // An unfinished build is invalid too: the drop would wait for it, then remove the finished index
            if (leftover.building)
                throw new Error(`${INDEX} is still being built. Run the migration again once the build has finished.`);

            await queryInterface.sequelize.query(`DROP INDEX CONCURRENTLY IF EXISTS ${INDEX}`);
        }

        await queryInterface.sequelize.query(
            `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${INDEX} ON transaction_logs ("workspaceId", address, "blockNumber")`
        );
    },

    /**
     * Drops the index.
     * @param {Object} queryInterface - Sequelize query interface
     * @returns {Promise<void>}
     */
    async down(queryInterface) {
        await queryInterface.sequelize.query(`DROP INDEX CONCURRENTLY IF EXISTS ${INDEX}`);
    }
};

module.exports.config = { transaction: false };
