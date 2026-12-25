/**
 * @fileoverview PM2 process management utilities.
 * Provides promisified wrappers for PM2 operations.
 * Used to manage log listener and RPC server proxy processes.
 * @module pm2-server/lib/pm2
 */

const pm2 = require('pm2');

// Far above what a sync or listener process needs (under 100 MB), so that one process can't use the memory of the others
const MAX_HEAP_MB = 512;

/**
 * Environment of a sync or listener process: the machine's Node options (which load lib/ssrfPreload.js) with a smaller
 * heap, the last value of a flag being the one Node applies. Only on the hosted platform, like lib/ssrfPreload.js:
 * self-hosted installs are left as they are.
 * @returns {Object} `env` option of pm2.start, if any
 */
const heapLimit = () => !process.env.FLY_APP_NAME || process.env.SELF_HOSTED ? {} : {
    env: { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --max-old-space-size=${MAX_HEAP_MB}`.trim() }
};

const list = () => {
    return new Promise((resolve, reject) => {
        pm2.connect(error => {
            if (error) reject(new Error(error));
            
            pm2.list((error, processes) => {
                if (error) reject(new Error(error));

                resolve(processes);
            });
        });
    });
};

const show = (slug) => {
    return new Promise((resolve, reject) => {
        if (!slug) reject(new Error('Missing parameter'));

        pm2.connect(error => {
            if (error) reject(new Error(error));

            pm2.describe(slug, (error, process) => {
                if (error) reject(new Error(error));

                resolve(process[0]);
            });
        });
    });
};

const stop = (slug) => {
    return new Promise((resolve, reject) => {
        if (!slug) reject(new Error('Missing parameter'));

        pm2.connect(error => {
            if (error) reject(new Error(error));

            pm2.stop(slug, (error) => {
                if (error) reject(new Error(error));

                pm2.describe(slug, (error, process) => {
                    if (error) reject(new Error(error));

                    resolve(process[0]);
                });
            });
        });
    });
};

const reload = (slug) => {
    return new Promise((resolve, reject) => {
        if (!slug) reject(new Error('Missing parameter'));

        pm2.connect(error => {
            if (error) reject(new Error(error));

            pm2.reload(slug, (error) => {
                if (error) reject(new Error(error));

                pm2.describe(slug, (error, process) => {
                    if (error) reject(new Error(error));

                    resolve(process[0]);
                });
            });
        });
    });
};

const restart = (slug) => {
    return new Promise((resolve, reject) => {
        if (!slug) reject(new Error('Missing parameter'));

        pm2.connect(error => {
            if (error) reject(new Error(error));

            pm2.restart(slug, (error) => {
                if (error) reject(new Error(error));

                pm2.describe(slug, (error, process) => {
                    if (error) reject(new Error(error));

                    resolve(process[0]);
                });
            });
        });
    });
};

const resume = (slug) => {
    return new Promise((resolve, reject) => {
        if (!slug) reject(new Error('Missing parameter'));

        pm2.connect(error => {
            if (error) reject(new Error(error));

            pm2.start(slug, (error) => {
                if (error) reject(new Error(error));

                pm2.describe(slug, (error, process) => {
                    if (error) reject(new Error(error));

                    resolve(process[0]);
                });
            });
        });
    });
};

const _delete = (slug) => {
    return new Promise((resolve, reject) => {
        if (!slug) reject(new Error('Missing parameter'));

        pm2.connect(error => {
            if (error) reject(new Error(error));

            pm2.delete(slug, (error) => {
                if (error) {
                    if (error.message && error.message.match('not found'))
                        resolve();
                    else
                        reject(new Error(error));
                }

                resolve();
            });
        });
    });
};

const startLogListener = (slug, jsonArgs) => {
    return new Promise((resolve, reject) => {
        if (!slug || !jsonArgs) reject(new Error('Missing parameter'));

        pm2.connect(error => {
            if (error) reject(new Error(error));

            const options = {
                name: slug,
                script: 'node',
                args: ['logListener.js', jsonArgs],
                interpreter: 'none',
                log_type: 'json',
                ...heapLimit()
            };

            pm2.start(options, (error) => {
                if (error) reject(new Error(error));

                pm2.describe(slug, (error, process) => {
                    if (error) reject(new Error(error));

                    resolve(process[0]);
                });
            });
        });
    });
};

const start = (slug, workspaceId) => {
    return new Promise((resolve, reject) => {
        if (!slug || !workspaceId) reject(new Error('Missing parameter'));

        pm2.connect(error => {
            if (error) reject(new Error(error));

            const options = {
                name: slug,
                script: 'ethernal-light',
                args: String(workspaceId),
                interpreter: 'none',
                log_type: 'json',
                ...heapLimit()
            };

            pm2.start(options, (error) => {
                if (error) reject(new Error(error));

                pm2.describe(slug, (error, process) => {
                    if (error) reject(new Error(error));

                    resolve(process[0]);
                });
            });
        });
    });
};

const startOpLogListener = (slug, jsonArgs) => {
    return new Promise((resolve, reject) => {
        if (!slug || !jsonArgs) reject(new Error('Missing parameter'));

        pm2.connect(error => {
            if (error) reject(new Error(error));

            const options = {
                name: slug,
                script: 'node',
                args: ['opLogListener.js', jsonArgs],
                interpreter: 'none',
                log_type: 'json',
                ...heapLimit()
            };

            pm2.start(options, (error) => {
                if (error) reject(new Error(error));

                pm2.describe(slug, (error, process) => {
                    if (error) reject(new Error(error));

                    resolve(process[0]);
                });
            });
        });
    });
};

module.exports = { list, show, stop, reload, restart, delete: _delete, start, resume, startLogListener, startOpLogListener };
