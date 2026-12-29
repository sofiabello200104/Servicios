'use strict';

// Session enforcement inside Vercel Functions (Routing Middleware does not run
// with the legacy `routes` in vercel.json). Thin adapter over lib/auth-core.js.

const core = require('./auth-core');

function cookieOf(req) {
  const h = req && req.headers ? req.headers.cookie : '';
  return Array.isArray(h) ? h.join('; ') : h || '';
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

// API functions: returns true only when allowed; otherwise it has already
// answered 401 (no session) or 503 (auth not configured). `pathname` must be
// the real /api/... path so the core treats the request as an API call.
async function requireSession(req, res, pathname) {
  const decision = await core.decide(process.env, {
    method: req.method,
    pathname: pathname || '/api/unknown',
    cookieHeader: cookieOf(req)
  });
  if (decision.action === 'allow') return true;
  if (decision.action === 'not_configured') sendJson(res, 503, { ok: false, reason: 'auth_not_configured' });
  else sendJson(res, 401, { ok: false, reason: 'unauthorized' });
  return false;
}

// Page functions: same check, but any denial is a 302 to /login.
async function requirePageSession(req, res) {
  const decision = await core.decide(process.env, {
    method: req.method,
    pathname: '/',
    cookieHeader: cookieOf(req)
  });
  if (decision.action === 'allow') return true;
  res.statusCode = 302;
  res.setHeader('Location', '/login');
  res.setHeader('Cache-Control', 'no-store');
  res.end();
  return false;
}

module.exports = { requireSession, requirePageSession };
