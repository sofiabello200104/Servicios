'use strict';

// Tests for lib/static-allowlist.js and lib/vercel-auth.js (+ api/page.js and
// the protected API handlers) using fake req/res. Run: node test/vercel-gate.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const core = require(path.join('..', 'lib', 'auth-core.js'));
const { resolveStatic, contentTypeFor } = require(path.join('..', 'lib', 'static-allowlist.js'));
const { requireSession, requirePageSession } = require(path.join('..', 'lib', 'vercel-auth.js'));

const ROOT = path.resolve(__dirname, '..');

function fakeRes() {
  const res = {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { res.headers[k] = v; },
    end(b) { res.body = b; res.ended = true; }
  };
  return res;
}

async function withEnv(env, fn) {
  const keys = ['SOFIA_AUTH_USER', 'SOFIA_AUTH_PASSWORD', 'SOFIA_AUTH_SECRET'];
  const saved = {};
  keys.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; });
  Object.assign(process.env, env);
  try { return await fn(); } finally {
    keys.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  }
}

const ENV = { SOFIA_AUTH_USER: 'u', SOFIA_AUTH_PASSWORD: 'p' };
const cookieFor = async () => core.COOKIE_NAME + '=' + await core.createSessionToken(ENV);

/* ==================== static allowlist ==================== */

test('resolveStatic allows index.html and files under assets/', () => {
  const idx = resolveStatic('index.html', ROOT);
  assert.equal(idx.file, path.join(ROOT, 'index.html'));
  assert.equal(idx.contentType, 'text/html; charset=utf-8');
  const js = resolveStatic('assets/js/app.js', ROOT);
  assert.equal(js.file, path.join(ROOT, 'assets', 'js', 'app.js'));
  assert.equal(js.contentType, 'application/javascript; charset=utf-8');
  assert.equal(resolveStatic('assets/css/app.css', ROOT).contentType, 'text/css; charset=utf-8');
});

test('resolveStatic rejects everything else', () => {
  const bad = [
    undefined, null, '', 'server.js', 'login.html', 'data.json', 'certs/key.pem', '../server.js',
    'assets/../certs/key.pem', 'assets/../../x.js', 'assets/./app.js', 'assets//app.js', 'assets/',
    '/assets/js/app.js', 'assets\\js\\app.js', 'assets/%2e%2e/x.js', 'assets/js/app.js\0', 'index.html/',
    'assets/js/noext', 'assets/js/app.exe', 'INDEX.HTML', ' index.html'
  ];
  bad.forEach((f) => assert.equal(resolveStatic(f, ROOT), null, String(f)));
});

test('contentTypeFor maps known extensions only', () => {
  assert.equal(contentTypeFor('a.svg'), 'image/svg+xml');
  assert.equal(contentTypeFor('a.woff2'), 'font/woff2');
  assert.equal(contentTypeFor('a.JSON'), 'application/json; charset=utf-8');
  assert.equal(contentTypeFor('a.exe'), null);
});

/* ==================== requireSession ==================== */

test('requireSession: no cookie -> 401 JSON no-store', async () => {
  await withEnv(ENV, async () => {
    const res = fakeRes();
    assert.equal(await requireSession({ method: 'GET', headers: {} }, res, '/api/config'), false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.deepEqual(JSON.parse(res.body), { ok: false, reason: 'unauthorized' });
  });
});

test('requireSession: bad cookie -> 401; valid cookie -> true and no response', async () => {
  await withEnv(ENV, async () => {
    const bad = fakeRes();
    assert.equal(await requireSession({ method: 'GET', headers: { cookie: core.COOKIE_NAME + '=x.y' } }, bad, '/api/config'), false);
    assert.equal(bad.statusCode, 401);
    const ok = fakeRes();
    assert.equal(await requireSession({ method: 'GET', headers: { cookie: await cookieFor() } }, ok, '/api/config'), true);
    assert.equal(ok.ended, undefined);
  });
});

test('requireSession: auth env unset -> 503 auth_not_configured', async () => {
  await withEnv({}, async () => {
    const res = fakeRes();
    assert.equal(await requireSession({ method: 'GET', headers: { cookie: await cookieFor() } }, res, '/api/novedades'), false);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(JSON.parse(res.body), { ok: false, reason: 'auth_not_configured' });
  });
});

test('requirePageSession redirects to /login without session, passes with one', async () => {
  await withEnv(ENV, async () => {
    const res = fakeRes();
    assert.equal(await requirePageSession({ method: 'GET', headers: {} }, res), false);
    assert.equal(res.statusCode, 302);
    assert.equal(res.headers.Location, '/login');
    const ok = fakeRes();
    assert.equal(await requirePageSession({ method: 'GET', headers: { cookie: await cookieFor() } }, ok), true);
  });
  await withEnv({}, async () => {
    const res = fakeRes();
    assert.equal(await requirePageSession({ method: 'GET', headers: {} }, res), false);
    assert.equal(res.statusCode, 302);
  });
});

/* ==================== handlers (no session never reaches the body) ==================== */

test('every protected API handler answers 401 without a session', async () => {
  const handlers = ['odata-proxy', 'config', 'config/test', 'config-test', 'sample', 'novedades'];
  await withEnv(ENV, async () => {
    for (const name of handlers) {
      const handler = require(path.join('..', 'api', name + '.js'));
      const res = fakeRes();
      res.status = (c) => { res.statusCode = c; return res; };
      res.json = (o) => { res.body = JSON.stringify(o); res.ended = true; };
      await handler({ method: 'GET', url: '/api/' + name, headers: {}, on() {} }, res);
      assert.equal(res.statusCode, 401, name);
      assert.equal(JSON.parse(res.body).reason, 'unauthorized', name);
    }
  });
});

test('page handler: redirect without session; serves index and assets with one; 404 otherwise', async () => {
  const handler = require(path.join('..', 'api', 'page.js'));
  const prev = process.cwd();
  process.chdir(ROOT);
  try {
    await withEnv(ENV, async () => {
      const anon = fakeRes();
      await handler({ method: 'GET', url: '/api/page.js?f=index.html', headers: {} }, anon);
      assert.equal(anon.statusCode, 302);
      assert.equal(anon.headers.Location, '/login');

      const cookie = await cookieFor();
      const get = async (f) => {
        const res = fakeRes();
        const done = new Promise((r) => { const end = res.end; res.end = (b) => { end(b); r(); }; });
        await handler({ method: 'GET', url: '/api/page.js?f=' + encodeURIComponent(f), headers: { cookie } }, res);
        await done;
        return res;
      };
      const idx = await get('index.html');
      assert.equal(idx.statusCode, 200);
      assert.equal(idx.headers['Content-Type'], 'text/html; charset=utf-8');
      assert.equal(idx.headers['Cache-Control'], 'private, no-cache');
      const js = await get('assets/js/app.js');
      assert.equal(js.statusCode, 200);
      assert.equal(js.headers['Content-Type'], 'application/javascript; charset=utf-8');
      assert.equal((await get('../server.js')).statusCode, 404);
      assert.equal((await get('assets/../certs/key.pem')).statusCode, 404);
      assert.equal((await get('assets/js/missing.js')).statusCode, 404);
    });
  } finally { process.chdir(prev); }
});
