'use strict';

// Transport-agnostic handlers for /api/flujo-snapshot and /api/flujo, shared by
// the Vercel functions (api/*.js) and the local server. They only need the
// plain Node req/res surface (statusCode, setHeader, end), which both provide.
// Session checks are injected (`deps.requireSession`) so tests can fake them;
// the middleware does not run on this project, so every function enforces
// auth itself.

const crypto = require('crypto');
const zlib = require('zlib');
const { parseIsoDate } = require('./novedades-core');
const { runSnapshot, bogotaDay } = require('./flujo-snapshot');

const MAX_RANGE_DAYS = 370;
const DEFAULT_RANGE_DAYS = 30;
const DAY_MS = 86400000;

function sendJson(res, status, body, acceptEncoding) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  let data = Buffer.from(JSON.stringify(body), 'utf8');
  if (data.length > 4096 && /\bgzip\b/.test(acceptEncoding || '')) {
    data = zlib.gzipSync(data);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
  }
  res.end(data);
}

function headerOf(req, name) {
  const v = req.headers && req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

// Vercel Cron sends `Authorization: Bearer ${CRON_SECRET}`. Refused when the
// secret is unset; digests are compared so length is not leaked.
function cronAuthorized(req, env) {
  const secret = env && env.CRON_SECRET;
  if (!secret) return false;
  const given = headerOf(req, 'authorization');
  if (typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update('Bearer ' + secret).digest();
  return crypto.timingSafeEqual(a, b);
}

// deps: { env, store, fetchRows(), requireSession(req,res,path), now? }
async function snapshotHandler(req, res, deps) {
  if (req.method === 'GET') {
    // Cron only: a session GET must not trigger the heavy job.
    if (!cronAuthorized(req, deps.env)) return sendJson(res, 401, { ok: false, reason: 'unauthorized' });
  } else if (req.method === 'POST') {
    if (!(await deps.requireSession(req, res, '/api/flujo-snapshot'))) return;
  } else {
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { ok: false, reason: 'method_not_allowed' });
  }
  if (!deps.store) return sendJson(res, 503, { ok: false, reason: 'storage_not_configured' });

  let rows;
  try { rows = await deps.fetchRows(); }
  catch (e) { return sendJson(res, 502, { ok: false, reason: 'odata_error', detail: e && e.code ? e.code : 'odata_error' }); }
  try {
    const r = await runSnapshot({ store: deps.store, rows, now: deps.now ? deps.now() : new Date() });
    return sendJson(res, 200, { ok: true, fecha: r.fecha, tickets: r.tickets, events: r.events, baseline: r.baseline });
  } catch (e) {
    // Never echo storage/internal error text.
    const known = e && (e.code === 'no_rows' || e.code === 'clock_behind_last_snapshot');
    return sendJson(res, known ? 409 : 502, { ok: false, reason: known ? e.code : 'snapshot_error' });
  }
}

function shiftDay(fecha, delta) {
  return new Date(parseIsoDate(fecha) + delta * DAY_MS).toISOString().slice(0, 10);
}

// GET ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD -> packed day records in range, plus
// the stored day just before `desde` (baseline for the inventory).
// deps: { store, requireSession, now? }
async function flujoHandler(req, res, deps) {
  if (!(await deps.requireSession(req, res, '/api/flujo'))) return;
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { ok: false, reason: 'method_not_allowed' });
  }
  if (!deps.store) return sendJson(res, 503, { ok: false, reason: 'storage_not_configured' });

  let q;
  try { q = new URL(req.url || '/', 'http://localhost').searchParams; } catch (e) { q = new URLSearchParams(); }
  const rawDesde = q.get('desde') || (req.query && req.query.desde) || null;
  const rawHasta = q.get('hasta') || (req.query && req.query.hasta) || null;
  const hasta = rawHasta || bogotaDay(deps.now ? deps.now() : new Date());
  const desde = rawDesde || shiftDay(hasta, -(DEFAULT_RANGE_DAYS - 1));
  const dMs = parseIsoDate(desde), hMs = parseIsoDate(hasta);
  if (dMs == null || hMs == null) return sendJson(res, 400, { ok: false, reason: 'invalid_date' });
  if (dMs > hMs) return sendJson(res, 400, { ok: false, reason: 'invalid_range' });
  if ((hMs - dMs) / DAY_MS + 1 > MAX_RANGE_DAYS) return sendJson(res, 400, { ok: false, reason: 'range_too_large', max: MAX_RANGE_DAYS });

  try {
    const all = await deps.store.listDays();
    const inRange = all.filter((f) => f >= desde && f <= hasta);
    const before = all.filter((f) => f < desde);
    const wanted = before.length ? [before[before.length - 1]].concat(inRange) : inRange;
    const days = await deps.store.getDays(wanted);
    return sendJson(res, 200, {
      ok: true, desde, hasta,
      firstDay: all[0] || null, lastDay: all[all.length - 1] || null,
      days
    }, headerOf(req, 'accept-encoding'));
  } catch (e) {
    return sendJson(res, 502, { ok: false, reason: 'storage_error' });
  }
}

module.exports = { MAX_RANGE_DAYS, cronAuthorized, snapshotHandler, flujoHandler };
