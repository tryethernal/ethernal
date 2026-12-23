/**
 * @fileoverview Runs Solidity compilations outside the API process.
 * One compilation at a time per process, in a short-lived child with a time and a memory limit.
 * Only compiler builds from the official list are downloaded; a bounded number is kept on disk.
 * @module lib/solcCompiler
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');
const { pipeline } = require('stream/promises');
const axios = require('axios');
const logger = require('./logger');

const BASE_URL = 'https://binaries.soliditylang.org/bin';
const CHILD_PATH = path.join(__dirname, 'solcCompileChild.js');
/** A version missing from a list older than this triggers a new download of the list. */
const LIST_MAX_AGE = 10 * 60 * 1000;
const DOWNLOAD_TIMEOUT = 30 * 1000;
const MEMORY_POLL_INTERVAL = 50;

const cancelledError = () => new Error('Verification cancelled: the client disconnected.');

/**
 * Creates a compiler runner. The API uses the default one; the limits are parameters so they can be tested.
 * @param {Object} [options]
 * @param {number} [options.timeoutMs] - Maximum duration of a compilation
 * @param {number} [options.memoryLimitBytes] - Maximum resident memory of the compiler process
 * @param {number} [options.maxWaiting] - Maximum number of compilations waiting for their turn
 * @param {number} [options.maxCached] - Maximum number of compiler builds kept on disk
 * @param {string} [options.cacheDir] - Where compiler builds are stored
 * @returns {{compile: Function}} Compiler runner
 */
const createCompiler = ({
    timeoutMs = 60 * 1000,
    memoryLimitBytes = 1024 * 1024 * 1024,
    maxWaiting = 5,
    maxCached = 20,
    cacheDir = path.join(os.tmpdir(), 'ethernal-solc')
} = {}) => {
    let builds = null;
    let buildsFetchedAt = 0;
    let busy = false;
    const waiting = [];

    /**
     * @param {string} version - Version as sent by clients, e.g. "v0.8.19+commit.7dd6d404"
     * @returns {Promise<{path: string, sha256: string}>} Entry of the official list
     * @throws {Error} If the version is not listed
     */
    const findBuild = async (version) => {
        const longVersion = typeof version === 'string' ? version.replace(/^v/, '') : null;
        const find = () => builds && builds.find(build => build.longVersion === longVersion);

        if (!find() && (!builds || Date.now() - buildsFetchedAt > LIST_MAX_AGE)) {
            const { data } = await axios.get(`${BASE_URL}/list.json`, { timeout: DOWNLOAD_TIMEOUT });
            if (!data || !Array.isArray(data.builds))
                throw new Error('Could not read the list of compiler versions.');
            builds = data.builds;
            buildsFetchedAt = Date.now();
        }

        const build = find();
        if (!build)
            throw new Error(`Unknown compiler version "${version}". Use a version listed on ${BASE_URL}/list.json, such as "v0.8.19+commit.7dd6d404".`);
        return build;
    };

    /** Removes the least recently used builds beyond the cache size. */
    const evict = async () => {
        const names = (await fs.promises.readdir(cacheDir)).filter(name => name.endsWith('.js'));
        const files = await Promise.all(names.map(async name => {
            const file = path.join(cacheDir, name);
            return { file, usedAt: (await fs.promises.stat(file)).mtimeMs };
        }));
        files.sort((a, b) => b.usedAt - a.usedAt);
        for (const { file } of files.slice(maxCached))
            await fs.promises.rm(file, { force: true });
    };

    /**
     * Returns the path of a build on disk, downloading and checking it first if needed.
     * @param {{path: string, sha256: string}} build - Entry of the official list
     * @param {AbortSignal} [signal] - Cancels the download
     * @returns {Promise<string>} Path of the compiler
     */
    const getCompilerPath = async (build, signal) => {
        const file = path.join(cacheDir, path.basename(build.path));
        const now = new Date();
        try {
            await fs.promises.utimes(file, now, now);
            return file;
        } catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
        }

        await fs.promises.mkdir(cacheDir, { recursive: true });
        const temporaryFile = `${file}.${process.pid}.tmp`;
        const hash = crypto.createHash('sha256');
        try {
            // Streamed to disk: builds held in memory stay in the API process's footprint
            const { data } = await axios.get(`${BASE_URL}/${build.path}`, { responseType: 'stream', timeout: DOWNLOAD_TIMEOUT, signal });
            await pipeline(data, async function* (chunks) {
                for await (const chunk of chunks) {
                    hash.update(chunk);
                    yield chunk;
                }
            }, fs.createWriteStream(temporaryFile), { signal });
            if (`0x${hash.digest('hex')}` !== build.sha256)
                throw new Error('The downloaded compiler does not match its published checksum.');
            await fs.promises.rename(temporaryFile, file);
        } finally {
            await fs.promises.rm(temporaryFile, { force: true });
        }
        await evict();
        return file;
    };

    /** Gives the turn to the next waiting compilation, if any. */
    const release = () => {
        const next = waiting.shift();
        if (next)
            next();
        else
            busy = false;
    };

    /**
     * Waits for this process's single compilation slot.
     * @param {AbortSignal} [signal] - Leaves the queue
     * @returns {Promise<void>} Resolves when it is the caller's turn
     * @throws {Error} If the queue is full or the signal aborts
     */
    const acquire = (signal) => new Promise((resolve, reject) => {
        if (signal && signal.aborted)
            return reject(cancelledError());
        if (!busy) {
            busy = true;
            return resolve();
        }
        if (waiting.length >= maxWaiting)
            return reject(new Error('The verification service is busy, please try again in a few minutes.'));

        const onAbort = () => {
            waiting.splice(waiting.indexOf(start), 1);
            reject(cancelledError());
        };
        const start = () => {
            if (signal)
                signal.removeEventListener('abort', onAbort);
            resolve();
        };
        waiting.push(start);
        if (signal)
            signal.addEventListener('abort', onAbort, { once: true });
    });

    /**
     * Compiles in a child process. Settles only once the child is gone, so its memory has been returned.
     * @param {Object} message - compilerPath, input and imports for the child
     * @param {AbortSignal} [signal] - Kills the child
     * @returns {Promise<{output: string, missingImports: string[]}>} Compiler output
     */
    const runChild = (message, signal) => new Promise((resolve, reject) => {
        if (signal && signal.aborted)
            return reject(cancelledError());

        // No environment (database and encryption secrets) and no inherited Node options
        const child = fork(CHILD_PATH, [], { env: {}, execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
        let outcome = null;
        let stderr = '';

        const stop = (result) => {
            outcome = outcome || result;
            child.kill('SIGKILL');
        };
        const onAbort = () => stop({ error: cancelledError() });
        const timer = setTimeout(
            () => stop({ error: new Error(`Compilation took longer than ${timeoutMs / 1000} seconds and was stopped.`) }),
            timeoutMs
        );
        const memoryPoll = setInterval(() => {
            if (child.exitCode !== null || child.signalCode !== null)
                return;
            try {
                const match = /^VmRSS:\s+(\d+) kB/m.exec(fs.readFileSync(`/proc/${child.pid}/status`, 'utf8'));
                if (match && Number(match[1]) * 1024 > memoryLimitBytes)
                    stop({ error: new Error(`Compilation needed more than ${Math.round(memoryLimitBytes / (1024 * 1024))} MB of memory and was stopped.`) });
            } catch (error) {
                stop({ error: new Error(`Could not check the memory used by the compiler: ${error.message}`) });
            }
        }, MEMORY_POLL_INTERVAL);
        if (signal)
            signal.addEventListener('abort', onAbort, { once: true });

        child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
        child.on('message', result => stop(result.error ? { error: new Error(result.error) } : { result }));
        child.on('error', error => stop({ error }));
        child.on('close', (code, signalName) => {
            clearTimeout(timer);
            clearInterval(memoryPoll);
            if (signal)
                signal.removeEventListener('abort', onAbort);

            if (outcome && outcome.result)
                return resolve(outcome.result);
            if (outcome)
                return reject(outcome.error);

            logger.error(`Compiler process stopped unexpectedly (code ${code}, signal ${signalName})`, { location: 'lib.solcCompiler', stderr });
            reject(new Error('The compiler process stopped unexpectedly.'));
        });
        // A failed send means the child is gone, which 'close' reports
        child.send(message, error => error && stop({ error }));
    });

    /**
     * Compiles a standard JSON input with the given compiler version.
     * @param {Object} params
     * @param {string} params.version - Compiler version
     * @param {string} params.input - Standard JSON input
     * @param {Object} [params.imports] - Contents of imported files, by path
     * @param {AbortSignal} [params.signal] - Cancels the compilation
     * @returns {Promise<{output: string, missingImports: string[]}>} Standard JSON output and unresolved imports
     * @throws {Error} If the version is unknown, the queue is full, or a limit is reached
     */
    const compile = async ({ version, input, imports = {}, signal }) => {
        const build = await findBuild(version);

        await acquire(signal);
        try {
            const compilerPath = await getCompilerPath(build, signal);
            return await runChild({ compilerPath, input, imports }, signal);
        } finally {
            release();
        }
    };

    return { compile };
};

module.exports = { createCompiler, compile: createCompiler().compile };
