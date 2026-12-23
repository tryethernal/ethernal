/**
 * @fileoverview Keeps the list of templates that render raw HTML closed. Chain and token data
 * must go through interpolation or attribute bindings; add a file here only after review.
 */
import { readdirSync, readFileSync } from 'fs';
import path from 'path';

const SRC = path.resolve(__dirname, '../../src');

const REVIEWED = {
    'App.vue': 1,
    'components/CreateWorkspace.vue': 1,
    'components/WorkspaceList.vue': 1
};

describe('Raw HTML rendering', () => {
    it('Should only be used by the reviewed templates', () => {
        const found = {};
        for (const file of readdirSync(SRC, { recursive: true })) {
            if (!/\.(vue|js)$/.test(file))
                continue;
            const uses = readFileSync(path.join(SRC, file), 'utf8').match(/v-html|innerHTML|outerHTML|insertAdjacentHTML|srcdoc/gi);
            if (uses)
                found[file.split(path.sep).join('/')] = uses.length;
        }

        expect(found).toEqual(REVIEWED);
    });
});
