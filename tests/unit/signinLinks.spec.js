/**
 * @fileoverview Source check: pages are opened without apiToken in their address.
 */
import { readdirSync, readFileSync } from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../..');
const SKIPPED = ['node_modules', 'tests'];

/**
 * Lists the source files under a directory.
 * @param {string} directory - Directory, relative to the repository root
 * @returns {string[]} File paths relative to the repository root
 */
const sourceFiles = (directory) => readdirSync(path.join(ROOT, directory), { withFileTypes: true }).flatMap(entry => {
    const file = `${directory}/${entry.name}`;
    if (entry.isDirectory())
        return SKIPPED.includes(entry.name) ? [] : sourceFiles(file);
    return /\.(js|vue|ts|html)$/.test(entry.name) ? [file] : [];
});

const PUTS_IN_ADDRESS = /apiToken=|\.(set|append)\(\s*['"`]apiToken['"`]|URLSearchParams\(\s*\{[^}]*\bapiToken\b/;
const READS_FROM_ADDRESS = /query\??\.apiToken|query\[\s*['"`]apiToken|(params|searchParams|URLSearchParams\([^)]*\))\.get\(\s*['"`]apiToken|\{[^{}]*\bapiToken\b[^{}]*\}\s*=\s*[\w.$]*query\b/;

const files = [...sourceFiles('src'), ...sourceFiles('run')];
const matching = (pattern) => files.filter(file => pattern.test(readFileSync(path.join(ROOT, file), 'utf8')));

describe('apiToken and page addresses', () => {
    it('Should find the sources to check', () => {
        expect(files).toEqual(expect.arrayContaining(['src/App.vue', 'run/webhooks/quicknode.js']));
    });

    it('Should not build a link with apiToken', () => {
        expect(matching(PUTS_IN_ADDRESS)).toEqual([]);
    });

    it('Should not read apiToken from the address', () => {
        expect(matching(READS_FROM_ADDRESS)).toEqual([]);
    });
});
