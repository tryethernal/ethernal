/**
 * @fileoverview ContractVerification model - stores contract verification metadata.
 * Contains compiler settings and links to source files.
 *
 * @module models/ContractVerification
 *
 * @property {number} id - Primary key
 * @property {number} workspaceId - Foreign key to workspace
 * @property {number} contractId - Foreign key to contract
 * @property {string} compilerVersion - Solidity compiler version
 * @property {string} evmVersion - Target EVM version
 * @property {number} runs - Optimizer runs
 * @property {Object} libraries - Linked library addresses
 * @property {boolean} [exactMatch] - Whether the compiled creation code, metadata hash included, equals the deployment data
 * @property {boolean} [partialMatch] - Partial verification. Null for older or unclassified records.
 * @property {boolean} [uncheckedConstructor] - Runtime comparison left inputs or immutable values unchecked.
 */

'use strict';
const {
  Model
} = require('sequelize');

module.exports = (sequelize, DataTypes) => {
  class ContractVerification extends Model {
    /**
     * Helper method for defining associations.
     * This method is not a part of Sequelize lifecycle.
     * The `models/index` file will call this method automatically.
     */
    static associate(models) {
        ContractVerification.belongsTo(models.Workspace, { foreignKey: 'workspaceId', as: 'workspace' });
        ContractVerification.belongsTo(models.Contract, { foreignKey: 'contractId', as: 'contract' });
        ContractVerification.hasMany(models.ContractSource, { foreignKey: 'contractVerificationId', as: 'sources' });
    }
  }
  ContractVerification.init({
    workspaceId: DataTypes.INTEGER,
    contractId: DataTypes.INTEGER,
    compilerVersion: DataTypes.STRING,
    evmVersion: DataTypes.STRING,
    contractName: DataTypes.STRING,
    runs: DataTypes.INTEGER,
    libraries: DataTypes.JSON,
    constructorArguments: DataTypes.TEXT,
    exactMatch: DataTypes.BOOLEAN,
    partialMatch: DataTypes.BOOLEAN,
    uncheckedConstructor: DataTypes.BOOLEAN,
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE
  }, {
    sequelize,
    modelName: 'ContractVerification',
    tableName: 'contract_verifications',
  });
  return ContractVerification;
};
