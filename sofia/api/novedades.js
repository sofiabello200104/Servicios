'use strict';

// Vercel API function for GET/POST/DELETE /api/novedades.
//
// Storage is Upstash Redis (Vercel Marketplace integration), read through its
// REST API. Env vars set by the integration (either naming is accepted):
//
//   KV_REST_API_URL / KV_REST_API_TOKEN
//   UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
//
// Writes (POST, DELETE) additionally require the shared edit key:
//
//   SOFIA_NOVEDADES_KEY  — sent by the UI in the x-sofia-edit-key header.
//                          Mark it as "Secret". When unset, writes are refused.

const core = require('../lib/novedades-core');

const { requireSession } = require('../lib/vercel-auth');

module.exports = async function handler(req, res) {
  if (!(await requireSession(req, res, '/api/novedades'))) return;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  const len = parseInt(req.headers['content-length'] || '0', 10);
  if (len > core.MAX_BODY_BYTES) return res.status(413).json({ ok: false, reason: 'body_too_large' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }

  const result = await core.handleRequest(
    { method: req.method, headers: req.headers, query: req.query || {}, body },
    core.resolveStore(process.env, null),
    process.env.SOFIA_NOVEDADES_KEY
  );
  if (result.status === 405) res.setHeader('Allow', 'GET, POST, DELETE');
  res.status(result.status).json(result.body);
};
