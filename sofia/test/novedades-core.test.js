'use strict';

// Tests for lib/novedades-core.js (validation, edit key, stores, handler).
// Run with: node test/novedades-core.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const core = require(path.join('..', 'lib', 'novedades-core.js'));

const good = { recurso: 'Ana Ruiz', tipo: 'Vacaciones', desde: '2026-12-01', hasta: '2026-12-05', todoElDia: true, observacion: ' viaje ' };

function memStore() {
  const m = new Map();
  return {
    async list() { return Array.from(m.values()); },
    async put(r) { m.set(r.id, r); },
    async remove(id) { return m.delete(id); }
  };
}

/* ==================== validateNovedad ==================== */

test('validateNovedad accepts a full-day record and normalises text', () => {
  const r = core.validateNovedad(good);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { recurso: 'Ana Ruiz', tipo: 'Vacaciones', desde: '2026-12-01', hasta: '2026-12-05', todoElDia: true, horaInicio: null, horaFin: null, observacion: 'viaje' });
});

test('validateNovedad accepts a partial-day record and ignores unknown fields', () => {
  const r = core.validateNovedad({ ...good, todoElDia: false, horaInicio: '08:00', horaFin: '10:30', id: 'x', admin: true });
  assert.equal(r.ok, true);
  assert.equal(r.value.horaInicio, '08:00');
  assert.equal(r.value.horaFin, '10:30');
  assert.equal(r.value.id, undefined);
});

test('validateNovedad rejects bad shapes, tipo, recurso and observacion', () => {
  for (const bad of [null, [], 'x', 5]) assert.equal(core.validateNovedad(bad).ok, false);
  assert.equal(core.validateNovedad({ ...good, tipo: 'Vacaciónes' }).ok, false);
  assert.equal(core.validateNovedad({ ...good, recurso: '   ' }).ok, false);
  assert.equal(core.validateNovedad({ ...good, recurso: 'a'.repeat(121) }).ok, false);
  assert.equal(core.validateNovedad({ ...good, observacion: 'a'.repeat(501) }).ok, false);
  assert.equal(core.validateNovedad({ ...good, observacion: 'a'.repeat(500) }).ok, true);
  assert.equal(core.validateNovedad({ ...good, todoElDia: 'true' }).ok, false);
});

test('validateNovedad rejects invalid dates, inverted and over-long ranges', () => {
  assert.equal(core.validateNovedad({ ...good, desde: '2026-02-30' }).ok, false);
  assert.equal(core.validateNovedad({ ...good, desde: '01/12/2026' }).ok, false);
  assert.equal(core.validateNovedad({ ...good, desde: '2026-12-06' }).ok, false);
  assert.equal(core.validateNovedad({ ...good, desde: '2026-01-01', hasta: '2026-12-31' }).ok, true); // 365 days
  assert.equal(core.validateNovedad({ ...good, desde: '2026-01-01', hasta: '2027-01-02' }).ok, false); // 367 days
  assert.equal(core.validateNovedad({ ...good, desde: '2028-01-01', hasta: '2028-12-31' }).ok, true); // 366 days (leap)
});

test('validateNovedad enforces HH:MM and inicio < fin when not all day', () => {
  const part = { ...good, todoElDia: false };
  assert.equal(core.validateNovedad(part).ok, false);
  assert.equal(core.validateNovedad({ ...part, horaInicio: '8:00', horaFin: '10:00' }).ok, false);
  assert.equal(core.validateNovedad({ ...part, horaInicio: '08:00', horaFin: '24:00' }).ok, false);
  assert.equal(core.validateNovedad({ ...part, horaInicio: '10:00', horaFin: '10:00' }).ok, false);
  assert.equal(core.validateNovedad({ ...part, horaInicio: '11:00', horaFin: '10:00' }).ok, false);
});

/* ==================== checkEditKey ==================== */

test('checkEditKey is strict about missing, wrong and unset keys', () => {
  assert.equal(core.checkEditKey('secret', 'secret'), true);
  assert.equal(core.checkEditKey('secre', 'secret'), false);
  assert.equal(core.checkEditKey('secrett', 'secret'), false);
  assert.equal(core.checkEditKey(undefined, 'secret'), false);
  assert.equal(core.checkEditKey('', ''), false);
  assert.equal(core.checkEditKey('x', undefined), false);
});

/* ==================== handleRequest ==================== */

test('handleRequest: no storage -> 503 storage_not_configured on GET', async () => {
  const r = await core.handleRequest({ method: 'GET', headers: {} }, null, 'k');
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, reason: 'storage_not_configured' });
});

test('handleRequest: writes are refused when the edit key env is unset or wrong', async () => {
  const store = memStore();
  const post = (headers, key) => core.handleRequest({ method: 'POST', headers, body: good }, store, key);
  assert.equal((await post({ 'x-sofia-edit-key': 'k' }, undefined)).status, 403);
  assert.equal((await post({}, 'k')).status, 401);
  assert.equal((await post({ 'x-sofia-edit-key': 'nope' }, 'k')).status, 401);
  assert.equal((await store.list()).length, 0);
});

test('handleRequest: create, list (sorted, open read), delete lifecycle', async () => {
  const store = memStore();
  const h = { 'x-sofia-edit-key': 'k' };
  const a = await core.handleRequest({ method: 'POST', headers: h, body: { ...good, desde: '2026-12-10', hasta: '2026-12-10' } }, store, 'k');
  const b = await core.handleRequest({ method: 'POST', headers: h, body: good }, store, 'k');
  assert.equal(a.status, 201);
  assert.match(a.body.novedad.id, /^[0-9a-f-]{36}$/);
  assert.ok(a.body.novedad.creadoEn);

  const list = await core.handleRequest({ method: 'GET', headers: {} }, store, 'k');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.novedades.map((n) => n.desde), ['2026-12-01', '2026-12-10']);

  assert.equal((await core.handleRequest({ method: 'DELETE', headers: h, query: { id: b.body.novedad.id } }, store, 'k')).status, 200);
  assert.equal((await core.handleRequest({ method: 'DELETE', headers: h, query: { id: b.body.novedad.id } }, store, 'k')).status, 404);
  assert.equal((await core.handleRequest({ method: 'DELETE', headers: h, query: { id: '../x' } }, store, 'k')).status, 400);
  assert.equal((await core.handleRequest({ method: 'DELETE', headers: h, query: {} }, store, 'k')).status, 400);
});

test('handleRequest: invalid payload -> 400 with errors; other methods -> 405', async () => {
  const store = memStore();
  const r = await core.handleRequest({ method: 'POST', headers: { 'x-sofia-edit-key': 'k' }, body: { ...good, tipo: 'x' } }, store, 'k');
  assert.equal(r.status, 400);
  assert.equal(r.body.reason, 'invalid_payload');
  assert.ok(r.body.errors.length);
  assert.equal((await core.handleRequest({ method: 'PUT', headers: {} }, store, 'k')).status, 405);
});

test('handleRequest: storage failures map to 502 without leaking details', async () => {
  const broken = { async list() { throw new Error('secret host down'); } };
  const r = await core.handleRequest({ method: 'GET', headers: {} }, broken, 'k');
  assert.equal(r.status, 502);
  assert.equal(JSON.stringify(r.body).includes('secret'), false);
});

/* ==================== stores ==================== */

test('fileStore persists, lists and removes across instances', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novedades-'));
  const file = path.join(dir, 'n.json');
  try {
    const s1 = core.fileStore(file);
    assert.deepEqual(await s1.list(), []);
    await s1.put({ id: 'a', desde: '2026-12-01' });
    const s2 = core.fileStore(file);
    assert.equal((await s2.list()).length, 1);
    assert.equal(await s2.remove('zzz'), false);
    assert.equal(await s2.remove('a'), true);
    assert.deepEqual(await s1.list(), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('redisStore speaks the Upstash REST command protocol', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    const cmd = JSON.parse(opts.body);
    calls.push({ url, auth: opts.headers.Authorization, cmd });
    const result = cmd[0] === 'HGETALL' ? ['a', JSON.stringify({ id: 'a' }), 'b', '{broken'] : cmd[0] === 'HDEL' ? 1 : 1;
    return { ok: true, json: async () => ({ result }) };
  };
  const s = core.redisStore('https://example.upstash.io/', 'tok', fakeFetch);
  await s.put({ id: 'a', recurso: 'X' });
  assert.deepEqual(await s.list(), [{ id: 'a' }]); // corrupt entry skipped
  assert.equal(await s.remove('a'), true);
  assert.equal(calls[0].url, 'https://example.upstash.io');
  assert.equal(calls[0].auth, 'Bearer tok');
  assert.deepEqual(calls[0].cmd.slice(0, 3), ['HSET', 'sofia:novedades', 'a']);
  assert.deepEqual(calls[2].cmd, ['HDEL', 'sofia:novedades', 'a']);
});

test('redisStore throws on API errors', async () => {
  const s = core.redisStore('https://x.io', 't', async () => ({ ok: true, json: async () => ({ error: 'WRONGPASS' }) }));
  await assert.rejects(() => s.list());
});

test('resolveStore prefers Redis env (either naming), then file, then null', () => {
  assert.equal(core.resolveStore({ KV_REST_API_URL: 'https://a', KV_REST_API_TOKEN: 't' }, 'f.json').kind, 'redis');
  assert.equal(core.resolveStore({ UPSTASH_REDIS_REST_URL: 'https://a', UPSTASH_REDIS_REST_TOKEN: 't' }, null).kind, 'redis');
  assert.equal(core.resolveStore({ KV_REST_API_URL: 'https://a' }, 'f.json').kind, 'file');
  assert.equal(core.resolveStore({}, null), null);
});

/* ==================== Retiro / Reintegro (single date) ==================== */

test('validateNovedad accepts Retiro/Reintegro with one date, ignoring hasta/hours/range limit', () => {
  for (const tipo of ['Retiro', 'Reintegro']) {
    const r = core.validateNovedad({ recurso: 'Ana Ruiz', tipo, desde: '2026-12-15' });
    assert.equal(r.ok, true);
    assert.deepEqual(r.value, { recurso: 'Ana Ruiz', tipo, desde: '2026-12-15', hasta: '2026-12-15', todoElDia: true, horaInicio: null, horaFin: null, observacion: '' });
  }
  const extra = core.validateNovedad({ recurso: 'Ana Ruiz', tipo: 'Retiro', desde: '2026-12-15', hasta: '2030-01-01', todoElDia: false, horaInicio: '08:00', horaFin: '09:00' });
  assert.equal(extra.ok, true);
  assert.equal(extra.value.hasta, '2026-12-15');
  assert.equal(extra.value.todoElDia, true);
  assert.equal(extra.value.horaInicio, null);
});

test('validateNovedad requires a valid desde for Retiro/Reintegro and keeps the range limit elsewhere', () => {
  assert.equal(core.validateNovedad({ recurso: 'Ana Ruiz', tipo: 'Retiro' }).ok, false);
  assert.equal(core.validateNovedad({ recurso: 'Ana Ruiz', tipo: 'Reintegro', desde: '2026-02-30' }).ok, false);
  assert.equal(core.validateNovedad({ ...good, hasta: '2028-01-01' }).ok, false);
  assert.equal(core.validateNovedad({ ...good, tipo: 'Permiso' }).ok, true);
});
