/**
 * @fileoverview The pm2 image installs the block sync CLI from pm2-server/cli, with a committed lockfile:
 * a global install would resolve its dependencies afresh and ignore our overrides.
 */

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

/**
 * Versions of a package locked in pm2-server/cli/yarn.lock
 * @param {string} name - Package name
 * @returns {string[]}
 */
const lockedVersions = name => read('pm2-server/cli/yarn.lock')
    .split('\n\n')
    .filter(block => block.split('\n').some(line => line.startsWith(`${name}@`) || line.startsWith(`"${name}@`)))
    .map(block => block.match(/^ {2}version "(.+)"$/m)[1]);

/**
 * @param {string} version
 * @param {string} minimum
 * @returns {boolean}
 */
const atLeast = (version, minimum) => version.localeCompare(minimum, undefined, { numeric: true }) >= 0;

describe('Block sync CLI in the pm2 image', () => {
    it('Locks only ws versions from 8.23.0', () => {
        const versions = lockedVersions('ws');

        expect(versions.length).toBeGreaterThan(0);
        expect(versions.filter(version => !atLeast(version, '8.23.0'))).toEqual([]);
    });

    it('Is installed from the lockfile, not globally', () => {
        const dockerfile = read('Dockerfile.pm2');

        expect(dockerfile).not.toMatch(/yarn global add \S*ethernal-cli-light/);
        expect(dockerfile).toMatch(/COPY pm2-server\/cli\/package\.json pm2-server\/cli\/yarn\.lock \/opt\/cli\//);
        expect(dockerfile).toMatch(/yarn install --frozen-lockfile/);
        expect(dockerfile).toMatch(/ln -s \/opt\/cli\/node_modules\/\.bin\/ethernal-light \/usr\/local\/bin\/ethernal-light/);
    });

    // Yarn 1 fails at random ("Extracting tar content of undefined failed") when a git dependency
    // with a build step is fetched alongside other packages on a cold cache: yarnpkg/yarn#7212
    it('Fetches one package at a time', () => {
        const install = read('Dockerfile.pm2').match(/yarn install --frozen-lockfile[^&\n]*/)[0];

        expect(install).toContain('--network-concurrency 1');
    });
});
