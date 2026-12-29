(function (root, factory) {
  'use strict';
  // UMD-style dual export: CommonJS under Node (functions, tests) and
  // window.SOFIA_FLUJO in the browser (the Flujo view aggregates client-side).
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SOFIA_FLUJO = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  // Pure logic of the "Flujo" module (no I/O, no DOM). The OData feed is a
  // point-in-time snapshot, so history is rebuilt by diffing consecutive daily
  // snapshots of the ACTIVE tickets (Estado = 1).
  //
  // Data shapes
  //   snapshot : { [id]: [accion, recurso, cliente, producto, proceso] }
  //   counts   : [[recurso, accion, cliente, producto, proceso, n], ...]
  //   event    : { tipo: 'nuevo'|'movimiento'|'salida', fecha, id,
  //                deAccion, aAccion, deRecurso, aRecurso,
  //                cliente, producto, proceso, flowClass, cierreNormal? }
  //   day      : { fecha, counts, events }

  /* ==================== Flow definition ==================== */

  // Official single-line flow. The ONLY place the order is defined.
  var FLUJO_ACCIONES = [
    'CREAR', 'REALIZAR', 'REVISION CALIDAD', 'REVISION DEV', 'REVISION SOLUCION',
    'ACTUALIZAR VERSION', 'AGENDA ENTREGA FINAL', 'ENTREGA FINAL', 'CIERRE'
  ];
  var ACCION_ALIASES = {
    'AGENDAR ENTREGA FINAL': 'AGENDA ENTREGA FINAL',
    'ACTUALIZA VERSION': 'ACTUALIZAR VERSION'
  };
  // Leaving the active set from one of these is a normal close.
  var ACCIONES_CIERRE = ['ENTREGA FINAL', 'CIERRE'];

  var CLASES = ['siguiente', 'salto', 'retroceso', 'fuera_de_lista', 'reasignacion'];
  var CLASES_FUERA_DE_FLUJO = ['salto', 'retroceso', 'fuera_de_lista'];
  var MAX_RANKING = 20;

  function stripAccents(s) {
    return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  // Upper-case, trimmed, accent-free, single-spaced, alias-resolved.
  function canonAccion(a) {
    if (a == null) return '';
    var s = stripAccents(a).toUpperCase().replace(/\s+/g, ' ').trim();
    return ACCION_ALIASES[s] || s;
  }

  // Accent/case-insensitive identity of a person or label, so cosmetic
  // spelling flips between two days never look like a reassignment.
  function personKey(s) {
    return stripAccents(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function flowIndex(accion) { return FLUJO_ACCIONES.indexOf(canonAccion(accion)); }

  /* ==================== Transition classification ==================== */

  // -> 'siguiente' | 'salto' | 'retroceso' | 'fuera_de_lista' | 'reasignacion'
  //    | null (nothing changed).
  function classifyTransition(fromAccion, toAccion, fromRecurso, toRecurso) {
    var fa = canonAccion(fromAccion), ta = canonAccion(toAccion);
    if (fa === ta) return personKey(fromRecurso) === personKey(toRecurso) ? null : 'reasignacion';
    var fi = FLUJO_ACCIONES.indexOf(fa), ti = FLUJO_ACCIONES.indexOf(ta);
    if (fi === -1 || ti === -1) return 'fuera_de_lista';
    if (ti === fi + 1) return 'siguiente';
    return ti > fi ? 'salto' : 'retroceso';
  }

  /* ==================== Snapshots ==================== */

  // Normalised tickets (mapper.normalizeTickets) -> compact map of the active
  // ones. The person is t.recurso when the caller resolved it (the server job
  // uses mapper.recursoAsignado), else Recurso_Accion.
  function compactSnapshot(tickets) {
    var out = {};
    (tickets || []).forEach(function (t) {
      if (!t || t.estado !== 1 || t.id == null) return;
      out[String(t.id)] = [
        canonAccion(t.accionNorm != null ? t.accionNorm : t.accion),
        String(t.recurso != null ? t.recurso : (t.recursoAccion || 'Sin recurso')),
        String(t.cliente == null ? 'Sin cliente' : t.cliente),
        String(t.producto == null ? 'Sin dato' : t.producto),
        String(t.proceso == null ? 'Sin dato' : t.proceso)
      ];
    });
    return out;
  }

  // String-table encoding so the stored snapshot stays small (clients and
  // product names repeat thousands of times).
  function packSnapshot(snapshot) {
    var dict = [], index = {}, t = {};
    function ix(s) {
      if (!Object.prototype.hasOwnProperty.call(index, s)) { index[s] = dict.length; dict.push(s); }
      return index[s];
    }
    Object.keys(snapshot || {}).forEach(function (id) { t[id] = snapshot[id].map(ix); });
    return { d: dict, t: t };
  }

  function unpackSnapshot(packed) {
    var out = {};
    if (!packed || !packed.d || !packed.t) return out;
    Object.keys(packed.t).forEach(function (id) {
      out[id] = packed.t[id].map(function (i) { return packed.d[i]; });
    });
    return out;
  }

  /* ==================== Diff ==================== */

  function eventBase(tipo, fecha, id, cur, prev) {
    var ref = cur || prev;
    return {
      tipo: tipo, fecha: fecha, id: id,
      deAccion: prev ? prev[0] : null, aAccion: cur ? cur[0] : null,
      deRecurso: prev ? prev[1] : null, aRecurso: cur ? cur[1] : null,
      cliente: ref[2], producto: ref[3], proceso: ref[4],
      flowClass: null
    };
  }

  // prev/curr snapshots -> events. prev === null (first run) is the baseline:
  // no events, only counts.
  function diffSnapshots(prev, curr, fecha) {
    if (!prev) return [];
    curr = curr || {};
    var events = [];
    Object.keys(curr).forEach(function (id) {
      var c = curr[id], p = prev[id];
      if (!p) { events.push(eventBase('nuevo', fecha, id, c, null)); return; }
      var cls = classifyTransition(p[0], c[0], p[1], c[1]);
      if (!cls) return;
      var e = eventBase('movimiento', fecha, id, c, p);
      e.flowClass = cls;
      events.push(e);
    });
    Object.keys(prev).forEach(function (id) {
      if (curr[id]) return;
      var e = eventBase('salida', fecha, id, null, prev[id]);
      e.cierreNormal = ACCIONES_CIERRE.indexOf(prev[id][0]) !== -1;
      events.push(e);
    });
    return events;
  }

  /* ==================== Daily counts ==================== */

  // Active inventory broken down enough for every filter to work:
  // one row per distinct (recurso, accion, cliente, producto, proceso).
  function dailyCounts(snapshot) {
    var map = {}, rows = [];
    Object.keys(snapshot || {}).forEach(function (id) {
      var v = snapshot[id], key = v.join('\u0001');
      if (!map[key]) { map[key] = [v[1], v[0], v[2], v[3], v[4], 0]; rows.push(map[key]); }
      map[key][5] += 1;
    });
    return rows;
  }

  // Per person: { total, acciones: { accion: n } } (optionally pre-filtered).
  function summarizeCounts(rows) {
    var out = {};
    (rows || []).forEach(function (r) {
      var p = out[r[0]] || (out[r[0]] = { total: 0, acciones: {} });
      p.total += r[5];
      p.acciones[r[1]] = (p.acciones[r[1]] || 0) + r[5];
    });
    return out;
  }

  // Day record <-> compact transport/storage form (string table for counts).
  function packDay(day) {
    var dict = [], index = {};
    function ix(s) {
      if (!Object.prototype.hasOwnProperty.call(index, s)) { index[s] = dict.length; dict.push(s); }
      return index[s];
    }
    var c = (day.counts || []).map(function (r) {
      return [ix(r[0]), ix(r[1]), ix(r[2]), ix(r[3]), ix(r[4]), r[5]];
    });
    return { fecha: day.fecha, d: dict, c: c, e: day.events || [] };
  }

  function unpackDay(p) {
    if (!p) return null;
    if (!p.d) return { fecha: p.fecha, counts: p.counts || [], events: p.events || p.e || [] };
    return {
      fecha: p.fecha,
      counts: (p.c || []).map(function (r) {
        return [p.d[r[0]], p.d[r[1]], p.d[r[2]], p.d[r[3]], p.d[r[4]], r[5]];
      }),
      events: p.e || []
    };
  }

  /* ==================== Filters ==================== */

  // Empty or ['all'] = no filter (same semantics as Primer Nivel).
  function toSet(list, mapFn) {
    if (list == null) return null;
    if (!Array.isArray(list)) list = [list];
    if (!list.length || list.some(function (v) { return String(v).toLowerCase() === 'all'; })) return null;
    var s = {};
    list.forEach(function (v) { s[mapFn(v)] = true; });
    return s;
  }

  function lowerTrim(v) { return stripAccents(v == null ? '' : v).toLowerCase().trim(); }

  function normalizeFilters(f) {
    f = f || {};
    return {
      recursos: toSet(f.recursos, personKey),
      clientes: toSet(f.clientes, lowerTrim),
      productos: toSet(f.productos, lowerTrim),
      procesos: toSet(f.proceso != null ? f.proceso : f.procesos, lowerTrim),
      acciones: toSet(f.acciones, canonAccion),
      desde: f.desde || null,
      hasta: f.hasta || null
    };
  }

  function has(set, v, keyFn) { return !set || set[keyFn(v)] === true; }

  // Attributes shared by counts rows and events: cliente / producto / proceso.
  function attrsPass(nf, cliente, producto, proceso) {
    return has(nf.clientes, cliente, lowerTrim) && has(nf.productos, producto, lowerTrim) &&
      has(nf.procesos, proceso, lowerTrim);
  }

  function rowPasses(nf, r) {
    return attrsPass(nf, r[2], r[3], r[4]) && has(nf.acciones, r[1], canonAccion);
  }

  // Events: cliente/producto/proceso must match; recurso and accion match when
  // EITHER end (de/a) matches, so a hand-off is visible from both sides.
  function eventPasses(nf, e) {
    if (!attrsPass(nf, e.cliente, e.producto, e.proceso)) return false;
    if (nf.recursos && !((e.deRecurso != null && has(nf.recursos, e.deRecurso, personKey)) ||
        (e.aRecurso != null && has(nf.recursos, e.aRecurso, personKey)))) return false;
    if (nf.acciones && !((e.deAccion != null && has(nf.acciones, e.deAccion, canonAccion)) ||
        (e.aAccion != null && has(nf.acciones, e.aAccion, canonAccion)))) return false;
    return true;
  }

  /* ==================== Aggregations ==================== */

  function dayNumber(fecha) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : NaN;
  }

  function sortedDays(days) {
    return (days || []).filter(function (d) { return d && d.fecha; })
      .sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0; });
  }

  // Splits days into the in-range ones and the baseline: the latest day BEFORE
  // `desde` when provided; otherwise the first in-range day, whose own events
  // are then excluded so inicial + llegaron - salieron = final always holds.
  function splitRange(days, nf) {
    var all = sortedDays(days);
    var inRange = all.filter(function (d) {
      return (!nf.desde || d.fecha >= nf.desde) && (!nf.hasta || d.fecha <= nf.hasta);
    });
    var before = nf.desde ? all.filter(function (d) { return d.fecha < nf.desde; }) : [];
    var baseline = before.length ? before[before.length - 1] : null;
    var eventDays = inRange;
    if (!baseline && inRange.length) { baseline = inRange[0]; eventDays = inRange.slice(1); }
    return { inRange: inRange, baseline: baseline, eventDays: eventDays };
  }

  function bump(map, key, by) { map[key] = (map[key] || 0) + (by || 1); }

  function countsByPerson(rows, nf) {
    var out = {}, display = {};
    (rows || []).forEach(function (r) {
      if (!rowPasses(nf, r)) return;
      var k = personKey(r[0]);
      display[k] = display[k] || r[0];
      bump(out, k, r[5]);
    });
    return { counts: out, display: display };
  }

  // Per-person inventory. A ticket "sits" with a person only while its accion
  // is inside the accion filter, so arrivals/exits follow the same scope as
  // the counts: arrival = (after in scope with P) and not (before in scope
  // with P); exit = the mirror image.
  function buildInventario(days, nf) {
    var sp = splitRange(days, nf);
    var rows = {}, display = {};
    function row(name) {
      var k = personKey(name);
      display[k] = display[k] || name;
      return rows[k] || (rows[k] = { inicial: 0, llegaron: 0, salieron: 0, final: 0 });
    }
    if (sp.baseline) {
      var b = countsByPerson(sp.baseline.counts, nf);
      Object.keys(b.counts).forEach(function (k) { display[k] = b.display[k]; row(b.display[k]).inicial = b.counts[k]; });
    }
    var last = sp.inRange.length ? sp.inRange[sp.inRange.length - 1] : sp.baseline;
    if (last) {
      var f = countsByPerson(last.counts, nf);
      Object.keys(f.counts).forEach(function (k) { display[k] = display[k] || f.display[k]; row(f.display[k]).final = f.counts[k]; });
    }
    function inScope(accion) { return accion != null && has(nf.acciones, accion, canonAccion); }
    sp.eventDays.forEach(function (d) {
      d.events.forEach(function (e) {
        if (!attrsPass(nf, e.cliente, e.producto, e.proceso)) return;
        var beforeIn = e.deRecurso != null && inScope(e.deAccion);
        var afterIn = e.aRecurso != null && inScope(e.aAccion);
        var samePerson = beforeIn && afterIn && personKey(e.deRecurso) === personKey(e.aRecurso);
        if (afterIn && !samePerson) row(e.aRecurso).llegaron += 1;
        if (beforeIn && !samePerson) row(e.deRecurso).salieron += 1;
      });
    });
    var list = Object.keys(rows).filter(function (k) { return !nf.recursos || nf.recursos[k]; })
      .map(function (k) {
        var r = rows[k];
        return { recurso: display[k], inicial: r.inicial, llegaron: r.llegaron, salieron: r.salieron, final: r.final, neto: r.final - r.inicial };
      })
      .sort(function (a, b) { return b.final - a.final || (a.recurso < b.recurso ? -1 : 1); });
    var total = list.reduce(function (t, r) {
      t.inicial += r.inicial; t.llegaron += r.llegaron; t.salieron += r.salieron; t.final += r.final; t.neto += r.neto;
      return t;
    }, { inicial: 0, llegaron: 0, salieron: 0, final: 0, neto: 0 });
    return { filas: list, total: total };
  }

  // Daily inventory per person over the in-range days.
  function buildSerie(days, nf) {
    var sp = splitRange(days, nf);
    var fechas = sp.inRange.map(function (d) { return d.fecha; });
    var perPerson = {}, display = {};
    sp.inRange.forEach(function (d, i) {
      var c = countsByPerson(d.counts, nf);
      Object.keys(c.counts).forEach(function (k) {
        if (nf.recursos && !nf.recursos[k]) return;
        display[k] = display[k] || c.display[k];
        if (!perPerson[k]) perPerson[k] = fechas.map(function () { return 0; });
        perPerson[k][i] = c.counts[k];
      });
    });
    var porRecurso = {};
    Object.keys(perPerson).sort().forEach(function (k) { porRecurso[display[k]] = perPerson[k]; });
    var total = fechas.map(function (_, i) {
      return Object.keys(porRecurso).reduce(function (s, n) { return s + porRecurso[n][i]; }, 0);
    });
    return { fechas: fechas, porRecurso: porRecurso, total: total };
  }

  function filteredEvents(days, nf) {
    var sp = splitRange(days, nf), out = [];
    sp.eventDays.forEach(function (d) {
      d.events.forEach(function (e) { if (eventPasses(nf, e)) out.push(e); });
    });
    return out;
  }

  function pairList(map) {
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.n - a.n || (a.de + a.a < b.de + b.a ? -1 : 1); });
  }

  // accion -> accion (accion changes only) and persona -> persona (hand-offs).
  function buildMatrices(events) {
    var acc = {}, per = {};
    events.forEach(function (e) {
      if (e.tipo !== 'movimiento') return;
      if (canonAccion(e.deAccion) !== canonAccion(e.aAccion)) {
        var ka = e.deAccion + '\u0001' + e.aAccion;
        acc[ka] = acc[ka] || { de: e.deAccion, a: e.aAccion, n: 0, flowClass: e.flowClass };
        acc[ka].n += 1;
      }
      if (personKey(e.deRecurso) !== personKey(e.aRecurso)) {
        var kp = e.deRecurso + '\u0001' + e.aRecurso;
        per[kp] = per[kp] || { de: e.deRecurso, a: e.aRecurso, n: 0 };
        per[kp].n += 1;
      }
    });
    return { acciones: pairList(acc), personas: pairList(per) };
  }

  function buildFueraDeFlujo(events) {
    var movs = events.filter(function (e) { return e.tipo === 'movimiento'; });
    var lista = movs.filter(function (e) { return CLASES_FUERA_DE_FLUJO.indexOf(e.flowClass) !== -1; });
    var porClase = {};
    CLASES.forEach(function (c) { porClase[c] = 0; });
    movs.forEach(function (e) { if (e.flowClass) bump(porClase, e.flowClass); });
    return {
      lista: lista, fuera: lista.length, movimientos: movs.length,
      tasa: movs.length ? lista.length / movs.length : 0, porClase: porClase
    };
  }

  // Days in an accion: from the event that put the ticket there to the event
  // that took it out; both must be observed inside the range.
  function buildPermanencia(events, nf) {
    var open = {}, byAccion = {};
    events.forEach(function (e) {
      var leaves = e.deAccion != null && (e.tipo === 'salida' ||
        (e.tipo === 'movimiento' && canonAccion(e.deAccion) !== canonAccion(e.aAccion)));
      if (leaves && open[e.id] && open[e.id].accion === canonAccion(e.deAccion)) {
        var o = open[e.id];
        if (has(nf.acciones, o.accion, canonAccion) && (!nf.recursos || has(nf.recursos, o.recurso, personKey))) {
          (byAccion[o.accion] = byAccion[o.accion] || []).push(dayNumber(e.fecha) - dayNumber(o.fecha));
        }
        delete open[e.id];
      } else if (leaves) {
        delete open[e.id];
      }
      var enters = e.aAccion != null && (e.tipo === 'nuevo' ||
        (e.tipo === 'movimiento' && canonAccion(e.deAccion) !== canonAccion(e.aAccion)));
      if (enters) open[e.id] = { accion: canonAccion(e.aAccion), fecha: e.fecha, recurso: e.aRecurso };
    });
    function order(a) { var i = FLUJO_ACCIONES.indexOf(a); return i === -1 ? 999 : i; }
    return Object.keys(byAccion).sort(function (a, b) { return order(a) - order(b) || (a < b ? -1 : 1); })
      .map(function (a) {
        var v = byAccion[a].filter(function (x) { return !isNaN(x); }).sort(function (x, y) { return x - y; });
        var sum = v.reduce(function (s, x) { return s + x; }, 0);
        var mid = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
        return { accion: a, n: v.length, promedio: sum / v.length, mediana: mid, max: v[v.length - 1] };
      }).filter(function (r) { return r.n > 0; });
  }

  // Tickets that moved most (and went backwards most).
  function buildReasignaciones(events) {
    var by = {};
    events.forEach(function (e) {
      if (e.tipo !== 'movimiento') return;
      var t = by[e.id] || (by[e.id] = {
        id: e.id, movimientos: 0, retrocesos: 0, reasignaciones: 0, personas: {},
        cliente: e.cliente, producto: e.producto, proceso: e.proceso, ultimaAccion: null, ultimoRecurso: null
      });
      t.movimientos += 1;
      if (e.flowClass === 'retroceso') t.retrocesos += 1;
      if (e.flowClass === 'reasignacion') t.reasignaciones += 1;
      t.personas[personKey(e.deRecurso)] = true;
      t.personas[personKey(e.aRecurso)] = true;
      t.ultimaAccion = e.aAccion;
      t.ultimoRecurso = e.aRecurso;
    });
    return Object.keys(by).map(function (id) {
      var t = by[id];
      t.personas = Object.keys(t.personas).length;
      return t;
    }).sort(function (a, b) {
      return b.movimientos - a.movimientos || b.retrocesos - a.retrocesos || (a.id < b.id ? -1 : 1);
    }).slice(0, MAX_RANKING);
  }

  // View helper: accion -> accion pairs into a square matrix. Axes follow the
  // official flow order; acciones outside it (if any) are appended sorted.
  // cells[de][a] = { n, flowClass } (flowClass via classifyTransition).
  function layoutAccionMatrix(pairs) {
    var extra = {}, cells = {}, max = 0, total = 0;
    (pairs || []).forEach(function (p) {
      var de = canonAccion(p.de), a = canonAccion(p.a);
      [de, a].forEach(function (x) { if (x && FLUJO_ACCIONES.indexOf(x) === -1) extra[x] = true; });
      var row = cells[de] || (cells[de] = {});
      var cell = row[a] || (row[a] = { n: 0, flowClass: classifyTransition(de, a, null, null) });
      cell.n += p.n;
      if (cell.n > max) max = cell.n;
      total += p.n;
    });
    var axes = FLUJO_ACCIONES.concat(Object.keys(extra).sort());
    return { axes: axes, cells: cells, max: max, total: total };
  }

  // One call for the whole view. `days` = unpacked day records (the API also
  // sends the stored day just before `desde` so inicial is exact).
  function buildFlujo(days, filters) {
    var nf = normalizeFilters(filters);
    var sp = splitRange(days, nf);
    var events = filteredEvents(days, nf);
    var inv = buildInventario(days, nf);
    var fuera = buildFueraDeFlujo(events);
    return {
      rango: {
        desde: sp.inRange.length ? sp.inRange[0].fecha : null,
        hasta: sp.inRange.length ? sp.inRange[sp.inRange.length - 1].fecha : null,
        dias: sp.inRange.length, baseline: sp.baseline ? sp.baseline.fecha : null
      },
      kpis: {
        inicial: inv.total.inicial, llegaron: inv.total.llegaron, salieron: inv.total.salieron,
        final: inv.total.final, neto: inv.total.neto,
        movimientos: fuera.movimientos, fueraDeFlujo: fuera.fuera, tasaFueraDeFlujo: fuera.tasa,
        nuevos: events.filter(function (e) { return e.tipo === 'nuevo'; }).length,
        salidas: events.filter(function (e) { return e.tipo === 'salida'; }).length,
        cierresNormales: events.filter(function (e) { return e.tipo === 'salida' && e.cierreNormal; }).length
      },
      inventario: inv,
      serie: buildSerie(days, nf),
      matrices: buildMatrices(events),
      fueraDeFlujo: fuera,
      permanencia: buildPermanencia(events, nf),
      reasignaciones: buildReasignaciones(events)
    };
  }

  return {
    FLUJO_ACCIONES: FLUJO_ACCIONES, ACCION_ALIASES: ACCION_ALIASES, ACCIONES_CIERRE: ACCIONES_CIERRE,
    CLASES: CLASES, CLASES_FUERA_DE_FLUJO: CLASES_FUERA_DE_FLUJO,
    canonAccion: canonAccion, personKey: personKey, flowIndex: flowIndex,
    classifyTransition: classifyTransition, layoutAccionMatrix: layoutAccionMatrix,
    compactSnapshot: compactSnapshot, packSnapshot: packSnapshot, unpackSnapshot: unpackSnapshot,
    diffSnapshots: diffSnapshots,
    dailyCounts: dailyCounts, summarizeCounts: summarizeCounts, packDay: packDay, unpackDay: unpackDay,
    normalizeFilters: normalizeFilters,
    buildInventario: function (days, f) { return buildInventario(days, normalizeFilters(f)); },
    buildSerie: function (days, f) { return buildSerie(days, normalizeFilters(f)); },
    buildMatrices: function (days, f) { return buildMatrices(filteredEvents(days, normalizeFilters(f))); },
    buildFueraDeFlujo: function (days, f) { return buildFueraDeFlujo(filteredEvents(days, normalizeFilters(f))); },
    buildPermanencia: function (days, f) {
      var nf = normalizeFilters(f);
      return buildPermanencia(filteredEvents(days, nf), nf);
    },
    buildReasignaciones: function (days, f) { return buildReasignaciones(filteredEvents(days, normalizeFilters(f))); },
    buildFlujo: buildFlujo
  };
});
