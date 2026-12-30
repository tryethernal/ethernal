/**
 * @fileoverview Tests for the Contract model hooks that queue `processContract`.
 *
 * `Workspace.safeCreateOrUpdateContract` creates contracts with `findOrCreate` inside an outer
 * transaction. Sequelize runs that create in a nested savepoint transaction which it never commits
 * itself, so `afterCommit` callbacks registered on it never fire. The hooks must register on the
 * outermost transaction instead.
 *
 * The model is built against an unconnected Sequelize instance: nothing here runs a query.
 */

jest.mock('../../lib/pusher');
jest.mock('../../lib/logger');
jest.mock('../../lib/queue', () => ({
    enqueue: jest.fn().mockResolvedValue(),
    bulkEnqueue: jest.fn().mockResolvedValue()
}));

const { Sequelize, DataTypes, Transaction } = require('sequelize');
const { enqueue, bulkEnqueue } = require('../../lib/queue');

const sequelize = new Sequelize('postgres://user:password@localhost:5432/database', { logging: false });
const Contract = require('../../models/contract')(sequelize, DataTypes);

/**
 * Builds a root transaction and a savepoint transaction nested in it, the way `findOrCreate` does.
 * Only the database round trip of `commit` is stubbed: the hook loop is Sequelize's own.
 */
const buildTransactions = () => {
    const root = new Transaction(sequelize, {});
    root.cleanup = jest.fn();
    jest.spyOn(sequelize.getQueryInterface(), 'commitTransaction').mockResolvedValue();
    const nested = new Transaction(sequelize, { transaction: root });
    return { root, nested };
};

describe('Contract processContract hooks', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('afterCreate', () => {
        it('Should enqueue immediately without a transaction', async () => {
            const contract = Contract.build({ id: 12, workspaceId: 1, address: '0xa1', patterns: [] });

            await Contract.runHooks('afterCreate', contract, {});

            expect(enqueue).toHaveBeenCalledWith('processContract', 'processContract-12', { contractId: 12 });
        });

        it('Should enqueue once the transaction commits', async () => {
            const { root } = buildTransactions();
            const contract = Contract.build({ id: 12, workspaceId: 1, address: '0xa1', patterns: [] });

            await Contract.runHooks('afterCreate', contract, { transaction: root });
            expect(enqueue).not.toHaveBeenCalled();

            await root.commit();
            expect(enqueue).toHaveBeenCalledTimes(1);
            expect(enqueue).toHaveBeenCalledWith('processContract', 'processContract-12', { contractId: 12 });
        });

        it('Should enqueue once the outer transaction commits when created in a nested transaction', async () => {
            const { root, nested } = buildTransactions();
            const contract = Contract.build({ id: 12, workspaceId: 1, address: '0xa1', patterns: [] });

            await Contract.runHooks('afterCreate', contract, { transaction: nested });
            expect(enqueue).not.toHaveBeenCalled();

            await root.commit();
            expect(enqueue).toHaveBeenCalledTimes(1);
            expect(enqueue).toHaveBeenCalledWith('processContract', 'processContract-12', { contractId: 12 });
        });

        it('Should not enqueue when the outer transaction never commits', async () => {
            const { nested } = buildTransactions();
            const contract = Contract.build({ id: 12, workspaceId: 1, address: '0xa1', patterns: [] });

            await Contract.runHooks('afterCreate', contract, { transaction: nested });

            expect(enqueue).not.toHaveBeenCalled();
        });
    });

    describe('afterBulkCreate', () => {
        const contracts = () => [
            Contract.build({ id: 1, workspaceId: 1, address: '0xa1', patterns: [] }),
            Contract.build({ id: 2, workspaceId: 1, address: '0xa2', patterns: [] })
        ];
        const expectedJobs = [
            { name: 'processContract-1', data: { contractId: 1 } },
            { name: 'processContract-2', data: { contractId: 2 } }
        ];

        it('Should enqueue immediately without a transaction', async () => {
            await Contract.runHooks('afterBulkCreate', contracts(), {});

            expect(bulkEnqueue).toHaveBeenCalledWith('processContract', expectedJobs);
        });

        it('Should enqueue once the outer transaction commits when created in a nested transaction', async () => {
            const { root, nested } = buildTransactions();

            await Contract.runHooks('afterBulkCreate', contracts(), { transaction: nested });
            expect(bulkEnqueue).not.toHaveBeenCalled();

            await root.commit();
            expect(bulkEnqueue).toHaveBeenCalledTimes(1);
            expect(bulkEnqueue).toHaveBeenCalledWith('processContract', expectedJobs);
        });
    });
});

describe('Contract safeCreateVerification', () => {
    const transaction = {};
    let models, contract, previous;
    const data = (overrides) => ({
        compilerVersion: 'v1', sources: { 'A.sol': { content: 'a' } }, contractName: 'A',
        contractData: { name: 'A', abi: [{ type: 'function' }] }, ...overrides
    });

    beforeEach(() => {
        previous = null;
        models = {
            ContractVerification: {
                findOne: jest.fn(async () => previous),
                bulkCreate: jest.fn().mockResolvedValue([{ id: 2 }])
            },
            ContractSource: { destroy: jest.fn() }
        };
        Object.assign(sequelize.models, models);
        jest.spyOn(sequelize, 'transaction').mockImplementation(fn => fn(transaction));
        contract = Contract.build({ id: 12, workspaceId: 1, address: '0xa1', patterns: [] });
        contract.createSource = jest.fn();
        jest.spyOn(contract, 'update').mockResolvedValue();
    });

    afterEach(() => jest.restoreAllMocks());

    it('Should store sources, name and ABI in the same transaction', async () => {
        await contract.safeCreateVerification(data({ partialMatch: true, uncheckedConstructor: true }));

        expect(models.ContractVerification.bulkCreate.mock.calls[0][0][0]).toMatchObject({ partialMatch: true, uncheckedConstructor: true });
        expect(contract.createSource).toHaveBeenCalledWith(expect.objectContaining({ contractVerificationId: 2, fileName: 'A.sol' }), { transaction });
        expect(contract.update).toHaveBeenCalledWith({ name: 'A', abi: [{ type: 'function' }] }, { transaction });
    });

    it('Should not touch name or ABI if no new verification was stored', async () => {
        models.ContractVerification.bulkCreate.mockResolvedValueOnce([{ id: null }]);

        await contract.safeCreateVerification(data());

        expect(contract.createSource).not.toHaveBeenCalled();
        expect(contract.update).not.toHaveBeenCalled();
    });

    it('Should remove a non exact verification when the new one is exact', async () => {
        previous = { id: 1, exactMatch: false, partialMatch: true, destroy: jest.fn() };

        await contract.safeCreateVerification(data({ exactMatch: true }));

        expect(models.ContractSource.destroy).toHaveBeenCalledWith({ where: { contractVerificationId: 1 }, transaction });
        expect(previous.destroy).toHaveBeenCalledWith({ transaction });
    });

    it.each([[true, true], [false, false], [null, true], [false, true]])('Should keep the stored verification (stored exact: %s, new exact: %s)', async (stored, incoming) => {
        previous = { id: 1, exactMatch: stored, destroy: jest.fn() };

        await contract.safeCreateVerification(data({ exactMatch: incoming }));

        expect(previous.destroy).not.toHaveBeenCalled();
    });
});

describe('Contract afterSave hook', () => {
    beforeEach(() => jest.clearAllMocks());
    afterEach(() => jest.restoreAllMocks());

    it('Should enqueue a changed ABI only once the transaction commits', async () => {
        const { root } = buildTransactions();
        const contract = Contract.build({ id: 12, workspaceId: 1, address: '0xa1', patterns: [] });
        contract.set('abi', [{ type: 'function' }]);

        await Contract.runHooks('afterSave', contract, { transaction: root });
        expect(enqueue).not.toHaveBeenCalled();

        await root.commit();
        expect(enqueue).toHaveBeenCalledWith('processContract', 'processContract-12', { contractId: 12 });
    });
});
