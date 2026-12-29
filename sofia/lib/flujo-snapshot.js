'use strict';

// Daily snapshot job of the Flujo module: normalise the OData rows, diff them
// against the previous snapshot and persist the day record plus the new
// "last" snapshot. Transport-free so it is testable with a fake store.

const mapper = require('../assets/js/mapper.js');
const flujo = require('./flujo-core.js');

const BOGOTA_OFFSET_MS = 5 * 3600 * 1000; // UTC-5 all year, Colombia has no DST

// Calendar day (YYYY-MM-DD) of `now` in America/Bogota.
function bogotaDay(now) {
  return new Date(new Date(now).getTime() - BOGOTA_OFFSET_MS).toISOString().slice(0, 10);
}

function failure(code) { const e = new Error(code); e.code = code; return e; }

// Idempotent per day. The store keeps `last` (newest snapshot) AND `base` (the
// snapshot before today's first run): a second run on the same day diffs
// against `base`, so today's events are recomputed instead of vanishing.
async function runSnapshot({ store, rows, now }) {
  if (!store) throw failure('storage_not_configured');
  if (!Array.isArray(rows) || !rows.length) throw failure('no_rows'); // never diff against an empty feed
  const fecha = bogotaDay(now || new Date());

  const tickets = mapper.normalizeTickets(rows);
  const active = tickets.filter((t) => t.estado === 1);
  // Same person resolution as Primer Nivel (Recurso_Accion, accent variants fused).
  const names = active.map((t) => mapper.recursoAsignado(t));
  const resolve = mapper.resolveRecursoDisplayNames(names);
  active.forEach((t, i) => { t.recurso = resolve(names[i]); });
  const curr = flujo.compactSnapshot(active);

  const state = await store.getState();
  const lastFecha = state.meta && state.meta.fecha;
  if (lastFecha && lastFecha > fecha) throw failure('clock_behind_last_snapshot');
  const sameDay = lastFecha === fecha;
  const last = state.last ? flujo.unpackSnapshot(state.last) : null;
  const base = state.base ? flujo.unpackSnapshot(state.base) : null;
  const prev = sameDay ? base : last; // null = baseline day, no events

  const events = flujo.diffSnapshots(prev, curr, fecha);
  const day = { fecha, counts: flujo.dailyCounts(curr), events };
  // Day record first, state second: a crash in between is repaired by re-running.
  await store.putDay(flujo.packDay(day));
  await store.setState({
    meta: { fecha },
    last: flujo.packSnapshot(curr),
    base: prev ? flujo.packSnapshot(prev) : null
  });
  return { ok: true, fecha, tickets: Object.keys(curr).length, events: events.length, baseline: !prev };
}

module.exports = { bogotaDay, runSnapshot };
