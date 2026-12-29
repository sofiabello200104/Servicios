'use strict';

// Shared authentication core: one shared credential, stateless signed session
// cookie. Pure and dependency-free; it only uses Web Crypto
// (`globalThis.crypto.subtle`), so the same file runs in Node >= 20 (local
// server, Vercel functions, tests) and in Vercel Routing Middleware.
//
// Env (read from the `env` object passed in, never from process.env directly):
//   SOFIA_AUTH_USER      required  username
//   SOFIA_AUTH_PASSWORD  required  password
//   SOFIA_AUTH_SECRET    optional  session signing secret; when absent the
//                                  signing key is derived from user+password
//                                  (changing the password logs everyone out).
//
// Fail closed: when user or password is unset nothing but the login page is
// public and every login attempt is refused.

const COOKIE_NAME = 'sofia_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FIELD_LENGTH = 512;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/* ==================== Encoding helpers ==================== */

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) return null;
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  try {
    const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch (e) {
    return null;
  }
}

/* ==================== Config ==================== */

function isConfigured(env) {
  const e = env || {};
  return typeof e.SOFIA_AUTH_USER === 'string' && e.SOFIA_AUTH_USER.length > 0 &&
    typeof e.SOFIA_AUTH_PASSWORD === 'string' && e.SOFIA_AUTH_PASSWORD.length > 0;
}

function signingSecret(env) {
  if (typeof env.SOFIA_AUTH_SECRET === 'string' && env.SOFIA_AUTH_SECRET.length > 0) return env.SOFIA_AUTH_SECRET;
  return 'derived:' + env.SOFIA_AUTH_USER.length + ':' + env.SOFIA_AUTH_USER + ':' + env.SOFIA_AUTH_PASSWORD;
}

/* ==================== HMAC primitives ==================== */

async function hmac(secret, data) {
  const key = await globalThis.crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  return new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(data)));
}

// Constant-time equality over equal-length digests (no early exit).
function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/* ==================== Credentials ==================== */

// Both sides are reduced to fixed-size HMAC digests before comparing, so the
// comparison time never depends on where (or whether) the inputs differ, nor
// on their lengths. Both fields are always evaluated (no short-circuit).
async function checkCredentials(env, user, password) {
  if (!isConfigured(env)) return false;
  const u = typeof user === 'string' ? user : '';
  const p = typeof password === 'string' ? password : '';
  const secret = signingSecret(env);
  const [gu, eu, gp, ep] = await Promise.all([
    hmac(secret, 'user:' + u), hmac(secret, 'user:' + env.SOFIA_AUTH_USER),
    hmac(secret, 'pass:' + p), hmac(secret, 'pass:' + env.SOFIA_AUTH_PASSWORD)
  ]);
  const userOk = bytesEqual(gu, eu);
  const passOk = bytesEqual(gp, ep);
  return userOk && passOk;
}

/* ==================== Session tokens ==================== */

async function createSessionToken(env, nowMs) {
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const payload = toBase64Url(encoder.encode(JSON.stringify({ exp: now + SESSION_TTL_MS })));
  const sig = await hmac(signingSecret(env), payload);
  return payload + '.' + toBase64Url(sig);
}

async function verifySessionToken(env, token, nowMs) {
  if (!isConfigured(env) || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const given = fromBase64Url(parts[1]);
  if (!given) return false;
  const expected = await hmac(signingSecret(env), parts[0]);
  if (!bytesEqual(given, expected)) return false;
  const raw = fromBase64Url(parts[0]);
  if (!raw) return false;
  let payload;
  try { payload = JSON.parse(decoder.decode(raw)); } catch (e) { return false; }
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  return !!payload && typeof payload.exp === 'number' && payload.exp > now;
}

/* ==================== Cookies ==================== */

function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string' || !header) return out;
  header.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx < 0) return;
    const name = pair.slice(0, idx).trim();
    if (!name || Object.prototype.hasOwnProperty.call(out, name)) return;
    let value = pair.slice(idx + 1).trim();
    if (value.length >= 2 && value[0] === '"' && value[value.length - 1] === '"') value = value.slice(1, -1);
    try { out[name] = decodeURIComponent(value); } catch (e) { out[name] = value; }
  });
  return out;
}

function sessionCookie(token, secure) {
  return COOKIE_NAME + '=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' +
    Math.floor(SESSION_TTL_MS / 1000) + (secure ? '; Secure' : '');
}

function clearCookie(secure) {
  return COOKIE_NAME + '=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' + (secure ? '; Secure' : '');
}

/* ==================== Routing decision ==================== */

function isPublicPath(pathname, method) {
  const m = String(method || 'GET').toUpperCase();
  // /login.js is the login page's script: the local server's CSP forbids
  // inline scripts, and the login page cannot load /assets/* (protected).
  if (pathname === '/login' || pathname === '/login.js') return m === 'GET' || m === 'HEAD';
  if (pathname === '/api/login' || pathname === '/api/logout') return m === 'POST';
  return false;
}

function isApiPath(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/');
}

// Returns one of:
//   { action: 'allow' }
//   { action: 'redirect', location: '/login' }   pages without a session
//   { action: 'unauthorized' }                   /api/* without a session (401)
//   { action: 'not_configured' }                 /api/* while env is unset (503)
async function decide(env, req, nowMs) {
  const pathname = req.pathname || '/';
  if (isPublicPath(pathname, req.method)) return { action: 'allow' };
  const api = isApiPath(pathname);
  if (!isConfigured(env)) return api ? { action: 'not_configured' } : { action: 'redirect', location: '/login' };
  const token = parseCookies(req.cookieHeader)[COOKIE_NAME];
  if (await verifySessionToken(env, token, nowMs)) return { action: 'allow' };
  return api ? { action: 'unauthorized' } : { action: 'redirect', location: '/login' };
}

/* ==================== Login handler ==================== */

const NO_STORE = { 'Cache-Control': 'no-store' };

// `body` is the already-parsed JSON body (or null/non-object when invalid).
// Adapters add the anti-brute-force delay when `failed` is true.
async function handleLogin(env, body, secure, nowMs) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      typeof body.user !== 'string' || typeof body.password !== 'string' ||
      body.user.length > MAX_FIELD_LENGTH || body.password.length > MAX_FIELD_LENGTH) {
    return { status: 400, headers: Object.assign({}, NO_STORE), body: { ok: false, reason: 'invalid_body' } };
  }
  if (!isConfigured(env)) {
    return { status: 503, headers: Object.assign({}, NO_STORE), body: { ok: false, reason: 'auth_not_configured' } };
  }
  if (!(await checkCredentials(env, body.user, body.password))) {
    return { status: 401, headers: Object.assign({}, NO_STORE), body: { ok: false, reason: 'invalid_credentials' }, failed: true };
  }
  const token = await createSessionToken(env, nowMs);
  return {
    status: 200,
    headers: Object.assign({ 'Set-Cookie': sessionCookie(token, secure) }, NO_STORE),
    body: { ok: true }
  };
}

function handleLogout(secure) {
  return {
    status: 200,
    headers: Object.assign({ 'Set-Cookie': clearCookie(secure) }, NO_STORE),
    body: { ok: true }
  };
}

const FAILED_LOGIN_DELAY_MS = 500;

module.exports = {
  COOKIE_NAME,
  SESSION_TTL_MS,
  FAILED_LOGIN_DELAY_MS,
  isConfigured,
  checkCredentials,
  createSessionToken,
  verifySessionToken,
  parseCookies,
  sessionCookie,
  clearCookie,
  isPublicPath,
  decide,
  handleLogin,
  handleLogout
};
