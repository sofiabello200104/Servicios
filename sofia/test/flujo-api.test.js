'use strict';

// Tests for lib/flujo-store.js, lib/flujo-snapshot.js, lib/flujo-api.js and
// lib/odata-fetch.js. Run: node test/flujo-api.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const store = require(path.join('..', 'lib', 'flujo-store.js'));
const { runSnapshot, bogotaDay } = require(path.join('..', 'lib', 'flujo-snapshot.js'));
const api = require(path.join('..', 'lib', 'flujo-api.js'));
const odata = require(path.join('..', 'lib', 'odata-fetch.js'));
const flujo = require(path.join('..', 'lib', 'flujo-core.js'));

/* ==================== Fixtures ==================== */

const row = (id, accion, recurso, estado) => ({
  ID: id, Fecha: '2026-01-01T10:00:00', Accion: accion, Producto: 'P1', Proceso: 'Mantenimiento',
  Cliente: 'Cliente Uno', Recurso_Accion: recurso, Estado: estado == null ? 1 : estado
});
const DAY1 = [row(1, 'REALIZAR', 'ANA RUIZ'), row(2, 'REALIZAR', 'ANA RUIZ'), row(3, 'ENTREGA FINAL', 'BETO DIAZ'), row(9, 'CIERRE', 'ANA RUIZ', 2)];
const DAY2 = [row(1, 'REVISION CALIDAD', 'BETO DIAZ'), row(2, 'REALIZAR', 'ANA RUIZ'), row(4, 'CREAR', 'ANA RUIZ'), row(3, 'ENTREGA FINAL', 'BETO DIAZ', 2)];
// 2026-01-02 06:00 Bogota = 11:00 UTC; and a late-evening Bogota time still on the same day.
const T1 = new Date('2026-01-02T11:00:00Z');
const T1_LATE = new Date('2026-01-03T03:30:00Z'); // 22:30 Bogota on 2026-01-02
const T2 = new Date('2026-01-03T11:00:00Z');

function memStore() {
  const s = { meta: null, last: null, base: null, days: new Map() };
  return {
    kind: 'mem', raw: s,
    async getState() { return JSON.parse(JSON.stringify({ meta: s.meta, last: s.last, base: s.base })); },
    async setState(st) { s.meta = st.meta; s.last = st.last; s.base = st.base; },
    async putDay(rec) { s.days.set(rec.fecha, JSON.parse(JSON.stringify(rec))); },
    async getDays(f) { return f.map((x) => s.days.get(x)).filter(Boolean).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)); },
    async listDays() { return Array.from(s.days.keys()).sort(); }
  };
}

// Minimal Upstash REST emulator for the commands the store uses.
function fakeRedis() {
  const kv = new Map(), hashes = new Map();
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const cmd = JSON.parse(opts.body);
    calls.push({ url, auth: opts.headers.Authorization, cmd });
    const [op, ...a] = cmd;
    let result;
    if (op === 'MGET') result = a.map((k) => (kv.has(k) ? kv.get(k) : null));
    else if (op === 'MSET') { for (let i = 0; i < a.length; i += 2) kv.set(a[i], a[i + 1]); result = 'OK'; }
    else if (op === 'HSET') { const h = hashes.get(a[0]) || new Map(); h.set(a[1], a[2]); hashes.set(a[0], h); result = 1; }
    else if (op === 'HMGET') { const h = hashes.get(a[0]) || new Map(); result = a.slice(1).map((f) => (h.has(f) ? h.get(f) : null)); }
    else if (op === 'HKEYS') result = Array.from((hashes.get(a[0]) || new Map()).keys());
    else return { ok: false, json: async () => ({ error: 'ERR unknown' }) };
    return { ok: true, json: async () => ({ result }) };
  };
  return { fetchImpl, calls, kv };
}

function fakeRes() {
  const res = {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { res.headers[k] = v; },
    end(b) { res.body = b; res.ended = true; },
    json() { return JSON.parse(Buffer.isBuffer(res.body) && res.headers['Content-Encoding'] === 'gzip' ? require('zlib').gunzipSync(res.body).toString() : String(res.body)); }
  };
  return res;
}

const NO_SESSION = async (req, res) => { res.statusCode = 401; res.end(JSON.stringify({ ok: false, reason: 'unauthorized' })); return false; };
const YES_SESSION = async () => true;

/* ==================== Stores ==================== */

async function storeContract(s) {
  assert.deepEqual(await s.getState(), { meta: null, last: null, base: null });
  const last = flujo.packSnapshot({ 1: ['REALIZAR', 'Ana', 'C', 'P', 'M'] });
  await s.setState({ meta: { fecha: '2026-01-02' }, last, base: null });
  assert.deepEqual(await s.getState(), { meta: { fecha: '2026-01-02' }, last, base: null });
  await s.setState({ meta: { fecha: '2026-01-03' }, last, base: last });
  assert.deepEqual((await s.getState()).base, last);

  await s.putDay({ fecha: '2026-01-03', c: [], d: [], e: [] });
  await s.putDay({ fecha: '2026-01-02', c: [], d: [], e: [{ id: 'x' }] });
  await s.putDay({ fecha: '2026-01-02', c: [], d: [], e: [{ id: 'y' }] }); // overwrite
  assert.deepEqual(await s.listDays(), ['2026-01-02', '2026-01-03']);
  const days = await s.getDays(['2026-01-03', '2026-01-02', '2026-01-09']);
  assert.deepEqual(days.map((d) => d.fecha), ['2026-01-02', '2026-01-03']);
  assert.equal(days[0].e[0].id, 'y');
  assert.deepEqual(await s.getDays([]), []);
}

test('redis store satisfies the store contract (fake Upstash)', async () => {
  const r = fakeRedis();
  await storeContract(store.redisStore('https://example.upstash.io/', 'tok', r.fetchImpl));
  assert.ok(r.calls.every((c) => c.url === 'https://example.upstash.io' && c.auth === 'Bearer tok'));
  assert.ok(r.calls.some((c) => c.cmd[0] === 'MSET'));
  assert.ok(Array.from(r.kv.keys()).every((k) => k.startsWith('sofia:flujo:')));
});

test('redis store maps errors to a generic failure', async () => {
  const s = store.redisStore('https://x', 't', async () => ({ ok: false, json: async () => ({ error: 'secret details' }) }));
  await assert.rejects(s.getState(), /redis_error/);
});

test('file store satisfies the store contract (temp dir)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flujo-'));
  try {
    await storeContract(store.fileStore(path.join(dir, 'flujo')));
    assert.ok(fs.existsSync(path.join(dir, 'flujo', 'days', '2026-01-02.json')));
    await assert.rejects(store.fileStore(dir).putDay({ fecha: '../evil' }), /invalid_fecha/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('resolveFlujoStore prefers Redis, then the directory, else null', () => {
  assert.equal(store.resolveFlujoStore({ KV_REST_API_URL: 'u', KV_REST_API_TOKEN: 't' }, '/x').kind, 'redis');
  assert.equal(store.resolveFlujoStore({ UPSTASH_REDIS_REST_URL: 'u', UPSTASH_REDIS_REST_TOKEN: 't' }, null).kind, 'redis');
  assert.equal(store.resolveFlujoStore({}, '/x').kind, 'file');
  assert.equal(store.resolveFlujoStore({}, null), null);
});

/* ==================== runSnapshot ==================== */

test('bogotaDay uses the America/Bogota calendar day', () => {
  assert.equal(bogotaDay(new Date('2026-01-02T04:59:00Z')), '2026-01-01');
  assert.equal(bogotaDay(new Date('2026-01-02T05:00:00Z')), '2026-01-02');
  assert.equal(bogotaDay(T1_LATE), '2026-01-02');
});

test('first run is a baseline: counts, no events', async () => {
  const s = memStore();
  const r = await runSnapshot({ store: s, rows: DAY1, now: T1 });
  assert.deepEqual([r.ok, r.fecha, r.tickets, r.events, r.baseline], [true, '2026-01-02', 3, 0, true]);
  const day = flujo.unpackDay(await s.getDays(['2026-01-02']).then((d) => d[0]));
  assert.equal(day.events.length, 0);
  assert.equal(day.counts.reduce((n, c) => n + c[5], 0), 3);
  assert.equal(s.raw.meta.fecha, '2026-01-02');
});

test('second day diffs against the previous snapshot', async () => {
  const s = memStore();
  await runSnapshot({ store: s, rows: DAY1, now: T1 });
  const r = await runSnapshot({ store: s, rows: DAY2, now: T2 });
  assert.equal(r.fecha, '2026-01-03');
  assert.equal(r.baseline, false);
  const ev = flujo.unpackDay((await s.getDays(['2026-01-03']))[0]).events;
  const by = (id) => ev.find((e) => e.id === String(id));
  assert.equal(r.events, 3);
  assert.equal(by(1).flowClass, 'siguiente');
  assert.equal(by(1).deRecurso, 'Ana Ruiz');
  assert.equal(by(1).aRecurso, 'Beto Diaz');
  assert.equal(by(4).tipo, 'nuevo');
  assert.equal(by(3).tipo, 'salida');
  assert.equal(by(3).cierreNormal, true);
  assert.equal(by(2), undefined);
});

test('re-running the same day recomputes the diff from the same base (idempotent)', async () => {
  const s = memStore();
  await runSnapshot({ store: s, rows: DAY1, now: T1 });
  const first = await runSnapshot({ store: s, rows: DAY2, now: T2 });
  const again = await runSnapshot({ store: s, rows: DAY2, now: T2 });
  assert.equal(again.events, first.events);
  assert.equal((await s.listDays()).length, 2);
  // Later the same day with one more change: today's record gains it, nothing is duplicated.
  const DAY2B = DAY2.concat(row(5, 'CREAR', 'BETO DIAZ'));
  const later = await runSnapshot({ store: s, rows: DAY2B, now: new Date('2026-01-04T03:00:00Z') }); // 22:00 Bogota on 01-03
  assert.equal(later.fecha, '2026-01-03');
  assert.equal(later.events, first.events + 1);
  const ev = flujo.unpackDay((await s.getDays(['2026-01-03']))[0]).events;
  assert.equal(ev.filter((e) => e.id === '1').length, 1);
});

test('re-running the baseline day stays a baseline', async () => {
  const s = memStore();
  await runSnapshot({ store: s, rows: DAY1, now: T1 });
  const again = await runSnapshot({ store: s, rows: DAY1.concat(row(7, 'CREAR', 'ANA RUIZ')), now: T1_LATE });
  assert.equal(again.baseline, true);
  assert.equal(again.events, 0);
  assert.equal(again.tickets, 4);
});

test('runSnapshot refuses an empty feed, a missing store and a clock behind the last snapshot', async () => {
  const s = memStore();
  await assert.rejects(runSnapshot({ store: s, rows: [], now: T1 }), /no_rows/);
  await assert.rejects(runSnapshot({ store: null, rows: DAY1, now: T1 }), /storage_not_configured/);
  await runSnapshot({ store: s, rows: DAY1, now: T2 });
  await assert.rejects(runSnapshot({ store: s, rows: DAY1, now: T1 }), /clock_behind_last_snapshot/);
});

test('runSnapshot works with the redis store and the sample-size payload stays small', async () => {
  const r = fakeRedis();
  const s = store.redisStore('https://x', 't', r.fetchImpl);
  await runSnapshot({ store: s, rows: DAY1, now: T1 });
  await runSnapshot({ store: s, rows: DAY2, now: T2 });
  assert.ok(r.calls.every((c) => JSON.stringify(c.cmd).length < 100000));
  assert.deepEqual(await s.listDays(), ['2026-01-02', '2026-01-03']);
});

/* ==================== Snapshot handler auth ==================== */

function snapDeps(over) {
  const s = memStore();
  return Object.assign({
    env: { CRON_SECRET: 's3cret' }, store: s, requireSession: YES_SESSION,
    fetchRows: async () => DAY1, now: () => T1
  }, over);
}
const reqOf = (method, headers) => ({ method, headers: headers || {}, url: '/api/flujo-snapshot' });

test('cronAuthorized: exact bearer only, refused when CRON_SECRET is unset', () => {
  assert.equal(api.cronAuthorized(reqOf('GET', { authorization: 'Bearer s3cret' }), { CRON_SECRET: 's3cret' }), true);
  assert.equal(api.cronAuthorized(reqOf('GET', { authorization: 'Bearer nope' }), { CRON_SECRET: 's3cret' }), false);
  assert.equal(api.cronAuthorized(reqOf('GET', { authorization: 's3cret' }), { CRON_SECRET: 's3cret' }), false);
  assert.equal(api.cronAuthorized(reqOf('GET', {}), { CRON_SECRET: 's3cret' }), false);
  assert.equal(api.cronAuthorized(reqOf('GET', { authorization: 'Bearer ' }), {}), false);
  assert.equal(api.cronAuthorized(reqOf('GET', { authorization: 'Bearer undefined' }), {}), false);
});

test('snapshot GET without or with a bad cron secret is 401 and never fetches', async () => {
  let fetched = 0;
  const deps = snapDeps({ fetchRows: async () => { fetched++; return DAY1; } });
  for (const headers of [{}, { authorization: 'Bearer wrong' }]) {
    const res = fakeRes();
    await api.snapshotHandler(reqOf('GET', headers), res, deps);
    assert.equal(res.statusCode, 401);
  }
  const res = fakeRes();
  await api.snapshotHandler(reqOf('GET', { authorization: 'Bearer s3cret' }), res, snapDeps({ env: {}, fetchRows: async () => { fetched++; return DAY1; } }));
  assert.equal(res.statusCode, 401);
  assert.equal(fetched, 0);
});

test('snapshot GET with the cron secret runs with injected rows', async () => {
  const deps = snapDeps();
  const res = fakeRes();
  await api.snapshotHandler(reqOf('GET', { authorization: 'Bearer s3cret' }), res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ok: true, fecha: '2026-01-02', tickets: 3, events: 0, baseline: true });
  assert.deepEqual(await deps.store.listDays(), ['2026-01-02']);
});

test('snapshot POST needs a session; a session GET is not enough', async () => {
  const res = fakeRes();
  await api.snapshotHandler(reqOf('POST'), res, snapDeps({ requireSession: NO_SESSION }));
  assert.equal(res.statusCode, 401);
  const deps = snapDeps();
  const ok = fakeRes();
  await api.snapshotHandler(reqOf('POST'), ok, deps);
  assert.equal(ok.statusCode, 200);
  const get = fakeRes();
  await api.snapshotHandler(reqOf('GET'), get, snapDeps());
  assert.equal(get.statusCode, 401);
  const put = fakeRes();
  await api.snapshotHandler(reqOf('PUT'), put, snapDeps());
  assert.equal(put.statusCode, 405);
});

test('snapshot reports missing storage and OData failures without leaking details', async () => {
  const a = fakeRes();
  await api.snapshotHandler(reqOf('POST'), a, snapDeps({ store: null }));
  assert.equal(a.statusCode, 503);
  const b = fakeRes();
  await api.snapshotHandler(reqOf('POST'), b, snapDeps({ fetchRows: async () => { throw Object.assign(new Error('http://secret-host/x'), { code: 'odata_timeout' }); } }));
  assert.equal(b.statusCode, 502);
  assert.deepEqual(b.json(), { ok: false, reason: 'odata_error', detail: 'odata_timeout' });
  const c = fakeRes();
  await api.snapshotHandler(reqOf('POST'), c, snapDeps({ fetchRows: async () => [] }));
  assert.equal(c.statusCode, 409);
  const d = fakeRes();
  const broken = memStore();
  broken.putDay = async () => { throw new Error('upstash://token'); };
  await api.snapshotHandler(reqOf('POST'), d, snapDeps({ store: broken }));
  assert.equal(d.statusCode, 502);
  assert.equal(d.json().reason, 'snapshot_error');
});

/* ==================== /api/flujo range handler ==================== */

async function seeded() {
  const s = memStore();
  await runSnapshot({ store: s, rows: DAY1, now: T1 });
  await runSnapshot({ store: s, rows: DAY2, now: T2 });
  return s;
}
const getReq = (qs, headers) => ({ method: 'GET', url: '/api/flujo' + (qs || ''), headers: headers || {} });

test('flujo GET requires a session', async () => {
  const res = fakeRes();
  await api.flujoHandler(getReq('?desde=2026-01-01&hasta=2026-01-31'), res, { store: await seeded(), requireSession: NO_SESSION });
  assert.equal(res.statusCode, 401);
});

test('flujo GET returns the range, the preceding day and firstDay', async () => {
  const s = await seeded();
  const res = fakeRes();
  await api.flujoHandler(getReq('?desde=2026-01-03&hasta=2026-01-31'), res, { store: s, requireSession: YES_SESSION });
  const body = res.json();
  assert.equal(res.statusCode, 200);
  assert.equal(body.firstDay, '2026-01-02');
  assert.equal(body.lastDay, '2026-01-03');
  assert.deepEqual(body.days.map((d) => d.fecha), ['2026-01-02', '2026-01-03']); // baseline day + range
  const days = body.days.map(flujo.unpackDay);
  const out = flujo.buildFlujo(days, { desde: '2026-01-03', hasta: '2026-01-31' });
  assert.equal(out.kpis.inicial, 3);
  assert.equal(out.kpis.final, 3);
  const none = fakeRes();
  await api.flujoHandler(getReq('?desde=2025-01-01&hasta=2025-01-31'), none, { store: s, requireSession: YES_SESSION });
  assert.deepEqual(none.json().days, []);
});

test('flujo GET validates dates, caps the range and defaults to the last 30 days', async () => {
  const s = await seeded();
  const deps = { store: s, requireSession: YES_SESSION, now: () => T2 };
  for (const [qs, status] of [['?desde=2026-02-30&hasta=2026-03-01', 400], ['?desde=2026-03-02&hasta=2026-03-01', 400],
    ['?desde=2024-01-01&hasta=2026-01-01', 400], ['?desde=x', 400]]) {
    const res = fakeRes();
    await api.flujoHandler(getReq(qs), res, deps);
    assert.equal(res.statusCode, status, qs);
  }
  const def = fakeRes();
  await api.flujoHandler(getReq(''), def, deps);
  assert.equal(def.statusCode, 200);
  assert.deepEqual([def.json().desde, def.json().hasta], ['2025-12-05', '2026-01-03']);
  const post = fakeRes();
  await api.flujoHandler({ method: 'POST', url: '/api/flujo', headers: {} }, post, deps);
  assert.equal(post.statusCode, 405);
  const nostore = fakeRes();
  await api.flujoHandler(getReq(''), nostore, { store: null, requireSession: YES_SESSION });
  assert.equal(nostore.statusCode, 503);
});

test('flujo GET gzips large responses when the client accepts it', async () => {
  const s = memStore();
  const snap = {};
  for (let i = 0; i < 400; i++) snap[i] = ['REALIZAR', 'Persona ' + (i % 30), 'Cliente ' + i, 'P', 'M'];
  await s.putDay(flujo.packDay({ fecha: '2026-01-02', counts: flujo.dailyCounts(snap), events: [] }));
  const res = fakeRes();
  await api.flujoHandler(getReq('?desde=2026-01-01&hasta=2026-01-31', { 'accept-encoding': 'gzip, br' }), res, { store: s, requireSession: YES_SESSION });
  assert.equal(res.headers['Content-Encoding'], 'gzip');
  assert.equal(res.json().days[0].fecha, '2026-01-02');
});

/* ==================== odata-fetch ==================== */

test('odata-fetch: config from env, payload shapes, guards', async () => {
  assert.equal(odata.configFromEnv({}).templateName, 'ID12086_Tickets_medidor');
  assert.equal(odata.configFromEnv({ SOFIA_ODATA_URL: 'u' }).endpointUrl, 'u');
  assert.deepEqual(odata.extractRows({ d: { results: [1] } }), [1]);
  assert.deepEqual(odata.extractRows({ value: [2] }), [2]);
  assert.deepEqual(odata.extractRows([3]), [3]);
  assert.equal(odata.extractRows({ x: 1 }), null);
  await assert.rejects(odata.fetchTicketRows({ endpointUrl: '' }, {}), /odata_not_configured/);
  await assert.rejects(odata.fetchTicketRows({ endpointUrl: 'https://evil.example/odata' }, {}), /odata_host_not_allowed/);
  await assert.rejects(odata.fetchTicketRows({ endpointUrl: 'not a url' }, {}), /odata_invalid_url/);
  assert.ok(odata.allowedHosts({ SOFIA_ODATA_HOSTS: 'a.example, b.example' }).includes('b.example'));
});
