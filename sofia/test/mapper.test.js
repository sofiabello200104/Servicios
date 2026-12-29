'use strict';

// Tests for assets/js/mapper.js, written BEFORE the implementation (strict TDD).
// Run with: node test/mapper.test.js  (uses Node's built-in test runner, no deps)

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const mapper = require(path.join('..', 'assets', 'js', 'mapper.js'));
const dataSources = require(path.join('..', 'assets', 'js', 'data-sources.js'));

/* ==================== parseFecha: format coverage ==================== */

test('parseFecha parses OData v2 /Date(ms)/ format as UTC', () => {
  // 1700000000000 ms epoch -> 2023-11-14T22:13:20.000Z
  const d = mapper.parseFecha('/Date(1700000000000)/');
  assert.ok(d instanceof Date);
  assert.equal(d.getTime(), 1700000000000);
});

test('parseFecha parses ISO date-time strings as UTC', () => {
  const d = mapper.parseFecha('2026-03-15T14:30:00');
  assert.ok(d instanceof Date);
  assert.equal(d.getUTCFullYear(), 2026);
  assert.equal(d.getUTCMonth(), 2); // March = index 2
  assert.equal(d.getUTCDate(), 15);
  assert.equal(d.getUTCHours(), 14);
  assert.equal(d.getUTCMinutes(), 30);
});

test('parseFecha parses DD/MM/YYYY strings as UTC', () => {
  const d = mapper.parseFecha('25/12/2025');
  assert.ok(d instanceof Date);
  assert.equal(d.getUTCFullYear(), 2025);
  assert.equal(d.getUTCMonth(), 11); // December = index 11
  assert.equal(d.getUTCDate(), 25);
});

test('parseFecha returns null for empty/unparseable input', () => {
  assert.equal(mapper.parseFecha(null), null);
  assert.equal(mapper.parseFecha(''), null);
  assert.equal(mapper.parseFecha('not a date'), null);
});

/* ==================== day-1-of-month timezone-shift bug ==================== */
// The classic bug: new Date('2026-03-01') in a UTC-negative local timezone
// renders as Feb 28/29 when later read with local getters. Our parser must
// build dates via Date.UTC(...) and callers must read them back with the
// UTC getters, so day 1 never shifts to the previous/next month.

test('parseFecha does not shift day 1 of month (ISO)', () => {
  const d = mapper.parseFecha('2026-01-01T00:00:00');
  assert.equal(d.getUTCFullYear(), 2026);
  assert.equal(d.getUTCMonth(), 0);
  assert.equal(d.getUTCDate(), 1);
});

test('parseFecha does not shift day 1 of month (DD/MM/YYYY)', () => {
  const d = mapper.parseFecha('01/09/2026');
  assert.equal(d.getUTCFullYear(), 2026);
  assert.equal(d.getUTCMonth(), 8); // September = index 8
  assert.equal(d.getUTCDate(), 1);
});

test('monthKey formats a UTC date as YYYY-MM without drift on day 1', () => {
  const d = mapper.parseFecha('2026-12-01T00:00:00');
  assert.equal(mapper.monthKey(d), '2026-12');
});

/* ==================== Title Case normalization ==================== */

test('toTitleCase merges duplicate-cased names into the same value', () => {
  const a = mapper.toTitleCase('PAOLA ANDREA MACIAS ROJAS');
  const b = mapper.toTitleCase('Paola Andrea Macias Rojas');
  const c = mapper.toTitleCase('paola andrea macias rojas');
  assert.equal(a, 'Paola Andrea Macias Rojas');
  assert.equal(a, b);
  assert.equal(b, c);
});

// Expected values below are the ones the user supplied in the redesign spec
// (nombre1 nombre2 apellido1 apellido2 -> nombre1 + apellido1).
test('initialsFromName takes nombre1 + apellido1 for four-word Colombian names', () => {
  assert.equal(mapper.initialsFromName('Marlon Hernando Serna Loaiza'), 'MS');
  assert.equal(mapper.initialsFromName('Lina María Peralta Montealegre'), 'LP');
  assert.equal(mapper.initialsFromName('Anyela Fabriny Villegas Lozano'), 'AV');
  assert.equal(mapper.initialsFromName('Laura Sofia Bello Cabrera'), 'LB');
  assert.equal(mapper.initialsFromName('paola andrea macias rojas'), 'PM');
});

test('initialsFromName falls back to the second word for two- and three-word names', () => {
  assert.equal(mapper.initialsFromName('Juan Pérez'), 'JP');
  assert.equal(mapper.initialsFromName('Juan Pérez García'), 'JP');
});

test('initialsFromName degrades for one-word, empty and accented input instead of throwing', () => {
  assert.equal(mapper.initialsFromName('Marlon'), 'MA');
  assert.equal(mapper.initialsFromName('   '), '?');
  assert.equal(mapper.initialsFromName(null), '?');
  assert.equal(mapper.initialsFromName('Sin recurso'), 'SR');
  assert.equal(mapper.initialsFromName('Ángela Lucía Ñuñez Soto'), 'ÁÑ'); // conserva la tilde
});

test('filterRecursosByList keeps only listed people, ignoring accents and case', () => {
  const rows = [
    { recurso: 'David Ricardo Salazar Rodriguez' }, // sin tilde en el feed
    { recurso: 'LAURA SOFIA BELLO CABRERA' },
    { recurso: 'Anyela Fabriny Villegas Lozano' }
  ];
  const out = mapper.filterRecursosByList(rows, ['David Ricardo Salazar Rodríguez', 'Laura Sofia Bello Cabrera']);
  assert.deepEqual(out.map((r) => r.recurso), ['David Ricardo Salazar Rodriguez', 'LAURA SOFIA BELLO CABRERA']);
});

test('filterRecursosByList keeps every row when the list is empty or missing', () => {
  const rows = [{ recurso: 'A B' }, { recurso: 'C D' }];
  assert.equal(mapper.filterRecursosByList(rows, []).length, 2);
  assert.equal(mapper.filterRecursosByList(rows, undefined).length, 2);
});

test('CAP_CARD_RECURSOS: all 12 listed people match a resource in data/sample-tickets.json', () => {
  const tickets = mapper.normalizeTickets(require(path.join('..', 'data', 'sample-tickets.json')));
  const porRecurso = mapper.buildCapacidad(tickets, {}, []).porRecurso;
  const shown = mapper.filterRecursosByList(porRecurso, mapper.CAP_CARD_RECURSOS);
  assert.equal(mapper.CAP_CARD_RECURSOS.length, 12);
  assert.equal(shown.length, 12);
});

test('pickDefaultRecursos matches exact and partial names, ignoring accents and case', () => {
  const names = [
    'Lina Maria Peralta Montealegre', // sin tilde en el feed
    'XIOMARA LIZETH NARANJO PASCUAS',
    'Edwin Yitzjak', // parcial: contenido en el nombre por defecto
    'Marlon Hernando Serna Loaiza',
    'Alguien Mas Sin Relacion',
    '',
    null
  ];
  assert.deepEqual(
    mapper.pickDefaultRecursos(names, mapper.CAP_DEFAULT_RECURSOS),
    ['Lina Maria Peralta Montealegre', 'XIOMARA LIZETH NARANJO PASCUAS', 'Edwin Yitzjak', 'Marlon Hernando Serna Loaiza']
  );
  assert.equal(mapper.CAP_DEFAULT_RECURSOS.length, 9);
  assert.deepEqual(mapper.pickDefaultRecursos(names, []), []);
});

// The sample fixture predates Diego Armando Villamizar Benitez and Jonathan
// David Chambo Mallungo (both present in the live feed), so 7 of the 9 match.
test('CAP_DEFAULT_RECURSOS: the default people in data/sample-tickets.json match a resource', () => {
  const tickets = mapper.normalizeTickets(require(path.join('..', 'data', 'sample-tickets.json')));
  const names = mapper.buildCapacidad(tickets, {}, []).porRecurso.map((r) => r.recurso);
  assert.equal(mapper.pickDefaultRecursos(names, mapper.CAP_DEFAULT_RECURSOS).length, 7);
});

test('buildCapacidad with an empty recursos list covers every resource (no hardcoded subset)', () => {
  const tickets = mapper.normalizeTickets(require(path.join('..', 'data', 'sample-tickets.json')));
  const all = mapper.buildCapacidad(tickets, { recursos: [] }, []).porRecurso;
  const names = mapper.buildCapacidad(tickets, {}, []).porRecurso.map((r) => r.recurso);
  assert.equal(all.length, names.length);
  assert.ok(all.every((r) => r.recurso && r.recurso !== 'Sin dato'));
});

test('textMatchesQuery is accent/case-insensitive and treats an empty query as a match', () => {
  assert.equal(mapper.textMatchesQuery('Lina María Peralta', 'maria'), true);
  assert.equal(mapper.textMatchesQuery('Lina Maria Peralta', 'MARÍA pera'), true);
  assert.equal(mapper.textMatchesQuery('Lina María Peralta', 'xyz'), false);
  assert.equal(mapper.textMatchesQuery('Lina María Peralta', '   '), true);
  assert.equal(mapper.textMatchesQuery(null, 'a'), false);
});

/* ==================== Priority grouping ==================== */

test('groupPrioridad groups by leading number+word', () => {
  assert.equal(
    mapper.groupPrioridad('3-Prioritario (Atendido en 16 horas hábiles)'),
    '3-Prioritario'
  );
  assert.equal(mapper.groupPrioridad('1-Critico (1 Hora hábil)'), '1-Critico');
  assert.equal(
    mapper.groupPrioridad('10-Visita / Implementación (Programación)'),
    '10-Visita'
  );
  assert.equal(
    mapper.groupPrioridad('5-Evolutivo/Sugerencia (algo)'),
    '5-Evolutivo/Sugerencia'
  );
});

test('groupPrioridad falls back to Sin dato for empty input', () => {
  assert.equal(mapper.groupPrioridad(''), 'Sin dato');
  assert.equal(mapper.groupPrioridad(null), 'Sin dato');
});

/* ==================== normalizeTickets ==================== */

test('normalizeTickets fills empty/null fields with Sin dato', () => {
  const rows = [
    {
      ID: 1, Fecha: '2026-03-01T00:00:00', Accion: 'CIERRE', Producto: '',
      Proyecto: null, Proceso: '', Recurso_Soporte: '', Recurso_Entrega_Final: '',
      Prioridad_del_Servicio_ANS: '', Tiempo_empleado_entrega: '', Tiempo_de_llamada: ''
    }
  ];
  const [t] = mapper.normalizeTickets(rows);
  assert.equal(t.producto, 'Sin dato');
  assert.equal(t.proyecto, 'Sin dato');
  assert.equal(t.proceso, 'Sin dato');
  assert.equal(t.recursoSoporte, 'Sin dato');
  assert.equal(t.prioridad, 'Sin dato');
});

test('normalizeTickets Title-Cases Recurso_Soporte so duplicates merge', () => {
  const rows = [
    { ID: 1, Fecha: '2026-01-05T00:00:00', Accion: 'CIERRE', Recurso_Soporte: 'PAOLA ANDREA MACIAS ROJAS' },
    { ID: 2, Fecha: '2026-01-06T00:00:00', Accion: 'CIERRE', Recurso_Soporte: 'Paola Andrea Macias Rojas' }
  ];
  const tickets = mapper.normalizeTickets(rows);
  assert.equal(tickets[0].recursoSoporte, tickets[1].recursoSoporte);
  assert.equal(tickets[0].recursoSoporte, 'Paola Andrea Macias Rojas');
});

/* ==================== buildResumen (rediseño, ver odd/tasks/resumen-rediseno.md) ====================
   Reemplaza por completo el buildResumen anterior (Año/Mes+Proceso+Producto,
   KPIs cerrados/backlog, 5 gráficos + tabla) por el spec pegado por el
   usuario: 4 tarjetas KPI con sparkline mensual, 2 top-10 (clientes /
   recursos de segundo nivel), filtros Rango de Fechas + Periodo + Proceso +
   Producto combinados con AND. */

function resumenFixtureTickets() {
  const rows = [
    { ID: 1, Fecha: '2026-01-05T00:00:00', Accion: 'CIERRE',           Producto: 'NOMINA WEB',       Proceso: 'Mantenimiento',   Recurso_Soporte: 'Ana Perez',   Estado: '1', Cliente: 'Cliente A' },
    { ID: 2, Fecha: '2026-01-10T00:00:00', Accion: 'REALIZAR',         Producto: 'NOMINA WEB',       Proceso: 'Mantenimiento',   Recurso_Soporte: 'Ana Perez',   Estado: '1', Cliente: 'Cliente A' },
    { ID: 3, Fecha: '2026-02-01T00:00:00', Accion: 'REVISION CALIDAD', Producto: 'CONTABILIDAD WEB', Proceso: 'Implementación', Recurso_Soporte: 'Luis Gomez',  Estado: '1', Cliente: 'Cliente B' },
    { ID: 4, Fecha: '2026-02-15T00:00:00', Accion: 'REVISION EN PLANTA', Producto: 'CONTABILIDAD WEB', Proceso: 'Implementación', Recurso_Soporte: 'Luis Gomez', Estado: '2', Cliente: 'Cliente B' },
    { ID: 5, Fecha: '2026-02-20T00:00:00', Accion: 'ACTUALIZAR VERSION', Producto: 'PRESUPUESTO WEB', Proceso: 'Mantenimiento', Recurso_Soporte: 'Maria Lopez', Estado: '1', Cliente: 'Cliente A' },
    { ID: 6, Fecha: '2026-03-01T00:00:00', Accion: 'REVISION DEV',     Producto: 'NOMINA WEB',       Proceso: 'Implementación', Recurso_Soporte: 'Maria Lopez', Estado: '1', Cliente: 'Cliente C' },
    { ID: 7, Fecha: '2026-03-05T00:00:00', Accion: 'REVISION SOLUCION', Producto: 'NOMINA WEB',      Proceso: 'Implementación', Recurso_Soporte: 'Luis Gomez',  Estado: '2', Cliente: 'Cliente D' }
  ];
  return mapper.normalizeTickets(rows);
}

test('buildResumen cards: activos/calidad/implementacion/mantenimiento with exact conditions', () => {
  const tickets = resumenFixtureTickets();
  const resumen = mapper.buildResumen(tickets, {});
  const byId = Object.fromEntries(resumen.cards.map((c) => [c.id, c]));
  // activos = estado === 1 (decisión confirmada con el usuario): filas 1,2,3,5,6
  assert.equal(byId.activos.count, 5);
  // calidad = ACTIVOS_CALIDAD_ACCIONES (mismo bucket que Primer Nivel de Atención): filas 3,4,5,6,7
  assert.equal(byId.calidad.count, 5);
  // implementacion = Proceso normalizado === IMPLEMENTACION: filas 3,4,6,7
  assert.equal(byId.implementacion.count, 4);
  // mantenimiento = Proceso normalizado === MANTENIMIENTO: filas 1,2,5
  assert.equal(byId.mantenimiento.count, 3);
});

test('buildResumen calidad card applies only its own condition, not the activos estado===1 gate', () => {
  const tickets = resumenFixtureTickets();
  const resumen = mapper.buildResumen(tickets, {});
  const calidad = resumen.cards.find((c) => c.id === 'calidad');
  // La fila 4 (REVISION EN PLANTA) tiene Estado '2' y aun así cuenta para Calidad.
  assert.equal(calidad.count, 5);
});

test('buildResumen implementacion/mantenimiento cards normalize Proceso accents and case', () => {
  const rows = [
    { ID: 1, Fecha: '2026-01-05T00:00:00', Accion: 'CIERRE', Proceso: 'IMPLEMENTACION' },
    { ID: 2, Fecha: '2026-01-06T00:00:00', Accion: 'CIERRE', Proceso: 'mantenimiento' }
  ];
  const tickets = mapper.normalizeTickets(rows);
  const resumen = mapper.buildResumen(tickets, {});
  const byId = Object.fromEntries(resumen.cards.map((c) => [c.id, c]));
  assert.equal(byId.implementacion.count, 1);
  assert.equal(byId.mantenimiento.count, 1);
});

test('buildResumen each card exposes a monthly series (sparkline) matching its own count', () => {
  const tickets = resumenFixtureTickets();
  const resumen = mapper.buildResumen(tickets, {});
  const activos = resumen.cards.find((c) => c.id === 'activos');
  const total = activos.monthlySeries.reduce((s, m) => s + m.count, 0);
  assert.equal(total, activos.count);
  assert.deepEqual(activos.monthlySeries.map((m) => m.mesKey), ['2026-01', '2026-02', '2026-03']);
});

test('buildResumen returns zero counts and empty series when filters match nothing', () => {
  const tickets = resumenFixtureTickets();
  const resumen = mapper.buildResumen(tickets, { proceso: 'NoExiste' });
  resumen.cards.forEach((c) => {
    assert.equal(c.count, 0);
    assert.deepEqual(c.monthlySeries, []);
  });
  assert.deepEqual(resumen.topClientes, []);
  assert.deepEqual(resumen.topRecursosSegundoNivel, []);
});

test('buildResumen topClientes: top 10 by cliente with counts', () => {
  const tickets = resumenFixtureTickets();
  const resumen = mapper.buildResumen(tickets, {});
  const byLabel = Object.fromEntries(resumen.topClientes.map((c) => [c.label, c.count]));
  // normalizeCliente() upper-cases client names (organisations, not people).
  assert.equal(byLabel['CLIENTE A'], 3);
  assert.equal(byLabel['CLIENTE B'], 2);
  assert.equal(byLabel['CLIENTE C'], 1);
  assert.equal(byLabel['CLIENTE D'], 1);
  assert.equal(resumen.hasCliente, true);
});

test('buildResumen topClientes degrades to an empty array when the Cliente column is absent (hasClienteColumn)', () => {
  const rows = [{ ID: 1, Fecha: '2026-01-05T00:00:00', Accion: 'CIERRE', Producto: 'X', Proceso: 'Mantenimiento', Recurso_Soporte: 'Ana Perez' }];
  const tickets = mapper.normalizeTickets(rows);
  const resumen = mapper.buildResumen(tickets, {});
  assert.equal(resumen.hasCliente, false);
  assert.deepEqual(resumen.topClientes, []);
});

test('buildResumen topRecursosSegundoNivel: dimension recursoSoporte, filtered to SEGUNDO_NIVEL_ACCIONES', () => {
  const tickets = resumenFixtureTickets();
  const resumen = mapper.buildResumen(tickets, {});
  const byLabel = Object.fromEntries(resumen.topRecursosSegundoNivel.map((r) => [r.label, r.count]));
  assert.equal(byLabel['Luis Gomez'], 2); // filas 3 (Revision Calidad) y 7 (Revision Solucion)
  assert.equal(byLabel['Maria Lopez'], 2); // filas 5 (Actualizar Version) y 6 (Revision Dev)
  assert.equal(byLabel['Ana Perez'], undefined); // sin tickets de segundo nivel en el fixture
});

test('buildResumen topRecursosSegundoNivel excludes REVISION EN PLANTA (bucket Calidad, no Segundo Nivel)', () => {
  const rows = [
    { ID: 1, Fecha: '2026-01-05T00:00:00', Accion: 'REVISION EN PLANTA', Recurso_Soporte: 'Solo Planta' },
    { ID: 2, Fecha: '2026-01-06T00:00:00', Accion: 'REVISION DEV', Recurso_Soporte: 'Dev Person' }
  ];
  const tickets = mapper.normalizeTickets(rows);
  const resumen = mapper.buildResumen(tickets, {});
  const byLabel = Object.fromEntries(resumen.topRecursosSegundoNivel.map((r) => [r.label, r.count]));
  assert.equal(byLabel['Solo Planta'], undefined);
  assert.equal(byLabel['Dev Person'], 1);
});

test('buildResumen combines Rango de Fechas + Periodo + Proceso + Producto filters with AND', () => {
  const tickets = resumenFixtureTickets();

  // Periodo restringe a Febrero 2026 (filas 3,4,5) -> activos (estado===1): filas 3,5 = 2.
  const byPeriodo = mapper.buildResumen(tickets, { periodo: '2026-02' });
  assert.equal(byPeriodo.cards.find((c) => c.id === 'activos').count, 2);

  // Periodo 2026-02 AND rango 10..28 feb -> intersecta a filas 4,5 -> calidad (ambas califican) = 2.
  const combined = mapper.buildResumen(tickets, { periodo: '2026-02', fechaDesde: '2026-02-10', fechaHasta: '2026-02-28' });
  assert.equal(combined.cards.find((c) => c.id === 'calidad').count, 2);

  // Proceso + Producto AND -> filas 1,2 (Mantenimiento + NOMINA WEB) -> activos = 2.
  const byProcesoProducto = mapper.buildResumen(tickets, { proceso: 'Mantenimiento', producto: 'NOMINA WEB' });
  assert.equal(byProcesoProducto.cards.find((c) => c.id === 'activos').count, 2);
});

/* ==================== Capacidad y Rendimiento (TDD) ==================== */
/* Tests written before the implementation — see mapper.js for
   parseHHMM/ticketHours/countWorkingDays/periodCapacity/capacityStatus/
   buildCapacidad. */

/* -------- parseHHMM -------- */

test('parseHHMM parses "HH:MM" into decimal hours', () => {
  assert.equal(mapper.parseHHMM('08:00'), 8);
  assert.equal(mapper.parseHHMM('08:30'), 8.5);
  assert.equal(mapper.parseHHMM('17:15'), 17.25);
});

test('parseHHMM accepts the live OData "HH:MM:SS" format', () => {
  assert.equal(mapper.parseHHMM('16:00:00'), 16);
  assert.equal(mapper.parseHHMM('08:30:00'), 8.5);
  assert.equal(mapper.parseHHMM('08:00:30'), 8 + 30 / 3600);
});

test('ticketHours works on a live OData row (HH:MM:SS times, ISO dates with -05:00 offset)', () => {
  const [t] = mapper.normalizeTickets([{
    ID: 1, Fecha: '2025-11-11T15:29:13.603-05:00', Accion: 'REALIZAR', Producto: 'X', Proyecto: '',
    Proceso: 'Mantenimiento', Recurso_Soporte: 'Ana Perez',
    Fecha_Soporte_Inicial: '2026-03-24T00:00:00-05:00', Fecha_Soporte_Final: '2026-03-24T00:00:00-05:00',
    Hora_Cal_Inicial: '16:00:00', Hora_Cal_Final: '17:00:00', Hora_Cal_Inicial_3: null, Hora_Cal_Final_3: null,
    Fecha_Entrega_Inicial: null, Fecha_Entrega_Final: null, Prioridad_del_Servicio_ANS: '3-Prioritario (Atendido en 16 horas hábiles)'
  }]);
  const h = mapper.ticketHours(t);
  assert.equal(h.total, 1);
  assert.equal(h.blocks.length, 1);
  assert.equal(h.blocks[0].date.toISOString().slice(0, 10), '2026-03-24');
});

test('parseHHMM returns null for null/empty/malformed input', () => {
  assert.equal(mapper.parseHHMM(null), null);
  assert.equal(mapper.parseHHMM(undefined), null);
  assert.equal(mapper.parseHHMM(''), null);
  assert.equal(mapper.parseHHMM('not-a-time'), null);
});

/* -------- ticketHours -------- */

function rawTicketWithHours(overrides) {
  return Object.assign({
    ID: 1, Fecha: '2026-03-02T00:00:00', Accion: 'CIERRE', Recurso_Soporte: 'Ana Perez',
    Proyecto: null, Fecha_Soporte_Inicial: '2026-03-02T00:00:00', Fecha_Entrega_Inicial: null,
    Hora_Cal_Inicial: null, Hora_Cal_Final: null, Hora_Cal_Inicial_3: null, Hora_Cal_Final_3: null
  }, overrides);
}

test('ticketHours sums both blocks when both are present and valid', () => {
  const [t] = mapper.normalizeTickets([rawTicketWithHours({
    Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:30',
    Hora_Cal_Inicial_3: '14:00', Hora_Cal_Final_3: '15:00',
    Fecha_Entrega_Inicial: '2026-03-03T00:00:00'
  })]);
  const h = mapper.ticketHours(t);
  assert.equal(h.total, 2.5); // 1.5h + 1h
  assert.equal(h.blocks.length, 2);
  assert.equal(h.blocks[0].hours, 1.5);
  assert.equal(h.blocks[0].date.getUTCDate(), 2); // dated by Fecha_Soporte_Inicial
  assert.equal(h.blocks[1].hours, 1);
  assert.equal(h.blocks[1].date.getUTCDate(), 3); // dated by Fecha_Entrega_Inicial
});

test('ticketHours ignores a missing block and only counts the present one', () => {
  const [t] = mapper.normalizeTickets([rawTicketWithHours({ Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '12:00' })]);
  const h = mapper.ticketHours(t);
  assert.equal(h.total, 4);
  assert.equal(h.blocks.length, 1);
});

test('ticketHours ignores a block whose end is not after its start', () => {
  const [t] = mapper.normalizeTickets([rawTicketWithHours({ Hora_Cal_Inicial: '12:00', Hora_Cal_Final: '12:00' })]);
  assert.equal(mapper.ticketHours(t).total, 0);
  const [t2] = mapper.normalizeTickets([rawTicketWithHours({ Hora_Cal_Inicial: '13:00', Hora_Cal_Final: '12:00' })]);
  assert.equal(mapper.ticketHours(t2).total, 0);
});

test('ticketHours returns total 0 with no blocks when both are absent', () => {
  const [t] = mapper.normalizeTickets([rawTicketWithHours({})]);
  const h = mapper.ticketHours(t);
  assert.equal(h.total, 0);
  assert.equal(h.blocks.length, 0);
});

/* -------- countWorkingDays / periodCapacity -------- */

test('countWorkingDays counts Mon-Thu and Fri separately across a known week', () => {
  const wd = mapper.countWorkingDays('2026-03-02', '2026-03-08'); // Mon..Sun
  assert.equal(wd.monThu, 4);
  assert.equal(wd.fri, 1);
});

test('periodCapacity derives from the JORNADA constant: 7 h per working day, Mon-Fri', () => {
  // 08:00-12:00 + 14:00-17:00 = 7 h every working day -> 5 * 7 = 35 h a week.
  const cap = mapper.periodCapacity('2026-03-02', '2026-03-08');
  assert.equal(mapper.JORNADA.lunesAJueves.capacidadNetaAgendableHoras, 7);
  assert.equal(mapper.JORNADA.viernes.capacidadNetaAgendableHoras, 7);
  assert.equal(cap, 35);
});

/* -------- capacityStatus -------- */

test('capacityStatus bands match umbrales_semaforo, including boundaries', () => {
  assert.equal(mapper.capacityStatus(69.99).estado, 'Alta Disponibilidad');
  assert.equal(mapper.capacityStatus(70).estado, 'Óptimo');
  assert.equal(mapper.capacityStatus(85).estado, 'Óptimo');
  assert.equal(mapper.capacityStatus(85.01).estado, 'Límite');
  assert.equal(mapper.capacityStatus(100).estado, 'Límite');
  assert.equal(mapper.capacityStatus(100.01).estado, 'Saturado');
  assert.equal(mapper.capacityStatus(69.99).color, '#3F72AF');
  assert.equal(mapper.capacityStatus(70).color, '#2E8B57');
  assert.equal(mapper.capacityStatus(85.01).color, '#B07A00');
  assert.equal(mapper.capacityStatus(100.01).color, '#C0392B');
});

/* -------- buildCapacidad -------- */

test('buildCapacidad computes capacidad/reservadas/pct/estado and shows idle resources at 0', () => {
  const rows = [
    rawTicketWithHours({
      ID: 1, Recurso_Soporte: 'Ana Perez', Proyecto: 'Proyecto A',
      Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '12:00' // 4h on Mon 2026-03-02
    }),
    // Luis Gomez has a ticket in the dataset but no hour blocks -> idle resource,
    // must still show up in porRecurso with 0 reservadas (team = every distinct
    // Recurso_Soporte in the dataset, not just those with logged hours).
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Luis Gomez', Proyecto: 'Proyecto B' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02' });

  // 1 Monday => periodCapacity = 7 h per resource; team of 2.
  assert.equal(resumen.kpis.capacidad, 14);
  assert.equal(resumen.kpis.reservadas, 4);
  assert.equal(resumen.kpis.disponibles, 10);
  assert.equal(resumen.kpis.utilizacionPct, +(4 / 14 * 100).toFixed(4));
  assert.equal(resumen.kpis.estado, 'Alta Disponibilidad');

  const byRecurso = Object.fromEntries(resumen.porRecurso.map((r) => [r.recurso, r]));
  assert.equal(byRecurso['Ana Perez'].reservadas, 4);
  assert.equal(byRecurso['Ana Perez'].capacidad, 7);
  assert.equal(byRecurso['Luis Gomez'].reservadas, 0);
  assert.equal(byRecurso['Luis Gomez'].capacidad, 7);
  assert.equal(byRecurso['Luis Gomez'].estado, 'Alta Disponibilidad');
});

/* -------- buildCapacidad: default period = "mes a la fecha" -------- */

test('buildCapacidad defaults to month-to-date (1st of current month -> now) when the current month has hour-block activity', () => {
  const rows = [
    rawTicketWithHours({
      ID: 1, Fecha_Soporte_Inicial: '2026-03-05T00:00:00',
      Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '10:00'
    })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const resumen = mapper.buildCapacidad(tickets, { now: '2026-03-15' });
  assert.equal(resumen.periodo.from, '2026-03-01');
  assert.equal(resumen.periodo.to, '2026-03-15');
});

test('buildCapacidad falls back to the latest hour block\'s own month when the current month has no activity', () => {
  const rows = [
    rawTicketWithHours({
      ID: 1, Fecha_Soporte_Inicial: '2026-01-20T00:00:00',
      Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '10:00'
    })
  ];
  const tickets = mapper.normalizeTickets(rows);
  // "now" = 2026-03-15, but March has zero hour-block activity -> fall back
  // to the month containing the latest block in the whole dataset (January).
  const resumen = mapper.buildCapacidad(tickets, { now: '2026-03-15' });
  assert.equal(resumen.periodo.from, '2026-01-01');
  assert.equal(resumen.periodo.to, '2026-01-20');
});

test('buildCapacidad only counts capacity/hours up to "now" in the month-to-date default', () => {
  const rows = [
    rawTicketWithHours({ ID: 1, Fecha_Soporte_Inicial: '2026-03-05T00:00:00', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '10:00' }),
    // This block falls AFTER "now" and must not count towards the default period.
    rawTicketWithHours({ ID: 2, Fecha_Soporte_Inicial: '2026-03-20T00:00:00', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '10:00' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const resumen = mapper.buildCapacidad(tickets, { now: '2026-03-15' });
  assert.equal(resumen.kpis.reservadas, 2); // only the 2026-03-05 block
});

/* -------- normalizeTickets: diacritic-insensitive resource grouping -------- */

test('normalizeTickets merges accent-variant spellings of the same resource, keeping the most frequent variant', () => {
  const rows = [
    { ID: 1, Fecha: '2026-01-05T00:00:00', Accion: 'CIERRE', Recurso_Soporte: 'Lina María Peralta' },
    { ID: 2, Fecha: '2026-01-06T00:00:00', Accion: 'CIERRE', Recurso_Soporte: 'Lina Maria Peralta' },
    { ID: 3, Fecha: '2026-01-07T00:00:00', Accion: 'CIERRE', Recurso_Soporte: 'LINA MARIA PERALTA' }
  ];
  const tickets = mapper.normalizeTickets(rows);
  const distinct = new Set(tickets.map((t) => t.recursoSoporte));
  assert.equal(distinct.size, 1);
  assert.equal(tickets[0].recursoSoporte, 'Lina Maria Peralta'); // most frequent variant (2 of 3 rows)
});

test('normalizeTickets does not merge genuinely different spellings (real typos are not diacritic variants)', () => {
  const rows = [
    { ID: 1, Fecha: '2026-01-05T00:00:00', Accion: 'CIERRE', Recurso_Soporte: 'Ruben Dario Cantor Villarreal' },
    { ID: 2, Fecha: '2026-01-06T00:00:00', Accion: 'CIERRE', Recurso_Soporte: 'Ruben Dario Cantor Villrreal' }
  ];
  const tickets = mapper.normalizeTickets(rows);
  assert.notEqual(tickets[0].recursoSoporte, tickets[1].recursoSoporte);
});

/* ==================== Spec v2: Cliente column ==================== */

test('hasClienteColumn detects the Cliente column when present, and reports false when absent', () => {
  const withCliente = mapper.normalizeTickets([rawTicketWithHours({ ID: 1, Cliente: 'Acme' })]);
  assert.equal(mapper.hasClienteColumn(withCliente), true);
  assert.equal(withCliente[0].cliente, 'ACME');

  const withoutCliente = mapper.normalizeTickets([rawTicketWithHours({ ID: 1 })]);
  assert.equal(mapper.hasClienteColumn(withoutCliente), false);
  assert.equal(withoutCliente[0].cliente, null);
});

test('normalizeTickets maps an empty Cliente value to "Sin cliente" when the column exists', () => {
  const tickets = mapper.normalizeTickets([rawTicketWithHours({ ID: 1, Cliente: '' })]);
  assert.equal(tickets[0].cliente, 'Sin cliente');
});

test('normalizeTickets upper-cases Cliente and collapses whitespace so case variants merge', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Cliente: 'UNIVERSIDAD DE LA AMAZONIA' }),
    rawTicketWithHours({ ID: 2, Cliente: 'Universidad de la Amazonia' }),
    rawTicketWithHours({ ID: 3, Cliente: '  Empresa De  Servicios Publicos ' }),
    rawTicketWithHours({ ID: 4, Cliente: 'Empresa de Servicios Publicos' }),
    rawTicketWithHours({ ID: 5, Cliente: 'EMPRESAS PÚBLICAS DE NEIVA E.S.P.' })
  ]);
  assert.equal(tickets[0].cliente, 'UNIVERSIDAD DE LA AMAZONIA');
  assert.equal(tickets[1].cliente, tickets[0].cliente);
  assert.equal(tickets[2].cliente, 'EMPRESA DE SERVICIOS PUBLICOS');
  assert.equal(tickets[3].cliente, tickets[2].cliente);
  assert.equal(tickets[4].cliente, 'EMPRESAS PÚBLICAS DE NEIVA E.S.P.');
});

test('normalizeTickets maps known Cliente spelling variants to one canonical name via CLIENTE_ALIASES', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Cliente: 'HIDROELÉCTRICA ITUANGO S.A. E.S.P.' }),
    rawTicketWithHours({ ID: 2, Cliente: 'E.S.P. Hidroeléctrica Ituango S.A. - HIDROITUANGO S.A. E.S.P' })
  ]);
  assert.equal(tickets[0].cliente, 'HIDROELÉCTRICA ITUANGO S.A. E.S.P.');
  assert.equal(tickets[1].cliente, tickets[0].cliente);
});

/* ==================== Spec v2: badgeClass (Tailwind) ==================== */

test('capacityStatus returns the Tailwind badge classes from tabla_detalle.regla_badges', () => {
  assert.equal(mapper.capacityStatus(50).badgeClass, 'badge-info');
  assert.equal(mapper.capacityStatus(75).badgeClass, 'badge-ok');
  assert.equal(mapper.capacityStatus(90).badgeClass, 'badge-warn');
  assert.equal(mapper.capacityStatus(120).badgeClass, 'badge-bad');
});

test('buildCapacidad porRecurso rows and kpis carry the same badgeClass as capacityStatus', () => {
  const tickets = mapper.normalizeTickets([rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez' })]);
  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02' });
  assert.equal(resumen.kpis.badgeClass, 'badge-info');
  assert.equal(resumen.porRecurso[0].badgeClass, 'badge-info');
});

/* ==================== Spec v2: buildCapacidad recursos[]/cliente filters ==================== */

test('buildCapacidad filters by a recursos array (multiple selected resources) and narrows the team accordingly', () => {
  const rows = [
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '10:00' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Luis Gomez', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' }),
    rawTicketWithHours({ ID: 3, Recurso_Soporte: 'Marta Diaz' }) // idle, excluded by the recursos filter
  ];
  const tickets = mapper.normalizeTickets(rows);
  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02', recursos: ['Ana Perez', 'Luis Gomez'] });
  assert.equal(resumen.porRecurso.length, 2);
  assert.equal(resumen.kpis.reservadas, 3); // 2h + 1h
  const names = resumen.porRecurso.map((r) => r.recurso).sort();
  assert.deepEqual(names, ['Ana Perez', 'Luis Gomez']);
});

test('buildCapacidad treats an empty or ["all"] recursos array as no filter', () => {
  const rows = [
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Luis Gomez' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const withEmpty = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02', recursos: [] });
  const withAll = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02', recursos: ['all'] });
  assert.equal(withEmpty.porRecurso.length, 2);
  assert.equal(withAll.porRecurso.length, 2);
});

test('buildCapacidad filters rows by cliente (narrows reservadas only, team/capacity unaffected)', () => {
  const rows = [
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Cliente: 'Acme', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '10:00' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Ana Perez', Cliente: 'Globex', Hora_Cal_Inicial: '10:00', Hora_Cal_Final: '11:00' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02', cliente: 'ACME' });
  assert.equal(resumen.kpis.reservadas, 2); // only the Acme block
  assert.equal(resumen.porRecurso.length, 1);
  assert.equal(resumen.porRecurso[0].capacidad, 7); // capacity untouched by the cliente filter
});

/* ==================== Spec v2: parseTiempoLlamada ==================== */

test('parseTiempoLlamada parses plain-minute strings, "N Hora(s)" and "N min", and rejects garbage', () => {
  assert.equal(mapper.parseTiempoLlamada('60'), 60);
  assert.equal(mapper.parseTiempoLlamada('120'), 120);
  assert.equal(mapper.parseTiempoLlamada('180'), 180);
  assert.equal(mapper.parseTiempoLlamada('1 Hora'), 60);
  assert.equal(mapper.parseTiempoLlamada('2 Horas'), 120);
  assert.equal(mapper.parseTiempoLlamada('90 min'), 90);
  assert.equal(mapper.parseTiempoLlamada(''), null);
  assert.equal(mapper.parseTiempoLlamada(null), null);
  assert.equal(mapper.parseTiempoLlamada('garbage'), null);
});

/* ==================== buildTicketStatsPorRecurso ==================== */
/* "Promedio en minutos y Recuento de Tickets por Recurso" chart + the
   "Total Tickets Atendidos" KPI. Replaced the two gauges (buildRecursoGauges). */

test('buildTicketStatsPorRecurso counts tickets by Fecha and averages Minutos ignoring blanks', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Minutos: '30' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'ANA PEREZ', Minutos: '60' }),
    rawTicketWithHours({ ID: 3, Recurso_Soporte: 'Ana Perez', Minutos: null }), // counted, not averaged
    rawTicketWithHours({ ID: 4, Recurso_Soporte: 'Ana Perez', Fecha: '2026-04-15T00:00:00', Minutos: '999' }), // out of range
    rawTicketWithHours({ ID: 5, Recurso_Soporte: 'Luis Gomez', Minutos: '1 Hora' })
  ]);
  const s = mapper.buildTicketStatsPorRecurso(tickets, { from: '2026-03-01', to: '2026-03-31' });
  assert.equal(s.hasMinutos, true);
  const ana = s.porRecurso.find((r) => r.recurso === 'Ana Perez');
  assert.equal(ana.tickets, 3);
  assert.equal(ana.conMinutos, 2);
  assert.equal(ana.promedioMinutos, 45);
  const luis = s.porRecurso.find((r) => r.recurso === 'Luis Gomez');
  assert.equal(luis.promedioMinutos, 60);
  assert.equal(s.totales.tickets, 4);
  assert.equal(s.totales.promedioMinutos, 50); // (30 + 60 + 60) / 3
  assert.equal(s.porRecurso[0].recurso, 'Ana Perez'); // no list -> most tickets first
});

test('buildTicketStatsPorRecurso keeps every listed resource, in list order, matching accents', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'David Ricardo Salazar Rodriguez', Minutos: '20' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Otra Persona', Minutos: '10' })
  ]);
  const s = mapper.buildTicketStatsPorRecurso(tickets, {
    from: '2026-03-01', to: '2026-03-31',
    recursos: ['Laura Sofia Bello Cabrera', 'David Ricardo Salazar Rodríguez']
  });
  assert.deepEqual(s.porRecurso.map((r) => r.recurso), ['Laura Sofia Bello Cabrera', 'David Ricardo Salazar Rodríguez']);
  assert.equal(s.porRecurso[0].tickets, 0);
  assert.equal(s.porRecurso[0].promedioMinutos, null);
  assert.equal(s.porRecurso[1].tickets, 1);
  assert.equal(s.totales.tickets, 1); // "Otra Persona" is outside the list
});

test('buildTicketStatsPorRecurso applies Cliente/Proyecto filters and skips tickets without ID', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Cliente: 'ALCANOS', Proyecto: 'P1', Minutos: '10' }),
    rawTicketWithHours({ ID: 2, Cliente: 'EPN', Proyecto: 'P1', Minutos: '10' }),
    rawTicketWithHours({ ID: 3, Cliente: 'ALCANOS', Proyecto: 'P2', Minutos: '10' }),
    rawTicketWithHours({ ID: null, Cliente: 'ALCANOS', Proyecto: 'P1', Minutos: '10' })
  ]);
  const s = mapper.buildTicketStatsPorRecurso(tickets, { from: '2026-03-01', to: '2026-03-31', cliente: 'ALCANOS', proyecto: 'P1' });
  assert.equal(s.totales.tickets, 1);
});

test('buildTicketStatsPorRecurso reports hasMinutos:false when the template lacks the Minutos column', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Tiempo_Soporte_Minutos: '40' }) // never stands in for Minutos
  ]);
  const s = mapper.buildTicketStatsPorRecurso(tickets, { from: '2026-03-01', to: '2026-03-31' });
  assert.equal(s.hasMinutos, false);
  assert.equal(s.totales.tickets, 1);
  assert.equal(s.totales.promedioMinutos, null);
});

/* ==================== Spec v3: Colombian holidays (Ley Emiliani) ==================== */

test('easterSunday computes the correct Easter Sunday for 2025, 2026 and 2027', () => {
  const e2025 = mapper.easterSunday(2025);
  assert.equal(e2025.getUTCMonth(), 3); // April
  assert.equal(e2025.getUTCDate(), 20);

  const e2026 = mapper.easterSunday(2026);
  assert.equal(e2026.getUTCMonth(), 3);
  assert.equal(e2026.getUTCDate(), 5);

  const e2027 = mapper.easterSunday(2027);
  assert.equal(e2027.getUTCMonth(), 2); // March
  assert.equal(e2027.getUTCDate(), 28);
});

test('colombianHolidays returns exactly the 18 expected 2026 holidays', () => {
  const holidays = mapper.colombianHolidays(2026);
  const expected = [
    '2026-01-01', '2026-01-12', '2026-03-23', '2026-04-02', '2026-04-03', '2026-05-01',
    '2026-05-18', '2026-06-08', '2026-06-15', '2026-06-29', '2026-07-20', '2026-08-07',
    '2026-08-17', '2026-10-12', '2026-11-02', '2026-11-16', '2026-12-08', '2026-12-25'
  ];
  assert.equal(holidays.size, 18);
  expected.forEach((d) => assert.ok(holidays.has(d), 'missing ' + d));
});

test('colombianHolidays caches per year (same Set instance on repeat calls)', () => {
  assert.equal(mapper.colombianHolidays(2026), mapper.colombianHolidays(2026));
  assert.notEqual(mapper.colombianHolidays(2026), mapper.colombianHolidays(2025));
});

test('countWorkingDays/periodCapacity skip Colombian holidays', () => {
  // 2026-07-20 (Mon) is Independencia -- excluded even though it's a weekday.
  // Week 2026-07-20..26: Mon(holiday) Tue Wed Thu Fri Sat Sun -> 3 monThu + 1 fri.
  const wd = mapper.countWorkingDays('2026-07-20', '2026-07-26');
  assert.equal(wd.monThu, 3);
  assert.equal(wd.fri, 1);
  const cap = mapper.periodCapacity('2026-07-20', '2026-07-26');
  assert.equal(cap, 4 * 7);
});

/* ==================== Franjas de trámite (12:00-12:50, 17:00-17:30) ==================== */

test('tramiteOverlapHours: only the part of a block inside the trámite slots counts, by weekday', () => {
  // 2026-03-02 is a Monday, 2026-03-06 a Friday, 2026-03-07 a Saturday.
  assert.equal(mapper.tramiteOverlapHours('2026-03-02', 8, 12), 0);          // connection window
  assert.equal(mapper.tramiteOverlapHours('2026-03-02', 12, 12 + 50 / 60), 0.8333);
  assert.equal(mapper.tramiteOverlapHours('2026-03-02', 11, 13), 0.8333);    // only 12:00-12:50
  assert.equal(mapper.tramiteOverlapHours('2026-03-02', 16.5, 17.5), 0.5);   // only 17:00-17:30
  assert.equal(mapper.tramiteOverlapHours('2026-03-06', 17, 17.5), 0);       // Friday ends at 17:00
  assert.equal(mapper.tramiteOverlapHours('2026-03-06', 12, 12.5), 0.5);
  assert.equal(mapper.tramiteOverlapHours('2026-03-07', 12, 13), 0);         // weekend
  assert.equal(mapper.tramiteOverlapHours('2026-07-20', 12, 13), 0);         // holiday
  assert.equal(mapper.tramiteOverlapHours(null, 12, 13), 0);
});

test('buildCapacidad adds hours booked inside trámite slots to that resource capacity only', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '12:00' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Ana Perez', Hora_Cal_Inicial: '12:00', Hora_Cal_Final: '12:50' }),
    rawTicketWithHours({ ID: 3, Recurso_Soporte: 'Luis Gomez', Hora_Cal_Inicial: '14:00', Hora_Cal_Final: '17:00' })
  ]);
  const r = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02' });
  const by = Object.fromEntries(r.porRecurso.map((x) => [x.recurso, x]));
  assert.equal(by['Ana Perez'].capacidad, 7.8333);
  assert.equal(by['Ana Perez'].horasEnFranjaTramite, 0.8333);
  assert.equal(by['Ana Perez'].reservadas, 4.8333);
  assert.equal(by['Luis Gomez'].capacidad, 7);
  assert.equal(r.kpis.capacidad, 14.8333);
});

test('buildCapacidad counts extra-source activities (e.g. Capacitación) in trámite slots too', () => {
  const tickets = mapper.normalizeTickets([rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez' })]);
  const extra = [{ recurso: 'Ana Perez', fecha: new Date(Date.UTC(2026, 2, 2)), horas: 0.5, horaInicio: 17, horaFin: 17.5, fuente: 'Capacitación' }];
  const r = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02' }, extra);
  assert.equal(r.porRecurso[0].capacidad, 7.5);
  assert.equal(r.porRecurso[0].reservadas, 0.5);
});

test('trámite-slot hours extend capacity regardless of the Cliente filter', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Cliente: 'Acme', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Ana Perez', Cliente: 'Globex', Hora_Cal_Inicial: '12:00', Hora_Cal_Final: '12:50' })
  ]);
  const r = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02', cliente: 'ACME' });
  assert.equal(r.porRecurso[0].capacidad, 7.8333);
  assert.equal(r.porRecurso[0].reservadas, 1);
});

/* ==================== Spec v3: buildRecursoTickets (drill-down) ==================== */

test('buildRecursoTickets returns per-ticket rows whose total equals the parent porRecurso reservadas', () => {
  const rows = [
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Producto: 'NOMINA WEB', Fecha_Soporte_Inicial: '2026-03-02T00:00:00', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '10:00' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Ana Perez', Producto: 'CONTABILIDAD WEB', Fecha_Soporte_Inicial: '2026-03-03T00:00:00', Hora_Cal_Inicial: '09:00', Hora_Cal_Final: '11:30' }),
    rawTicketWithHours({ ID: 3, Recurso_Soporte: 'Luis Gomez', Fecha_Soporte_Inicial: '2026-03-02T00:00:00', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const filters = { from: '2026-03-01', to: '2026-03-05' };
  const capacidad = mapper.buildCapacidad(tickets, filters);
  const anaReservadas = capacidad.porRecurso.find((r) => r.recurso === 'Ana Perez').reservadas;

  const drill = mapper.buildRecursoTickets(tickets, filters, 'Ana Perez');
  assert.equal(drill.rows.length, 2);
  assert.equal(drill.total, anaReservadas);
  assert.equal(drill.rows[0].id, 1); // sorted by Fecha (block date) asc
  assert.equal(drill.rows[1].id, 2);
  assert.equal(drill.rows[0].horasConsumidas, 2);
  assert.equal(drill.rows[1].horasConsumidas, 2.5);
});

test('buildRecursoTickets only counts tickets with a block dated inside the period, and respects cliente/proyecto', () => {
  const rows = [
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Cliente: 'Acme', Proyecto: 'Proyecto A', Fecha_Soporte_Inicial: '2026-03-02T00:00:00', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Ana Perez', Cliente: 'Globex', Proyecto: 'Proyecto B', Fecha_Soporte_Inicial: '2026-03-02T00:00:00', Hora_Cal_Inicial: '09:00', Hora_Cal_Final: '10:00' }),
    rawTicketWithHours({ ID: 3, Recurso_Soporte: 'Ana Perez', Fecha_Soporte_Inicial: '2026-04-15T00:00:00', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' }) // out of period
  ];
  const tickets = mapper.normalizeTickets(rows);
  const drill = mapper.buildRecursoTickets(tickets, { from: '2026-03-01', to: '2026-03-31', cliente: 'ACME' }, 'Ana Perez');
  assert.equal(drill.rows.length, 1);
  assert.equal(drill.rows[0].id, 1);
});

test('buildRecursoTickets surfaces block 3 as a separate hint when it also contributes', () => {
  const rows = [rawTicketWithHours({
    ID: 1, Recurso_Soporte: 'Ana Perez', Fecha_Soporte_Inicial: '2026-03-02T00:00:00',
    Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00',
    Hora_Cal_Inicial_3: '14:00', Hora_Cal_Final_3: '15:30', Fecha_Entrega_Inicial: '2026-03-02T00:00:00'
  })];
  const tickets = mapper.normalizeTickets(rows);
  const drill = mapper.buildRecursoTickets(tickets, { from: '2026-03-01', to: '2026-03-31' }, 'Ana Perez');
  assert.equal(drill.rows.length, 1);
  assert.equal(drill.rows[0].horasConsumidas, 2.5); // 1h + 1.5h
  assert.equal(drill.rows[0].horaInicial, '08:00');
  assert.equal(drill.rows[0].horaFinal, '09:00');
  assert.deepEqual(drill.rows[0].bloque3, { inicio: '14:00', fin: '15:30' });
});

test('buildRecursoTickets shows cliente as null when the column is absent (UI renders "—")', () => {
  const rows = [rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Fecha_Soporte_Inicial: '2026-03-02T00:00:00', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' })];
  const tickets = mapper.normalizeTickets(rows);
  const drill = mapper.buildRecursoTickets(tickets, { from: '2026-03-01', to: '2026-03-31' }, 'Ana Perez');
  assert.equal(drill.rows[0].cliente, null);
});

/* ==================== Capacidad multi-fuente OData (extraRows) ====================
   Tests for the extension that unifies Capacidad y Rendimiento's "Horas
   Reservadas" across Tickets + 4 extra OData sources (Tarea, Tarea con
   Revisión, Seguimiento Cliente, Capacitación) -- see
   odd/tasks/capacidad-multi-fuente-odata.md. extraRows = [{ recurso, fecha,
   horas, fuente }], already run through normalizeRecurso() by the caller
   (app.js), exactly like buildCapacidad/buildRecursoTickets expect. */

function extraRow(overrides) {
  return Object.assign({
    recurso: 'Ana Perez', fecha: mapper.parseFecha('2026-03-02'), horas: 2, fuente: 'Tarea'
  }, overrides);
}

/* -------- normalizeExtraRow (data-sources.js) -------- */

test('normalizeExtraRow computes hours as Hora_Cal_Final - Hora_Cal_Inicial, dated by the entity\'s own Fecha_Inicial (same formula as ticketHours block 1)', () => {
  const sourceDef = dataSources.CAPACIDAD_EXTRA_SOURCES.find((s) => s.key === 'tarea');
  const row = dataSources.normalizeExtraRow({
    Recurso: 'Ana Perez', Fecha_Inicial: '2026-03-05T00:00:00',
    Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '10:30'
  }, sourceDef);
  assert.equal(row.recursoRaw, 'Ana Perez');
  assert.equal(row.fecha.getUTCDate(), 5);
  assert.equal(row.horas, 2.5);
  assert.equal(row.fuente, 'Tarea');
});

test('normalizeExtraRow uses Fecha_Incio for Tarea con Revisión (real column-name typo confirmed on the live feed, not a bug here)', () => {
  const sourceDef = dataSources.CAPACIDAD_EXTRA_SOURCES.find((s) => s.key === 'tareaConRevision');
  const row = dataSources.normalizeExtraRow({
    Funcionario_que_Resuelve: 'Luis Gomez', Fecha_Incio: '2026-03-06T00:00:00',
    Hora_Cal_Inicial: '09:00', Hora_Cal_Final: '11:00'
  }, sourceDef);
  assert.equal(row.recursoRaw, 'Luis Gomez');
  assert.equal(row.fecha.getUTCDate(), 6);
  assert.equal(row.horas, 2);
});

test('normalizeExtraRow returns horas:0 when a bound is missing or end is not after start (no block, same rule as ticketHours)', () => {
  const sourceDef = dataSources.CAPACIDAD_EXTRA_SOURCES.find((s) => s.key === 'tarea');
  const missing = dataSources.normalizeExtraRow({ Recurso: 'Ana Perez', Fecha_Inicial: '2026-03-05', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: null }, sourceDef);
  assert.equal(missing.horas, 0);
  const equalBounds = dataSources.normalizeExtraRow({ Recurso: 'Ana Perez', Fecha_Inicial: '2026-03-05', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '08:00' }, sourceDef);
  assert.equal(equalBounds.horas, 0);
  const inverted = dataSources.normalizeExtraRow({ Recurso: 'Ana Perez', Fecha_Inicial: '2026-03-05', Hora_Cal_Inicial: '10:00', Hora_Cal_Final: '09:00' }, sourceDef);
  assert.equal(inverted.horas, 0);
});

test('normalizeExtraRow handles a completely empty raw row without throwing', () => {
  const sourceDef = dataSources.CAPACIDAD_EXTRA_SOURCES.find((s) => s.key === 'capacitacion');
  const row = dataSources.normalizeExtraRow({}, sourceDef);
  assert.equal(row.recursoRaw, undefined);
  assert.equal(row.fecha, null);
  assert.equal(row.horas, 0);
  assert.equal(row.fuente, 'Capacitación');
});

/* -------- buildCapacidad with extraRows -------- */

test('buildCapacidad: a resource with only extraRows hours (zero tickets) still appears in porRecurso', () => {
  const rows = [rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '12:00' })]; // 4h
  const tickets = mapper.normalizeTickets(rows);
  const extra = [extraRow({ recurso: 'Carla Nieto', fecha: mapper.parseFecha('2026-03-02'), horas: 3, fuente: 'Capacitación' })];

  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02' }, extra);
  const byRecurso = Object.fromEntries(resumen.porRecurso.map((r) => [r.recurso, r]));
  assert.ok(byRecurso['Carla Nieto'], 'Carla Nieto (extraRows-only) must appear in porRecurso');
  assert.equal(byRecurso['Carla Nieto'].reservadas, 3);
  assert.equal(byRecurso['Ana Perez'].reservadas, 4);
});

test('buildCapacidad: extraRows hours add to an existing ticket resource\'s reservadas and to the team total', () => {
  const rows = [rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '12:00' })]; // 4h
  const tickets = mapper.normalizeTickets(rows);
  const extra = [extraRow({ recurso: 'Ana Perez', fecha: mapper.parseFecha('2026-03-02'), horas: 1.5, fuente: 'Tarea' })];

  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02' }, extra);
  const ana = resumen.porRecurso.find((r) => r.recurso === 'Ana Perez');
  assert.equal(ana.reservadas, 5.5);
  assert.equal(resumen.kpis.reservadas, 5.5);
});

test('buildCapacidad: extraRows contributions are NOT dropped by the Cliente/Proyecto filters (structurally exempt, no Cliente/Proyecto columns)', () => {
  const rows = [rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Cliente: 'ACME', Proyecto: 'Proyecto A', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' })]; // 1h
  const tickets = mapper.normalizeTickets(rows);
  const extra = [extraRow({ recurso: 'Ana Perez', fecha: mapper.parseFecha('2026-03-02'), horas: 2, fuente: 'Capacitación' })];

  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02', cliente: 'Globex', proyecto: 'Otro Proyecto' }, extra);
  const ana = resumen.porRecurso.find((r) => r.recurso === 'Ana Perez');
  // Ticket's 1h is dropped (cliente/proyecto mismatch); extraRows' 2h still counts.
  assert.equal(ana.reservadas, 2);
});

test('buildCapacidad: extraRows are still subject to the Recursos filter and the Desde/Hasta period', () => {
  const rows = [rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' })]; // 1h
  const tickets = mapper.normalizeTickets(rows);
  const extra = [
    extraRow({ recurso: 'Ana Perez', fecha: mapper.parseFecha('2026-03-02'), horas: 2, fuente: 'Tarea' }),
    extraRow({ recurso: 'Luis Gomez', fecha: mapper.parseFecha('2026-03-02'), horas: 5, fuente: 'Tarea' }), // excluded by recursos filter
    extraRow({ recurso: 'Ana Perez', fecha: mapper.parseFecha('2026-04-15'), horas: 9, fuente: 'Tarea' }) // out of period
  ];

  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02', recursos: ['Ana Perez'] }, extra);
  assert.equal(resumen.porRecurso.length, 1);
  assert.equal(resumen.porRecurso[0].recurso, 'Ana Perez');
  assert.equal(resumen.porRecurso[0].reservadas, 3); // 1h ticket + 2h Tarea, not the out-of-period 9h nor Luis Gomez's 5h
});

test('buildCapacidad(tickets, filters) with no 3rd argument keeps defaulting extraRows to [] (backward compatibility)', () => {
  const rows = [rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '12:00' })];
  const tickets = mapper.normalizeTickets(rows);
  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-02', to: '2026-03-02' });
  assert.equal(resumen.porRecurso.length, 1);
  assert.equal(resumen.kpis.reservadas, 4);
});

/* -------- Accent-fusion extension across tickets + extraRows -------- */

test('buildCapacidad fuses accent/casing variants of the same person across tickets and extraRows into one porRecurso row', () => {
  // Ticket-level resource is the unaccented "Lina Maria Peralta" (the only
  // variant normalizeTickets saw among tickets alone).
  const rows = [rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Lina Maria Peralta', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' })]; // 1h
  const tickets = mapper.normalizeTickets(rows);
  // extraRows carry the accented variant twice (Title-Cased by app.js's
  // normalizeRecurso, but NOT yet accent-fused against the ticket side).
  const extra = [
    extraRow({ recurso: 'Lina María Peralta', fecha: mapper.parseFecha('2026-03-02'), horas: 2, fuente: 'Tarea' }),
    extraRow({ recurso: 'Lina María Peralta', fecha: mapper.parseFecha('2026-03-03'), horas: 1, fuente: 'Capacitación' })
  ];

  const resumen = mapper.buildCapacidad(tickets, { from: '2026-03-01', to: '2026-03-31' }, extra);
  // 2 occurrences of the accented variant outvote the 1 unaccented ticket
  // occurrence -> "Lina María Peralta" wins as the single fused display name.
  assert.equal(resumen.porRecurso.length, 1);
  assert.equal(resumen.porRecurso[0].recurso, 'Lina María Peralta');
  assert.equal(resumen.porRecurso[0].reservadas, 4); // 1h ticket + 2h + 1h extraRows, all merged
});

/* -------- buildRecursoTickets with extraRows (drill-down fuente column) -------- */

test('buildRecursoTickets includes extraRows as their own rows tagged with fuente, id/cliente/proyecto/producto/prioridad degrading to null/"Sin proyecto"', () => {
  const rows = [rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Fecha_Soporte_Inicial: '2026-03-02T00:00:00', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' })]; // 1h
  const tickets = mapper.normalizeTickets(rows);
  const extra = [extraRow({ recurso: 'Ana Perez', fecha: mapper.parseFecha('2026-03-03'), horas: 2.5, fuente: 'Seguimiento Cliente' })];

  const drill = mapper.buildRecursoTickets(tickets, { from: '2026-03-01', to: '2026-03-31' }, 'Ana Perez', extra);
  assert.equal(drill.rows.length, 2);
  assert.equal(drill.total, 3.5); // 1h ticket + 2.5h extraRow

  const ticketRow = drill.rows.find((r) => r.fuente === 'Ticket');
  const extraRowResult = drill.rows.find((r) => r.fuente === 'Seguimiento Cliente');
  assert.ok(ticketRow && extraRowResult, 'expected one row per source');
  assert.equal(extraRowResult.id, null);
  assert.equal(extraRowResult.cliente, null);
  assert.equal(extraRowResult.proyecto, 'Sin proyecto');
  assert.equal(extraRowResult.producto, null);
  assert.equal(extraRowResult.prioridad, null);
  assert.equal(extraRowResult.horasConsumidas, 2.5);
});

test('buildRecursoTickets(tickets, filters, recurso) with no extraRows keeps defaulting to [] (backward compatibility)', () => {
  const rows = [rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Fecha_Soporte_Inicial: '2026-03-02T00:00:00', Hora_Cal_Inicial: '08:00', Hora_Cal_Final: '09:00' })];
  const tickets = mapper.normalizeTickets(rows);
  const drill = mapper.buildRecursoTickets(tickets, { from: '2026-03-01', to: '2026-03-31' }, 'Ana Perez');
  assert.equal(drill.rows.length, 1);
  assert.equal(drill.rows[0].fuente, 'Ticket');
});

/* ==================== Tickets Activos (TDD) ====================
   Tests written BEFORE the implementation — see mapper.js for the new
   normalizeTickets fields (recursoAccion, estado, requerimientoOpcion) and
   buildActivos(). Business rules confirmed with the user:
   - Universe: Estado == 1 (numeric or numeric-string; 2 = inactive, any
     other value ignored) AND Accion (case-insensitive, trimmed) != CREAR.
   - Bucket Servicios: REALIZAR, AGENDA ENTREGA FINAL, ENTREGA FINAL, CIERRE.
   - Bucket Calidad: REVISION EN PLANTA, REVISION CALIDAD, REVISION DEV,
     REVISION SOLUCION, ACTUALIZA VERSION (alias ACTUALIZAR VERSION).
   - Any other active Accion counts toward the total but neither bucket.
   - Resource field for charts is Recurso_Accion (not Recurso_Soporte),
     empty -> "Sin recurso".
   - KPI aggregation is COUNT DISTINCT on ID. */

function rawActivoTicket(overrides) {
  return Object.assign({
    ID: 1, Fecha: '2026-08-01T00:00:00', Accion: 'REALIZAR', Estado: 1,
    Producto: 'NOMINA WEB', Proyecto: null, Proceso: 'Mantenimiento',
    Recurso_Soporte: 'Ana Perez', Recurso_Accion: 'ANA PEREZ',
    Fecha_Soporte_Inicial: '2026-08-01T00:00:00', Fecha_Entrega_Inicial: null,
    Cliente: 'Acme'
  }, overrides);
}

/* -------- normalizeTickets: new fields -------- */

test('normalizeTickets exposes recursoAccion via Recurso_Accion alias, empty -> Sin recurso', () => {
  const [withValue] = mapper.normalizeTickets([rawActivoTicket({ Recurso_Accion: 'MARLON SERNA' })]);
  assert.equal(withValue.recursoAccion, 'MARLON SERNA');

  const [empty] = mapper.normalizeTickets([rawActivoTicket({ Recurso_Accion: '' })]);
  assert.equal(empty.recursoAccion, 'Sin recurso');

  const [missing] = mapper.normalizeTickets([rawActivoTicket({ Recurso_Accion: null })]);
  assert.equal(missing.recursoAccion, 'Sin recurso');
});

test('normalizeTickets parses estado to a number (numeric or numeric-string), null when unparseable', () => {
  const [numeric] = mapper.normalizeTickets([rawActivoTicket({ Estado: 1 })]);
  assert.equal(numeric.estado, 1);

  const [stringy] = mapper.normalizeTickets([rawActivoTicket({ Estado: '1' })]);
  assert.equal(stringy.estado, 1);

  const [inactive] = mapper.normalizeTickets([rawActivoTicket({ Estado: 2 })]);
  assert.equal(inactive.estado, 2);

  const [missing] = mapper.normalizeTickets([rawActivoTicket({ Estado: null })]);
  assert.equal(missing.estado, null);
});

test('normalizeTickets sets requerimientoOpcion to null for every row when the column is absent (graceful degradation)', () => {
  const tickets = mapper.normalizeTickets([rawActivoTicket({ ID: 1 }), rawActivoTicket({ ID: 2 })]);
  assert.equal(tickets[0].requerimientoOpcion, null);
  assert.equal(tickets[1].requerimientoOpcion, null);
});

test('normalizeTickets detects requerimientoOpcion via alias when present, empty -> Sin requerimiento', () => {
  const rows = [
    Object.assign(rawActivoTicket({ ID: 1 }), { Requerimiento_Opcion: 'Cambio de contraseña' }),
    Object.assign(rawActivoTicket({ ID: 2 }), { Requerimiento_Opcion: '' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  assert.equal(tickets[0].requerimientoOpcion, 'Cambio de contraseña');
  assert.equal(tickets[1].requerimientoOpcion, 'Sin requerimiento');
});

/* -------- buildActivos: universe -------- */

test('buildActivos universe = Estado 1 AND Accion != CREAR (case-insensitive/trimmed), excludes Estado 2 and CREAR rows', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Estado: 1, Accion: 'REALIZAR' }),
    rawActivoTicket({ ID: 2, Estado: 2, Accion: 'REALIZAR' }), // inactive -> excluded
    rawActivoTicket({ ID: 3, Estado: 1, Accion: 'Crear' }),    // CREAR (mixed case) -> excluded
    rawActivoTicket({ ID: 4, Estado: 1, Accion: '  crear  ' }), // CREAR trimmed/lowercase -> excluded
    rawActivoTicket({ ID: 5, Estado: 3, Accion: 'REALIZAR' })  // any other estado -> excluded
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.kpis.total, 1);
});

test('buildActivos accepts Estado as a numeric string ("1")', () => {
  const tickets = mapper.normalizeTickets([rawActivoTicket({ ID: 1, Estado: '1', Accion: 'REALIZAR' })]);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.kpis.total, 1);
});

/* -------- buildActivos: buckets -------- */

test('buildActivos buckets Servicios accions and counts them in kpis.servicios', () => {
  const rows = ['REALIZAR', 'AGENDA ENTREGA FINAL', 'ENTREGA FINAL', 'CIERRE'].map((accion, i) =>
    rawActivoTicket({ ID: i + 1, Accion: accion })
  );
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.kpis.total, 4);
  assert.equal(result.kpis.servicios, 4);
  assert.equal(result.kpis.calidad, 0);
});

test('buildActivos buckets Calidad accions (including the ACTUALIZAR VERSION alias) and counts them in kpis.calidad', () => {
  const rows = ['REVISION EN PLANTA', 'REVISION CALIDAD', 'REVISION DEV', 'REVISION SOLUCION', 'ACTUALIZA VERSION', 'ACTUALIZAR VERSION'].map((accion, i) =>
    rawActivoTicket({ ID: i + 1, Accion: accion })
  );
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.kpis.total, 6);
  assert.equal(result.kpis.calidad, 6);
  assert.equal(result.kpis.servicios, 0);
});

test('buildActivos counts an active ticket with an accion outside both buckets toward total only', () => {
  const tickets = mapper.normalizeTickets([rawActivoTicket({ ID: 1, Accion: 'ALGO RARO' })]);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.kpis.total, 1);
  assert.equal(result.kpis.servicios, 0);
  assert.equal(result.kpis.calidad, 0);
});

test('buildActivos kpis are COUNT DISTINCT on ID (duplicate ID rows count once)', () => {
  const tickets = mapper.normalizeTickets([
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR' }),
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR' }) // duplicate ID
  ]);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.kpis.total, 1);
  assert.equal(result.kpis.servicios, 1);
});

/* -------- buildActivos: recursosServicios (Recurso_Accion, Servicios bucket only) -------- */

test('buildActivos recursosServicios groups the Servicios bucket by the assigned resource, sorted desc, nobody -> Sin recurso', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Recurso_Accion: 'Ana' }),
    rawActivoTicket({ ID: 2, Accion: 'CIERRE', Recurso_Accion: 'Ana' }),
    rawActivoTicket({ ID: 3, Accion: 'ENTREGA FINAL', Recurso_Accion: '', Recurso_Soporte: '' }),
    rawActivoTicket({ ID: 4, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Luis' }) // Calidad -> excluded from recursosServicios
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.deepEqual(result.recursosServicios, [
    { label: 'Ana', value: 2 },
    { label: 'Sin recurso', value: 1 }
  ]);
});

test('buildActivos assigned resource: Recurso_Accion, else Recurso_Entrega_Final (entrega acciones), else Recurso_Soporte; casing merged', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Recurso_Accion: 'LAURA SOFIA BELLO CABRERA' }),
    rawActivoTicket({ ID: 2, Accion: 'CIERRE', Recurso_Accion: 'Laura Sofia Bello Cabrera' }),
    rawActivoTicket({ ID: 3, Accion: 'REALIZAR', Recurso_Accion: '', Recurso_Soporte: 'Marlon Serna' }),
    rawActivoTicket({ ID: 4, Accion: 'ENTREGA FINAL', Recurso_Accion: null, Recurso_Entrega_Final: 'JAIDER RAMIREZ', Recurso_Soporte: 'Marlon Serna' })
  ];
  const result = mapper.buildActivos(mapper.normalizeTickets(rows), {});
  const byId = Object.fromEntries(result.rows.map((r) => [r.id, r.recursoAccion]));
  assert.equal(byId[1], 'Laura Sofia Bello Cabrera');
  assert.equal(byId[2], 'Laura Sofia Bello Cabrera');
  assert.equal(byId[3], 'Marlon Serna');
  assert.equal(byId[4], 'Jaider Ramirez');
  assert.deepEqual(result.recursoOptions, ['Jaider Ramirez', 'Laura Sofia Bello Cabrera', 'Marlon Serna']);
});

/* -------- buildActivos: porCliente + hasCliente -------- */

test('buildActivos porCliente groups the whole active universe by cliente, sorted desc', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Cliente: 'Acme' }),
    rawActivoTicket({ ID: 2, Cliente: 'Acme' }),
    rawActivoTicket({ ID: 3, Cliente: 'Globex' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.hasCliente, true);
  assert.deepEqual(result.porCliente, [
    { label: 'ACME', value: 2 },
    { label: 'GLOBEX', value: 1 }
  ]);
});

test('buildActivos reports hasCliente:false when the Cliente column is absent (empty-state chart)', () => {
  const rows = [rawActivoTicket({ ID: 1 })];
  rows.forEach((r) => { delete r.Cliente; });
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.hasCliente, false);
  assert.deepEqual(result.porCliente, []);
});

/* -------- buildActivos: porAccion (whole universe, per-bar colorMapping) -------- */

test('buildActivos porAccion groups the whole active universe by accion (uppercased), sorted desc, with colorMapping and fallback', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'realizar' }),
    rawActivoTicket({ ID: 2, Accion: 'REALIZAR' }),
    rawActivoTicket({ ID: 3, Accion: 'CIERRE' }),
    rawActivoTicket({ ID: 4, Accion: 'ALGO RARO' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  const byLabel = Object.fromEntries(result.porAccion.map((a) => [a.label, a]));
  assert.equal(byLabel['REALIZAR'].value, 2);
  assert.equal(byLabel['REALIZAR'].color, '#00968A');
  assert.equal(byLabel['CIERRE'].value, 1);
  assert.equal(byLabel['CIERRE'].color, '#6577D4');
  assert.equal(byLabel['ALGO RARO'].value, 1);
  assert.equal(byLabel['ALGO RARO'].color, '#9A9086'); // fallback
  assert.equal(result.porAccion[0].label, 'REALIZAR'); // sorted desc
});

/* -------- buildActivos: porProducto (whole universe, doughnut) -------- */

test('buildActivos porProducto groups the whole active universe by producto, sorted desc', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Producto: 'NOMINA WEB' }),
    rawActivoTicket({ ID: 2, Producto: 'NOMINA WEB' }),
    rawActivoTicket({ ID: 3, Producto: 'CONTABILIDAD WEB' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.porProducto[0].label, 'NOMINA WEB');
  assert.equal(result.porProducto[0].value, 2);
  assert.equal(result.porProducto[1].label, 'CONTABILIDAD WEB');
  assert.equal(result.porProducto[1].value, 1);
});

/* -------- buildActivos: hasRequerimiento + requerimientoOptions (hidden filter) -------- */

test('buildActivos reports hasRequerimiento:false and an empty requerimientoOptions when the column is absent', () => {
  const tickets = mapper.normalizeTickets([rawActivoTicket({ ID: 1 })]);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.hasRequerimiento, false);
  assert.deepEqual(result.requerimientoOptions, []);
});

test('buildActivos reports hasRequerimiento:true and sorted requerimientoOptions when the column is present', () => {
  const rows = [
    Object.assign(rawActivoTicket({ ID: 1 }), { Requerimiento_Opcion: 'Soporte' }),
    Object.assign(rawActivoTicket({ ID: 2 }), { Requerimiento_Opcion: 'Cambio' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.hasRequerimiento, true);
  assert.deepEqual(result.requerimientoOptions, ['Cambio', 'Soporte']);
});

/* -------- buildActivos: filters -------- */

test('buildActivos filters by Fecha de creación = Fecha Soporte Inicial, not by the Fecha column', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Fecha_Soporte_Inicial: '2026-08-01T00:00:00', Fecha: '2026-08-20T00:00:00' }),
    rawActivoTicket({ ID: 2, Fecha_Soporte_Inicial: '2026-08-15T00:00:00', Fecha: '2026-08-02T00:00:00' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, { fechaCreacionFrom: '2026-08-01', fechaCreacionTo: '2026-08-05' });
  assert.equal(result.kpis.total, 1);
  assert.equal(result.rows[0].id, 1);
});

test('buildActivos creation-date bounds are inclusive by calendar day even when the ticket date carries a time component', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Fecha_Soporte_Inicial: '2026-08-05T14:30:00' }),
    rawActivoTicket({ ID: 2, Fecha_Soporte_Inicial: '2026-08-06T00:00:00' })
  ];
  const result = mapper.buildActivos(mapper.normalizeTickets(rows), { fechaCreacionFrom: '2026-08-05', fechaCreacionTo: '2026-08-05' });
  assert.equal(result.kpis.total, 1);
});

test('buildActivos filters by requerimientos (isAllSelector semantics: empty/["all"] = no filter)', () => {
  const rows = [
    Object.assign(rawActivoTicket({ ID: 1 }), { Requerimiento_Opcion: 'Soporte' }),
    Object.assign(rawActivoTicket({ ID: 2 }), { Requerimiento_Opcion: 'Cambio' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const filtered = mapper.buildActivos(tickets, { requerimientos: ['Soporte'] });
  assert.equal(filtered.kpis.total, 1);

  const all = mapper.buildActivos(tickets, { requerimientos: ['all'] });
  assert.equal(all.kpis.total, 2);
  const none = mapper.buildActivos(tickets, { requerimientos: [] });
  assert.equal(none.kpis.total, 2);
});

test('buildActivos filters by recursos (isAllSelector semantics: empty/["all"] = no filter), narrowing kpis/recursosServicios/porCliente/rows together', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Recurso_Accion: 'Ana', Cliente: 'Acme' }),
    rawActivoTicket({ ID: 2, Accion: 'REALIZAR', Recurso_Accion: 'Luis', Cliente: 'Beta' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  // recursoAccion keeps the feed's original casing (no Title Case/accent
  // fusion, unlike recursoSoporte -- see normalizeTickets' recursoAccion
  // mapping), so the filter value must match that casing exactly.
  const filtered = mapper.buildActivos(tickets, { recursos: ['Ana'] });
  assert.equal(filtered.kpis.total, 1);
  assert.deepEqual(filtered.recursosServicios, [{ label: 'Ana', value: 1 }]);
  // Cliente IS uppercased by normalizeCliente (unlike recursoAccion above).
  assert.deepEqual(filtered.porCliente, [{ label: 'ACME', value: 1 }]);
  assert.equal(filtered.rows.length, 1);
  assert.equal(filtered.rows[0].recursoAccion, 'Ana');

  const all = mapper.buildActivos(tickets, { recursos: ['all'] });
  assert.equal(all.kpis.total, 2);
  const none = mapper.buildActivos(tickets, { recursos: [] });
  assert.equal(none.kpis.total, 2);
});

test('buildActivos recursoOptions reflects the whole active universe, not narrowed by the currently applied filters', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Recurso_Accion: 'Ana' }),
    rawActivoTicket({ ID: 2, Accion: 'REALIZAR', Recurso_Accion: 'Luis' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, { recursos: ['Ana'] });
  assert.deepEqual(result.recursoOptions, ['Ana', 'Luis']);
});

/* -------- buildActivos: rows (per-ticket, for the "Requerimientos de Primer Nivel" table) -------- */

test('buildActivos exposes ID/Recurso/Cliente/Producto/Accion/Asunto rows for the whole filtered universe', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Recurso_Accion: 'Ana', Cliente: 'Acme', Producto: 'NOMINA WEB' }),
    rawActivoTicket({ ID: 2, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Luis', Cliente: 'Beta', Producto: 'CONTABILIDAD WEB' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.rows.length, 2);
  const row1 = result.rows.find((r) => r.id === 1);
  assert.equal(row1.recursoAccion, 'Ana');
  assert.equal(row1.cliente, 'ACME');
  assert.equal(row1.producto, 'NOMINA WEB');
  assert.equal(row1.accion, 'REALIZAR');
  // Asunto is confirmed absent from the real feed -> always null, UI shows "—".
  assert.equal(row1.asunto, null);
});

test('buildActivos rows respect the same date/requerimientos/recursos filters as kpis', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Recurso_Accion: 'Ana', Fecha_Soporte_Inicial: '2026-08-01T00:00:00' }),
    rawActivoTicket({ ID: 2, Accion: 'REALIZAR', Recurso_Accion: 'Luis', Fecha_Soporte_Inicial: '2026-08-15T00:00:00' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, { fechaCreacionFrom: '2026-08-01', fechaCreacionTo: '2026-08-05' });
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].id, 1);
});

/* -------- buildActivos: integration against the real sample fixture -------- */

test('buildActivos on data/sample-tickets.json matches the confirmed business numbers (total=103, servicios=88, calidad=15)', () => {
  const rows = require(path.join('..', 'data', 'sample-tickets.json'));
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildActivos(tickets, {});
  assert.equal(result.kpis.total, 103);
  assert.equal(result.kpis.servicios, 88);
  assert.equal(result.kpis.calidad, 15);
});

/* ==================== Segundo Nivel de Atención (TDD) ====================
   Business rule confirmed with the user:
   - Universe: estado === 1 (same active gate as Tickets Activos) AND
     accionNorm in ['REVISION CALIDAD', 'REVISION DEV', 'REVISION SOLUCION',
     'ACTUALIZA VERSION', 'ACTUALIZAR VERSION'] -- ACTIVOS_CALIDAD_ACCIONES
     minus REVISION EN PLANTA.
   - Every chart's resource dimension is Recurso_Accion, like Tickets
     Activos.
   - Diagnostico doesn't exist yet in the live feed or the sample fixture --
     graceful degradation, same hasClienteColumn-style pattern. */

/* -------- buildSegundoNivel: universe -------- */

test('buildSegundoNivel universe = Estado 1 AND Accion in the five second-level values', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Estado: 1, Accion: 'REVISION CALIDAD' }),
    rawActivoTicket({ ID: 2, Estado: 1, Accion: 'REVISION DEV' }),
    rawActivoTicket({ ID: 3, Estado: 1, Accion: 'REVISION SOLUCION' }),
    rawActivoTicket({ ID: 4, Estado: 1, Accion: 'ACTUALIZA VERSION' }),
    rawActivoTicket({ ID: 5, Estado: 1, Accion: 'ACTUALIZAR VERSION' }),
    rawActivoTicket({ ID: 6, Estado: 2, Accion: 'REVISION CALIDAD' }), // inactive -> excluded
    rawActivoTicket({ ID: 7, Estado: 1, Accion: 'REVISION EN PLANTA' }), // Activos Calidad, NOT Segundo Nivel -> excluded
    rawActivoTicket({ ID: 8, Estado: 1, Accion: 'REALIZAR' }), // Servicios bucket -> excluded
    rawActivoTicket({ ID: 9, Estado: 1, Accion: 'CREAR' }) // excluded (not in the 5-value set either)
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.equal(result.kpis.total, 5);
});

/* -------- buildSegundoNivel: porRecurso (Recurso_Accion) -------- */

test('buildSegundoNivel porRecurso groups the universe by recursoAccion, sorted desc', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Ana' }),
    rawActivoTicket({ ID: 2, Accion: 'REVISION DEV', Recurso_Accion: 'Ana' }),
    rawActivoTicket({ ID: 3, Accion: 'REVISION SOLUCION', Recurso_Accion: 'Luis' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.deepEqual(result.porRecurso, [
    { label: 'Ana', value: 2 },
    { label: 'Luis', value: 1 }
  ]);
});

/* -------- buildSegundoNivel: porCliente + hasCliente (top 10) -------- */

test('buildSegundoNivel porCliente groups the filtered universe by cliente, sorted desc, capped at top 10', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD', Cliente: 'Acme' }),
    rawActivoTicket({ ID: 2, Accion: 'REVISION DEV', Cliente: 'Acme' }),
    rawActivoTicket({ ID: 3, Accion: 'REVISION SOLUCION', Cliente: 'Globex' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.equal(result.hasCliente, true);
  assert.deepEqual(result.porCliente, [
    { label: 'ACME', value: 2 },
    { label: 'GLOBEX', value: 1 }
  ]);
});

test('buildSegundoNivel reports hasCliente:false when the Cliente column is absent', () => {
  const rows = [rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD' })];
  rows.forEach((r) => { delete r.Cliente; });
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.equal(result.hasCliente, false);
  assert.deepEqual(result.porCliente, []);
});

/* -------- buildSegundoNivel: porProducto -------- */

test('buildSegundoNivel porProducto groups the filtered universe by producto, sorted desc', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD', Producto: 'NOMINA WEB' }),
    rawActivoTicket({ ID: 2, Accion: 'REVISION DEV', Producto: 'NOMINA WEB' }),
    rawActivoTicket({ ID: 3, Accion: 'REVISION SOLUCION', Producto: 'CONTABILIDAD WEB' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.equal(result.porProducto[0].label, 'NOMINA WEB');
  assert.equal(result.porProducto[0].value, 2);
  assert.equal(result.porProducto[1].label, 'CONTABILIDAD WEB');
  assert.equal(result.porProducto[1].value, 1);
});

/* -------- buildSegundoNivel: porDiagnostico + hasDiagnostico (graceful degradation) -------- */

test('buildSegundoNivel reports hasDiagnostico:false and an empty porDiagnostico when the column is absent (not present in the fixture)', () => {
  const tickets = mapper.normalizeTickets([rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD' })]);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.equal(result.hasDiagnostico, false);
  assert.deepEqual(result.porDiagnostico, []);
});

test('buildSegundoNivel groups by diagnostico when the column is present, empty -> Sin diagnóstico', () => {
  const rows = [
    Object.assign(rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD' }), { Diagnostico: 'Falla de red' }),
    Object.assign(rawActivoTicket({ ID: 2, Accion: 'REVISION DEV' }), { Diagnostico: 'Falla de red' }),
    Object.assign(rawActivoTicket({ ID: 3, Accion: 'REVISION SOLUCION' }), { Diagnostico: '' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.equal(result.hasDiagnostico, true);
  assert.deepEqual(result.porDiagnostico, [
    { label: 'Falla de red', value: 2 },
    { label: 'Sin diagnóstico', value: 1 }
  ]);
});

/* -------- buildSegundoNivel: recursoOptions / accionOptions -------- */

test('buildSegundoNivel exposes recursoOptions (sorted, whole universe) and the fixed accionOptions catalog', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Luis' }),
    rawActivoTicket({ ID: 2, Accion: 'REVISION DEV', Recurso_Accion: 'Ana' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.deepEqual(result.recursoOptions, ['Ana', 'Luis']);
  assert.deepEqual(result.accionOptions, ['REVISION CALIDAD', 'REVISION DEV', 'REVISION SOLUCION', 'ACTUALIZAR VERSION']);
});

test('buildSegundoNivel recursoOptions reflects the whole universe, not narrowed by the currently applied filters', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Luis' }),
    rawActivoTicket({ ID: 2, Accion: 'REVISION DEV', Recurso_Accion: 'Ana' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, { recursos: ['Ana'] });
  assert.deepEqual(result.recursoOptions, ['Ana', 'Luis']);
  assert.equal(result.kpis.total, 1); // the filter itself still narrows kpis/rows
});

/* -------- buildSegundoNivel: filters -------- */

test('buildSegundoNivel filters by recursos (isAllSelector semantics: empty/["all"] = no filter)', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Ana' }),
    rawActivoTicket({ ID: 2, Accion: 'REVISION DEV', Recurso_Accion: 'Luis' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const filtered = mapper.buildSegundoNivel(tickets, { recursos: ['Ana'] });
  assert.equal(filtered.kpis.total, 1);

  const all = mapper.buildSegundoNivel(tickets, { recursos: ['all'] });
  assert.equal(all.kpis.total, 2);
  const none = mapper.buildSegundoNivel(tickets, { recursos: [] });
  assert.equal(none.kpis.total, 2);
});

test('buildSegundoNivel filters by accion (single-select), collapsing the ACTUALIZA/ACTUALIZAR VERSION alias into one option', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD' }),
    rawActivoTicket({ ID: 2, Accion: 'REVISION DEV' }),
    rawActivoTicket({ ID: 3, Accion: 'ACTUALIZA VERSION' }),
    rawActivoTicket({ ID: 4, Accion: 'ACTUALIZAR VERSION' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const calidad = mapper.buildSegundoNivel(tickets, { accion: 'REVISION CALIDAD' });
  assert.equal(calidad.kpis.total, 1);

  const version = mapper.buildSegundoNivel(tickets, { accion: 'ACTUALIZAR VERSION' });
  assert.equal(version.kpis.total, 2); // both alias spellings match

  const noFilter = mapper.buildSegundoNivel(tickets, { accion: 'all' });
  assert.equal(noFilter.kpis.total, 4);
});

/* -------- buildSegundoNivel: rows + selectedResource + insight -------- */

test('buildSegundoNivel exposes ID/Recurso/Cliente/Producto/Accion/Asunto rows for the whole filtered universe when no resource is selected', () => {
  const rows = [rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Ana', Cliente: 'Acme', Producto: 'NOMINA WEB' })];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.equal(result.insight, null);
  assert.deepEqual(result.rows, [{
    id: 1, recurso: 'Ana', cliente: 'ACME', producto: 'NOMINA WEB', accion: 'REVISION CALIDAD', asunto: null
  }]);
});

test('buildSegundoNivel selectedResource narrows rows + computes the insight panel, without narrowing porRecurso itself', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Ana', Producto: 'NOMINA WEB' }),
    rawActivoTicket({ ID: 2, Accion: 'REVISION DEV', Recurso_Accion: 'Ana', Producto: 'NOMINA WEB' }),
    rawActivoTicket({ ID: 3, Accion: 'REVISION SOLUCION', Recurso_Accion: 'Luis', Producto: 'CONTABILIDAD WEB' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, { selectedResource: 'Ana' });

  // The bar chart data (porRecurso) keeps every resource -- clicking a bar
  // never removes the other bars.
  assert.deepEqual(result.porRecurso, [
    { label: 'Ana', value: 2 },
    { label: 'Luis', value: 1 }
  ]);
  // Only rows/insight narrow to the selected resource.
  assert.equal(result.rows.length, 2);
  assert.ok(result.rows.every((r) => r.recurso === 'Ana'));
  assert.deepEqual(result.insight, {
    recurso: 'Ana',
    total: 2,
    topProducto: { label: 'NOMINA WEB', value: 2 },
    topDiagnostico: null, // Diagnostico absent from this fixture -> graceful degradation
    topAccion: { label: 'REVISION CALIDAD', value: 1 } // tie REVISION CALIDAD/REVISION DEV, first in sortedCounts order
  });
});

/* -------- buildSegundoNivel: integration against the real sample fixture -------- */

test('buildSegundoNivel on data/sample-tickets.json matches the confirmed business numbers (total=15, matching Activos\' calidad bucket minus REVISION EN PLANTA)', () => {
  const rows = require(path.join('..', 'data', 'sample-tickets.json'));
  const tickets = mapper.normalizeTickets(rows);
  const result = mapper.buildSegundoNivel(tickets, {});
  assert.equal(result.kpis.total, 15);
  assert.equal(result.hasCliente, true);
  assert.equal(result.hasDiagnostico, false); // Diagnostico not present in the live feed nor the fixture
  assert.deepEqual(result.porRecurso, [
    { label: 'JESUS EDUARDO HORTA NINCO', value: 5 },
    { label: 'ALIETH ELISA POLO QUESADA', value: 4 },
    { label: 'LUZ KARINE SEGURA ESPINOSA', value: 2 },
    { label: 'LEIDY JOHANNA COLLAZOS GUTIERREZ', value: 2 },
    { label: 'Rubén Darío Cantor Villarreal', value: 1 },
    { label: 'OSCAR MAURICIO LOPEZ MORALES', value: 1 }
  ]);
});

/* ==================== Capacidad: Total Tickets Atendidos = CountAll ==================== */

test('buildTicketStatsPorRecurso.todos counts every ticket in the period, beyond the team and with blank IDs', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Ana Perez', Minutos: '10' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'Otra Persona', Minutos: '30' }),
    rawTicketWithHours({ ID: null, Recurso_Soporte: 'Ana Perez' }),
    rawTicketWithHours({ ID: 4, Recurso_Soporte: 'Ana Perez', Fecha: '2026-04-15T00:00:00' }) // out of period
  ]);
  const base = { from: '2026-03-01', to: '2026-03-31', recursos: ['Ana Perez'] };
  const s = mapper.buildTicketStatsPorRecurso(tickets, base);
  assert.equal(s.totales.tickets, 1);   // team bars: Ana, non-blank ID
  assert.equal(s.todos.tickets, 3);     // CountAll
  assert.equal(s.todos.promedioMinutos, 20);
  const picked = mapper.buildTicketStatsPorRecurso(tickets, Object.assign({}, base, { recursosSeleccion: ['Ana Perez'] }));
  assert.equal(picked.todos.tickets, 2); // explicit pick narrows it
});

test('buildActivos with opts.equipo: team names from the list, everyone else as "Otro"; options = whole team + Otro', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Recurso_Accion: 'LINA MARIA PERALTA MONTEALEGRE' }),
    rawActivoTicket({ ID: 2, Accion: 'REALIZAR', Recurso_Accion: 'Persona Externa' }),
    rawActivoTicket({ ID: 3, Accion: 'CIERRE', Recurso_Accion: 'Otra Externa' })
  ];
  const equipo = ['Lina María Peralta Montealegre', 'Laura Sofia Bello Cabrera'];
  const r = mapper.buildActivos(mapper.normalizeTickets(rows), {}, { equipo });
  assert.deepEqual(r.recursoOptions, ['Laura Sofia Bello Cabrera', 'Lina María Peralta Montealegre', 'Otro']);
  assert.deepEqual(r.recursosServicios, [{ label: 'Otro', value: 2 }, { label: 'Lina María Peralta Montealegre', value: 1 }]);
  const onlyOtro = mapper.buildActivos(mapper.normalizeTickets(rows), { recursos: ['Otro'] }, { equipo });
  assert.equal(onlyOtro.kpis.total, 2);
});

test('buildActivos with opts.acciones: charts/rows only the 4 Primer Nivel acciones, KPIs still count every active ticket', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR' }),
    rawActivoTicket({ ID: 2, Accion: 'AGENDAR ENTREGA FINAL' }),
    rawActivoTicket({ ID: 3, Accion: 'REVISION CALIDAD' }),
    rawActivoTicket({ ID: 4, Accion: 'OTRA ACCION' })
  ];
  const r = mapper.buildActivos(mapper.normalizeTickets(rows), {}, { acciones: mapper.ACTIVOS_SERVICIOS_ACCIONES });
  assert.deepEqual(r.kpis, { total: 4, servicios: 2, calidad: 1, totalAcciones: 2 });
  assert.deepEqual(r.porAccion.map((a) => a.label).sort(), ['AGENDAR ENTREGA FINAL', 'REALIZAR']);
  assert.deepEqual(r.rows.map((x) => x.id), [1, 2]);
  assert.equal(r.recursosServicios.reduce((s, x) => s + x.value, 0), 2);
});

test('buildActivos rows keep the real name (recursoNombre) for people grouped as "Otro"', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Recurso_Accion: 'PERSONA EXTERNA' }),
    rawActivoTicket({ ID: 2, Accion: 'REALIZAR', Recurso_Accion: 'LAURA SOFIA BELLO CABRERA' })
  ];
  const r = mapper.buildActivos(mapper.normalizeTickets(rows), {}, { equipo: ['Laura Sofia Bello Cabrera'] });
  const byId = Object.fromEntries(r.rows.map((x) => [x.id, x]));
  assert.equal(byId[1].recursoAccion, 'Otro');
  assert.equal(byId[1].recursoNombre, 'Persona Externa');
  assert.equal(byId[2].recursoAccion, 'Laura Sofia Bello Cabrera');
  assert.equal(byId[2].recursoNombre, 'Laura Sofia Bello Cabrera');
});

test('buildActivos filters.acciones narrows charts and rows but keeps the full acción breakdown for the KPI cards', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Recurso_Accion: 'Ana', Cliente: 'Acme' }),
    rawActivoTicket({ ID: 2, Accion: 'CIERRE', Recurso_Accion: 'Luis', Cliente: 'Beta' }),
    rawActivoTicket({ ID: 3, Accion: 'AGENDA ENTREGA FINAL', Recurso_Accion: 'Luis', Cliente: 'Beta' })
  ];
  const tickets = mapper.normalizeTickets(rows);
  const opts = { acciones: mapper.ACTIVOS_SERVICIOS_ACCIONES };
  const r = mapper.buildActivos(tickets, { acciones: ['CIERRE', 'AGENDAR ENTREGA FINAL'] }, opts);
  assert.deepEqual(r.rows.map((x) => x.id), [2, 3]);
  assert.deepEqual(r.recursosServicios, [{ label: 'Luis', value: 2 }]);
  assert.deepEqual(r.porCliente, [{ label: 'BETA', value: 2 }]);
  assert.equal(r.kpis.totalAcciones, 3);
  assert.equal(r.porAccion.reduce((s, a) => s + a.value, 0), 3);
});

test('buildActivos fechasFuturas: tickets left out by a "hasta" before their scheduled support, or counted with a future date', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR', Fecha_Soporte_Inicial: '2026-09-15T00:00:00' }),
    rawActivoTicket({ ID: 2, Accion: 'REALIZAR', Fecha_Soporte_Inicial: '2026-11-20T00:00:00' }), // scheduled after today
    rawActivoTicket({ ID: 3, Accion: 'CIERRE', Fecha_Soporte_Inicial: '2027-01-10T00:00:00' }),
    rawActivoTicket({ ID: 4, Accion: 'REVISION CALIDAD', Fecha_Soporte_Inicial: '2027-01-10T00:00:00' }) // not a permitted acción
  ];
  const tickets = mapper.normalizeTickets(rows);
  const opts = { acciones: mapper.ACTIVOS_SERVICIOS_ACCIONES };
  const now = '2026-10-02';
  const ranged = mapper.buildActivos(tickets, { fechaCreacionFrom: '2026-01-01', fechaCreacionTo: '2026-10-02', now }, opts);
  assert.equal(ranged.kpis.totalAcciones, 1);
  assert.equal(ranged.fechasFuturas.excluidosPosterior, 2);
  assert.deepEqual(ranged.fechasFuturas.excluidosPorAccion, { REALIZAR: 1, CIERRE: 1 });
  const all = mapper.buildActivos(tickets, { now }, opts);
  assert.equal(all.kpis.totalAcciones, 3);
  assert.equal(all.fechasFuturas.excluidosPosterior, 0);
  assert.equal(all.fechasFuturas.futuros, 2);
  assert.deepEqual(all.fechasFuturas.futurosPorAccion, { REALIZAR: 1, CIERRE: 1 });
});

test('buildActivos for Segundo Nivel (opts.acciones = SEGUNDO_NIVEL_ACCIONES): recursos chart counts those acciones; ACTUALIZAR/ACTUALIZA VERSION match', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Ana' }),
    rawActivoTicket({ ID: 2, Accion: 'ACTUALIZA VERSION', Recurso_Accion: 'Luis' }),
    rawActivoTicket({ ID: 3, Accion: 'REALIZAR', Recurso_Accion: 'Ana' }),            // Primer Nivel acción -> out
    rawActivoTicket({ ID: 4, Accion: 'REVISION EN PLANTA', Recurso_Accion: 'Ana' })   // not in the list -> out
  ];
  const tickets = mapper.normalizeTickets(rows);
  const opts = { acciones: mapper.SEGUNDO_NIVEL_ACCIONES };
  const r = mapper.buildActivos(tickets, {}, opts);
  assert.equal(r.kpis.totalAcciones, 2);
  assert.deepEqual(r.recursosServicios.map((x) => x.label).sort(), ['Ana', 'Luis']);
  const picked = mapper.buildActivos(tickets, { acciones: ['ACTUALIZAR VERSION'] }, opts);
  assert.deepEqual(picked.rows.map((x) => x.id), [2]);
});

test('buildActivos sin equipo (Segundo Nivel): recursoOptions solo incluye recursos con tickets en las acciones de la vista', () => {
  const rows = [
    { ID: 1, Estado: 1, Accion: 'REVISION CALIDAD', Recurso_Accion: 'Ana Ruiz', Fecha_Soporte_Inicial: '2026-09-01' },
    { ID: 2, Estado: 1, Accion: 'REALIZAR', Recurso_Accion: 'Pedro Gomez', Fecha_Soporte_Inicial: '2026-09-01' },
    { ID: 3, Estado: 1, Accion: 'ACTUALIZA VERSION', Recurso_Accion: 'Luis Diaz', Fecha_Soporte_Inicial: '2026-09-01' }
  ];
  const r = mapper.buildActivos(mapper.normalizeTickets(rows), {}, { acciones: mapper.SEGUNDO_NIVEL_ACCIONES });
  assert.deepEqual(r.recursoOptions, ['Ana Ruiz', 'Luis Diaz']);
});

test('buildDashboardCentral: cards match the modules; each acción dated by its own column; cierre = inactive', () => {
  const rows = [
    // The OData feed sends every column on every row (detection reads row 0).
    { ID: 1, Estado: 1, Accion: 'REALIZAR', Proceso: 'Mantenimiento', Recurso_Accion: 'Ana Ruiz', Fecha_Soporte_Inicial: '2026-09-01', Fecha_Entrega_Inicial: null, Fecha_Inicial_Diagnostico_Calidad: null, Fecha_Soporte_Final: null, Fecha_Entrega_Final: null },
    { ID: 2, Estado: 1, Accion: 'AGENDAR ENTREGA FINAL', Proceso: 'Implementación', Recurso_Accion: 'Ana Ruiz', Fecha_Soporte_Inicial: '2026-09-02', Fecha_Entrega_Inicial: '2026-09-05' },
    { ID: 3, Estado: 1, Accion: 'REVISION CALIDAD', Proceso: 'Mantenimiento', Recurso_Accion: 'Luis Diaz', Fecha_Soporte_Inicial: '2026-09-03', Fecha_Inicial_Diagnostico_Calidad: '2026-09-04' },
    { ID: 4, Estado: 2, Accion: 'CIERRE', Proceso: 'Mantenimiento', Recurso_Accion: 'Luis Diaz', Fecha_Soporte_Inicial: '2026-09-01', Fecha_Soporte_Final: '2026-09-02', Fecha_Entrega_Final: '2026-09-06' },
    { ID: 5, Estado: 1, Accion: 'Crear', Proceso: 'Mantenimiento', Recurso_Accion: 'Luis Diaz', Fecha_Soporte_Inicial: '2026-09-01' }
  ];
  const t = mapper.normalizeTickets(rows);
  const d = mapper.buildDashboardCentral(t, { now: '2026-09-10' });
  const act = mapper.buildActivos(t, {}, {});
  assert.equal(d.cards.activos, act.kpis.total);
  assert.equal(d.cards.activos, 3);
  assert.equal(d.cards.mantenimiento, 2);
  assert.equal(d.cards.implementacion, 1);
  assert.deepEqual(d.cards.acciones.map((a) => [a.accion, a.value]), [['REALIZAR', 1], ['AGENDA ENTREGA FINAL', 1], ['REVISION CALIDAD', 1]]);
  const tot = Object.fromEntries(d.linea.series.map((s) => [s.accion, s.total]));
  assert.deepEqual(tot, { REALIZAR: 4, 'ENTREGA FINAL': 1, CIERRE: 1, 'REVISION CALIDAD': 1, 'REVISION DEV': 0, 'REVISION SOLUCION': 0 });
  assert.equal(d.linea.series.find((s) => s.accion === 'REVISION DEV').disponible, false);
  // Card filter + level buttons
  const f = mapper.buildDashboardCentral(t, { now: '2026-09-10', proceso: 'Mantenimiento', nivel: 'segundo' });
  assert.equal(f.cards.activos, 2);
  assert.deepEqual(f.linea.series.map((s) => s.accion), ['REVISION CALIDAD', 'REVISION DEV', 'REVISION SOLUCION']);
});

test('statsPorRecursoDeTickets groups by resource ignoring accents/case, averages Minutos ignoring blanks', () => {
  const tickets = mapper.normalizeTickets([
    rawTicketWithHours({ ID: 1, Recurso_Soporte: 'Lina María Peralta', Minutos: '30' }),
    rawTicketWithHours({ ID: 2, Recurso_Soporte: 'LINA MARIA PERALTA', Minutos: '60' }),
    rawTicketWithHours({ ID: 3, Recurso_Soporte: 'Lina Maria Peralta', Minutos: null }), // counted, not averaged
    rawTicketWithHours({ ID: 4, Recurso_Soporte: 'Luis Gomez', Minutos: '10' }),
    rawTicketWithHours({ ID: 5, Recurso_Soporte: '', Minutos: '99' }) // no resource -> skipped
  ]);
  const s = mapper.statsPorRecursoDeTickets(tickets);
  assert.equal(s.porRecurso.length, 2);
  assert.equal(s.porRecurso[0].tickets, 3); // most tickets first
  assert.equal(s.porRecurso[0].conMinutos, 2);
  assert.equal(s.porRecurso[0].promedioMinutos, 45);
  assert.equal(s.porRecurso[1].promedioMinutos, 10);
  assert.equal(s.totales.tickets, 4);
  assert.equal(s.totales.promedioMinutos, 33.3); // (30 + 60 + 10) / 3
  assert.deepEqual(mapper.statsPorRecursoDeTickets([]).porRecurso, []);
});

test('buildDashboardCentral.ticketStats uses the same filtered set as the tops (range + acción/proceso)', () => {
  const rows = [
    { ID: 1, Estado: 1, Accion: 'REALIZAR', Proceso: 'Mantenimiento', Recurso_Accion: 'Ana Ruiz', Recurso_Soporte: 'Ana Ruiz', Minutos: '30', Fecha_Soporte_Inicial: '2026-09-01' },
    { ID: 2, Estado: 1, Accion: 'REALIZAR', Proceso: 'Implementación', Recurso_Accion: 'Ana Ruiz', Recurso_Soporte: 'Ana Ruiz', Minutos: '90', Fecha_Soporte_Inicial: '2026-09-02' },
    { ID: 3, Estado: 1, Accion: 'REALIZAR', Proceso: 'Mantenimiento', Recurso_Accion: 'Luis Diaz', Recurso_Soporte: 'Luis Diaz', Minutos: '20', Fecha_Soporte_Inicial: '2026-10-20' },
    { ID: 4, Estado: 2, Accion: 'CIERRE', Proceso: 'Mantenimiento', Recurso_Accion: 'Luis Diaz', Recurso_Soporte: 'Luis Diaz', Minutos: '500', Fecha_Soporte_Inicial: '2026-09-01' } // inactive
  ];
  const t = mapper.normalizeTickets(rows);
  const all = mapper.buildDashboardCentral(t, { now: '2026-11-01' }).ticketStats;
  assert.equal(all.hasMinutos, true);
  assert.equal(all.totales.tickets, 3);
  const ranged = mapper.buildDashboardCentral(t, { now: '2026-11-01', hasta: '2026-09-30' }).ticketStats;
  assert.deepEqual(ranged.porRecurso.map((r) => [r.recurso, r.tickets, r.promedioMinutos]), [['Ana Ruiz', 2, 60]]);
  const proc = mapper.buildDashboardCentral(t, { now: '2026-11-01', proceso: 'Implementación' }).ticketStats;
  assert.deepEqual(proc.porRecurso.map((r) => [r.recurso, r.tickets]), [['Ana Ruiz', 1]]);
});

test('buildDashboardCentral: real OData names Fecha_Inicial_Diagnostico_Calidad / Fecha_DEV_Inicial / Fecha_inicial_Revision_Solucion feed the Segundo Nivel lines', () => {
  const base = { Estado: 2, Accion: 'CIERRE', Proceso: 'Mantenimiento', Recurso_Accion: 'Ana Ruiz', Fecha_Soporte_Inicial: '2026-09-01',
    Fecha_DEV_Inicial: null, Fecha_Inicial_Diagnostico_Calidad: null, Fecha_inicial_Revision_Solucion: null };
  const rows = [
    Object.assign({}, base, { ID: 1, Fecha_Inicial_Diagnostico_Calidad: '2026-09-02T00:00:00' }),
    Object.assign({}, base, { ID: 2, Fecha_Inicial_Diagnostico_Calidad: '2026-09-03T00:00:00', Fecha_DEV_Inicial: '2026-09-04T00:00:00' }),
    Object.assign({}, base, { ID: 3, Fecha_inicial_Revision_Solucion: '2026-09-05T00:00:00' })
  ];
  const d = mapper.buildDashboardCentral(mapper.normalizeTickets(rows), { now: '2026-09-10', nivel: 'segundo' });
  assert.deepEqual(d.linea.series.map((s) => [s.accion, s.disponible, s.total]),
    [['REVISION CALIDAD', true, 2], ['REVISION DEV', true, 1], ['REVISION SOLUCION', true, 1]]);
});

test('buildActivos: el rango de fechas usa la fecha de la acción actual; filtro de clientes', () => {
  const base = { Estado: 1, Proceso: 'Mantenimiento', Recurso_Accion: 'Ana Ruiz', Fecha_Soporte_Inicial: '2026-08-01',
    Fecha_Soporte_Final: '2026-08-01', Fecha_Entrega_Inicial: null, Fecha_Entrega_Final: null,
    Fecha_Inicial_Diagnostico_Calidad: null, Fecha_DEV_Inicial: null, Fecha_inicial_Revision_Solucion: null, Cliente: 'A' };
  const rows = [
    Object.assign({}, base, { ID: 1, Accion: 'REALIZAR', Fecha_Soporte_Inicial: '2026-09-10' }),
    Object.assign({}, base, { ID: 2, Accion: 'REVISION CALIDAD', Fecha_Inicial_Diagnostico_Calidad: '2026-09-11', Cliente: 'B' }),
    Object.assign({}, base, { ID: 3, Accion: 'REVISION DEV', Fecha_DEV_Inicial: '2026-09-12' }),
    Object.assign({}, base, { ID: 4, Accion: 'ENTREGA FINAL', Fecha_Entrega_Inicial: '2026-09-13' }),
    Object.assign({}, base, { ID: 5, Accion: 'CIERRE', Fecha_Entrega_Final: '2026-09-14' }),
    Object.assign({}, base, { ID: 6, Accion: 'REVISION SOLUCION' }) // sin fecha propia -> Soporte Inicial (agosto)
  ];
  const t = mapper.normalizeTickets(rows);
  const sept = mapper.buildActivos(t, { fechaCreacionFrom: '2026-09-01', fechaCreacionTo: '2026-09-30' }, {});
  assert.equal(sept.kpis.total, 5);
  assert.deepEqual(sept.rows.map((r) => r.fechaAccion), ['2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13', '2026-09-14']);
  assert.deepEqual(mapper.buildActivos(t, {}, {}).clienteOptions, ['A', 'B']);
  assert.equal(mapper.buildActivos(t, { clientes: ['B'] }, {}).kpis.total, 1);
});

/* -------- buildActivos: filters.productos -------- */

test('buildActivos filters.productos narrows kpis, charts, rows and the future-dates note; productoOptions stay whole-universe', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Producto: 'NOMINA WEB', Accion: 'REALIZAR' }),
    rawActivoTicket({ ID: 2, Producto: 'NOMINA WEB', Accion: 'CIERRE', Fecha_Entrega_Final: '2026-08-05T00:00:00' }),
    rawActivoTicket({ ID: 3, Producto: 'CONTABLE', Accion: 'REALIZAR', Fecha_Soporte_Inicial: '2099-01-01T00:00:00' }),
    rawActivoTicket({ ID: 4, Producto: 'CONTABLE', Accion: 'REVISION DEV', Fecha_DEV_Inicial: '2026-08-06T00:00:00' })
  ];
  const t = mapper.normalizeTickets(rows);
  const opts = { acciones: mapper.ACTIVOS_SERVICIOS_ACCIONES };
  const all = mapper.buildActivos(t, {}, opts);
  assert.deepEqual(all.productoOptions, ['CONTABLE', 'NOMINA WEB']);
  assert.equal(all.rows.length, 3);

  const nomina = mapper.buildActivos(t, { productos: ['NOMINA WEB'] }, opts);
  assert.equal(nomina.kpis.total, 2);
  assert.deepEqual(nomina.rows.map((r) => r.id), [1, 2]);
  assert.deepEqual(nomina.porProducto.map((p) => p.label), ['NOMINA WEB']);
  assert.equal(nomina.fechasFuturas.futuros, 0);
  assert.deepEqual(nomina.productoOptions, all.productoOptions);

  // The 2099 ticket belongs to CONTABLE only.
  assert.equal(mapper.buildActivos(t, { productos: ['CONTABLE'] }, opts).fechasFuturas.futuros, 1);
  // Empty / ['all'] = no filter.
  assert.equal(mapper.buildActivos(t, { productos: [] }, opts).rows.length, 3);
  assert.equal(mapper.buildActivos(t, { productos: ['all'] }, opts).rows.length, 3);
});

/* -------- buildActivos: CREAR only in Primer Nivel -------- */

test('buildActivos includes CREAR only when the view lists it (Primer Nivel), dated by Fecha when there is no support date', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Accion: 'REALIZAR' }),
    rawActivoTicket({ ID: 2, Accion: 'CREAR', Fecha: '2026-08-03T00:00:00', Fecha_Soporte_Inicial: null }),
    rawActivoTicket({ ID: 3, Accion: 'CREAR', Estado: 2 })
  ];
  const t = mapper.normalizeTickets(rows);
  const primer = mapper.buildActivos(t, {}, { acciones: mapper.PRIMER_NIVEL_ACCIONES });
  assert.deepEqual(primer.rows.map((r) => r.id), [1, 2]);
  assert.equal(primer.kpis.totalAcciones, 2);
  assert.equal(primer.rows[1].fechaAccion, '2026-08-03');
  assert.deepEqual(mapper.buildActivos(t, { fechaCreacionFrom: '2026-08-02' }, { acciones: mapper.PRIMER_NIVEL_ACCIONES }).rows.map((r) => r.id), [2]);

  // Other views keep CREAR out of the universe.
  assert.deepEqual(mapper.buildActivos(t, {}, { acciones: mapper.ACTIVOS_SERVICIOS_ACCIONES }).rows.map((r) => r.id), [1]);
  assert.equal(mapper.buildActivos(t, {}, {}).kpis.total, 1);
});

/* -------- buildActivos: filters.proceso -------- */

test('buildActivos filters.proceso narrows kpis and rows to the marked proceso; procesoOptions stay whole-universe', () => {
  const rows = [
    rawActivoTicket({ ID: 1, Proceso: 'Mantenimiento', Accion: 'REALIZAR' }),
    rawActivoTicket({ ID: 2, Proceso: 'Implementación', Accion: 'REALIZAR' }),
    rawActivoTicket({ ID: 3, Proceso: 'Implementación', Accion: 'CIERRE', Fecha_Entrega_Final: '2026-08-05T00:00:00' })
  ];
  const t = mapper.normalizeTickets(rows);
  const opts = { acciones: mapper.ACTIVOS_SERVICIOS_ACCIONES };
  const all = mapper.buildActivos(t, {}, opts);
  assert.deepEqual(all.procesoOptions, ['Implementación', 'Mantenimiento']);

  const impl = mapper.buildActivos(t, { proceso: 'Implementación' }, opts);
  assert.equal(impl.kpis.total, 2);
  assert.deepEqual(impl.rows.map((r) => r.id), [2, 3]);
  assert.deepEqual(impl.procesoOptions, all.procesoOptions);

  assert.deepEqual(mapper.buildActivos(t, { proceso: 'Mantenimiento' }, opts).rows.map((r) => r.id), [1]);
  assert.equal(mapper.buildActivos(t, { proceso: 'all' }, opts).rows.length, 3);
});

/* ==================== buildAgenda (availability calendar) ==================== */

const utc = (iso) => new Date(iso + 'T00:00:00Z');
const round4 = (n) => Math.round((n + Number.EPSILON) * 10000) / 10000;
function agendaTicket(extra) {
  return Object.assign({
    id: 1, recursoSoporte: 'Ana Ruiz', cliente: 'A', proyecto: 'P1', producto: 'Prod',
    fechaBloque1: utc('2026-12-01'), horaCalInicial: null, horaCalFinal: null,
    fechaBloque3: null, horaCalInicial3: null, horaCalFinal3: null
  }, extra);
}
const agendaOpts = { from: '2026-12-01', to: '2026-12-01' };

test('buildAgenda computes free slots inside the 08-12 / 14-17 windows', () => {
  const t = agendaTicket({ horaCalInicial: '09:00', horaCalFinal: '10:00' });
  const day = mapper.buildAgenda([t], {}, [], agendaOpts).recursos[0].days['2026-12-01'];
  assert.equal(day.tipo, 'laboral');
  assert.deepEqual(day.free.map((f) => [f.start, f.end]), [[8, 9], [10, 12], [14, 17]]);
  assert.equal(day.bookedHours, 1);
  assert.equal(day.availableHours, 6);
  assert.equal(day.pct, round4(1 / 7 * 100));
});

test('buildAgenda merges duplicated block 1 / block 3 so time is not double-subtracted', () => {
  const t = agendaTicket({
    horaCalInicial: '09:00', horaCalFinal: '11:00',
    fechaBloque3: utc('2026-12-01'), horaCalInicial3: '09:00', horaCalFinal3: '11:00'
  });
  const day = mapper.buildAgenda([t], {}, [], agendaOpts).recursos[0].days['2026-12-01'];
  assert.equal(day.blocks.length, 2); // both activities still listed
  assert.deepEqual(day.busy, [[9, 11]]);
  assert.equal(day.bookedHours, 2);
  assert.equal(day.availableHours, 5);
});

test('buildAgenda: weekends and Colombian holidays have 0 available hours', () => {
  const t = agendaTicket({ horaCalInicial: '09:00', horaCalFinal: '10:00' });
  const d = mapper.buildAgenda([t], {}, [], { from: '2026-12-05', to: '2026-12-08' }).recursos[0].days;
  assert.equal(d['2026-12-05'].tipo, 'finDeSemana');
  assert.equal(d['2026-12-07'].tipo, 'laboral');
  assert.equal(d['2026-12-08'].tipo, 'festivo'); // Inmaculada Concepción
  assert.equal(d['2026-12-08'].availableHours, 0);
  assert.deepEqual(d['2026-12-08'].free, []);
  assert.equal(d['2026-12-05'].availableHours, 0);
  assert.equal(mapper.dayType('2026-12-25'), 'festivo');
});

test('buildAgenda honours the configurable extra-holiday list', () => {
  assert.deepEqual(mapper.CAP_EXTRA_HOLIDAYS, []);
  const a = mapper.buildAgenda([agendaTicket({ horaCalInicial: '09:00', horaCalFinal: '10:00' })], {}, [],
    { from: '2026-12-02', to: '2026-12-02', extraHolidays: ['2026-12-02'] });
  const day = a.recursos[0].days['2026-12-02'];
  assert.equal(day.tipo, 'festivo');
  assert.equal(day.availableHours, 0);
});

test('buildAgenda: a block inside a trámite franja counts as busy and extends capacity', () => {
  const t = agendaTicket({ horaCalInicial: '17:00', horaCalFinal: '17:30' }); // Tuesday
  const day = mapper.buildAgenda([t], {}, [], agendaOpts).recursos[0].days['2026-12-01'];
  assert.deepEqual(day.busy, [[17, 17.5]]);
  assert.equal(day.bookedHours, 0.5);
  assert.equal(day.capacidad, 7.5);
  assert.equal(day.availableHours, 7); // schedulable windows untouched
});

test('buildAgenda skips null dates/times and keeps the resource row', () => {
  const tickets = [
    agendaTicket({ fechaBloque1: null, horaCalInicial: '09:00', horaCalFinal: '10:00' }),
    agendaTicket({ horaCalInicial: null, horaCalFinal: null }),
    agendaTicket({ horaCalInicial: '10:00', horaCalFinal: '09:00' })
  ];
  const a = mapper.buildAgenda(tickets, {}, [], agendaOpts);
  assert.equal(a.recursos.length, 1);
  const day = a.recursos[0].days['2026-12-01'];
  assert.deepEqual(day.blocks, []);
  assert.equal(day.availableHours, 7);
  assert.deepEqual(mapper.buildAgenda([], {}, [], { from: null, to: null }).days, []);
});

test('buildAgenda: Cliente/Proyecto only set matchesFilter; other blocks and extra sources stay busy', () => {
  const tickets = [
    agendaTicket({ id: 1, cliente: 'A', proyecto: 'P1', horaCalInicial: '08:00', horaCalFinal: '09:00' }),
    agendaTicket({ id: 2, cliente: 'B', proyecto: 'P2', horaCalInicial: '09:00', horaCalFinal: '10:00' })
  ];
  const extra = [{ recurso: 'Ana Ruiz', fecha: utc('2026-12-01'), horas: 1, horaInicio: 10, horaFin: 11, fuente: 'Tarea' }];
  const a = mapper.buildAgenda(tickets, { cliente: 'A', proyecto: 'all' }, extra, agendaOpts);
  assert.equal(a.recursos.length, 1);
  const day = a.recursos[0].days['2026-12-01'];
  assert.deepEqual(day.blocks.map((b) => [b.ticketId, b.matchesFilter]), [[1, true], [2, false], [null, false]]);
  assert.equal(day.bookedHours, 3);
  assert.equal(day.availableHours, 4);
  const noFilter = mapper.buildAgenda(tickets, {}, extra, agendaOpts).recursos[0].days['2026-12-01'];
  assert.ok(noFilter.blocks.every((b) => b.matchesFilter));
});

test('buildAgenda: the Recursos filter narrows the team and extra rows resolve accent variants', () => {
  const tickets = [agendaTicket({ recursoSoporte: 'Juan Pérez', horaCalInicial: '08:00', horaCalFinal: '09:00' }),
    agendaTicket({ recursoSoporte: 'Ana Ruiz' })];
  const extra = [{ recurso: 'Juan Perez', fecha: utc('2026-12-01'), horas: 1, horaInicio: 9, horaFin: 10, fuente: 'Tarea' }];
  const all = mapper.buildAgenda(tickets, {}, extra, agendaOpts);
  assert.equal(all.recursos.length, 2); // accent variants fuse into one resource
  const juan = all.recursos[1].recurso;
  const only = mapper.buildAgenda(tickets, { recursos: [juan] }, extra, agendaOpts);
  assert.deepEqual(only.recursos.map((r) => r.recurso), [juan]);
  assert.equal(only.recursos[0].days['2026-12-01'].bookedHours, 2);
});

/* -------- novedades (absences) -------- */

const nov = (extra) => Object.assign({
  id: 'n1', recurso: 'Ana Ruiz', tipo: 'Vacaciones', desde: '2026-12-01', hasta: '2026-12-01',
  todoElDia: true, horaInicio: null, horaFin: null, observacion: ''
}, extra);

test('novedadBlockedHours: full day = 7h, partial = overlap with the windows, merged, working days only', () => {
  assert.equal(mapper.novedadBlockedHours([nov()], 'Ana Ruiz', '2026-12-01'), 7);
  // 07:00-09:30 only overlaps 08:00-09:30 of the window; 11:00-15:00 -> 1h + 1h
  assert.equal(mapper.novedadBlockedHours([nov({ todoElDia: false, horaInicio: '07:00', horaFin: '09:30' })], 'Ana Ruiz', '2026-12-01'), 1.5);
  assert.equal(mapper.novedadBlockedHours([nov({ todoElDia: false, horaInicio: '11:00', horaFin: '15:00' })], 'Ana Ruiz', '2026-12-01'), 2);
  // overlapping novedades never double count
  const two = [nov({ todoElDia: false, horaInicio: '08:00', horaFin: '10:00' }), nov({ id: 'n2', todoElDia: false, horaInicio: '09:00', horaFin: '11:00' })];
  assert.equal(mapper.novedadBlockedHours(two, 'Ana Ruiz', '2026-12-01'), 3);
  // another resource, outside the range, weekend and holiday are unaffected
  assert.equal(mapper.novedadBlockedHours([nov()], 'Luis Gomez', '2026-12-01'), 0);
  assert.equal(mapper.novedadBlockedHours([nov()], 'Ana Ruiz', '2026-12-02'), 0);
  const long = [nov({ desde: '2026-12-04', hasta: '2026-12-08' })];
  assert.equal(mapper.novedadBlockedHours(long, 'Ana Ruiz', '2026-12-05'), 0); // Saturday
  assert.equal(mapper.novedadBlockedHours(long, 'Ana Ruiz', '2026-12-08'), 0); // Inmaculada holiday
  assert.equal(mapper.novedadBlockedHours(long, 'Ana Ruiz', '2026-12-04'), 7);
  // accent / case variants of the name still match
  assert.equal(mapper.novedadBlockedHours([nov({ recurso: 'juan perez' })], 'Juan Pérez', '2026-12-01'), 7);
});

test('novedadPeriodHours sums working days of a multi-day novedad', () => {
  // Tue 1 - Mon 7 Dec 2026: Tue, Wed, Thu, Fri, Mon = 5 working days
  const n = [nov({ desde: '2026-12-01', hasta: '2026-12-07' })];
  assert.equal(mapper.novedadPeriodHours(n, 'Ana Ruiz', '2026-12-01', '2026-12-31'), 35);
  assert.equal(mapper.novedadPeriodHours(n, 'Ana Ruiz', '2026-12-03', '2026-12-04'), 14);
  assert.equal(mapper.novedadPeriodHours([], 'Ana Ruiz', '2026-12-01', '2026-12-31'), 0);
});

test('buildCapacidad subtracts novedad hours per resource and in the totals', () => {
  const tickets = [agendaTicket({ recursoSoporte: 'Ana Ruiz', horaCalInicial: '08:00', horaCalFinal: '10:00' }),
    agendaTicket({ id: 2, recursoSoporte: 'Luis Gomez' })];
  const filters = { from: '2026-12-01', to: '2026-12-04' }; // Tue-Fri = 28h each
  const base = mapper.buildCapacidad(tickets, filters, []);
  assert.equal(base.kpis.capacidad, 56);
  assert.equal(base.kpis.horasNovedades, 0);

  const withNov = mapper.buildCapacidad(tickets, Object.assign({ novedades: [nov({ hasta: '2026-12-02' })] }, filters), []);
  assert.equal(withNov.kpis.capacidad, 42); // Ana loses 2 days
  assert.equal(withNov.kpis.horasNovedades, 14);
  assert.equal(withNov.kpis.disponibles, round4(42 - 2));
  const ana = withNov.porRecurso.find((r) => r.recurso === 'Ana Ruiz');
  assert.equal(ana.capacidad, 14);
  assert.equal(ana.horasNovedades, 14);
  assert.equal(ana.pct, round4(2 / 14 * 100));
  assert.equal(withNov.porRecurso.find((r) => r.recurso === 'Luis Gomez').capacidad, 28);
});

test('buildCapacidad: a fully absent resource has 0 capacity and 0 pct (no division by zero)', () => {
  const tickets = [agendaTicket({ recursoSoporte: 'Ana Ruiz' })];
  const r = mapper.buildCapacidad(tickets, { from: '2026-12-01', to: '2026-12-01', novedades: [nov()] }, []);
  assert.equal(r.porRecurso[0].capacidad, 0);
  assert.equal(r.porRecurso[0].pct, 0);
  assert.equal(r.kpis.utilizacionPct, 0);
});

test('buildAgenda exposes novedades as their own block and removes them from free slots', () => {
  const t = agendaTicket({ horaCalInicial: '08:00', horaCalFinal: '09:00' });
  const part = nov({ tipo: 'Permiso', todoElDia: false, horaInicio: '10:00', horaFin: '12:00', observacion: 'Cita' });
  const day = mapper.buildAgenda([t], {}, [], Object.assign({ novedades: [part] }, agendaOpts)).recursos[0].days['2026-12-01'];
  assert.equal(day.blocks.length, 1); // novedades are not booked work
  assert.deepEqual(day.novedades.map((n) => [n.tipo, n.start, n.end, n.hours, n.observacion]), [['Permiso', 10, 12, 2, 'Cita']]);
  assert.deepEqual(day.free.map((f) => [f.start, f.end]), [[9, 10], [14, 17]]);
  assert.equal(day.bookedHours, 1);
  assert.equal(day.availableHours, 4);
  assert.equal(day.capacidad, 5);
  assert.equal(day.pct, 20);

  const full = mapper.buildAgenda([t], { novedades: [nov()] }, [], agendaOpts).recursos[0].days['2026-12-01'];
  assert.deepEqual(full.free, []);
  assert.equal(full.availableHours, 0);
  assert.equal(full.capacidad, 0);
  assert.equal(full.novedades[0].todoElDia, true);
});

test('buildAgenda ignores novedades on weekends and when none are passed', () => {
  const t = agendaTicket();
  const sat = mapper.buildAgenda([t], {}, [], { from: '2026-12-05', to: '2026-12-05', novedades: [nov({ desde: '2026-12-05', hasta: '2026-12-05' })] });
  assert.deepEqual(sat.recursos[0].days['2026-12-05'].novedades, []);
  const none = mapper.buildAgenda([t], {}, [], agendaOpts).recursos[0].days['2026-12-01'];
  assert.deepEqual(none.novedades, []);
  assert.equal(none.capacidad, 7);
});

/* -------- Retiro / Reintegro (employment status) -------- */

let estadoSeq = 0;
const estado = (tipo, desde, extra) => Object.assign({
  id: 'e' + (++estadoSeq), recurso: 'Ana Ruiz', tipo, desde, hasta: desde, todoElDia: true,
  horaInicio: null, horaFin: null, observacion: '', creadoEn: '2026-11-01T10:00:00.000Z'
}, extra);

test('inactiveIntervals supports retiro -> reintegro -> retiro cycles', () => {
  const list = [estado('Retiro', '2026-12-03'), estado('Reintegro', '2026-12-10'), estado('Retiro', '2026-12-20')];
  assert.deepEqual(mapper.inactiveIntervals(list, 'Ana Ruiz'), [
    { from: '2026-12-03', to: '2026-12-09' }, { from: '2026-12-20', to: null }
  ]);
  // input order does not matter; other resources and name variants
  assert.deepEqual(mapper.inactiveIntervals(list.slice().reverse(), 'ana ruíz').length, 2);
  assert.deepEqual(mapper.inactiveIntervals(list, 'Luis Gomez'), []);
  assert.deepEqual(mapper.inactiveIntervals([], 'Ana Ruiz'), []);
});

test('a Reintegro without a previous Retiro has no effect; a repeated Retiro keeps the first date', () => {
  assert.deepEqual(mapper.inactiveIntervals([estado('Reintegro', '2026-12-10')], 'Ana Ruiz'), []);
  const list = [estado('Retiro', '2026-12-03'), estado('Retiro', '2026-12-08'), estado('Reintegro', '2026-12-10')];
  assert.deepEqual(mapper.inactiveIntervals(list, 'Ana Ruiz'), [{ from: '2026-12-03', to: '2026-12-09' }]);
});

test('same-day conflicts: the later creadoEn wins', () => {
  const retiro = estado('Retiro', '2026-12-10', { creadoEn: '2026-11-02T10:00:00.000Z' });
  const reint = estado('Reintegro', '2026-12-10', { creadoEn: '2026-11-03T10:00:00.000Z' });
  const before = estado('Retiro', '2026-12-01');
  // reintegro created last -> ends the retiro started on the 1st
  assert.deepEqual(mapper.inactiveIntervals([before, retiro, reint], 'Ana Ruiz'), [{ from: '2026-12-01', to: '2026-12-09' }]);
  // retiro created last -> the reintegro is overridden, still retired
  const retiroLast = Object.assign({}, retiro, { creadoEn: '2026-11-04T10:00:00.000Z' });
  assert.deepEqual(mapper.inactiveIntervals([before, retiroLast, reint], 'Ana Ruiz'), [{ from: '2026-12-01', to: null }]);
});

test('isRecursoActiveOn / isRecursoInactiveWholePeriod', () => {
  const list = [estado('Retiro', '2026-12-03'), estado('Reintegro', '2026-12-10')];
  assert.equal(mapper.isRecursoActiveOn(list, 'Ana Ruiz', '2026-12-02'), true);
  assert.equal(mapper.isRecursoActiveOn(list, 'Ana Ruiz', '2026-12-03'), false);
  assert.equal(mapper.isRecursoActiveOn(list, 'Ana Ruiz', '2026-12-09'), false);
  assert.equal(mapper.isRecursoActiveOn(list, 'Ana Ruiz', '2026-12-10'), true);
  assert.equal(mapper.isRecursoActiveOn(list, 'Luis Gomez', '2026-12-05'), true);
  assert.equal(mapper.isRecursoInactiveWholePeriod(list, 'Ana Ruiz', '2026-12-03', '2026-12-09'), true);
  assert.equal(mapper.isRecursoInactiveWholePeriod(list, 'Ana Ruiz', '2026-12-02', '2026-12-09'), false); // partial
  assert.equal(mapper.isRecursoInactiveWholePeriod(list, 'Ana Ruiz', '2026-12-05', '2026-12-10'), false);
  assert.equal(mapper.isRecursoInactiveWholePeriod([estado('Retiro', '2026-12-03')], 'Ana Ruiz', '2027-01-01', '2027-03-01'), true);
});

test('Retiro/Reintegro are not ordinary novedades', () => {
  const list = [estado('Retiro', '2026-12-01')];
  assert.equal(mapper.novedadBlockedHours(list, 'Ana Ruiz', '2026-12-01'), 0);
  assert.deepEqual(mapper.novedadesForDay(list, 'Ana Ruiz', '2026-12-01'), []);
  assert.equal(mapper.novedadPeriodHours(list, 'Ana Ruiz', '2026-12-01', '2026-12-04'), 0);
});

test('buildCapacidad: retired days have 0 capacity, booked hours still count', () => {
  const tickets = [agendaTicket({ recursoSoporte: 'Ana Ruiz', fechaBloque1: utc('2026-12-03'), horaCalInicial: '08:00', horaCalFinal: '10:00' }),
    agendaTicket({ id: 2, recursoSoporte: 'Luis Gomez' })];
  const filters = { from: '2026-12-01', to: '2026-12-04', novedades: [estado('Retiro', '2026-12-03')] };
  const r = mapper.buildCapacidad(tickets, filters, []);
  const ana = r.porRecurso.find((x) => x.recurso === 'Ana Ruiz');
  assert.equal(ana.capacidad, 14); // Tue + Wed only
  assert.equal(ana.reservadas, 2); // the ticket on the retired day is history
  assert.equal(r.kpis.capacidad, 42);
  // reintegro on the 4th: Ana works the 4th again
  const back = mapper.buildCapacidad(tickets, Object.assign({}, filters, { novedades: [estado('Retiro', '2026-12-03'), estado('Reintegro', '2026-12-04')] }), []);
  assert.equal(back.porRecurso.find((x) => x.recurso === 'Ana Ruiz').capacidad, 21);
});

test('buildCapacidad: a resource retired for the whole period is excluded from team and totals', () => {
  const tickets = [agendaTicket({ recursoSoporte: 'Ana Ruiz' }), agendaTicket({ id: 2, recursoSoporte: 'Luis Gomez' })];
  const filters = { from: '2026-12-01', to: '2026-12-04', novedades: [estado('Retiro', '2026-11-20')] };
  const r = mapper.buildCapacidad(tickets, filters, []);
  assert.deepEqual(r.porRecurso.map((x) => x.recurso), ['Luis Gomez']);
  assert.equal(r.kpis.capacidad, 28);
  // reintegro inside the period -> back in the team
  const back = mapper.buildCapacidad(tickets, Object.assign({}, filters, { novedades: [estado('Retiro', '2026-11-20'), estado('Reintegro', '2026-12-03')] }), []);
  assert.equal(back.porRecurso.length, 2);
  assert.equal(back.porRecurso.find((x) => x.recurso === 'Ana Ruiz').capacidad, 14);
});

test('buildCapacidad: a regular Permiso on retired days subtracts nothing', () => {
  const tickets = [agendaTicket({ recursoSoporte: 'Ana Ruiz' })];
  const novedades = [estado('Retiro', '2026-12-03'), nov({ tipo: 'Permiso', desde: '2026-12-02', hasta: '2026-12-04' })];
  const ana = mapper.buildCapacidad(tickets, { from: '2026-12-01', to: '2026-12-04', novedades }, []).porRecurso[0];
  assert.equal(ana.horasNovedades, 7); // only the 2nd; 3rd-4th are retired
  assert.equal(ana.capacidad, 7); // active Tue+Wed = 14, minus 7
});

test('buildAgenda marks retired days (no free time) and drops rows retired for the whole range', () => {
  const t = agendaTicket({ fechaBloque1: utc('2026-12-03'), horaCalInicial: '08:00', horaCalFinal: '09:00' });
  const opts = { from: '2026-12-02', to: '2026-12-04', novedades: [estado('Retiro', '2026-12-03')] };
  const days = mapper.buildAgenda([t], {}, [], opts).recursos[0].days;
  assert.equal(days['2026-12-02'].inactive, false);
  assert.equal(days['2026-12-02'].free.length, 2);
  assert.equal(days['2026-12-03'].inactive, true);
  assert.equal(days['2026-12-03'].estadoLaboral, 'Retirado');
  assert.deepEqual(days['2026-12-03'].free, []);
  assert.equal(days['2026-12-03'].capacidad, 0);
  assert.equal(days['2026-12-03'].blocks.length, 1); // booked history stays
  assert.equal(days['2026-12-04'].inactive, true);
  const whole = mapper.buildAgenda([t], {}, [], Object.assign({}, opts, { from: '2026-12-03' }));
  assert.deepEqual(whole.recursos, []);
});
