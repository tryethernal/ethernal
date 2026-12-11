/**
 * @fileoverview Repro: does a landing/blog visit's PostHog identity survive into an app signup?
 * Loads the real posthog-js builds the landing (1.357.2) and the app (1.215.5) ship, on the real
 * hostnames (tryethernal.com, app.tryethernal.com), with every request intercepted (nothing leaves
 * the machine). Runs the flow twice: "current" = the anonymous branch of the user store as on develop
 * (localStorage.clear + posthog.reset), "fixed" = reset only when the analytics identity is identified.
 * Usage: ./run.sh   (downloads the two posthog-js builds with npm pack into a temp dir)
 * Env: PH_APP_JS, PH_LANDING_JS = paths to dist/array.full.js; PW_MODULE = playwright entry (default 'playwright').
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

const { chromium } = await import(process.env.PW_MODULE || 'playwright');
const LANDING_JS = fs.readFileSync(process.env.PH_LANDING_JS, 'utf8');
const APP_JS = fs.readFileSync(process.env.PH_APP_JS, 'utf8');
const TOKEN = 'phc_test_token_same_on_both';

const landingHtml = `<!doctype html><html><head><script src="/ph.js"></script><script>
posthog.init('${TOKEN}', { api_host: '/ingest', ui_host: 'https://us.posthog.com', person_profiles: 'identified_only',
  capture_pageview: false, capture_pageleave: true, autocapture: true, ip: true, request_batching: false });
posthog.capture('$pageview', { $current_url: location.href });
posthog.capture('landing:cta_click', { cta: 'get_started' });
window.__ready = true;
</script></head><body>landing</body></html>`;

// Mirrors src/plugins/posthog.js + the anonymous branch of src/stores/user.js updateUser(null).
const appHtml = (mode) => `<!doctype html><html><head><script src="/ph.js"></script><script>
posthog.init('${TOKEN}', { api_host: '/ingest', ui_host: 'https://us.posthog.com', person_profiles: 'identified_only',
  autocapture: true, capture_pageview: true, capture_pageleave: true, ip: true, request_batching: false });
window.anonymousPath = function () {           // App.vue: getCurrentUser() failed -> updateUser(null)
  localStorage.clear();
  ${mode === 'current'
    ? 'posthog.reset();'
    : "if (posthog.get_property('$user_state') === 'identified') posthog.reset();"}
};
window.__ready = true;
</script></head><body>app</body></html>`;

function decode(req) {
    const buf = req.postDataBuffer();
    if (!buf) return [];
    let text;
    try { text = zlib.gunzipSync(buf).toString(); } catch { text = buf.toString(); }
    if (text.startsWith('data=')) text = Buffer.from(decodeURIComponent(text.slice(5)), 'base64').toString();
    try { const j = JSON.parse(text); return Array.isArray(j) ? j : (j.batch || [j]); } catch { return []; }
}

async function run(mode) {
    const browser = await chromium.launch({ args: ['--disable-blink-features=AutomationControlled'] }); // posthog-js drops navigator.webdriver sessions as bots
    const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' }); // posthog-js drops HeadlessChrome UAs as bots
    const events = [];
    await ctx.route('**/*', async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        if (u.pathname === '/ph.js')
            return route.fulfill({ contentType: 'application/javascript', body: u.hostname === 'app.tryethernal.com' ? APP_JS : LANDING_JS });
        if (u.pathname.startsWith('/ingest')) {
            { const d = decode(req); if (process.env.DBG) console.error(req.method, u.hostname, u.pathname + u.search, (req.postDataBuffer()||"").length, d.map(e => e.event).join(",")); for (const e of d) events.push({ host: u.hostname, ...e }); }
            if (u.pathname.endsWith('config.js'))
                return route.fulfill({ contentType: 'application/javascript', body: `(window._POSTHOG_REMOTE_CONFIG = window._POSTHOG_REMOTE_CONFIG || {})['${TOKEN}'] = { config: {}, siteApps: [] };` });
            return route.fulfill({ contentType: 'application/json', body: '{}' });
        }
        if (u.hostname === 'tryethernal.com') return route.fulfill({ contentType: 'text/html', body: landingHtml });
        if (u.hostname === 'app.tryethernal.com') return route.fulfill({ contentType: 'text/html', body: appHtml(mode) });
        return route.fulfill({ status: 404, body: '' });
    });
    const page = await ctx.newPage();
    // 1. Blog/landing visit from reddit with a campaign UTM
    await page.goto('http://tryethernal.com/blog/some-post?utm_source=reddit&utm_medium=social&utm_campaign=dec_test',
        { referer: 'https://www.reddit.com/r/ethdev/' });
    await page.waitForFunction(() => window.__ready);
    const landingId = await page.evaluate(() => posthog.get_distinct_id());
    await page.waitForTimeout(500);
    // 2. Click CTA -> app /auth (internal UTM appended as the real navbar CTA does)
    await page.goto('http://app.tryethernal.com/auth?flow=public&utm_source=landing&utm_medium=navbar&utm_campaign=get_started',
        { referer: 'http://tryethernal.com/' });
    await page.waitForFunction(() => window.__ready);
    const appIdOnLoad = await page.evaluate(() => posthog.get_distinct_id());
    // 3. Anonymous visitor: session check fails -> updateUser(null)
    await page.evaluate(() => window.anonymousPath());
    const appIdAfterCheck = await page.evaluate(() => posthog.get_distinct_id());
    // 4. Signup succeeds -> updateUser(user) -> identify
    await page.evaluate(() => { posthog.capture('onboarding:signup_success'); posthog.identify('424242', { email: 'repro@example.com' }); });
    await page.waitForTimeout(500);
    // 5. Logout (identified user) must still reset
    await page.evaluate(() => window.anonymousPath());
    const idAfterLogout = await page.evaluate(() => posthog.get_distinct_id());
    // 6. Independent case: an identified user comes back after their session expired (new page load,
    //    identity read back from storage) -> the anonymous branch must still drop the old identity.
    await page.evaluate(() => posthog.identify('777777'));
    await page.reload();
    await page.waitForFunction(() => window.__ready);
    const idBeforeExpiredCheck = await page.evaluate(() => posthog.get_distinct_id());
    await page.evaluate(() => window.anonymousPath());
    const idAfterExpiredCheck = await page.evaluate(() => posthog.get_distinct_id());
    // flush
    await page.evaluate(() => posthog.capture('flush_marker'));
    await page.waitForTimeout(4000);
    await browser.close();

    const identify = events.find(e => e.event === '$identify');
    const p = identify ? { ...identify.properties, $set_once: identify.$set_once || identify.properties.$set_once } : {};
    return {
        mode,
        landingId, appIdOnLoad, appIdAfterCheck, idAfterLogout,
        identify_anon_distinct_id: p.$anon_distinct_id,
        identify_set_once: p.$set_once && Object.fromEntries(Object.entries(p.$set_once).filter(([k]) => /initial_(utm_source|utm_campaign|referring_domain|current_url)/.test(k))),
        checks: {
            app_reads_landing_cookie_id: appIdOnLoad === landingId,
            anon_id_preserved_through_session_check: appIdAfterCheck === landingId,
            identify_merges_landing_id: p.$anon_distinct_id === landingId,
            initial_utm_source_is_reddit: !!p.$set_once && p.$set_once.$initial_utm_source === 'reddit',
            initial_referrer_is_reddit: !!p.$set_once && p.$set_once.$initial_referring_domain === 'www.reddit.com',
            logout_still_resets: idAfterLogout !== '424242',
            expired_identified_session_still_resets: idBeforeExpiredCheck === '777777' && idAfterExpiredCheck !== '777777'
        },
        eventsCaptured: events.length,
        dump: process.env.DUMP ? events.map(e => ({ host: e.host, event: e.event, did: e.properties && e.properties.distinct_id, set_once: e.$set_once || (e.properties && e.properties.$set_once), set: e.$set })) : undefined
    };
}

// "current" is expected to show the bug (some checks false); the build is good only if every "fixed" check is true.
for (const mode of ['current', 'fixed']) {
    const result = await run(mode);
    console.log(JSON.stringify(result, null, 2));
    if (mode === 'fixed' && !Object.values(result.checks).every(Boolean))
        process.exitCode = 1;
}
