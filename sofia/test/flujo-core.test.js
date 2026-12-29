'use strict';

// Tests for lib/flujo-core.js (assets/js/flujo-core.js). Run: node test/flujo-core.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const f = require(path.join('..', 'lib', 'flujo-core.js'));
const mapper = require(path.join('..', 'assets', 'js', 'mapper.js'));

const A = (accion, recurso, cliente, producto, proceso) =>
  [accion, recurso, cliente || 'C1', producto || 'P1', proceso || 'Mantenimiento'];

/* ==================== Flow + classification ==================== */

test('FLUJO_ACCIONES is the official ordered flow', () => {
  assert.deepEqual(f.FLUJO_ACCIONES, [
    'CREAR', 'REALIZAR', 'REVISION CALIDAD', 'REVISION DEV', 'REVISION SOLUCION',
    'ACTUALIZAR VERSION', 'AGENDA ENTREGA FINAL', 'ENTREGA FINAL', 'CIERRE'
  ]);
});

test('canonAccion resolves aliases, case, accents and spacing', () => {
  assert.equal(f.canonAccion('Agendar entrega final'), 'AGENDA ENTREGA FINAL');
  assert.equal(f.canonAccion(' actualiza  version '), 'ACTUALIZAR VERSION');
  assert.equal(f.canonAccion('Revisión Calidad'), 'REVISION CALIDAD');
  assert.equal(f.canonAccion(null), '');
});

test('classifyTransition covers every class', () => {
  assert.equal(f.classifyTransition('REALIZAR', 'REVISION CALIDAD', 'Ana', 'Beto'), 'siguiente');
  assert.equal(f.classifyTransition('REALIZAR', 'REVISION DEV', 'Ana', 'Beto'), 'salto');
  assert.equal(f.classifyTransition('REVISION DEV', 'REALIZAR', 'Ana', 'Beto'), 'retroceso');
  assert.equal(f.classifyTransition('REALIZAR', 'PAUSA', 'Ana', 'Beto'), 'fuera_de_lista');
  assert.equal(f.classifyTransition('PAUSA', 'REALIZAR', 'Ana', 'Beto'), 'fuera_de_lista');
  assert.equal(f.classifyTransition('REALIZAR', 'REALIZAR', 'Ana', 'Beto'), 'reasignacion');
  assert.equal(f.classifyTransition('REALIZAR', 'REALIZAR', 'Ana', 'Ana'), null);
});

test('classifyTransition uses aliases and ignores accent flips of the same person', () => {
  assert.equal(f.classifyTransition('ACTUALIZA VERSION', 'AGENDAR ENTREGA FINAL', 'Ana', 'Ana'), 'siguiente');
  assert.equal(f.classifyTransition('REALIZAR', 'realizar', 'Juan Pérez', 'JUAN PEREZ'), null);
});

/* ==================== Snapshot ==================== */

test('compactSnapshot keeps only active tickets and canonical accion', () => {
  const snap = f.compactSnapshot([
    { id: 1, estado: 1, accionNorm: 'ACTUALIZA VERSION', recurso: 'Ana', cliente: 'C1', producto: 'P1', proceso: 'M' },
    { id: 2, estado: 2, accionNorm: 'REALIZAR', recursoAccion: 'Beto', cliente: 'C1', producto: 'P1', proceso: 'M' },
    { id: 3, estado: 1, accionNorm: 'REALIZAR', recursoAccion: 'Beto', cliente: null, producto: 'P2', proceso: 'M' }
  ]);
  assert.deepEqual(Object.keys(snap).sort(), ['1', '3']);
  assert.deepEqual(snap['1'], ['ACTUALIZAR VERSION', 'Ana', 'C1', 'P1', 'M']);
  assert.equal(snap['3'][2], 'Sin cliente');
});

test('compactSnapshot works on mapper-normalised rows', () => {
  const rows = [{ ID: 7, Accion: 'Realizar', Producto: 'X', Proceso: 'Y', Cliente: 'Z', Recurso_Accion: 'ANA PEREZ', Estado: 1 }];
  const tickets = mapper.normalizeTickets(rows);
  const snap = f.compactSnapshot(tickets);
  assert.equal(snap['7'][0], 'REALIZAR');
  assert.equal(snap['7'].length, 5);
});

test('pack/unpackSnapshot round-trips and shrinks repeated strings', () => {
  const snap = {};
  for (let i = 0; i < 50; i++) snap[i] = A('REALIZAR', 'Ana Ruiz', 'Un cliente con nombre muy largo S.A.S.');
  const packed = f.packSnapshot(snap);
  assert.deepEqual(f.unpackSnapshot(packed), snap);
  assert.ok(JSON.stringify(packed).length < JSON.stringify(snap).length / 2);
  assert.deepEqual(f.unpackSnapshot(null), {});
});

/* ==================== Diff ==================== */

test('diffSnapshots baseline (no previous) yields no events', () => {
  assert.deepEqual(f.diffSnapshots(null, { 1: A('REALIZAR', 'Ana') }, '2026-01-01'), []);
});

test('diffSnapshots emits nuevo / movimiento / salida with classes', () => {
  const prev = {
    1: A('REALIZAR', 'Ana'),
    2: A('REVISION DEV', 'Beto'),
    3: A('ENTREGA FINAL', 'Caro'),
    4: A('REALIZAR', 'Ana'),
    5: A('REALIZAR', 'Ana'),
    6: A('REALIZAR', 'Ana')
  };
  const curr = {
    1: A('REVISION CALIDAD', 'Beto'),
    2: A('REALIZAR', 'Ana'),
    4: A('REALIZAR', 'Ana'),
    5: A('REALIZAR', 'Beto'),
    7: A('CREAR', 'Dani', 'C9')
  };
  const ev = f.diffSnapshots(prev, curr, '2026-01-02');
  const by = (id) => ev.find((e) => e.id === String(id));
  assert.equal(ev.length, 6);
  assert.equal(by(1).tipo, 'movimiento');
  assert.equal(by(1).flowClass, 'siguiente');
  assert.equal(by(1).deAccion, 'REALIZAR');
  assert.equal(by(1).aRecurso, 'Beto');
  assert.equal(by(2).flowClass, 'retroceso');
  assert.equal(by(5).flowClass, 'reasignacion');
  assert.equal(by(4), undefined);
  assert.equal(by(7).tipo, 'nuevo');
  assert.equal(by(7).deAccion, null);
  assert.equal(by(7).cliente, 'C9');
  assert.equal(by(3).tipo, 'salida');
  assert.equal(by(3).cierreNormal, true);
  assert.equal(by(3).deAccion, 'ENTREGA FINAL');
  assert.equal(by(6).tipo, 'salida');
  assert.equal(by(6).cierreNormal, false);
  assert.equal(by(6).deAccion, 'REALIZAR');
  assert.ok(ev.every((e) => e.fecha === '2026-01-02'));
});

test('diffSnapshots ignores cosmetic person spelling flips', () => {
  const ev = f.diffSnapshots({ 1: A('REALIZAR', 'Juan Pérez') }, { 1: A('REALIZAR', 'Juan Perez') }, '2026-01-02');
  assert.deepEqual(ev, []);
});

/* ==================== Counts ==================== */

test('dailyCounts groups by every filterable dimension; summarizeCounts rolls up', () => {
  const snap = {
    1: A('REALIZAR', 'Ana'), 2: A('REALIZAR', 'Ana'), 3: A('REVISION DEV', 'Ana'), 4: A('REALIZAR', 'Beto', 'C2')
  };
  const rows = f.dailyCounts(snap);
  assert.equal(rows.length, 3);
  assert.equal(rows.reduce((s, r) => s + r[5], 0), 4);
  const s = f.summarizeCounts(rows);
  assert.equal(s.Ana.total, 3);
  assert.deepEqual(s.Ana.acciones, { 'REALIZAR': 2, 'REVISION DEV': 1 });
  assert.equal(s.Beto.total, 1);
});

test('packDay/unpackDay round-trip', () => {
  const day = { fecha: '2026-01-02', counts: f.dailyCounts({ 1: A('REALIZAR', 'Ana') }), events: [{ tipo: 'nuevo', id: '1' }] };
  assert.deepEqual(f.unpackDay(f.packDay(day)), day);
  assert.equal(f.unpackDay(null), null);
});

/* ==================== Aggregations ==================== */

// Three days. d1 baseline: Ana{1,2,3}, Beto{4}. d2: 1 REALIZAR->REVISION CALIDAD
// (Ana->Beto, siguiente), 5 nuevo (Ana, CREAR, C2). d3: 1 REVISION CALIDAD->REALIZAR
// (Beto->Ana, retroceso), 4 salida (Beto, ENTREGA FINAL), 2 REALIZAR->ACTUALIZAR VERSION
// (Ana, salto), 3 REALIZAR->PAUSA (Ana, fuera_de_lista).
function build() {
  const s1 = { 1: A('REALIZAR', 'Ana'), 2: A('REALIZAR', 'Ana'), 3: A('REALIZAR', 'Ana'), 4: A('ENTREGA FINAL', 'Beto') };
  const s2 = Object.assign({}, s1, { 1: A('REVISION CALIDAD', 'Beto'), 5: A('CREAR', 'Ana', 'C2') });
  const s3 = Object.assign({}, s2, { 1: A('REALIZAR', 'Ana'), 2: A('ACTUALIZAR VERSION', 'Ana'), 3: A('PAUSA', 'Ana') });
  delete s3[4];
  const snaps = [s1, s2, s3];
  const fechas = ['2026-03-01', '2026-03-02', '2026-03-03'];
  return snaps.map((s, i) => ({
    fecha: fechas[i],
    counts: f.dailyCounts(s),
    events: f.diffSnapshots(i ? snaps[i - 1] : null, s, fechas[i])
  }));
}

test('buildInventario: inicial + llegaron - salieron = final per person', () => {
  const days = build();
  const inv = f.buildInventario(days, {});
  const ana = inv.filas.find((r) => r.recurso === 'Ana');
  const beto = inv.filas.find((r) => r.recurso === 'Beto');
  assert.deepEqual(ana, { recurso: 'Ana', inicial: 3, llegaron: 2, salieron: 1, final: 4, neto: 1 });
  assert.deepEqual(beto, { recurso: 'Beto', inicial: 1, llegaron: 1, salieron: 2, final: 0, neto: -1 });
  inv.filas.forEach((r) => assert.equal(r.inicial + r.llegaron - r.salieron, r.final));
  assert.equal(inv.total.final, 4);
});

test('buildInventario uses the day before `desde` as baseline when present', () => {
  const inv = f.buildInventario(build(), { desde: '2026-03-03', hasta: '2026-03-03' });
  const ana = inv.filas.find((r) => r.recurso === 'Ana');
  // Baseline = 2026-03-02 (Ana has 1,2,3 minus 1 plus 5 = {2,3,5}); day 3 events count.
  assert.equal(ana.inicial, 3);
  assert.equal(ana.final, 4);
  inv.filas.forEach((r) => assert.equal(r.inicial + r.llegaron - r.salieron, r.final));
});

test('filters by recurso, cliente and accion narrow inventory', () => {
  const days = build();
  const porRecurso = f.buildInventario(days, { recursos: ['beto'] });
  assert.deepEqual(porRecurso.filas.map((r) => r.recurso), ['Beto']);
  const porCliente = f.buildInventario(days, { clientes: ['C2'] });
  assert.equal(porCliente.total.final, 1);
  assert.equal(porCliente.total.inicial, 0);
  assert.equal(porCliente.total.llegaron, 1);
  const todo = f.buildInventario(days, { recursos: ['all'], clientes: [], acciones: ['all'] });
  assert.equal(todo.total.final, 4);
  const porAccion = f.buildInventario(days, { acciones: ['REALIZAR'] });
  porAccion.filas.forEach((r) => assert.equal(r.inicial + r.llegaron - r.salieron, r.final));
  const ana = porAccion.filas.find((r) => r.recurso === 'Ana');
  assert.equal(ana.inicial, 3);
  assert.equal(ana.final, 1);
});

test('buildSerie returns the daily inventory per person', () => {
  const s = f.buildSerie(build(), {});
  assert.deepEqual(s.fechas, ['2026-03-01', '2026-03-02', '2026-03-03']);
  assert.deepEqual(s.porRecurso.Ana, [3, 3, 4]);
  assert.deepEqual(s.porRecurso.Beto, [1, 2, 0]);
  assert.deepEqual(s.total, [4, 5, 4]);
  assert.deepEqual(f.buildSerie(build(), { recursos: ['Ana'] }).total, [3, 3, 4]);
});

test('buildMatrices counts accion and persona transitions', () => {
  const m = f.buildMatrices(build(), {});
  const pair = (l, de, a) => l.find((x) => x.de === de && x.a === a);
  assert.equal(pair(m.acciones, 'REALIZAR', 'REVISION CALIDAD').n, 1);
  assert.equal(pair(m.acciones, 'REALIZAR', 'REVISION CALIDAD').flowClass, 'siguiente');
  assert.equal(pair(m.acciones, 'REVISION CALIDAD', 'REALIZAR').flowClass, 'retroceso');
  assert.equal(pair(m.personas, 'Ana', 'Beto').n, 1);
  assert.equal(pair(m.personas, 'Beto', 'Ana').n, 1);
  assert.equal(m.personas.length, 2);
});

test('buildFueraDeFlujo lists skips/backward/outside moves and the rate', () => {
  const o = f.buildFueraDeFlujo(build(), {});
  assert.equal(o.movimientos, 4);
  assert.equal(o.fuera, 3);
  assert.equal(o.tasa, 0.75);
  assert.deepEqual(o.lista.map((e) => e.flowClass).sort(), ['fuera_de_lista', 'retroceso', 'salto']);
  assert.equal(o.porClase.siguiente, 1);
  assert.equal(f.buildFueraDeFlujo(build(), { acciones: ['PAUSA'] }).fuera, 1);
});

test('buildPermanencia measures days between observed entry and exit', () => {
  const p = f.buildPermanencia(build(), {});
  // Ticket 1: entered REVISION CALIDAD d2, left d3 -> 1 day. Others never had an observed entry.
  assert.deepEqual(p, [{ accion: 'REVISION CALIDAD', n: 1, promedio: 1, mediana: 1, max: 1 }]);
});

test('buildPermanencia ignores unobserved entries and handles multi-day stays', () => {
  const days = [
    { fecha: '2026-03-01', counts: [], events: [] },
    { fecha: '2026-03-02', counts: [], events: [
      { tipo: 'nuevo', fecha: '2026-03-02', id: 'a', deAccion: null, aAccion: 'CREAR', deRecurso: null, aRecurso: 'Ana', cliente: 'C', producto: 'P', proceso: 'M' },
      { tipo: 'movimiento', fecha: '2026-03-02', id: 'b', deAccion: 'REALIZAR', aAccion: 'REVISION DEV', deRecurso: 'Ana', aRecurso: 'Beto', cliente: 'C', producto: 'P', proceso: 'M', flowClass: 'salto' }
    ] },
    { fecha: '2026-03-06', counts: [], events: [
      { tipo: 'movimiento', fecha: '2026-03-06', id: 'a', deAccion: 'CREAR', aAccion: 'REALIZAR', deRecurso: 'Ana', aRecurso: 'Ana', cliente: 'C', producto: 'P', proceso: 'M', flowClass: 'siguiente' },
      { tipo: 'salida', fecha: '2026-03-06', id: 'b', deAccion: 'REVISION DEV', aAccion: null, deRecurso: 'Beto', aRecurso: null, cliente: 'C', producto: 'P', proceso: 'M', cierreNormal: false }
    ] }
  ];
  const p = f.buildPermanencia(days, {});
  assert.deepEqual(p.map((r) => [r.accion, r.n, r.max]), [['CREAR', 1, 4], ['REVISION DEV', 1, 4]]);
  assert.deepEqual(f.buildPermanencia(days, { acciones: ['CREAR'] }).map((r) => r.accion), ['CREAR']);
});

test('buildReasignaciones ranks tickets by movements then setbacks', () => {
  const mk = (id, de, a, dr, ar, cls) => ({ tipo: 'movimiento', fecha: '2026-03-02', id, deAccion: de, aAccion: a, deRecurso: dr, aRecurso: ar, cliente: 'C', producto: 'P', proceso: 'M', flowClass: cls });
  const days = [
    { fecha: '2026-03-01', counts: [], events: [] },
    { fecha: '2026-03-02', counts: [], events: [
      mk('x', 'REALIZAR', 'REVISION DEV', 'Ana', 'Beto', 'salto'),
      mk('y', 'REALIZAR', 'REALIZAR', 'Ana', 'Beto', 'reasignacion'),
      mk('y', 'REALIZAR', 'REALIZAR', 'Beto', 'Caro', 'reasignacion'),
      mk('x', 'REVISION DEV', 'REALIZAR', 'Beto', 'Ana', 'retroceso')
    ] }
  ];
  const r = f.buildReasignaciones(days, {});
  assert.deepEqual(r.map((t) => t.id), ['x', 'y']);
  assert.equal(r[0].movimientos, 2);
  assert.equal(r[0].retrocesos, 1);
  assert.equal(r[1].reasignaciones, 2);
  assert.equal(r[1].personas, 3);
});

test('buildFlujo bundles everything and respects filters', () => {
  const all = f.buildFlujo(build(), {});
  assert.equal(all.rango.desde, '2026-03-01');
  assert.equal(all.rango.hasta, '2026-03-03');
  assert.equal(all.rango.dias, 3);
  assert.equal(all.kpis.inicial, 4);
  assert.equal(all.kpis.final, 4);
  assert.equal(all.kpis.nuevos, 1);
  assert.equal(all.kpis.salidas, 1);
  assert.equal(all.kpis.cierresNormales, 1);
  assert.equal(all.kpis.fueraDeFlujo, 3);
  const c2 = f.buildFlujo(build(), { clientes: ['C2'], proceso: ['all'], productos: ['P1'] });
  assert.equal(c2.kpis.final, 1);
  assert.equal(c2.kpis.movimientos, 0);
  assert.equal(c2.reasignaciones.length, 0);
  const empty = f.buildFlujo([], {});
  assert.equal(empty.rango.dias, 0);
  assert.equal(empty.kpis.final, 0);
});

test('works with transported (packed) days after unpackDay', () => {
  const days = build().map((d) => f.unpackDay(JSON.parse(JSON.stringify(f.packDay(d)))));
  assert.deepEqual(f.buildFlujo(days, {}), f.buildFlujo(build(), {}));
});

test('layoutAccionMatrix orders axes by flow, merges aliases and appends unknown acciones', () => {
  const m = f.layoutAccionMatrix([
    { de: 'CREAR', a: 'REALIZAR', n: 3 },
    { de: 'REALIZAR', a: 'CREAR', n: 1 },
    { de: 'AGENDAR ENTREGA FINAL', a: 'ENTREGA FINAL', n: 2 },
    { de: 'AGENDA ENTREGA FINAL', a: 'ENTREGA FINAL', n: 1 },
    { de: 'CREAR', a: 'ZETA', n: 4 },
    { de: 'ALFA', a: 'CIERRE', n: 1 }
  ]);
  assert.deepEqual(m.axes, f.FLUJO_ACCIONES.concat(['ALFA', 'ZETA']));
  assert.equal(m.cells.CREAR.REALIZAR.flowClass, 'siguiente');
  assert.equal(m.cells.REALIZAR.CREAR.flowClass, 'retroceso');
  assert.equal(m.cells['AGENDA ENTREGA FINAL']['ENTREGA FINAL'].n, 3);
  assert.equal(m.cells.CREAR.ZETA.flowClass, 'fuera_de_lista');
  assert.equal(m.max, 4);
  assert.equal(m.total, 12);
  const empty = f.layoutAccionMatrix([]);
  assert.equal(empty.max, 0);
  assert.equal(empty.axes.length, 9);
});
