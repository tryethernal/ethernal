jest.mock('axios');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const childProcess = require('child_process');
const axios = require('axios');
const { createCompiler } = require('../../lib/solcCompiler');

const VERSION = 'v0.8.26+commit.8a97fa7a';
const INPUT = JSON.stringify({
    language: 'Solidity',
    sources: { 'A.sol': { content: 'pragma solidity ^0.8.0; import "B.sol"; contract A is B {}' } },
    settings: { outputSelection: { '*': { '*': ['abi'] } } }
});
const IMPORTS = { 'B.sol': { contents: 'pragma solidity ^0.8.0; contract B { uint public x; }' } };

let downloads, cacheDir, compilers, forked;

const sha256 = (content) => `0x${crypto.createHash('sha256').update(content).digest('hex')}`;

/** Publishes a fake official list; each entry is { longVersion: javascript of the compiler file }. */
const publish = (files) => {
    compilers = Object.entries(files).map(([longVersion, content]) => ({
        longVersion, path: `soljson-v${longVersion}.js`, content: Buffer.from(content), sha256: sha256(content)
    }));
};

beforeEach(() => {
    cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solc-test-'));
    downloads = [];
    axios.get.mockReset().mockImplementation(async url => {
        if (url.endsWith('/list.json'))
            return { data: { builds: compilers } };
        downloads.push(url);
        return { data: Readable.from([compilers.find(build => url.endsWith(build.path)).content]) };
    });
    const fork = jest.requireActual('child_process').fork;
    forked = [];
    jest.spyOn(childProcess, 'fork').mockImplementation((...args) => {
        const child = fork(...args);
        forked.push(child);
        return child;
    });
});

afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(cacheDir, { recursive: true, force: true });
});

// fork is destructured when the module loads, so load it again once the spy is in place
const load = (options) => {
    let factory;
    jest.isolateModules(() => {
        jest.doMock('child_process', () => childProcess);
        jest.doMock('axios', () => axios);
        factory = require('../../lib/solcCompiler').createCompiler;
    });
    return factory({ cacheDir, ...options });
};

const realCompiler = () => fs.readFileSync(require.resolve('solc/soljson.js'), 'utf8');
const HANG = 'while (true) {}';
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
const waitFor = async (condition) => {
    for (let i = 0; i < 200 && !condition(); i++)
        await new Promise(resolve => setTimeout(resolve, 25));
    expect(condition()).toBe(true);
};

describe('solcCompiler', () => {
    jest.setTimeout(60000);

    it('Should compile in a child process, with imports, and leave no process behind', async () => {
        publish({ '0.8.26+commit.8a97fa7a': realCompiler() });
        const compiler = load();

        const { output, missingImports } = await compiler.compile({ version: VERSION, input: INPUT, imports: IMPORTS });

        expect(missingImports).toEqual([]);
        expect(Object.keys(JSON.parse(output).contracts)).toEqual(['A.sol', 'B.sol']);
        expect(forked).toHaveLength(1);
        expect(isAlive(forked[0].pid)).toBe(false);
    });

    it('Should report missing imports', async () => {
        publish({ '0.8.26+commit.8a97fa7a': realCompiler() });

        const { missingImports } = await load().compile({ version: VERSION, input: INPUT });

        expect(missingImports).toEqual(['B.sol']);
    });

    it.each(['v9.9.9+commit.00000000', 'latest', '0.8.26', ['v0.8.26+commit.8a97fa7a']])('Should refuse the unlisted version %s without downloading anything', async (version) => {
        publish({ '0.8.26+commit.8a97fa7a': HANG });

        await expect(load().compile({ version, input: INPUT })).rejects.toThrow('Unknown compiler version');
        expect(downloads).toEqual([]);
        expect(forked).toHaveLength(0);
    });

    it('Should refuse a download that does not match its checksum and keep nothing', async () => {
        publish({ '0.8.26+commit.8a97fa7a': HANG });
        compilers[0].sha256 = sha256('something else');

        await expect(load().compile({ version: VERSION, input: INPUT })).rejects.toThrow('checksum');
        expect(fs.readdirSync(cacheDir)).toEqual([]);
        expect(forked).toHaveLength(0);
    });

    it('Should keep nothing and free the slot when a download breaks off', async () => {
        publish({ '1.0.0+a': 'throw new Error("loaded")' });
        const compiler = load({ maxWaiting: 0 });
        const served = axios.get.getMockImplementation();
        axios.get.mockImplementation(async url => url.endsWith('/list.json') ? served(url) : {
            data: Readable.from((async function* () {
                yield Buffer.from('throw');
                throw new Error('connection reset');
            })())
        });

        await expect(compiler.compile({ version: 'v1.0.0+a', input: INPUT })).rejects.toThrow('connection reset');
        expect(fs.readdirSync(cacheDir)).toEqual([]);

        axios.get.mockImplementation(served);
        await expect(compiler.compile({ version: 'v1.0.0+a', input: INPUT })).rejects.toThrow('loaded');
    });

    it('Should download a version once and keep only the most recently used builds', async () => {
        const answer = 'throw new Error("loaded")';
        publish({ '1.0.0+a': answer, '2.0.0+b': answer, '3.0.0+c': answer });
        const compiler = load({ maxCached: 2 });
        const run = async (version) => {
            await expect(compiler.compile({ version, input: INPUT })).rejects.toThrow('loaded');
            await new Promise(resolve => setTimeout(resolve, 20));
        };

        await run('v1.0.0+a');
        await run('v2.0.0+b');
        await run('v1.0.0+a');
        await run('v3.0.0+c');

        expect(downloads).toHaveLength(3);
        expect(fs.readdirSync(cacheDir).sort()).toEqual(['soljson-v1.0.0+a.js', 'soljson-v3.0.0+c.js']);
    });

    it('Should not give the compiler process any environment variable or Node option', async () => {
        process.env.DB_PASSWORD = 'db-secret';
        process.env.ENCRYPTION_KEY = 'key-secret';
        publish({ '1.0.0+a': 'throw new Error(JSON.stringify({ env: Object.keys(process.env), execArgv: process.execArgv }))' });

        const error = await load().compile({ version: 'v1.0.0+a', input: INPUT }).catch(e => e);
        const seen = JSON.parse(error.message);
        delete process.env.DB_PASSWORD;
        delete process.env.ENCRYPTION_KEY;

        expect(seen.env.filter(name => !name.startsWith('NODE_CHANNEL'))).toEqual([]);
        expect(seen.execArgv).toEqual([]);
    });

    it.each([
        ['takes too long', HANG, { timeoutMs: 500 }, 'longer than 0.5 seconds'],
        ['uses too much memory', 'const a = []; for (let i = 0; i < 80; i++) a.push(Buffer.alloc(1e7, 1)); while (true) {}', { memoryLimitBytes: 256 * 1024 * 1024 }, 'more than 256 MB of memory'],
        ['crashes', 'process.exit(3)', {}, 'stopped unexpectedly']
    ])('Should kill and free the slot when the compilation %s', async (_label, script, options, message) => {
        publish({ '1.0.0+a': script, '0.8.26+commit.8a97fa7a': realCompiler() });
        const compiler = load(options.memoryLimitBytes ? options : { ...options });

        await expect(compiler.compile({ version: 'v1.0.0+a', input: INPUT })).rejects.toThrow(message);
        expect(isAlive(forked[0].pid)).toBe(false);

        const next = load();
        await expect(next.compile({ version: VERSION, input: INPUT, imports: IMPORTS })).resolves.toHaveProperty('output');
    });

    it('Should run one compilation at a time, refuse beyond the queue, and free the slot on cancellation', async () => {
        publish({ '1.0.0+a': HANG, '2.0.0+b': 'throw new Error("ran")' });
        const compiler = load({ maxWaiting: 1 });
        const first = new AbortController();

        const running = compiler.compile({ version: 'v1.0.0+a', input: INPUT, signal: first.signal });
        const runningResult = expect(running).rejects.toThrow('client disconnected');
        await waitFor(() => forked.length === 1);
        const queued = compiler.compile({ version: 'v2.0.0+b', input: INPUT });
        const queuedResult = expect(queued).rejects.toThrow('ran');

        await expect(compiler.compile({ version: 'v2.0.0+b', input: INPUT })).rejects.toThrow('busy');
        expect(forked).toHaveLength(1);

        first.abort();
        await runningResult;
        await queuedResult;
        expect(isAlive(forked[0].pid)).toBe(false);
    });

    it('Should leave the queue when a waiting request is cancelled', async () => {
        publish({ '1.0.0+a': HANG });
        const compiler = load({ maxWaiting: 1, timeoutMs: 1000 });
        const waiting = new AbortController();

        const running = expect(compiler.compile({ version: 'v1.0.0+a', input: INPUT })).rejects.toThrow('longer than');
        await waitFor(() => forked.length === 1);
        const cancelled = expect(compiler.compile({ version: 'v1.0.0+a', input: INPUT, signal: waiting.signal })).rejects.toThrow('client disconnected');
        await new Promise(resolve => setTimeout(resolve, 50));
        waiting.abort();
        await cancelled;
        // Its place is free again
        const replacement = expect(compiler.compile({ version: 'v1.0.0+a', input: INPUT })).rejects.toThrow('longer than');

        await running;
        await replacement;
        expect(forked).toHaveLength(2);
    });
});
