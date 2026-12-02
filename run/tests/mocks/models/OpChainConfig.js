const OpChainConfig = {
    findOne: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    findAll: jest.fn(),
    destroy: jest.fn(),
    count: jest.fn()
};

module.exports = { OpChainConfig };
