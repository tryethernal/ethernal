/**
 * @fileoverview Checks that the self-hosted compose file runs the images of the current release.
 */
import { readFileSync } from 'node:fs';
import { version } from '../../package.json';

describe('docker-compose.prod.yml', () => {
    it('runs the images of this release', () => {
        const compose = readFileSync('docker-compose.prod.yml', 'utf8');
        const tags = [...compose.matchAll(/image: antoinedc44\/ethernal-\w+:(\S+)/g)].map(match => match[1]);

        expect(tags).toHaveLength(6);
        expect(new Set(tags)).toEqual(new Set([version]));
    });
});
