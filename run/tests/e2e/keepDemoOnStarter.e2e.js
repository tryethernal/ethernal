/**
 * @fileoverview End-to-end check (real Postgres, real routes, real jobs, nothing mocked) of the
 * "Keep my explorer" link for a visitor who already used a trial and picks the free plan (Starter).
 *
 * Flow: create a demo explorer with the real demo route -> the expiry job hides it and marks it for
 * deletion -> the visitor opens the link and picks Starter -> the explorer is theirs, public, on the
 * free plan, and the expiry job (run until it deletes things) leaves it alone. A control demo explorer
 * that nobody keeps is deleted by the same job runs.
 *
 * Opt-in: not part of `npm test` (the default Jest config only runs *.test.js and mocks Redis/queues).
 * Needs a Postgres with every migration applied (TimescaleDB, database `ethernal`) and a Redis.
 * No email is sent: nothing here starts a worker, and the sender configuration is synthetic.
 *
 *   cd run && DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=postgres DB_PASSWORD=postgres \
 *     REDIS_URL=redis://127.0.0.1:6379 npx jest --config tests/e2e/jest.config.js
 */

process.env.NODE_ENV = 'development';
process.env.APP_DOMAIN = 'ethernal.test';
process.env.DEFAULT_PLAN_SLUG = 'demo';
process.env.ENCRYPTION_KEY = '382A5C31A96D38E3DF430E5101E8D07D';
process.env.ENCRYPTION_JWT_SECRET = '26F95488BA7D7E545B1B8669990739BB21A0A6D3EFB4910C0460B068BDDD3E1C';
// Fake Stripe credentials only switch the Stripe-gated routes on; the free-plan paths never call Stripe.
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fake';
process.env.REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '5432';
process.env.DB_USER = process.env.DB_USER || 'postgres';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'postgres';
delete process.env.DEMO_USER_ID; // set once the demo account exists: it switches the demo routes on
process.env.MAILJET_PUBLIC_KEY = require('crypto').randomUUID();
process.env.MAILJET_PRIVATE_KEY = require('crypto').randomUUID();
process.env.DEMO_EXPLORER_SENDER = 'demo@example.com';
delete process.env.DRIP_UNSUBSCRIBE_SECRET;

const http = require('http');
const supertest = require('supertest');

const NETWORK_ID = 31337;
let rpcServer, rpcUrl;
let models, db, crypto, app, request, removeExpiredExplorers;
let demoUser, visitor;

/**
 * Starts a JSON-RPC server that only knows its chain id, enough for the demo route to accept it.
 * @returns {Promise<string>} URL of the server
 */
const startRpc = () => new Promise(resolve => {
    rpcServer = http.createServer((req, res) => {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            const { id, method } = JSON.parse(body);
            const results = { eth_chainId: '0x' + NETWORK_ID.toString(16), net_version: String(NETWORK_ID) };
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(method in results ?
                { jsonrpc: '2.0', id, result: results[method] } :
                { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' }}));
        });
    }).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${rpcServer.address().port}`));
});

/**
 * Creates a demo explorer through the real demo route and its drip schedule (as the route does when drip is enabled).
 * @param {string} name - Explorer name
 * @returns {Promise<Object>} The explorer row and its demo token
 */
const createDemoExplorer = async name => {
    const response = await request.post('/api/demo/explorers').send({ name, rpcServer: rpcUrl, email: `${name}@example.com` });
    expect(response.status).toEqual(200);
    const explorer = await models.Explorer.findOne({ where: { name } });
    expect(explorer.isDemo).toBe(true);
    expect(explorer.userId).toEqual(demoUser.id);
    await db.createDripSchedule(explorer.id, `${name}@example.com`);
    const url = new URL(require('../../lib/demoClaim').demoClaimUrl(explorer.id));
    return { explorer, token: url.searchParams.get('explorerToken') };
};

/**
 * Makes a demo explorer older than its plan's expiry, so the expiry job picks it up.
 * @param {number} explorerId - Explorer ID
 */
const age = explorerId => models.Explorer.update({ createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) }, { where: { id: explorerId }, silent: true });

/**
 * Runs the expiry job twice: the first pass hides the explorer and sets the 48h grace period,
 * then the grace period is moved into the past so the second pass deletes whatever is still marked.
 * @param {number[]} workspaceIds - Workspaces to bring to the end of their grace period
 */
const runExpiryUntilDeletion = async workspaceIds => {
    await removeExpiredExplorers();
    await models.Workspace.update({ deleteAfter: new Date(Date.now() - 1000) }, { where: { id: workspaceIds, deleteAfter: { [models.Sequelize.Op.ne]: null } } });
    return removeExpiredExplorers();
};

const authAs = user => ({ Authorization: `Bearer ${user.getApiToken()}` });

beforeAll(async () => {
    rpcUrl = await startRpc();
    models = require('../../models');
    crypto = require('../../lib/crypto');
    db = require('../../lib/firebase');

    // The two plans the flow uses, and fresh accounts (re-runnable on the same database)
    await models.StripePlan.findOrCreate({ where: { slug: 'demo' }, defaults: { name: 'Demo', price: 0, public: false, capabilities: { expiresAfter: 7, txLimit: 5000 } } });
    await models.StripePlan.findOrCreate({ where: { slug: 'free' }, defaults: { name: 'Starter', price: 0, public: true, capabilities: { txLimit: 0 } } });

    const suffix = Date.now();
    const createUser = async (label, canTrial) => {
        const created = await db.createUser(`uid-${label}-${suffix}`, { email: `${label}-${suffix}@example.com`, apiKey: crypto.encrypt(`key-${label}`), stripeCustomerId: `cus_${label}_${suffix}`, plan: 'free' });
        await models.User.update({ canTrial }, { where: { id: created.id } });
        return models.User.findByPk(created.id);
    };
    demoUser = await createUser('demo', false);
    visitor = await createUser('visitor', false); // already used their trial

    process.env.DEMO_USER_ID = String(demoUser.id);
    removeExpiredExplorers = require('../../jobs/removeExpiredExplorers');
    app = require('../../app');
    request = supertest(app);
});

afterAll(async () => {
    await new Promise(resolve => rpcServer.close(resolve));
    const queues = require('../../queues');
    await Promise.all(Object.values(queues).map(queue => queue.close()));
    await require('../../lib/redis').quit();
    await models.sequelize.close();
});

describe('Keep my explorer, picking Starter from a demo', () => {
    let kept, control;

    beforeAll(async () => {
        kept = await createDemoExplorer(`keep-me-${Date.now()}`);
        control = await createDemoExplorer(`forget-me-${Date.now()}`);
        await age(kept.explorer.id);
        await age(control.explorer.id);
        // The first expiry pass hides both explorers and marks them for deletion: the state the visitor finds
        await removeExpiredExplorers();
    });

    it('starts from a hidden demo explorer marked for deletion', async () => {
        const workspace = await models.Workspace.findByPk(kept.explorer.workspaceId);
        expect(workspace.public).toBe(false);
        expect(workspace.pendingDeletion).toBe(true);
        expect(workspace.deleteAfter).not.toBeNull();
    });

    it('why the picker needs the demo route: the owned-explorer subscription route cannot see a demo explorer', async () => {
        const response = await request.post(`/api/explorers/${kept.explorer.id}/subscription`)
            .set(authAs(visitor)).send({ data: { planSlug: 'free' } });
        expect(response.status).toEqual(400);
        expect(response.text).toEqual('Can\'t find explorer.');
    });

    it('needs a signed-in user', async () => {
        const response = await request.post('/api/demo/migrateExplorerToFreePlan').send({ data: { token: kept.token } });
        expect(response.status).toEqual(401);
    });

    it('needs a valid demo token', async () => {
        const response = await request.post('/api/demo/migrateExplorerToFreePlan').set(authAs(visitor)).send({ data: { token: 'not-a-token' } });
        expect([400, 500]).toContain(response.status);
        expect((await models.Explorer.findByPk(kept.explorer.id)).isDemo).toBe(true);
    });

    it('keeps the explorer for the visitor on the free plan', async () => {
        const response = await request.post('/api/demo/migrateExplorerToFreePlan').set(authAs(visitor)).send({ data: { token: kept.token } });
        expect(response.status).toEqual(200);
        expect(response.body).toEqual({ explorerId: kept.explorer.id });

        const explorer = await models.Explorer.findByPk(kept.explorer.id, { include: [{ model: models.StripeSubscription, as: 'stripeSubscription', include: 'stripePlan' }, 'workspace'] });
        expect(explorer.userId).toEqual(visitor.id);
        expect(explorer.isDemo).toBe(false);
        expect(explorer.stripeSubscription.stripePlan.slug).toEqual('free');
        expect(explorer.stripeSubscription.status).toEqual('active');
        expect(explorer.stripeSubscription.stripeId).toBeNull();
        expect(explorer.workspace.userId).toEqual(visitor.id);
        expect(explorer.workspace.public).toBe(true);
        expect(explorer.workspace.pendingDeletion).toBe(false);
        expect(explorer.workspace.deleteAfter).toBeNull();
        expect((await models.User.findByPk(visitor.id)).currentWorkspaceId).toEqual(explorer.workspaceId);
    });

    it('stops the remaining drip emails', async () => {
        const pending = await models.DemoDripSchedule.count({ where: { explorerId: kept.explorer.id, sentAt: null, skipped: false } });
        expect(pending).toEqual(0);
        const controlPending = await models.DemoDripSchedule.count({ where: { explorerId: control.explorer.id, sentAt: null, skipped: false } });
        expect(controlPending).toBeGreaterThan(0);
    });

    it('does not hand the explorer over a second time with the same link', async () => {
        const response = await request.post('/api/demo/migrateExplorerToFreePlan').set(authAs(visitor)).send({ data: { token: kept.token } });
        // Same answer as the paid path: the explorer is no longer on the demo account
        expect(response.status).toEqual(400);
        expect(response.text).toEqual('Could not find explorer.');
    });

    it('survives the deletion job, while the demo explorer nobody kept is deleted', async () => {
        const deleted = await runExpiryUntilDeletion([kept.explorer.workspaceId, control.explorer.workspaceId]);

        expect(deleted).toContain(control.explorer.slug);
        expect(deleted).not.toContain(kept.explorer.slug);
        expect(await models.Explorer.findByPk(control.explorer.id)).toBeNull();

        const explorer = await models.Explorer.findByPk(kept.explorer.id, { include: 'workspace' });
        expect(explorer).not.toBeNull();
        expect(explorer.workspace.public).toBe(true);
        expect(explorer.workspace.pendingDeletion).toBe(false);
    });
});
