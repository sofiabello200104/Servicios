'use strict';

// Shared logic for the /api/novedades endpoint: validation, edit-key check,
// storage backends (Upstash Redis REST, or a JSON file for local dev) and the
// transport-agnostic request handler. Used by api/novedades.js (Vercel) and
// server.js (local), so both behave identically.
//
// Lives under lib/ (not api/) so Vercel never treats it as a function.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TIPOS = ['Vacaciones', 'Día compensado', 'Incapacidad', 'Permiso', 'Otra novedad', 'Retiro', 'Reintegro'];
// Single-date status events: only `desde`; stored as a one-day, all-day record.
const TIPOS_ESTADO = ['Retiro', 'Reintegro'];
const REDIS_HASH_KEY = 'sofia:novedades';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_RANGE_DAYS = 366;
const MAX_OBSERVACION = 500;
const MAX_RECURSO = 120;
const ID_RE = /^[A-Za-z0-9-]{1,64}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/* ==================== Validation ==================== */

// Returns the UTC ms of a strict YYYY-MM-DD date, or null when malformed or
// not a real calendar day (e.g. 2026-02-30).
function parseIsoDate(s) {
  if (typeof s !== 'string') return null;
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms;
}

// Validates a create payload. Returns { ok: true, value } with a normalised
// record body (no id/creadoEn), or { ok: false, errors: [...] }.
function validateNovedad(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['Cuerpo inválido.'] };
  }

  const recurso = typeof input.recurso === 'string' ? input.recurso.trim() : '';
  if (!recurso || recurso.length > MAX_RECURSO) errors.push('Recurso obligatorio (máximo ' + MAX_RECURSO + ' caracteres).');

  if (!TIPOS.includes(input.tipo)) errors.push('Tipo de novedad no válido.');

  const esEstado = TIPOS_ESTADO.includes(input.tipo);
  const desdeMs = parseIsoDate(input.desde);
  // Retiro/Reintegro carry one date: hasta mirrors desde and there is no range limit.
  const hasta = esEstado ? input.desde : input.hasta;
  const hastaMs = esEstado ? desdeMs : parseIsoDate(input.hasta);
  if (desdeMs == null) errors.push(esEstado ? 'Fecha inválida (AAAA-MM-DD).' : 'Fecha "desde" inválida (AAAA-MM-DD).');
  if (hastaMs == null) errors.push('Fecha "hasta" inválida (AAAA-MM-DD).');
  if (!esEstado && desdeMs != null && hastaMs != null) {
    if (desdeMs > hastaMs) errors.push('"Desde" no puede ser posterior a "hasta".');
    else if ((hastaMs - desdeMs) / 86400000 + 1 > MAX_RANGE_DAYS) errors.push('El rango no puede superar ' + MAX_RANGE_DAYS + ' días.');
  }

  let todoElDia = true;
  let horaInicio = null;
  let horaFin = null;
  if (esEstado) {
    todoElDia = true;
  } else if (typeof input.todoElDia !== 'boolean') {
    errors.push('"todoElDia" debe ser verdadero o falso.');
  } else {
    todoElDia = input.todoElDia;
    if (!todoElDia) {
      if (typeof input.horaInicio !== 'string' || !TIME_RE.test(input.horaInicio) ||
          typeof input.horaFin !== 'string' || !TIME_RE.test(input.horaFin)) {
        errors.push('Horas inválidas (HH:MM).');
      } else if (input.horaInicio >= input.horaFin) {
        errors.push('La hora de inicio debe ser anterior a la hora de fin.');
      } else {
        horaInicio = input.horaInicio;
        horaFin = input.horaFin;
      }
    }
  }

  let observacion = '';
  if (input.observacion != null) {
    if (typeof input.observacion !== 'string' || input.observacion.length > MAX_OBSERVACION) {
      errors.push('La observación no puede superar ' + MAX_OBSERVACION + ' caracteres.');
    } else {
      observacion = input.observacion.trim();
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: { recurso, tipo: input.tipo, desde: input.desde, hasta, todoElDia, horaInicio, horaFin, observacion }
  };
}

function buildRecord(value) {
  return Object.assign({ id: crypto.randomUUID() }, value, { creadoEn: new Date().toISOString() });
}

// Constant-time comparison of the supplied edit key against the configured one.
function checkEditKey(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  // timingSafeEqual needs equal lengths; compare digests so length is not leaked.
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function sortNovedades(list) {
  return list.slice().sort((x, y) =>
    x.desde < y.desde ? -1 : x.desde > y.desde ? 1 : (x.creadoEn || '') < (y.creadoEn || '') ? -1 : 1);
}

/* ==================== Storage backends ====================
   Interface: list() -> Promise<record[]>, put(record) -> Promise<void>,
   remove(id) -> Promise<boolean (existed)>. */

function redisStore(url, token, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const endpoint = url.replace(/\/+$/, '');
  async function command(cmd) {
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmd),
      signal: AbortSignal.timeout(8000)
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* handled below */ }
    if (!res.ok || !data || data.error) throw new Error('redis_error');
    return data.result;
  }
  return {
    kind: 'redis',
    async list() {
      const flat = (await command(['HGETALL', REDIS_HASH_KEY])) || [];
      const out = [];
      for (let i = 1; i < flat.length; i += 2) {
        try { out.push(JSON.parse(flat[i])); } catch (e) { /* skip corrupt entry */ }
      }
      return out;
    },
    async put(rec) { await command(['HSET', REDIS_HASH_KEY, rec.id, JSON.stringify(rec)]); },
    async remove(id) { return (await command(['HDEL', REDIS_HASH_KEY, id])) > 0; }
  };
}

function fileStore(filePath) {
  function read() {
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return Array.isArray(data.novedades) ? data.novedades : [];
    } catch (e) {
      return [];
    }
  }
  function write(list) {
    const tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ novedades: list }, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }
  return {
    kind: 'file',
    async list() { return read(); },
    async put(rec) { write(read().concat(rec)); },
    async remove(id) {
      const list = read();
      const next = list.filter((r) => r.id !== id);
      if (next.length === list.length) return false;
      write(next);
      return true;
    }
  };
}

// Picks the backend from env: Upstash Redis when its REST vars exist, else a
// JSON file when `filePath` is given (local dev), else null (not configured).
function resolveStore(env, filePath) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return redisStore(url, token);
  if (filePath) return fileStore(filePath);
  return null;
}

/* ==================== Request handler ====================
   Transport-agnostic: callers pass the parsed request and send back
   { status, body } as JSON. headers must have lower-cased names. */
async function handleRequest(req, store, editKey) {
  const method = req.method;
  if (method !== 'GET' && method !== 'POST' && method !== 'DELETE') {
    return { status: 405, body: { ok: false, reason: 'method_not_allowed' } };
  }
  if (!store) return { status: 503, body: { ok: false, reason: 'storage_not_configured' } };

  try {
    if (method === 'GET') {
      return { status: 200, body: { ok: true, novedades: sortNovedades(await store.list()) } };
    }

    if (!editKey) return { status: 403, body: { ok: false, reason: 'edit_key_not_configured' } };
    if (!checkEditKey(req.headers && req.headers['x-sofia-edit-key'], editKey)) {
      return { status: 401, body: { ok: false, reason: 'invalid_edit_key' } };
    }

    if (method === 'POST') {
      const v = validateNovedad(req.body);
      if (!v.ok) return { status: 400, body: { ok: false, reason: 'invalid_payload', errors: v.errors } };
      const rec = buildRecord(v.value);
      await store.put(rec);
      return { status: 201, body: { ok: true, novedad: rec } };
    }

    const id = req.query && req.query.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) {
      return { status: 400, body: { ok: false, reason: 'invalid_id' } };
    }
    const existed = await store.remove(id);
    if (!existed) return { status: 404, body: { ok: false, reason: 'not_found' } };
    return { status: 200, body: { ok: true } };
  } catch (e) {
    // Never echo storage error text to the client.
    return { status: 502, body: { ok: false, reason: 'storage_error' } };
  }
}

module.exports = {
  TIPOS, TIPOS_ESTADO, MAX_BODY_BYTES, REDIS_HASH_KEY,
  parseIsoDate, validateNovedad, buildRecord, checkEditKey, sortNovedades,
  redisStore, fileStore, resolveStore, handleRequest
};
