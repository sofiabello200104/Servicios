'use strict';

// Vercel API function for POST /api/logout: clears the session cookie.

const core = require('../lib/auth-core');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, reason: 'method_not_allowed' });
  }
  const result = core.handleLogout(true);
  Object.keys(result.headers).forEach((k) => res.setHeader(k, result.headers[k]));
  res.status(result.status).json(result.body);
};
