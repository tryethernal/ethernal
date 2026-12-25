jest.mock('pm2', () => ({
    connect: jest.fn(cb => cb()),
    list: jest.fn(cb => cb()),
    describe: jest.fn((_, cb) => cb()),
    stop: jest.fn((_, cb) => cb()),
    reload: jest.fn((_, cb) => cb()),
    restart: jest.fn((_, cb) => cb()),
    delete: jest.fn((_, cb) => cb()),
    start: jest.fn((_, cb) => cb()),
    resume: jest.fn((_, cb) => cb())
}));
const pm2 = require('pm2');
const pm2Lib = require('../../lib/pm2');

describe('list', () => {
    it('Should resolve with processes list', (done) => {
        jest.spyOn(pm2, 'list').mockImplementation(cb => cb(null, [{ process: 1 }]));
        pm2Lib.list()
            .then(processes => {
                expect(processes).toEqual([{ process: 1 }]);
                done();
            });
    });
});

describe('show', () => {
    it('Should resolve with process', (done) => {
        jest.spyOn(pm2, 'describe').mockImplementation((_, cb) => cb(null, [{ process: 1 }]));
        pm2Lib.show('slug')
            .then(process => {
                expect(process).toEqual({ process: 1 });
                done();
            });
    });
});

describe('stop', () => {
    it('Should resolve with stopped process', (done) => {
        jest.spyOn(pm2, 'describe').mockImplementation((_, cb) => cb(null, [{ process: 1 }]));
        pm2Lib.stop('slug')
            .then(process => {
                expect(process).toEqual({ process: 1 });
                done();
            });
    });
});

describe('reload', () => {
    it('Should resolve with reloaded process', (done) => {
        jest.spyOn(pm2, 'describe').mockImplementation((_, cb) => cb(null, [{ process: 1 }]));
        pm2Lib.reload('slug')
            .then(process => {
                expect(process).toEqual({ process: 1 });
                done();
            });
    });
});

describe('restart', () => {
    it('Should resolve with restarted process', (done) => {
        jest.spyOn(pm2, 'describe').mockImplementation((_, cb) => cb(null, [{ process: 1 }]));
        pm2Lib.restart('slug')
            .then(process => {
                expect(process).toEqual({ process: 1 });
                done();
            });
    });
});

describe('restart', () => {
    it('Should return with resumed process', (done) => {
        jest.spyOn(pm2, 'describe').mockImplementation((_, cb) => cb(null, [{ process: 1 }]));
        pm2Lib.resume('slug')
            .then(process => {
                expect(process).toEqual({ process: 1 });
                done();
            });
    });
});

describe('delete', () => {
    it('Should resolve with nothing', (done) => {
        pm2Lib.delete('slug')
            .then(process => {
                expect(process).toEqual();
                done();
            });
    });

    it('Should resolve with nothing if process cannot be found', (done) => {
        jest.spyOn(pm2, 'delete').mockImplementation((_, cb) => cb({ message: 'process or namespace not found' }, null));
        pm2Lib.delete('slug')
            .then(process => {
                expect(process).toEqual();
                done();
            });
    });
});

describe('start', () => {
    it('Should resolve with started process', (done) => {
        jest.spyOn(pm2, 'describe').mockImplementation((_, cb) => cb(null, [{ process: 1 }]));
        pm2Lib.start('slug', 1)
            .then(process => {
                expect(process).toEqual({ process: 1 });
                done();
            });
    });
});

describe('startLogListener', () => {
    it('Should resolve with started process', (done) => {
        jest.spyOn(pm2, 'describe').mockImplementation((_, cb) => cb(null, [{ process: 1 }]));
        pm2Lib.startLogListener('slug', { arg1: 'value1' })
            .then(process => {
                expect(process).toEqual({ process: 1 });
                done();
            });
    });
});

describe('heap limit of each sync and listener process', () => {
    const preload = require('path').join(__dirname, '../../lib/ssrfPreload.js');
    const machineOptions = `--max-old-space-size=8192 --require ${preload}`;
    const originalEnv = { NODE_OPTIONS: process.env.NODE_OPTIONS, SELF_HOSTED: process.env.SELF_HOSTED, FLY_APP_NAME: process.env.FLY_APP_NAME };
    const restore = (name) => originalEnv[name] === undefined ? delete process.env[name] : process.env[name] = originalEnv[name];

    beforeEach(() => {
        process.env.NODE_OPTIONS = machineOptions;
        process.env.FLY_APP_NAME = 'ethernal-pm2';
        delete process.env.SELF_HOSTED;
        pm2.start.mockClear();
    });
    afterAll(() => Object.keys(originalEnv).forEach(restore));

    const starts = [
        ['start', () => pm2Lib.start('slug', 1)],
        ['startLogListener', () => pm2Lib.startLogListener('slug', '{}')],
        ['startOpLogListener', () => pm2Lib.startOpLogListener('slug', '{}')]
    ];

    it.each(starts)('%s: Should cap the heap of the process and keep the preload', async (_, startProcess) => {
        await startProcess();
        const { env } = pm2.start.mock.calls[0][0];

        // What Node does with the options the process is given
        const output = require('child_process').execFileSync(process.execPath, ['-e', `
            console.log(JSON.stringify({
                heapMb: require('v8').getHeapStatistics().heap_size_limit / 1048576,
                preloaded: !!globalThis[Symbol.for('ethernal.pm2.ssrfPreload')]
            }));`], { env: { PATH: process.env.PATH, FLY_APP_NAME: 'ethernal-pm2', ...env } });
        const { heapMb, preloaded } = JSON.parse(output);

        expect(heapMb).toBeLessThan(600);
        expect(preloaded).toBe(true);
    });

    // The self-hosted installer sets no SELF_HOSTED flag on this server: only the platform tells hosted apart
    it.each(starts)('%s: Should leave the process alone on a self-hosted install', async (_, startProcess) => {
        delete process.env.FLY_APP_NAME;

        await startProcess();

        expect(pm2.start.mock.calls[0][0].env).toBeUndefined();
    });
});
