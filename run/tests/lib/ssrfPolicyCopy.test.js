/**
 * @fileoverview The PM2 image is built from pm2-server/ only, so it carries its own copy of the address policy.
 * The two copies must never drift apart: there is one list of blocked ranges.
 */

const fs = require('fs');
const path = require('path');

describe('pm2-server copy of the address policy', () => {
    it('Should be byte-identical to lib/ssrfPolicy.js', () => {
        const backend = fs.readFileSync(path.join(__dirname, '../../lib/ssrfPolicy.js'));
        const pm2Server = fs.readFileSync(path.join(__dirname, '../../../pm2-server/lib/ssrfPolicy.js'));

        expect(pm2Server.equals(backend)).toBe(true);
    });
});
