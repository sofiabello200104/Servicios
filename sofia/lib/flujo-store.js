'use strict';

// Storage for the Flujo module: Upstash Redis REST (same env vars and request
// pattern as lib/novedades-core.js) or a directory of JSON files for local dev.
//
// Layout (all values are JSON strings, kept small on purpose; Upstash rejects
// requests above ~1 MB):
//   sofia:flujo:meta   { fecha }                    day of the last run
//   sofia:flujo:last   packed snapshot (flujo-core.packSnapshot)
//   sofia:flujo:base   packed snapshot before today's first run, or null
//   sofia:flujo:days   HASH fecha -> packed day record (flujo-core.packDay)
//
// Store interface (all async):
//   getState()   -> { meta, last, base }      (parsed JSON, null when absent)
//   setState(s)  -> void                      (meta, last and base together)
//   putDay(rec)  -> void                      (rec = packed day, rec.fecha is the key)
//   getDays(fechas) -> packedDay[]            (missing days skipped, ascending)
//   listDays()   -> string[]                  (all stored fechas, ascending)

const fs = require('fs');
const path = require('path');

const KEY_META = 'sofia:flujo:meta';
const KEY_LAST = 'sofia:flujo:last';
const KEY_BASE = 'sofia:flujo:base';
const KEY_DAYS = 'sofia:flujo:days';
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseOrNull(s) {
  if (s == null) return null;
  try { return JSON.parse(s); } catch (e) { return null; }
}

/* ==================== Redis ==================== */

function redisStore(url, token, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const endpoint = url.replace(/\/+$/, '');
  async function command(cmd) {
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmd),
      signal: AbortSignal.timeout(15000)
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* handled below */ }
    if (!res.ok || !data || data.error) throw new Error('redis_error');
    return data.result;
  }
  return {
    kind: 'redis',
    async getState() {
      const r = (await command(['MGET', KEY_META, KEY_LAST, KEY_BASE])) || [];
      return { meta: parseOrNull(r[0]), last: parseOrNull(r[1]), base: parseOrNull(r[2]) };
    },
    async setState(s) {
      // One MSET: the three keys change together or not at all.
      await command(['MSET', KEY_META, JSON.stringify(s.meta), KEY_LAST, JSON.stringify(s.last),
        KEY_BASE, JSON.stringify(s.base == null ? null : s.base)]);
    },
    async putDay(rec) { await command(['HSET', KEY_DAYS, rec.fecha, JSON.stringify(rec)]); },
    async getDays(fechas) {
      if (!fechas.length) return [];
      const r = (await command(['HMGET', KEY_DAYS].concat(fechas))) || [];
      return r.map(parseOrNull).filter(Boolean).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    },
    async listDays() {
      return ((await command(['HKEYS', KEY_DAYS])) || []).filter((f) => FECHA_RE.test(f)).sort();
    }
  };
}

/* ==================== File (local dev) ==================== */

function fileStore(dir) {
  const daysDir = path.join(dir, 'days');
  function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
  }
  function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
    fs.renameSync(tmp, file);
  }
  return {
    kind: 'file',
    async getState() {
      return {
        meta: readJson(path.join(dir, 'meta.json')),
        last: readJson(path.join(dir, 'last.json')),
        base: readJson(path.join(dir, 'base.json'))
      };
    },
    async setState(s) {
      writeJson(path.join(dir, 'last.json'), s.last);
      writeJson(path.join(dir, 'base.json'), s.base == null ? null : s.base);
      writeJson(path.join(dir, 'meta.json'), s.meta); // meta last: it marks the state as complete
    },
    async putDay(rec) {
      if (!FECHA_RE.test(rec.fecha)) throw new Error('invalid_fecha');
      writeJson(path.join(daysDir, rec.fecha + '.json'), rec);
    },
    async getDays(fechas) {
      return fechas.filter((f) => FECHA_RE.test(f))
        .map((f) => readJson(path.join(daysDir, f + '.json'))).filter(Boolean)
        .sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    },
    async listDays() {
      try {
        return fs.readdirSync(daysDir).map((n) => n.replace(/\.json$/, '')).filter((f) => FECHA_RE.test(f)).sort();
      } catch (e) { return []; }
    }
  };
}

// Redis when its REST env vars exist, else the directory `dir` when given
// (local dev), else null (storage not configured).
function resolveFlujoStore(env, dir) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return redisStore(url, token);
  if (dir) return fileStore(dir);
  return null;
}

module.exports = { KEY_META, KEY_LAST, KEY_BASE, KEY_DAYS, redisStore, fileStore, resolveFlujoStore };
