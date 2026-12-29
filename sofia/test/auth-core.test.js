'use strict';

// Tests for lib/auth-core.js. Run with: node test/auth-core.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const core = require(path.join('..', 'lib', 'auth-core.js'));

const ENV = { SOFIA_AUTH_USER: 'owner', SOFIA_AUTH_PASSWORD: 'test-pass-123' };
const NOW = 1_700_000_000_000;

async function cookieFor(env, now) {
  return core.COOKIE_NAME + '=' + await core.createSessionToken(env, now);
}

/* ==================== Config ==================== */

test('isConfigured requires both user and password', () => {
  assert.equal(core.isConfigured({}), false);
  assert.equal(core.isConfigured(undefined), false);
  assert.equal(core.isConfigured({ SOFIA_AUTH_USER: 'u' }), false);
  assert.equal(core.isConfigured({ SOFIA_AUTH_PASSWORD: 'p' }), false);
  assert.equal(core.isConfigured({ SOFIA_AUTH_USER: '', SOFIA_AUTH_PASSWORD: 'p' }), false);
  assert.equal(core.isConfigured(ENV), true);
});

/* ==================== Credentials ==================== */

test('checkCredentials accepts the right pair only', async () => {
  assert.equal(await core.checkCredentials(ENV, 'owner', 'test-pass-123'), true);
  assert.equal(await core.checkCredentials(ENV, 'owner', 'wrong'), false);
  assert.equal(await core.checkCredentials(ENV, 'other', 'test-pass-123'), false);
  assert.equal(await core.checkCredentials(ENV, 'owner', 'test-pass-1234'), false);
  assert.equal(await core.checkCredentials(ENV, '', ''), false);
  assert.equal(await core.checkCredentials(ENV, undefined, null), false);
});

test('checkCredentials refuses everything when unconfigured', async () => {
  assert.equal(await core.checkCredentials({}, '', ''), false);
  assert.equal(await core.checkCredentials({}, 'owner', 'test-pass-123'), false);
});

/* ==================== Tokens ==================== */

test('a fresh token verifies and expires after 12 hours', async () => {
  const token = await core.createSessionToken(ENV, NOW);
  assert.equal(await core.verifySessionToken(ENV, token, NOW + 1000), true);
  assert.equal(await core.verifySessionToken(ENV, token, NOW + core.SESSION_TTL_MS - 1), true);
  assert.equal(await core.verifySessionToken(ENV, token, NOW + core.SESSION_TTL_MS), false);
  assert.equal(await core.verifySessionToken(ENV, token, NOW + core.SESSION_TTL_MS + 1), false);
});

test('tampered tokens are rejected', async () => {
  const token = await core.createSessionToken(ENV, NOW);
  const [payload, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ exp: NOW + 10 * core.SESSION_TTL_MS })).toString('base64url');
  assert.equal(await core.verifySessionToken(ENV, forged + '.' + sig, NOW), false);
  assert.equal(await core.verifySessionToken(ENV, payload + '.' + sig.slice(0, -2) + 'AA', NOW), false);
  assert.equal(await core.verifySessionToken(ENV, payload, NOW), false);
  assert.equal(await core.verifySessionToken(ENV, payload + '.' + sig + '.x', NOW), false);
  assert.equal(await core.verifySessionToken(ENV, '', NOW), false);
  assert.equal(await core.verifySessionToken(ENV, undefined, NOW), false);
  assert.equal(await core.verifySessionToken(ENV, '!!!.???', NOW), false);
});

test('tokens do not verify under a different password or secret, nor when unconfigured', async () => {
  const token = await core.createSessionToken(ENV, NOW);
  assert.equal(await core.verifySessionToken({ ...ENV, SOFIA_AUTH_PASSWORD: 'changed' }, token, NOW), false);
  assert.equal(await core.verifySessionToken({ ...ENV, SOFIA_AUTH_SECRET: 's3cret' }, token, NOW), false);
  assert.equal(await core.verifySessionToken({}, token, NOW), false);
  const withSecret = { ...ENV, SOFIA_AUTH_SECRET: 's3cret' };
  const t2 = await core.createSessionToken(withSecret, NOW);
  assert.equal(await core.verifySessionToken(withSecret, t2, NOW), true);
  // With an explicit secret, a password change keeps sessions valid.
  assert.equal(await core.verifySessionToken({ ...withSecret, SOFIA_AUTH_PASSWORD: 'changed' }, t2, NOW), true);
});

/* ==================== Cookies ==================== */

test('parseCookies handles multiple, quoted, encoded and malformed pairs', () => {
  assert.deepEqual(core.parseCookies(undefined), {});
  assert.deepEqual(core.parseCookies(''), {});
  assert.deepEqual(core.parseCookies('a=1; b=2'), { a: '1', b: '2' });
  assert.deepEqual(core.parseCookies('a="x y"; junk; c=%41'), { a: 'x y', c: 'A' });
  assert.deepEqual(core.parseCookies('a=1; a=2'), { a: '1' });
  assert.equal(core.parseCookies('t=abc=def').t, 'abc=def');
});

test('sessionCookie and clearCookie carry the hardening attributes', () => {
  const c = core.sessionCookie('tok', true);
  assert.match(c, /^sofia_session=tok; /);
  for (const attr of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=43200', 'Secure']) assert.ok(c.includes(attr), attr);
  assert.ok(!core.sessionCookie('tok', false).includes('Secure'));
  const cleared = core.clearCookie(true);
  assert.ok(cleared.startsWith('sofia_session=;'));
  assert.ok(cleared.includes('Max-Age=0') && cleared.includes('Secure') && cleared.includes('HttpOnly'));
  assert.ok(!core.clearCookie(false).includes('Secure'));
});

/* ==================== isPublicPath / decide ==================== */

test('isPublicPath only allows the login page and the auth POST endpoints', () => {
  assert.equal(core.isPublicPath('/login', 'GET'), true);
  assert.equal(core.isPublicPath('/login.js', 'GET'), true);
  assert.equal(core.isPublicPath('/login', 'POST'), false);
  assert.equal(core.isPublicPath('/api/login', 'POST'), true);
  assert.equal(core.isPublicPath('/api/login', 'GET'), false);
  assert.equal(core.isPublicPath('/api/logout', 'POST'), true);
  assert.equal(core.isPublicPath('/', 'GET'), false);
  assert.equal(core.isPublicPath('/login/x', 'GET'), false);
});

test('decide without a session: pages redirect, APIs get 401', async () => {
  const d = (pathname, method = 'GET') => core.decide(ENV, { method, pathname, cookieHeader: '' }, NOW);
  assert.deepEqual(await d('/'), { action: 'redirect', location: '/login' });
  assert.deepEqual(await d('/assets/x.js'), { action: 'redirect', location: '/login' });
  assert.deepEqual(await d('/index.html'), { action: 'redirect', location: '/login' });
  assert.deepEqual(await d('/api/odata-proxy'), { action: 'unauthorized' });
  assert.deepEqual(await d('/api/novedades'), { action: 'unauthorized' });
  assert.deepEqual(await d('/api/config', 'POST'), { action: 'unauthorized' });
  assert.deepEqual(await d('/login'), { action: 'allow' });
  assert.deepEqual(await d('/api/login', 'POST'), { action: 'allow' });
  assert.deepEqual(await d('/api/logout', 'POST'), { action: 'allow' });
});

test('decide with a valid session allows everything; expired or forged does not', async () => {
  const good = await cookieFor(ENV, NOW);
  const d = (pathname, cookieHeader, now = NOW + 1000) => core.decide(ENV, { method: 'GET', pathname, cookieHeader }, now);
  assert.deepEqual(await d('/', good), { action: 'allow' });
  assert.deepEqual(await d('/assets/x.js', 'x=1; ' + good), { action: 'allow' });
  assert.deepEqual(await d('/api/odata-proxy', good), { action: 'allow' });
  assert.deepEqual(await d('/api/odata-proxy', good, NOW + core.SESSION_TTL_MS + 1), { action: 'unauthorized' });
  assert.deepEqual(await d('/', good, NOW + core.SESSION_TTL_MS + 1), { action: 'redirect', location: '/login' });
  assert.deepEqual(await d('/api/novedades', 'sofia_session=forged.value'), { action: 'unauthorized' });
});

test('decide when unconfigured: only the public paths pass', async () => {
  const d = (pathname, method = 'GET') => core.decide({}, { method, pathname, cookieHeader: '' }, NOW);
  assert.deepEqual(await d('/login'), { action: 'allow' });
  assert.deepEqual(await d('/api/login', 'POST'), { action: 'allow' });
  assert.deepEqual(await d('/'), { action: 'redirect', location: '/login' });
  assert.deepEqual(await d('/api/config'), { action: 'not_configured' });
  // A token minted under some other config never works here.
  const token = await cookieFor(ENV, NOW);
  assert.deepEqual(await core.decide({}, { method: 'GET', pathname: '/api/config', cookieHeader: token }, NOW), { action: 'not_configured' });
});

/* ==================== handleLogin / handleLogout ==================== */

test('handleLogin: 400 on a bad body, 503 unconfigured, 401 on bad creds, 200 + cookie on success', async () => {
  for (const bad of [null, undefined, 'x', [], {}, { user: 'a' }, { user: 1, password: 2 }, { user: 'a'.repeat(600), password: 'p' }]) {
    const r = await core.handleLogin(ENV, bad, false, NOW);
    assert.equal(r.status, 400);
    assert.equal(r.headers['Set-Cookie'], undefined);
  }

  const unconf = await core.handleLogin({}, { user: 'owner', password: 'x' }, true, NOW);
  assert.equal(unconf.status, 503);
  assert.equal(unconf.body.reason, 'auth_not_configured');
  assert.equal(unconf.headers['Set-Cookie'], undefined);

  const wrong = await core.handleLogin(ENV, { user: 'owner', password: 'nope' }, true, NOW);
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.reason, 'invalid_credentials');
  assert.equal(wrong.failed, true);
  assert.equal(wrong.headers['Set-Cookie'], undefined);

  const ok = await core.handleLogin(ENV, { user: 'owner', password: 'test-pass-123' }, true, NOW);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.equal(ok.headers['Cache-Control'], 'no-store');
  const setCookie = ok.headers['Set-Cookie'];
  assert.ok(setCookie.includes('Secure') && setCookie.includes('HttpOnly'));
  const cookieHeader = setCookie.split(';')[0];
  assert.deepEqual(await core.decide(ENV, { method: 'GET', pathname: '/', cookieHeader }, NOW + 1), { action: 'allow' });
});

test('handleLogout clears the cookie', () => {
  const r = core.handleLogout(false);
  assert.equal(r.status, 200);
  assert.ok(r.headers['Set-Cookie'].includes('Max-Age=0'));
});
