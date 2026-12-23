/**
 * @fileoverview Pins the self-hosted images in docker-compose.prod.yml to the release version.
 * Run by the `version` script of package.json, so `npm version` puts the change in the release commit and tag.
 * @module scripts/pin-image-version
 */

import { readFileSync, writeFileSync } from 'node:fs';

const COMPOSE_FILE = 'docker-compose.prod.yml';
const IMAGE = /(image: antoinedc44\/ethernal-(?:frontend|backend|pm2)):\S+/g;

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const compose = readFileSync(COMPOSE_FILE, 'utf8');

if (!compose.match(IMAGE))
    throw new Error(`No Ethernal image found in ${COMPOSE_FILE}`);

writeFileSync(COMPOSE_FILE, compose.replace(IMAGE, `$1:${version}`));
