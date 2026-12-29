'use strict';

// Vercel API function for POST /api/login. Body: { user, password }.
// Env: SOFIA_AUTH_USER, SOFIA_AUTH_PASSWORD, optional SOFIA_AUTH_SECRET.
// On success sets the HttpOnly `sofia_session` cookie (Secure on Vercel).

const core = require('../lib/auth-core');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, reason: 'method_not_allowed' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }

  const result = await core.handleLogin(process.env, body, true);
  // Slow down brute force: failed attempts cost the caller extra time.
  if (result.failed) await sleep(core.FAILED_LOGIN_DELAY_MS);
  Object.keys(result.headers).forEach((k) => res.setHeader(k, result.headers[k]));
  res.status(result.status).json(result.body);
};
