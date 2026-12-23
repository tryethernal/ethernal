jest.mock('../../../models/index.js', () => ({
    StripePlan: require('./StripePlan').StripePlan,
    StripeSubscription: require('./StripeSubscription').StripeSubscription,
    ExplorerDomain: require('./ExplorerDomain').ExplorerDomain,
    User: require('./User').User,
    Workspace: require('./Workspace').Workspace,
    Explorer: require('./Explorer').Explorer,
    Transaction: require('./Transaction').Transaction,
    Block: require('./Block').Block,
    ExplorerFaucet: require('./ExplorerFaucet').ExplorerFaucet,
    ExplorerV2Dex: require('./ExplorerV2Dex').ExplorerV2Dex,
    V2DexPair: require('./V2DexPair').V2DexPair,
    TransactionLog: require('./TransactionLog').TransactionLog,
    TransactionReceipt: require('./TransactionReceipt').TransactionReceipt,
    V2DexPoolReserve: require('./V2DexPoolReserve').V2DexPoolReserve,
    Contract: require('./Contract').Contract,
    TokenTransfer: require('./TokenTransfer').TokenTransfer,
    TokenTransferEvent: require('./TokenTransferEvent').TokenTransferEvent,
    OrbitBatch: require('./OrbitBatch').OrbitBatch,
    OrbitChainConfig: require('./OrbitChainConfig').OrbitChainConfig,
    OrbitDeposit: require('./OrbitDeposit').OrbitDeposit,
    OrbitWithdrawal: require('./OrbitWithdrawal').OrbitWithdrawal,
    OpChainConfig: require('./OpChainConfig').OpChainConfig,
    OpBatch: require('./OpBatch').OpBatch,
    OpOutput: require('./OpOutput').OpOutput,
    OpDeposit: require('./OpDeposit').OpDeposit,
    OpWithdrawal: require('./OpWithdrawal').OpWithdrawal,
    SentryPipelineRun: require('./SentryPipelineRun').SentryPipelineRun,
    DemoDripSchedule: require('./DemoDripSchedule').DemoDripSchedule,
    RpcHealthCheck: require('./RpcHealthCheck').RpcHealthCheck,
    BlockBackfill: require('./BlockBackfill').BlockBackfill,
    sequelize: {
        query: jest.fn().mockResolvedValue([]),
        transaction: jest.fn(cb => cb()),
        query: jest.fn(),
        literal: jest.fn(sql => sql)
    }
}));

const { User, user } = require('./User');
const { Workspace, workspace } = require('./Workspace');
const { Explorer, explorer } = require('./Explorer');
const { ExplorerV2Dex } = require('./ExplorerV2Dex');
const { StripeSubscription } = require('./StripeSubscription');
const { ExplorerDomain } = require('./ExplorerDomain');
const { StripePlan } = require('./StripePlan');
const { Transaction } = require('./Transaction');
const { Block } = require('./Block');
const { ExplorerFaucet } = require('./ExplorerFaucet');
const { V2DexPair } = require('./V2DexPair');
const { TransactionLog } = require('./TransactionLog');
const { TransactionReceipt } = require('./TransactionReceipt');
const { V2DexPoolReserve } = require('./V2DexPoolReserve');
const { Contract } = require('./Contract');
const { TokenTransfer } = require('./TokenTransfer');
const { TokenTransferEvent } = require('./TokenTransferEvent');
const { OrbitBatch } = require('./OrbitBatch');
const { OrbitChainConfig } = require('./OrbitChainConfig');
const { OrbitDeposit } = require('./OrbitDeposit');
const { OrbitWithdrawal } = require('./OrbitWithdrawal');
const { OpChainConfig } = require('./OpChainConfig');
const { OpBatch } = require('./OpBatch');
const { OpOutput } = require('./OpOutput');
const { OpDeposit } = require('./OpDeposit');
const { OpWithdrawal } = require('./OpWithdrawal');
const { SentryPipelineRun } = require('./SentryPipelineRun');
const { DemoDripSchedule } = require('./DemoDripSchedule');
const { RpcHealthCheck } = require('./RpcHealthCheck');
const { BlockBackfill } = require('./BlockBackfill');

module.exports = {
    BlockBackfill,
    Transaction,
    User,
    Workspace,
    Explorer,
    workspace,
    user,
    explorer,
    ExplorerV2Dex,
    StripeSubscription,
    ExplorerDomain,
    StripePlan,
    Block,
    ExplorerFaucet,
    V2DexPair,
    TransactionLog,
    V2DexPoolReserve,
    TransactionReceipt,
    Contract,
    TokenTransfer,
    TokenTransferEvent,
    OrbitBatch,
    OrbitChainConfig,
    OrbitDeposit,
    OrbitWithdrawal,
    OpChainConfig,
    OpBatch,
    OpOutput,
    OpDeposit,
    OpWithdrawal,
    SentryPipelineRun,
    DemoDripSchedule,
    RpcHealthCheck
};
