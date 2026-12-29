(function () {
  'use strict';

  // Shared palette (assets/js/theme.js): window.SOFIA_THEME in the browser,
  // require() under Node so the tests see the same values.
  var THEME = (typeof window !== 'undefined' && window.SOFIA_THEME) || require('./theme.js');

  // Pure data-shaping layer for the ID12086_Tickets_medidor ticket feed.
  // No DOM access anywhere in this file — it runs unmodified in Node (tests,
  // and potentially server-side aggregation later) and in the browser, via
  // the dual export at the bottom (adapted from the reference project's
  // CMI_MAPPER pattern).

  /* ==================== Column alias detection ====================
     The OData feed and the data/sample-tickets.json fixture use the exact
     ID12086_Tickets_medidor column names, but resolving them through a
     small alias table (instead of hardcoding row.Fecha etc. everywhere)
     keeps normalizeTickets() tolerant of minor casing/naming drift without
     needing to touch every call site. */
  var CANONICAL_ALIASES = {
    id: ['id'],
    fecha: ['fecha'],
    accion: ['accion'],
    producto: ['producto'],
    proyecto: ['proyecto'],
    proceso: ['proceso'],
    recursoSoporte: ['recursosoporte'],
    recursoEntregaFinal: ['recursoentregafinal'],
    prioridad: ['prioridaddelservicioans'],
    tiempoEmpleadoEntrega: ['tiempoempleadoentrega'],
    tiempoDeLlamada: ['tiempodellamada'],
    // Not present in the live OData feed as of spec v2 — detected via alias
    // like every other column, so normalizeTickets can tell "column absent"
    // apart from "column present but empty" (see hasClienteColumn()).
    cliente: ['cliente', 'clientenombre', 'nombrecliente', 'client'],
    // Capacidad y Rendimiento fields — raw HH:MM time-of-day strings and the
    // dates that anchor each hour block (see ticketHours()/buildCapacidad()).
    horaCalInicial: ['horacalinicial'],
    horaCalFinal: ['horacalfinal'],
    horaCalInicial3: ['horacalinicial3'],
    horaCalFinal3: ['horacalfinal3'],
    fechaSoporteInicial: ['fechasoporteinicial'],
    fechaEntregaInicial: ['fechaentregainicial'],
    // Tickets Activos fields (spec v3). recursoAccion/estado always exist in
    // the feed (regular alias resolution, like producto/proceso above).
    // requerimientoOpcion does NOT exist yet in either the live feed or the
    // sample fixture -- detected the same way as `cliente` above, so
    // normalizeTickets can tell "column absent" (-> null on every ticket)
    // apart from "column present but empty" (-> 'Sin requerimiento').
    recursoAccion: ['recursoaccion'],
    estado: ['estado', 'activo', 'estadoticket'],
    requerimientoOpcion: ['requerimientoopcion', 'requerimiento', 'opcion', 'opciones'],
    // Segundo Nivel de Atención fields. Neither exists yet in the live feed
    // nor in the sample fixture (verified against data/sample-tickets.json's
    // 21 columns) -- detected the same absent-column way as cliente/
    // requerimientoOpcion above, so buildSegundoNivel can degrade gracefully
    // instead of rendering a misleading empty donut / blank table column.
    diagnostico: ['diagnostico'],
    asunto: ['asunto']
  };

  // Strips accents before the alphanumeric filter so an accented alias
  // (e.g. "Recurso_Acción") normalizes to the same key as its unaccented
  // spelling ("Recurso_Accion") instead of losing the accented letter
  // entirely -- stripDiacritics is defined further down but hoisted within
  // this module's IIFE scope, so it's available here at call time.
  function normKey(s) {
    return stripDiacritics(String(s || '')).toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  // Encuentra una columna cuyo nombre normalizado calce con alguno de los
  // alias dados: primero coincidencia exacta, luego "uno contiene al otro".
  function findAliasColumn(sampleRow, aliases, keysArg) {
    if (!sampleRow || !aliases || !aliases.length) return null;
    var keys = keysArg || Object.keys(sampleRow);
    var hit = keys.find(function (k) { return aliases.indexOf(normKey(k)) !== -1; });
    if (!hit) {
      hit = keys.find(function (k) {
        var nk = normKey(k);
        return aliases.some(function (a) { return nk.indexOf(a) !== -1 || a.indexOf(nk) !== -1; });
      });
    }
    return hit || null;
  }

  function detectColumns(sampleRow) {
    if (!sampleRow) return null;
    var keys = Object.keys(sampleRow);
    var lookup = {};
    Object.keys(CANONICAL_ALIASES).forEach(function (field) {
      var hit = findAliasColumn(sampleRow, CANONICAL_ALIASES[field], keys);
      if (hit) lookup[field] = hit;
    });
    return lookup;
  }

  /* ==================== Safe date parsing ====================
     Handles the three shapes this feed can produce: OData v2 "/Date(ms)/",
     ISO "YYYY-MM-DDTHH:MM:SS", and "DD/MM/YYYY". Deliberately never falls
     back to `new Date(rawString)`: that constructor is locale/engine
     dependent for ambiguous strings and, critically, parsing a date-only
     ISO string like "2026-03-01" with it produces a LOCAL midnight, which in
     any UTC-negative timezone reads back as Feb 28 — shifting day 1 of the
     month into the previous month. Building explicitly via Date.UTC(...) and
     reading back with the UTC getters avoids that entirely. */
  function parseFecha(raw) {
    if (raw == null) return null;
    var s = String(raw).trim();
    if (!s) return null;

    var odataMatch = s.match(/\/Date\((-?\d+)\)\//i);
    if (odataMatch) return new Date(parseInt(odataMatch[1], 10));

    var isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (isoMatch) {
      var y = parseInt(isoMatch[1], 10);
      var mo = parseInt(isoMatch[2], 10);
      var d = parseInt(isoMatch[3], 10);
      if (mo < 1 || mo > 12) return null;
      var hh = isoMatch[4] ? parseInt(isoMatch[4], 10) : 0;
      var mm = isoMatch[5] ? parseInt(isoMatch[5], 10) : 0;
      var ss = isoMatch[6] ? parseInt(isoMatch[6], 10) : 0;
      return new Date(Date.UTC(y, mo - 1, d, hh, mm, ss));
    }

    var dmyMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (dmyMatch) {
      var d2 = parseInt(dmyMatch[1], 10);
      var m2 = parseInt(dmyMatch[2], 10);
      var y2 = parseInt(dmyMatch[3], 10);
      if (m2 < 1 || m2 > 12) return null;
      return new Date(Date.UTC(y2, m2 - 1, d2));
    }

    return null;
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function monthKey(date) {
    if (!date) return null;
    return date.getUTCFullYear() + '-' + pad2(date.getUTCMonth() + 1);
  }

  /* ==================== Text normalization ==================== */

  function fillOrDefaultText(v, fallback) {
    if (v == null) return fallback;
    var s = String(v).trim();
    return s === '' ? fallback : s;
  }

  function fillOrDefault(v) {
    return fillOrDefaultText(v, 'Sin dato');
  }

  // Estado comes in as either a number (1, 2) or a numeric string ("1",
  // "2") depending on the feed -- normalized once here to a plain number so
  // every consumer (buildActivos' universe filter) can compare with ===
  // instead of re-deriving this coercion. Unparseable/absent -> null.
  function parseEstado(raw) {
    if (raw == null) return null;
    var s = String(raw).trim();
    if (s === '') return null;
    var n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  // Title-Cases a name so duplicate-cased values from the feed
  // (e.g. "PAOLA ANDREA MACIAS ROJAS" vs "Paola Andrea Macias Rojas") merge
  // into a single grouping key. Uses locale-aware case conversion so
  // accented characters (á, é, í, ó, ú, ñ) round-trip correctly.
  function toTitleCase(s) {
    s = String(s || '').trim();
    if (!s) return '';
    return s.toLowerCase().split(/\s+/).map(function (w) {
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(' ');
  }

  // initialsFromName("Marlon Hernando Serna Loaiza") -> "MS": primer nombre +
  // PRIMER apellido, siguiendo la convención colombiana de los recursos de
  // este feed (nombre1 nombre2 apellido1 apellido2), no el último apellido.
  // Por eso 4+ palabras toman words[0] + words[2].
  //   4+ palabras -> words[0] + words[2]  ("Laura Sofia Bello Cabrera" -> LB)
  //   2-3 palabras -> words[0] + words[1] (1 nombre + apellidos)
  //   1 palabra    -> sus dos primeras letras
  //   vacío        -> "?" (placeholders como "Sin recurso" igual dibujan algo)
  // Preserva acentos (mayúsculas locale-aware), igual que toTitleCase arriba.
  function initialsFromName(raw) {
    var words = String(raw || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    var surname = words.length >= 4 ? words[2] : words[1];
    return (words[0].charAt(0) + surname.charAt(0)).toUpperCase();
  }

  function normalizeRecurso(raw) {
    var s = fillOrDefault(raw);
    return s === 'Sin dato' ? s : toTitleCase(s);
  }

  // Client names are organisations, not people: Title Case would mangle
  // acronyms ("E.S.P." -> "E.s.p."), so case variants of the same client
  // ("Universidad de la Amazonia" / "UNIVERSIDAD DE LA AMAZONIA") merge by
  // upper-casing instead, with internal whitespace collapsed. Accents are
  // kept: they can distinguish real entities in this feed.
  // Spelling variants of the same client that upper-casing alone cannot
  // merge. Keys are the already upper-cased/whitespace-collapsed feed value,
  // values the canonical display name. Business-confirmed entries only:
  // add a row here when the BPM introduces another spelling, never guess.
  var CLIENTE_ALIASES = {
    'E.S.P. HIDROELÉCTRICA ITUANGO S.A. - HIDROITUANGO S.A. E.S.P': 'HIDROELÉCTRICA ITUANGO S.A. E.S.P.'
  };

  function normalizeCliente(raw) {
    var s = fillOrDefaultText(raw, 'Sin cliente');
    if (s === 'Sin cliente') return s;
    var upper = s.replace(/\s+/g, ' ').toUpperCase();
    return CLIENTE_ALIASES[upper] || upper;
  }

  // Strips combining diacritical marks (the accent, not the base letter) so
  // "María" and "Maria" compare equal. NFD splits each accented character
  // into base+mark, then the U+0300-U+036F range (Unicode's "Combining
  // Diacritical Marks" block) is dropped.
  function stripDiacritics(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function recursoGroupKey(titleCasedName) {
    return stripDiacritics(titleCasedName).toLowerCase();
  }

  // Team list (user list, 2026-10-02). No longer restricts Capacidad y
  // Rendimiento (its Recursos filter offers every resource); it still scopes
  // the Dashboard central's "Top recursos de Primer Nivel".
  var CAP_CARD_RECURSOS = [
    'Marlon Hernando Serna Loaiza',
    'Lina María Peralta Montealegre',
    'Edwin Yitzjak Campos Pisso',
    'Jaiber Mauricio Torrente Quintero',
    'Jhonatan Steven Baicue Bolivar',
    'Jorge Enrique Borrero Libreros',
    'Xiomara Lizeth Naranjo Pascuas',
    'Heidy Herman Osorio Chavez',
    'Laura Sofia Bello Cabrera',
    'Jaider David Ramirez Lozada',
    'Paola Andrea Macias Rojas',
    'David Ricardo Salazar Rodríguez'
  ];


  // Keeps only the porRecurso rows whose recurso is in allowList. Matched on
  // recursoGroupKey (accent/case-insensitive), the same key that fuses name
  // variants across sources, so "Rodríguez"/"Rodriguez" or an all-caps
  // spelling in the feed still match the list. An empty/missing allowList
  // keeps every row.
  function filterRecursosByList(rows, allowList) {
    rows = Array.isArray(rows) ? rows : [];
    if (!Array.isArray(allowList) || !allowList.length) return rows;
    return rows.filter(function (r) { return isRecursoInList(r.recurso, allowList); });
  }

  // Same accent/case-insensitive match as filterRecursosByList, for a bare
  // name (filter options). An empty/missing list matches all.
  function isRecursoInList(name, allowList) {
    if (!Array.isArray(allowList) || !allowList.length) return true;
    var key = recursoGroupKey(toTitleCase(name));
    return allowList.some(function (n) { return recursoGroupKey(toTitleCase(n)) === key; });
  }

  // Capacidad's default Recursos selection (initial load and "Limpiar"). The
  // user can tick/untick any resource afterwards.
  var CAP_DEFAULT_RECURSOS = [
    'Lina María Peralta Montealegre',
    'Xiomara Lizeth Naranjo Pascuas',
    'Edwin Yitzjak Campos Pisso',
    'Marlon Hernando Serna Loaiza',
    'Jaiber Mauricio Torrente Quintero',
    'Jaider David Ramirez Lozada',
    'Anyela Fabriny Villegas Lozano',
    'Diego Armando Villamizar Benitez',
    'Jonathan David Chambo Mallungo'
  ];

  // Lower-cased, accent-free, single-spaced text: the common key for every
  // accent/case-insensitive comparison and search in the filters.
  function normalizeSearchText(s) {
    return stripDiacritics(s).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  // True when `query` is empty or a substring of `text`, ignoring accents and case.
  function textMatchesQuery(text, query) {
    var q = normalizeSearchText(query);
    return !q || normalizeSearchText(text).indexOf(q) !== -1;
  }

  // Picks the names that match a default entry exactly or partially (one
  // contains the other), ignoring accents and case. Empty names never match.
  function pickDefaultRecursos(names, defaults) {
    names = Array.isArray(names) ? names : [];
    var keys = (Array.isArray(defaults) ? defaults : []).map(normalizeSearchText).filter(Boolean);
    return names.filter(function (name) {
      var k = normalizeSearchText(name);
      return k && keys.some(function (d) { return k === d || k.indexOf(d) !== -1 || d.indexOf(k) !== -1; });
    });
  }

  // Per-row Title Case only merges pure case differences ("PAOLA X" vs
  // "Paola X"). It does NOT merge accent variants of the same person
  // ("María" vs "Maria"), which the feed genuinely contains for the same
  // recurso. This groups every Title-Cased name by its diacritic-stripped,
  // lower-cased key and rewrites every ticket to the MOST FREQUENT variant
  // within that group — so "Lina María Peralta" (1 row) and "Lina Maria
  // Peralta" (2 rows) become a single "Lina Maria Peralta" resource.
  // Deliberately narrow: this only strips accents, so real typos ("Villrreal"
  // vs "Villarreal" — differ by more than an accent) are correctly left
  // as distinct resources, not silently merged.
  function resolveRecursoDisplayNames(titleCasedNames) {
    var counts = {}; // groupKey -> { variant: count }
    titleCasedNames.forEach(function (name) {
      if (!name || name === 'Sin dato') return;
      var key = recursoGroupKey(name);
      if (!counts[key]) counts[key] = {};
      counts[key][name] = (counts[key][name] || 0) + 1;
    });
    var winners = {};
    Object.keys(counts).forEach(function (key) {
      var variants = counts[key];
      var best = null, bestCount = -1;
      // Sorted iteration keeps the winner pick deterministic on a count tie.
      Object.keys(variants).sort().forEach(function (variant) {
        if (variants[variant] > bestCount) { best = variant; bestCount = variants[variant]; }
      });
      winners[key] = best;
    });
    return function resolve(name) {
      if (!name || name === 'Sin dato') return name;
      return winners[recursoGroupKey(name)];
    };
  }

  // Capacidad multi-fuente (capacidad-multi-fuente-odata.md): resolves
  // accent/casing variants across the UNION of tickets' recursoSoporte and
  // the 4 extra OData sources' own recurso values (Tarea/Tarea con
  // Revisión/Seguimiento Cliente/Capacitación — see data-sources.js), so
  // "Juan Perez" from one source and "Juan Pérez" from another fuse into the
  // same consultant instead of becoming two separate rows. Returns null when
  // there are no extraRows, so buildCapacidad/buildRecursoTickets can skip
  // re-resolving tickets that normalizeTickets already fused once — keeps
  // the 2-arg / no-extra-sources call path byte-identical to its
  // pre-multi-fuente behavior.
  function buildExtraSourcesResolver(tickets, extraRows) {
    if (!extraRows || !extraRows.length) return null;
    var allNames = tickets.map(function (t) { return t.recursoSoporte; })
      .concat(extraRows.map(function (r) { return r.recurso; }));
    var resolve = resolveRecursoDisplayNames(allNames);
    return function (raw) { return resolve(raw) || raw; };
  }

  // Prioridad_del_Servicio_ANS values look like
  // "3-Prioritario (Atendido en 16 horas hábiles)" or
  // "10-Visita / Implementación (Programación)" — group by the leading
  // "<number>-<word>" token (stops at the first space or opening paren),
  // which is what distinguishes the 11 raw variants into a handful of
  // priority tiers.
  function groupPrioridad(raw) {
    var s = String(raw || '').trim();
    if (!s) return 'Sin dato';
    var m = s.match(/^(\d+)-([^\s(]+)/);
    return m ? (m[1] + '-' + m[2]) : s;
  }

  /* ==================== Categorical palette ====================
     Warm Spring categorical order (theme.js), fixed and never cycled; the
     seventh and later products fold into the neutral "Otros" color. */
  var PRODUCTO_COLORS = THEME.categorical.slice();
  var PRODUCTO_COLOR_OTROS = THEME.other;

  /* ==================== normalizeTickets ==================== */

  // Busca una columna cuyo nombre normalizado contenga TODAS las palabras de
  // `must` y ninguna de `not` (p. ej. "Fecha Inicial Diagnostico Calidad" ->
  // ['fecha','diagnostico','calidad'] sin 'final'). Tolera guiones bajos,
  // tildes y el orden de las palabras.
  function findColumnByTokens(sampleRow, must, not) {
    if (!sampleRow) return null;
    not = not || [];
    return Object.keys(sampleRow).find(function (k) {
      var nk = normKey(k);
      return must.every(function (w) { return nk.indexOf(w) !== -1; }) &&
        !not.some(function (w) { return nk.indexOf(w) !== -1; });
    }) || null;
  }

  function normalizeTickets(rows) {
    if (!Array.isArray(rows) || !rows.length) return [];
    var cols = detectColumns(rows[0]) || {};
    // Fechas por acción (Dashboard central): pueden no existir en la muestra.
    var fechaCalidadCol = findColumnByTokens(rows[0], ['fecha', 'diagnostico', 'calidad'], ['final', 'recurso']);
    var fechaDevCol = findColumnByTokens(rows[0], ['fecha', 'dev'], ['final', 'recurso']);
    var fechaSolucionCol = findColumnByTokens(rows[0], ['fecha', 'revision', 'solucion'], ['final', 'recurso']);
    var fechaSoporteFinalCol = findColumnByTokens(rows[0], ['fecha', 'soporte', 'final']);
    var fechaEntregaFinalCol = findColumnByTokens(rows[0], ['fecha', 'entrega', 'final']);

    function col(field, fallbackKey) {
      return cols[field] || fallbackKey;
    }

    // `Minutos` (minutes spent on the ticket) backs the "Promedio de Minutos"
    // series and KPI. Matched by EXACT normalized name (not CANONICAL_ALIASES,
    // whose "one contains the other" fallback could pick a different column). Absent column -> undefined on every ticket (lets
    // buildTicketStatsPorRecurso tell "no column" from "column, no value");
    // present but empty/unparseable -> null, which the average skips (like
    // Power BI's Promedio, which ignores blanks).
    var minutosCol = Object.keys(rows[0]).find(function (k) { return normKey(k) === 'minutos'; }) || null;

    var tickets = rows.map(function (row) {
      var fechaRaw = row[col('fecha', 'Fecha')];
      var fecha = parseFecha(fechaRaw);
      var accionRaw = row[col('accion', 'Accion')];
      var recursoRaw = row[col('recursoSoporte', 'Recurso_Soporte')];
      var prioridadRaw = row[col('prioridad', 'Prioridad_del_Servicio_ANS')];

      // Block 1 is dated by Fecha_Soporte_Inicial. Block 3 is dated by
      // Fecha_Entrega_Inicial, falling back to Fecha_Soporte_Inicial, then
      // Fecha — resolved once here so ticketHours()/buildCapacidad() never
      // duplicate this fallback chain.
      var fechaSoporteInicial = parseFecha(row[col('fechaSoporteInicial', 'Fecha_Soporte_Inicial')]);
      var fechaEntregaInicial = parseFecha(row[col('fechaEntregaInicial', 'Fecha_Entrega_Inicial')]);

      // Cliente: the live feed doesn't have this column today. `cols.cliente`
      // is only set when detectColumns() actually found it in this dataset's
      // first row, so `cliente` is either "always a string" or "always null"
      // across the whole ticket list — never a mix — which is exactly what
      // hasClienteColumn() checks for.
      var clienteCol = cols.cliente;

      // requerimientoOpcion: same absent-column detection as Cliente above
      // (this column doesn't exist yet in the live feed or the sample
      // fixture) -- the Tickets Activos filter hides itself when this is
      // null on every ticket.
      var requerimientoCol = cols.requerimientoOpcion;

      // Same absent-column detection for Segundo Nivel de Atención's own
      // fields -- see the CANONICAL_ALIASES comment above.
      var diagnosticoCol = cols.diagnostico;
      var asuntoCol = cols.asunto;

      return {
        id: row[col('id', 'ID')],
        fecha: fecha,
        mesKey: fecha ? monthKey(fecha) : null,
        accion: fillOrDefault(accionRaw),
        accionNorm: String(accionRaw || '').trim().toUpperCase(),
        producto: fillOrDefault(row[col('producto', 'Producto')]),
        proyecto: fillOrDefault(row[col('proyecto', 'Proyecto')]),
        proceso: fillOrDefault(row[col('proceso', 'Proceso')]),
        recursoSoporte: normalizeRecurso(recursoRaw),
        recursoEntregaFinal: fillOrDefault(row[col('recursoEntregaFinal', 'Recurso_Entrega_Final')]),
        prioridad: groupPrioridad(prioridadRaw),
        prioridadRaw: fillOrDefault(prioridadRaw),
        tiempoEmpleadoEntrega: fillOrDefault(row[col('tiempoEmpleadoEntrega', 'Tiempo_empleado_entrega')]),
        tiempoDeLlamada: fillOrDefault(row[col('tiempoDeLlamada', 'Tiempo_de_llamada')]),
        minutos: minutosCol ? parseTiempoLlamada(row[minutosCol]) : undefined,
        // Raw HH:MM strings (or null) — kept un-normalized (not "Sin dato")
        // because ticketHours() needs to distinguish "absent" from a real value.
        horaCalInicial: row[col('horaCalInicial', 'Hora_Cal_Inicial')] != null ? row[col('horaCalInicial', 'Hora_Cal_Inicial')] : null,
        horaCalFinal: row[col('horaCalFinal', 'Hora_Cal_Final')] != null ? row[col('horaCalFinal', 'Hora_Cal_Final')] : null,
        horaCalInicial3: row[col('horaCalInicial3', 'Hora_Cal_Inicial_3')] != null ? row[col('horaCalInicial3', 'Hora_Cal_Inicial_3')] : null,
        horaCalFinal3: row[col('horaCalFinal3', 'Hora_Cal_Final_3')] != null ? row[col('horaCalFinal3', 'Hora_Cal_Final_3')] : null,
        fechaBloque1: fechaSoporteInicial,
        fechaBloque3: fechaEntregaInicial || fechaSoporteInicial || fecha,
        // Un-fallback-chained copies of the same two dates, for filters that
        // need the exact column value (Tickets Activos date-range filters)
        // rather than ticketHours()'s block-dating fallback chain.
        fechaSoporteInicial: fechaSoporteInicial,
        fechaEntregaInicial: fechaEntregaInicial,
        cliente: clienteCol ? normalizeCliente(row[clienteCol]) : null,
        recursoAccion: fillOrDefaultText(row[col('recursoAccion', 'Recurso_Accion')], 'Sin recurso'),
        estado: parseEstado(row[col('estado', 'Estado')]),
        requerimientoOpcion: requerimientoCol ? fillOrDefaultText(row[requerimientoCol], 'Sin requerimiento') : null,
        diagnostico: diagnosticoCol ? fillOrDefaultText(row[diagnosticoCol], 'Sin diagnóstico') : null,
        asunto: asuntoCol ? fillOrDefaultText(row[asuntoCol], 'Sin asunto') : null,
        // undefined = columna ausente en el feed; null = columna sin valor.
        fechaCalidadInicial: fechaCalidadCol ? parseFecha(row[fechaCalidadCol]) : undefined,
        fechaDevInicial: fechaDevCol ? parseFecha(row[fechaDevCol]) : undefined,
        fechaSolucionInicial: fechaSolucionCol ? parseFecha(row[fechaSolucionCol]) : undefined,
        fechaSoporteFinal: fechaSoporteFinalCol ? parseFecha(row[fechaSoporteFinalCol]) : null,
        fechaEntregaFinal: fechaEntregaFinalCol ? parseFecha(row[fechaEntregaFinalCol]) : null
      };
    });

    // Second pass: merge accent-variant spellings of the same resource (see
    // resolveRecursoDisplayNames) — needs the full per-row Title-Cased list
    // before it can decide which variant is most frequent.
    var resolveRecurso = resolveRecursoDisplayNames(tickets.map(function (t) { return t.recursoSoporte; }));
    tickets.forEach(function (t) { t.recursoSoporte = resolveRecurso(t.recursoSoporte); });

    return tickets;
  }

  // True when the dataset's Cliente column was detected (see normalizeTickets
  // above) — the UI uses this to disable the Cliente filter and show a help
  // message instead of a select with no real options.
  function hasClienteColumn(tickets) {
    return Array.isArray(tickets) && tickets.some(function (t) { return t.cliente !== null; });
  }

  /* ==================== buildResumen (rediseño) ====================
     Reemplazo completo del buildResumen anterior — ver
     odd/tasks/resumen-rediseno.md y el spec JSON pegado por el usuario.
     Aggregates everything the redesigned Resumen view needs from a
     normalized ticket list + optional filters:
       { fechaDesde, fechaHasta, periodo, proceso, producto }
       - fechaDesde/fechaHasta ("Rango de Fechas"): inclusive day range over
         ticket.fecha (asUTCDate/toUTCDateOnly, same day-granularity compare
         buildActivos' outsideRange already uses).
       - periodo ("Periodos", 'YYYY-MM'): independent month filter over the
         same ticket.fecha. Combined with fechaDesde/fechaHasta via AND — if
         both are set, the range further narrows the chosen month.
       - proceso/producto: exact match, 'all'/falsy = no filter.
     Every one of the 4 KPI cards below applies ONLY its own condition on
     top of this shared filtered universe — never another card's condition
     (confirmed with the user: calidad/implementacion/mantenimiento do NOT
     also require estado===1, that gate belongs to the activos card alone). */

  // ACTIVOS_CALIDAD_ACCIONES/SEGUNDO_NIVEL_ACCIONES are defined further down
  // this file (module-scope `var`, hoisted within the IIFE) — referenced
  // here by buildResumen's calidad card / topRecursosSegundoNivel so the
  // "Calidad"/"Segundo Nivel" action buckets stay defined in exactly one
  // place, reused by Primer Nivel de Atención, Segundo Nivel de Atención and
  // this view alike.

  // Proceso values in the feed are Title Case with accents ("Implementación",
  // "Mantenimiento"), not the spec's uppercase/no-accent literals
  // (IMPLEMENTACION, MANTENIMIENTO) — normalize both sides the same way
  // before comparing.
  function procesoNorm(raw) {
    return stripDiacritics(String(raw || '')).toUpperCase();
  }

  var RESUMEN_CARD_DEFS = [
    { id: 'activos', title: 'Total Tickets Activos', test: function (t) { return t.estado === 1; } },
    { id: 'calidad', title: 'Tickets en Calidad', test: function (t) { return ACTIVOS_CALIDAD_ACCIONES.indexOf(t.accionNorm) !== -1; } },
    { id: 'implementacion', title: 'Total Tickets Implementación', test: function (t) { return procesoNorm(t.proceso) === 'IMPLEMENTACION'; } },
    { id: 'mantenimiento', title: 'Total Tickets Mantenimiento', test: function (t) { return procesoNorm(t.proceso) === 'MANTENIMIENTO'; } }
  ];

  function buildResumen(tickets, filters) {
    filters = filters || {};
    tickets = Array.isArray(tickets) ? tickets : [];

    var hasCliente = hasClienteColumn(tickets);

    var dateFrom = filters.fechaDesde ? asUTCDate(filters.fechaDesde) : null;
    var dateTo = filters.fechaHasta ? asUTCDate(filters.fechaHasta) : null;
    var periodoYear = null, periodoMonth = null;
    if (filters.periodo && filters.periodo !== 'all') {
      var periodoParts = String(filters.periodo).split('-');
      periodoYear = parseInt(periodoParts[0], 10);
      periodoMonth = parseInt(periodoParts[1], 10);
    }

    // Day-granularity range compare (both ends truncated to UTC midnight),
    // same pattern buildActivos' own outsideRange() uses, AND-ed against the
    // independent Periodo month filter.
    function outsideResumenFilters(t) {
      if (dateFrom || dateTo) {
        if (!t.fecha) return true;
        var day = toUTCDateOnly(t.fecha).getTime();
        if (dateFrom && day < dateFrom.getTime()) return true;
        if (dateTo && day > dateTo.getTime()) return true;
      }
      if (periodoYear != null) {
        if (!t.fecha || t.fecha.getUTCFullYear() !== periodoYear || (t.fecha.getUTCMonth() + 1) !== periodoMonth) return true;
      }
      return false;
    }

    var filtered = tickets.filter(function (t) {
      if (outsideResumenFilters(t)) return false;
      if (filters.proceso && filters.proceso !== 'all' && t.proceso !== filters.proceso) return false;
      if (filters.producto && filters.producto !== 'all' && t.producto !== filters.producto) return false;
      return true;
    });

    // Every month present in the filtered universe -- shared x-axis for all
    // 4 sparklines, so they stay comparable to one another.
    var monthsSet = {};
    filtered.forEach(function (t) { if (t.mesKey) monthsSet[t.mesKey] = true; });
    var months = Object.keys(monthsSet).sort();

    var cards = RESUMEN_CARD_DEFS.map(function (def) {
      var matches = filtered.filter(def.test);
      var monthCounts = {};
      matches.forEach(function (t) { if (t.mesKey) monthCounts[t.mesKey] = (monthCounts[t.mesKey] || 0) + 1; });
      return {
        id: def.id,
        title: def.title,
        count: matches.length,
        monthlySeries: months.map(function (m) { return { mesKey: m, count: monthCounts[m] || 0 }; })
      };
    });

    // chart_top_clients: dimensión cliente, top 10 -- degrada a [] (con
    // hasCliente:false) cuando la columna Cliente no existe en el feed,
    // mismo patrón que buildActivos/buildSegundoNivel (hasClienteColumn()).
    var clienteCount = {};
    if (hasCliente) filtered.forEach(function (t) { clienteCount[t.cliente] = (clienteCount[t.cliente] || 0) + 1; });
    var topClientes = hasCliente
      ? sortedCounts(clienteCount).slice(0, 10).map(function (e) { return { label: e.label, count: e.value }; })
      : [];

    // chart_top_tier_2_agents: dimensión recursoSoporte (tal como pide el
    // spec, no recursoAccion), universo restringido a SEGUNDO_NIVEL_ACCIONES.
    var tier2Count = {};
    filtered.forEach(function (t) {
      if (SEGUNDO_NIVEL_ACCIONES.indexOf(t.accionNorm) === -1) return;
      tier2Count[t.recursoSoporte] = (tier2Count[t.recursoSoporte] || 0) + 1;
    });
    var topRecursosSegundoNivel = sortedCounts(tier2Count).slice(0, 10).map(function (e) { return { label: e.label, count: e.value }; });

    return {
      cards: cards,
      hasCliente: hasCliente,
      topClientes: topClientes,
      topRecursosSegundoNivel: topRecursosSegundoNivel
    };
  }

  /* ==================== Capacidad y Rendimiento ====================
     configuracion_jornada / logica_calculo_metricas / umbrales_semaforo from
     data.json, copied verbatim into these two constants so the numbers live
     in exactly one place — every calculation below derives from JORNADA/
     UMBRALES instead of repeating literals. */

  // Business rule (2026-10-02): connections are scheduled Mon-Fri 08:00-12:00
  // and 14:00-17:00 = 7 h per resource per working day. The rest of the
  // working day is NOT part of the base capacity:
  //   - Mon-Thu: 12:00-12:50 and 17:00-17:30
  //   - Fri:     12:00-12:50 (the day ends at 17:00)
  // Those "franjas de trámite" are kept for the resource to finish pending
  // connection work, escalate to the second level and run tests. When an
  // activity (ticket block, Tarea, Tarea con Revisión, Seguimiento Cliente,
  // Capacitación) IS scheduled inside one of them, its overlapping hours are
  // ADDED to that resource's Capacidad Instalada (see tramiteOverlapHours).
  var JORNADA = {
    lunesAJueves: {
      capacidadNetaAgendableHoras: 7.0,
      franjasTramite: [{ inicio: 12, fin: 12 + 50 / 60 }, { inicio: 17, fin: 17.5 }]
    },
    viernes: {
      capacidadNetaAgendableHoras: 7.0,
      franjasTramite: [{ inicio: 12, fin: 12 + 50 / 60 }]
    }
  };

  // badgeClass values are semaforo CSS classes (app.css .badge-*); colorBadge comes
  // from the shared status palette (theme.js).
  var UMBRALES = [
    { estado: 'Alta Disponibilidad', rangoMin: 0, rangoMax: 69.99, colorBadge: THEME.status.info.color, badgeClass: 'badge-info', descripcion: 'El recurso cuenta con espacio libre suficiente para nuevas asignaciones' },
    { estado: 'Óptimo', rangoMin: 70.0, rangoMax: 85.0, colorBadge: THEME.status.ok.color, badgeClass: 'badge-ok', descripcion: 'Rango ideal de ocupación operativa' },
    { estado: 'Límite', rangoMin: 85.01, rangoMax: 100.0, colorBadge: THEME.status.warn.color, badgeClass: 'badge-warn', descripcion: 'Capacidad casi completada, riesgo de saturación ante nuevos requerimientos' },
    { estado: 'Saturado', rangoMin: 100.01, rangoMax: null, colorBadge: THEME.status.bad.color, badgeClass: 'badge-bad', descripcion: 'Horas asignadas exceden la capacidad neta disponible del periodo' }
  ];

  function round4(n) {
    return Math.round((n + Number.EPSILON) * 10000) / 10000;
  }

  // "HH:MM" -> decimal hours. No format tolerance beyond that shape — the
  // feed only ever emits "HH:MM" or null for these columns.
  function parseHHMM(raw) {
    if (raw == null) return null;
    // Excel exports give "HH:MM"; the live OData feed gives "HH:MM:SS".
    var m = String(raw).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return null;
    return parseInt(m[1], 10) + parseInt(m[2], 10) / 60 + (m[3] ? parseInt(m[3], 10) / 3600 : 0);
  }

  // Tiempo_de_llamada -> minutes. The live feed is mostly a plain-minutes
  // string ('60', '120', '180'), but ~1.5% of rows spell it out as free text
  // ('1 Hora', '2 Horas', 'N min'). Anything else (including '', null, and
  // the normalizeTickets 'Sin dato' fallback) is unparseable -> null, which
  // callers treat as "no value" for that ticket.
  function parseTiempoLlamada(raw) {
    if (raw == null) return null;
    var s = String(raw).trim();
    if (!s || s === 'Sin dato') return null;
    var numMatch = s.match(/^(\d+(?:\.\d+)?)$/);
    if (numMatch) return parseFloat(numMatch[1]);
    var horaMatch = s.match(/^(\d+(?:\.\d+)?)\s*Hora/i);
    if (horaMatch) return parseFloat(horaMatch[1]) * 60;
    var minMatch = s.match(/^(\d+(?:\.\d+)?)\s*min/i);
    if (minMatch) return parseFloat(minMatch[1]);
    return null;
  }

  // tramiteOverlapHours(date, start, end): hours of the [start, end] block
  // (decimal hours of day) that fall inside that weekday's franjas de
  // trámite. 0 on weekends/holidays, with no date, or with no times.
  function tramiteOverlapHours(date, start, end) {
    if (!date || start == null || end == null || !(end > start)) return 0;
    var d = asUTCDate(date);
    if (!d) return 0;
    var dow = d.getUTCDay();
    if (dow === 0 || dow === 6 || colombianHolidays(d.getUTCFullYear()).has(isoDate(d))) return 0;
    var franjas = dow === 5 ? JORNADA.viernes.franjasTramite : JORNADA.lunesAJueves.franjasTramite;
    var h = 0;
    franjas.forEach(function (f) { h += Math.max(0, Math.min(end, f.fin) - Math.max(start, f.inicio)); });
    return round4(h);
  }

  function blockHours(startRaw, endRaw) {
    var start = parseHHMM(startRaw);
    var end = parseHHMM(endRaw);
    if (start == null || end == null) return null;
    if (end <= start) return null;
    return round4(end - start);
  }

  // ticketHours(ticket): ticket is a normalized ticket (from
  // normalizeTickets), so block 1 is already dated by fechaBloque1 and
  // block 3 by fechaBloque3 (Fecha_Entrega_Inicial -> Fecha_Soporte_Inicial
  // -> Fecha fallback, resolved once in normalizeTickets). A block only
  // counts when both ends are present and end > start; everything else
  // contributes 0, matching the many rows with no logged hours at all.
  function ticketHours(ticket) {
    var blocks = [];
    var h1 = blockHours(ticket.horaCalInicial, ticket.horaCalFinal);
    if (h1 != null) blocks.push({ date: ticket.fechaBloque1 || null, hours: h1, start: parseHHMM(ticket.horaCalInicial), end: parseHHMM(ticket.horaCalFinal) });
    var h3 = blockHours(ticket.horaCalInicial3, ticket.horaCalFinal3);
    if (h3 != null) blocks.push({ date: ticket.fechaBloque3 || null, hours: h3, start: parseHHMM(ticket.horaCalInicial3), end: parseHHMM(ticket.horaCalFinal3) });
    var total = round4(blocks.reduce(function (s, b) { return s + b.hours; }, 0));
    return { total: total, blocks: blocks };
  }

  function toUTCDateOnly(d) {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }

  function localTodayAsUTC(d) {
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  }

  // Accepts a Date, an ISO/DD-MM-YYYY string (via parseFecha), or a plain
  // "YYYY-MM-DD" <input type="date"> value (also matched by parseFecha's ISO
  // branch since the time part is optional).
  function asUTCDate(v) {
    if (v == null) return null;
    if (v instanceof Date) return isNaN(v.getTime()) ? null : toUTCDateOnly(v);
    var parsed = parseFecha(v);
    return parsed ? toUTCDateOnly(parsed) : null;
  }

  function pad2b(n) { return String(n).padStart(2, '0'); }
  function isoDate(d) { return d.getUTCFullYear() + '-' + pad2b(d.getUTCMonth() + 1) + '-' + pad2b(d.getUTCDate()); }

  /* ==================== Colombian public holidays (Ley Emiliani) ====================
     Pure algorithm, no API/network — reglas_calendario_laboral in data.json.
     Three kinds of holiday, by how their date is fixed:
       - Fixed: same calendar date every year, never moved.
       - "Emiliani" (Ley 51 de 1983): a fixed calendar date, but the holiday
         is actually OBSERVED on the following Monday (or that same date, if
         it already falls on a Monday).
       - Easter-based: an offset in days from Easter Sunday. Three of these
         (Ascensión, Corpus Christi, Sagrado Corazón) are ALSO Emiliani-moved
         in the civil calendar, but the offsets below (+43/+64/+71) are
         already the final Monday-observed offsets — not the canonical
         liturgical ones (+39/+60/+68) — so no extra moveToMonday() step is
         needed for those three; see the "easterSunday computes..." test for
         how the offsets were derived against the known 2026 holiday list. */

  // Anonymous Gregorian algorithm (aka Meeus/Jones/Butcher) for the date of
  // Easter Sunday in the Gregorian calendar, valid for any year.
  function easterSunday(year) {
    var a = year % 19;
    var b = Math.floor(year / 100);
    var c = year % 100;
    var d = Math.floor(b / 4);
    var e = b % 4;
    var f = Math.floor((b + 8) / 25);
    var g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4);
    var k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var monthDay = h + l - 7 * m + 114;
    var month = Math.floor(monthDay / 31); // 3 = March, 4 = April
    var day = (monthDay % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
  }

  // Moves a date to the following Monday, or leaves it alone if it already
  // IS a Monday — the Ley Emiliani rule. (8 - dow) % 7 happens to give the
  // right answer for every day-of-week including Monday itself (dow=1 -> 0).
  function moveToMonday(date) {
    var d = toUTCDateOnly(date);
    var dow = d.getUTCDay();
    d.setUTCDate(d.getUTCDate() + (8 - dow) % 7);
    return d;
  }

  var _holidayCache = {};

  // colombianHolidays(year) -> Set<'YYYY-MM-DD'> of that year's Colombian
  // public holidays. Cached per year (a Set is immutable from the outside
  // here, so sharing the instance across calls is safe).
  function colombianHolidays(year) {
    if (_holidayCache[year]) return _holidayCache[year];

    var set = new Set();
    function add(date) { set.add(isoDate(date)); }
    function addFixed(month, day) { add(new Date(Date.UTC(year, month - 1, day))); }
    function addEmiliani(month, day) { add(moveToMonday(new Date(Date.UTC(year, month - 1, day)))); }

    // Fixed (never moved).
    addFixed(1, 1);   // Año Nuevo
    addFixed(5, 1);   // Día del Trabajo
    addFixed(7, 20);  // Independencia
    addFixed(8, 7);   // Batalla de Boyacá
    addFixed(12, 8);  // Inmaculada Concepción
    addFixed(12, 25); // Navidad

    // Emiliani (moved to the following Monday if not already one).
    addEmiliani(1, 6);   // Reyes Magos
    addEmiliani(3, 19);  // San José
    addEmiliani(6, 29);  // San Pedro y San Pablo
    addEmiliani(8, 15);  // Asunción de la Virgen
    addEmiliani(10, 12); // Día de la Raza
    addEmiliani(11, 1);  // Todos los Santos
    addEmiliani(11, 11); // Independencia de Cartagena

    // Easter-based.
    var easter = easterSunday(year);
    function fromEaster(offsetDays) {
      var d = new Date(easter.getTime());
      d.setUTCDate(d.getUTCDate() + offsetDays);
      return d;
    }
    add(fromEaster(-3)); // Jueves Santo
    add(fromEaster(-2)); // Viernes Santo
    add(fromEaster(43)); // Ascensión (Monday-observed offset)
    add(fromEaster(64)); // Corpus Christi (Monday-observed offset)
    add(fromEaster(71)); // Sagrado Corazón (Monday-observed offset)

    _holidayCache[year] = set;
    return set;
  }

  // countWorkingDays(from, to): inclusive day-by-day count split into
  // Mon-Thu vs Fri. Weekends AND Colombian public holidays are excluded.
  function countWorkingDays(from, to) {
    var f = asUTCDate(from), t = asUTCDate(to);
    if (!f || !t || f.getTime() > t.getTime()) return { monThu: 0, fri: 0 };
    var monThu = 0, fri = 0;
    var cur = new Date(f.getTime());
    while (cur.getTime() <= t.getTime()) {
      var dow = cur.getUTCDay(); // 0=Sun .. 6=Sat
      if (dow !== 0 && dow !== 6 && !colombianHolidays(cur.getUTCFullYear()).has(isoDate(cur))) {
        if (dow >= 1 && dow <= 4) monThu++;
        else if (dow === 5) fri++;
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return { monThu: monThu, fri: fri };
  }

  // periodCapacity(from, to): net schedulable capacity for ONE resource over
  // the period = (#Mon-Thu days * JORNADA.lunesAJueves) + (#Fridays * JORNADA.viernes).
  function periodCapacity(from, to) {
    var wd = countWorkingDays(from, to);
    return round4(wd.monThu * JORNADA.lunesAJueves.capacidadNetaAgendableHoras + wd.fri * JORNADA.viernes.capacidadNetaAgendableHoras);
  }

  // capacityStatus(pct): band lookup equivalent to umbrales_semaforo's
  // rango_min/rango_max pairs (0-69.99 / 70-85 / 85.01-100 / >100), written
  // as half-open thresholds so the 85 vs 85.01 boundary never depends on
  // float equality against a *.01 literal.
  function capacityStatus(pct) {
    var p = Number(pct);
    if (!Number.isFinite(p)) p = 0;
    var band = p < 70 ? UMBRALES[0] : p <= 85 ? UMBRALES[1] : p <= 100 ? UMBRALES[2] : UMBRALES[3];
    return { estado: band.estado, color: band.colorBadge, badgeClass: band.badgeClass, descripcion: band.descripcion };
  }

  // Default period = "mes a la fecha" (month-to-date): the 1st of the
  // current month through today, both computed against the WHOLE dataset
  // passed in (not the recurso/proyecto-filtered subset) — capacity is only
  // ever counted up to `to`, so hour blocks dated after "now" never count
  // towards this default. `filters.now` is an internal test-only override
  // (Date, or a value asUTCDate() can parse); production call sites never
  // set it, so it's always `new Date()` at render time.
  //
  // Fallback: if the current month has zero hour-block activity at all
  // (nothing to show "month to date" for), fall back to the month containing
  // the latest hour block in the whole dataset (1st of that month -> that
  // block's own date) instead of the old whole-dataset-range default, which
  // could span well over a year and made % Utilización meaningless.
  function resolvePeriod(tickets, filters) {
    if (filters.from && filters.to) {
      var f = asUTCDate(filters.from), t = asUTCDate(filters.to);
      if (f && t) return { from: f, to: t };
    }

    // "Today" is the machine's local calendar date (Colombia, UTC-5), mapped
    // onto the UTC-only date model; using the UTC date would roll "today" to
    // tomorrow between 19:00 and midnight local time.
    var now = filters.now ? asUTCDate(filters.now) : localTodayAsUTC(new Date());
    var monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    var hasCurrentMonthActivity = false;
    tickets.forEach(function (t) {
      if (hasCurrentMonthActivity) return;
      ticketHours(t).blocks.forEach(function (b) {
        if (!b.date || hasCurrentMonthActivity) return;
        if (b.date.getTime() >= monthStart.getTime() && b.date.getTime() <= now.getTime()) hasCurrentMonthActivity = true;
      });
    });
    if (hasCurrentMonthActivity) return { from: monthStart, to: now };

    var max = null;
    tickets.forEach(function (t) {
      ticketHours(t).blocks.forEach(function (b) {
        if (!b.date) return;
        if (!max || b.date.getTime() > max.getTime()) max = b.date;
      });
    });
    if (!max) return { from: now, to: now }; // empty dataset — degenerate but harmless
    var maxMonthStart = new Date(Date.UTC(max.getUTCFullYear(), max.getUTCMonth(), 1));
    return { from: maxMonthStart, to: max };
  }

  /* ==================== Novedades (absences) ====================
     Records { id, recurso, tipo, desde, hasta, todoElDia, horaInicio, horaFin,
     observacion } from /api/novedades. On every WORKING day (Mon-Fri, not a
     Colombian holiday) inside [desde, hasta] they block time for their
     recurso: a full-day one blocks the whole schedulable day, a partial one
     blocks its time range (repeated each day of a multi-day range). Only the
     part inside AGENDA_VENTANAS counts as lost capacity. */

  var NOVEDAD_ALL_DAY = [{ inicio: 8, fin: 17 }];

  function isNovedadWorkingDay(date) {
    var d = asUTCDate(date);
    if (!d) return false;
    var dow = d.getUTCDay();
    return dow !== 0 && dow !== 6 && !colombianHolidays(d.getUTCFullYear()).has(isoDate(d));
  }

  // Hours of a [start, end] interval inside the schedulable windows.
  function windowOverlapHours(start, end) {
    var h = 0;
    AGENDA_VENTANAS.forEach(function (w) { h += Math.max(0, Math.min(end, w.fin) - Math.max(start, w.inicio)); });
    return round4(h);
  }

  /* ---- Retiro / Reintegro (employment status events) ----
     Single-date events, NOT ordinary absences: per recurso they define
     inactive intervals. Retiro D1 -> inactive from D1; the next Reintegro D2
     ends it (inactive D1..D2-1). A Reintegro while active and a Retiro while
     already inactive have no effect. Two events on the same date: the one
     created later (creadoEn) wins. Capacity is 0 on inactive days. */

  var NOVEDAD_ESTADO_TIPOS = ['Retiro', 'Reintegro'];

  function isEstadoNovedad(n) {
    return !!n && NOVEDAD_ESTADO_TIPOS.indexOf(n.tipo) !== -1;
  }

  function novedadRecursoKey(name) { return recursoGroupKey(toTitleCase(String(name || ''))); }

  function prevIsoDate(iso) {
    var d = asUTCDate(iso);
    d.setUTCDate(d.getUTCDate() - 1);
    return isoDate(d);
  }

  // inactiveIntervals(novedades, recurso) -> [{ from: 'YYYY-MM-DD', to:
  // 'YYYY-MM-DD' | null }] sorted, to = null while still retired.
  function inactiveIntervals(novedades, recurso) {
    if (!Array.isArray(novedades) || !novedades.length) return [];
    var key = novedadRecursoKey(recurso);
    var events = [];
    novedades.forEach(function (n, idx) {
      if (!isEstadoNovedad(n) || typeof n.desde !== 'string' || !asUTCDate(n.desde)) return;
      if (novedadRecursoKey(n.recurso) !== key) return;
      events.push({ tipo: n.tipo, date: n.desde, creadoEn: n.creadoEn || '', idx: idx });
    });
    events.sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1
        : a.creadoEn < b.creadoEn ? -1 : a.creadoEn > b.creadoEn ? 1 : a.idx - b.idx;
    });
    // Same-day conflicts: keep only the last (latest created) event per date.
    var perDay = events.filter(function (e, i) { return i === events.length - 1 || events[i + 1].date !== e.date; });
    var out = [];
    var open = null;
    perDay.forEach(function (e) {
      if (e.tipo === 'Retiro' && !open) open = { from: e.date, to: null };
      else if (e.tipo === 'Reintegro' && open) {
        open.to = prevIsoDate(e.date);
        out.push(open);
        open = null;
      }
    });
    if (open) out.push(open);
    return out;
  }

  // isRecursoActiveOn(novedades, recurso, date): false on retired days.
  function isRecursoActiveOn(novedades, recurso, date) {
    var d = asUTCDate(date);
    if (!d) return true;
    var iso = isoDate(d);
    return !inactiveIntervals(novedades, recurso).some(function (i) {
      return iso >= i.from && (i.to == null || iso <= i.to);
    });
  }

  // isRecursoInactiveWholePeriod(novedades, recurso, from, to): every calendar
  // day of the inclusive period is inside one inactive interval.
  function isRecursoInactiveWholePeriod(novedades, recurso, from, to) {
    var f = asUTCDate(from), t = asUTCDate(to);
    if (!f || !t) return false;
    var fi = isoDate(f), ti = isoDate(t);
    return inactiveIntervals(novedades, recurso).some(function (i) {
      return i.from <= fi && (i.to == null || i.to >= ti);
    });
  }

  // Base capacity (hours) of the inclusive period counting only active days.
  function activeBaseCapacity(novedades, recurso, from, to) {
    var f = asUTCDate(from), t = asUTCDate(to);
    var intervals = inactiveIntervals(novedades, recurso);
    if (!intervals.length) return periodCapacity(f, t);
    var total = 0;
    var cursor = f;
    intervals.forEach(function (i) {
      var iFrom = asUTCDate(i.from), iTo = i.to ? asUTCDate(i.to) : null;
      if (iTo && iTo.getTime() < cursor.getTime()) return;
      if (iFrom.getTime() > t.getTime()) return;
      if (iFrom.getTime() > cursor.getTime()) {
        var end = new Date(iFrom.getTime()); end.setUTCDate(end.getUTCDate() - 1);
        total += periodCapacity(cursor, end.getTime() < t.getTime() ? end : t);
      }
      if (iTo) { cursor = new Date(iTo.getTime()); cursor.setUTCDate(cursor.getUTCDate() + 1); }
      else cursor = new Date(t.getTime() + 86400000);
    });
    if (cursor.getTime() <= t.getTime()) total += periodCapacity(cursor, t);
    return round4(total);
  }

  // novedadesForDay(novedades, recurso, date, extraHolidays) -> the novedades of
  // `recurso` covering that day as [{ id, tipo, observacion, todoElDia, start,
  // end, hours }] (start/end = the shown range; hours = part inside the
  // schedulable windows). [] on non-working days. Recurso names match
  // accent/case-insensitively, like the Recursos filter.
  function novedadesForDay(novedades, recurso, date, extraHolidays) {
    if (!Array.isArray(novedades) || !novedades.length) return [];
    var d = asUTCDate(date);
    if (!d || !isNovedadWorkingDay(d)) return [];
    var iso = isoDate(d);
    if ((extraHolidays || []).indexOf(iso) !== -1) return [];
    var key = recursoGroupKey(toTitleCase(String(recurso || '')));
    var out = [];
    novedades.forEach(function (n) {
      if (!n || isEstadoNovedad(n) || typeof n.desde !== 'string' || typeof n.hasta !== 'string') return;
      if (iso < n.desde || iso > n.hasta) return;
      if (recursoGroupKey(toTitleCase(String(n.recurso || ''))) !== key) return;
      var start, end;
      if (n.todoElDia === false) {
        start = parseHHMM(n.horaInicio); end = parseHHMM(n.horaFin);
        if (start == null || end == null || !(end > start)) return;
      } else {
        start = NOVEDAD_ALL_DAY[0].inicio; end = NOVEDAD_ALL_DAY[0].fin;
      }
      out.push({
        id: n.id != null ? n.id : null, tipo: n.tipo || 'Novedad', observacion: n.observacion || '',
        todoElDia: n.todoElDia !== false, start: start, end: end, hours: windowOverlapHours(start, end)
      });
    });
    return out.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
  }

  // novedadBlockedHours(novedades, recurso, date, extraHolidays): schedulable
  // hours lost that day (overlapping novedades are merged, never double-counted).
  function novedadBlockedHours(novedades, recurso, date, extraHolidays) {
    var list = novedadesForDay(novedades, recurso, date, extraHolidays);
    if (!list.length) return 0;
    var merged = mergeIntervals(list.map(function (n) { return [n.start, n.end]; }));
    return round4(merged.reduce(function (s, i) { return s + windowOverlapHours(i[0], i[1]); }, 0));
  }

  // novedadPeriodHours(novedades, recurso, from, to): sum of novedadBlockedHours
  // over the inclusive period.
  function novedadPeriodHours(novedades, recurso, from, to) {
    var f = asUTCDate(from), t = asUTCDate(to);
    if (!f || !t || !Array.isArray(novedades) || !novedades.length) return 0;
    var key = recursoGroupKey(toTitleCase(String(recurso || '')));
    var relevant = novedades.filter(function (n) {
      return n && !isEstadoNovedad(n) && recursoGroupKey(toTitleCase(String(n.recurso || ''))) === key;
    });
    if (!relevant.length) return 0;
    // Retired days already have 0 capacity: absences there subtract nothing.
    var intervals = inactiveIntervals(novedades, recurso);
    var total = 0;
    for (var cur = new Date(f.getTime()); cur.getTime() <= t.getTime(); cur.setUTCDate(cur.getUTCDate() + 1)) {
      var iso = isoDate(cur);
      if (intervals.some(function (i) { return iso >= i.from && (i.to == null || iso <= i.to); })) continue;
      total += novedadBlockedHours(relevant, recurso, cur);
    }
    return round4(total);
  }

  // isAllSelector: true when a multi-select filter value means "no filter"
  // — undefined/empty, or the literal ["all"] the UI sends for its "Todos"
  // toggle state.
  function isAllSelector(arr) {
    return !Array.isArray(arr) || !arr.length || (arr.length === 1 && arr[0] === 'all');
  }

  // buildCapacidad(tickets, filters, extraRows): filters = { from, to,
  // recursos, cliente, proyecto }. tickets must already be normalized.
  // extraRows is an OPTIONAL array of { recurso, fecha, horas, fuente } from
  // the 4 extra OData sources (Tarea, Tarea con Revisión, Seguimiento
  // Cliente, Capacitación — see data-sources.js), each recurso already run
  // through normalizeRecurso() by the caller (app.js). Defaults to [] so
  // buildCapacidad(tickets, filters) keeps behaving exactly as before
  // (capacidad-multi-fuente-odata.md).
  //
  // ASSUMPTION (team definition): the team is every distinct normalized
  // Recurso_Soporte present in the WHOLE dataset (excluding the "Sin dato"
  // bucket), not only resources with tickets inside the selected period —
  // otherwise an idle resource with full free capacity would simply be
  // invisible instead of showing as available. The Recursos filter narrows
  // this team down to the selected resources. With extraRows, the team
  // extends to every distinct recurso across ALL 5 sources — a consultant
  // with only Capacitación hours and zero tickets must still appear in
  // porRecurso ("Team membership" rule in the spec).
  //
  // Cliente/Proyecto only narrow `rows` (Horas Agendadas and everything
  // derived from it), never the team/Capacidad Instalada — matching
  // tarjetas_kpi's own wording ("capacidad neta equipo según recursos
  // filtrados", i.e. capacity reacts to the Recursos filter only). The 4
  // extra sources have no Cliente/Proyecto columns, so their rows are
  // structurally exempt from those two filters (still subject to Recursos
  // and the Desde/Hasta period, exactly like ticket rows).
  function buildCapacidad(tickets, filters, extraRows) {
    filters = filters || {};
    tickets = Array.isArray(tickets) ? tickets : [];
    extraRows = Array.isArray(extraRows) ? extraRows : [];

    var period = resolvePeriod(tickets, filters);
    var from = period.from, to = period.to;

    var resolveExtra = buildExtraSourcesResolver(tickets, extraRows);
    function teamName(raw) { return resolveExtra ? resolveExtra(raw) : raw; }

    var teamSet = {};
    tickets.forEach(function (t) {
      var name = teamName(t.recursoSoporte);
      if (name && name !== 'Sin dato') teamSet[name] = true;
    });
    extraRows.forEach(function (r) {
      var name = teamName(r.recurso);
      if (name && name !== 'Sin dato') teamSet[name] = true;
    });
    var team = Object.keys(teamSet).sort();
    if (!isAllSelector(filters.recursos)) team = filters.recursos.filter(function (r) { return teamSet[r]; });
    // Resources retired for the WHOLE period are not part of the team (their
    // booked history, if any, no longer shows as capacity).
    team = team.filter(function (r) { return !isRecursoInactiveWholePeriod(filters.novedades, r, from, to); });

    // Cliente/Proyecto empty bucket is labelled "Sin proyecto" in this view
    // (Resumen's normalizeTickets already fills empty Proyecto as the
    // generic "Sin dato" — remapped here rather than duplicating
    // normalization just for this view's own label).
    function proyectoLabel(raw) { return raw && raw !== 'Sin dato' ? raw : 'Sin proyecto'; }

    var recursosFilter = isAllSelector(filters.recursos) ? null : filters.recursos;

    // Flatten every in-period, filter-matching hour block into rows carrying
    // the owning ticket's recurso/proyecto/fuente, so trend/porRecurso
    // all read from the same filtered set.
    var rows = [];
    // Hours booked inside the franjas de trámite, per recurso. They extend
    // that recurso's Capacidad Instalada, so -- like capacity itself -- they
    // react to Recursos and the period only, never to Cliente/Proyecto.
    var tramiteByRecurso = {};
    function addTramite(recurso, date, start, end) {
      if (!date || date.getTime() < from.getTime() || date.getTime() > to.getTime()) return;
      var h = tramiteOverlapHours(date, start, end);
      if (h > 0) tramiteByRecurso[recurso] = (tramiteByRecurso[recurso] || 0) + h;
    }
    tickets.forEach(function (t) {
      if (!t.recursoSoporte || t.recursoSoporte === 'Sin dato') return; // capacity excludes "Sin dato"
      var recurso = teamName(t.recursoSoporte);
      if (recursosFilter && recursosFilter.indexOf(recurso) === -1) return;
      ticketHours(t).blocks.forEach(function (b) { addTramite(recurso, b.date, b.start, b.end); });
      if (filters.cliente && filters.cliente !== 'all' && t.cliente !== filters.cliente) return;
      var proyecto = proyectoLabel(t.proyecto);
      if (filters.proyecto && filters.proyecto !== 'all' && proyecto !== proyectoLabel(filters.proyecto)) return;
      ticketHours(t).blocks.forEach(function (b) {
        if (!b.date) return;
        if (b.date.getTime() < from.getTime() || b.date.getTime() > to.getTime()) return;
        rows.push({ recurso: recurso, proyecto: proyecto, date: b.date, hours: b.hours, fuente: 'Ticket' });
      });
    });

    // Extra sources (Tarea/Tarea con Revisión/Seguimiento Cliente/
    // Capacitación): no Cliente/Proyecto columns on these entities, so every
    // row lands in the generic "Sin proyecto" bucket and is structurally
    // exempt from the Cliente/Proyecto filters — still subject to Recursos
    // and the Desde/Hasta period, exactly like ticket rows.
    extraRows.forEach(function (r) {
      if (!r.recurso || r.recurso === 'Sin dato' || !r.fecha || !(r.horas > 0)) return;
      var recurso = teamName(r.recurso);
      if (recursosFilter && recursosFilter.indexOf(recurso) === -1) return;
      if (r.fecha.getTime() < from.getTime() || r.fecha.getTime() > to.getTime()) return;
      addTramite(recurso, r.fecha, r.horaInicio, r.horaFin);
      rows.push({ recurso: recurso, proyecto: 'Sin proyecto', date: r.fecha, hours: r.horas, fuente: r.fuente });
    });

    // Base capacity counts only the days each recurso is active (Retiro/Reintegro).
    var capacidadBaseByRecurso = {};
    team.forEach(function (r) { capacidadBaseByRecurso[r] = activeBaseCapacity(filters.novedades, r, from, to); });
    // Novedades (vacaciones, incapacidad, ...) remove that recurso's blocked
    // working hours from its capacity. Optional: filters.novedades.
    var novedadesByRecurso = {};
    team.forEach(function (r) { novedadesByRecurso[r] = novedadPeriodHours(filters.novedades, r, from, to); });
    function capacidadDe(recurso) {
      return round4(Math.max(0, capacidadBaseByRecurso[recurso] + (tramiteByRecurso[recurso] || 0) - (novedadesByRecurso[recurso] || 0)));
    }
    var capacidadTotal = round4(team.reduce(function (s, r) { return s + capacidadDe(r); }, 0));
    var reservadasTotal = round4(rows.reduce(function (s, r) { return s + r.hours; }, 0));
    var disponiblesTotal = round4(capacidadTotal - reservadasTotal);
    var pctTotal = capacidadTotal > 0 ? round4(reservadasTotal / capacidadTotal * 100) : 0;
    var estadoTotal = capacityStatus(pctTotal);

    var reservadasByRecurso = {};
    rows.forEach(function (r) { reservadasByRecurso[r.recurso] = (reservadasByRecurso[r.recurso] || 0) + r.hours; });
    var porRecurso = team.map(function (recurso) {
      var reservadas = round4(reservadasByRecurso[recurso] || 0);
      var capacidadPorRecurso = capacidadDe(recurso);
      var disponibles = round4(Math.max(0, capacidadPorRecurso - reservadas));
      var saturadas = round4(Math.max(0, reservadas - capacidadPorRecurso));
      var pct = capacidadPorRecurso > 0 ? round4(reservadas / capacidadPorRecurso * 100) : 0;
      var estado = capacityStatus(pct);
      return {
        recurso: recurso, capacidad: capacidadPorRecurso, capacidadBase: capacidadBaseByRecurso[recurso],
        horasEnFranjaTramite: round4(tramiteByRecurso[recurso] || 0),
        horasNovedades: round4(novedadesByRecurso[recurso] || 0), reservadas: reservadas,
        disponibles: disponibles, saturadas: saturadas, pct: pct,
        estado: estado.estado, color: estado.color, badgeClass: estado.badgeClass
      };
    }).sort(function (a, b) { return b.pct - a.pct; });

    return {
      kpis: {
        capacidad: capacidadTotal, reservadas: reservadasTotal, disponibles: disponiblesTotal,
        horasNovedades: round4(team.reduce(function (s, r) { return s + (novedadesByRecurso[r] || 0); }, 0)),
        utilizacionPct: pctTotal, estado: estadoTotal.estado, color: estadoTotal.color,
        badgeClass: estadoTotal.badgeClass, descripcion: estadoTotal.descripcion
      },
      porRecurso: porRecurso,
      periodo: { from: isoDate(from), to: isoDate(to) }
    };
  }

  /* ==================== Availability calendar (buildAgenda) ====================
     Per resource / per day view of WHEN each resource is busy or free, built
     from the same business rules as buildCapacidad (JORNADA, trámite franjas,
     Colombian holidays, ticket blocks 1 & 3, extra-source rows). */

  // Schedulable windows (decimal hours): Mon-Fri 08:00-12:00 and 14:00-17:00
  // = 7 h. Everything else (12:00-14:00 lunch + trámite, 17:00+) is not
  // offered as "Espacio disponible".
  var AGENDA_VENTANAS = [{ inicio: 8, fin: 12 }, { inicio: 14, fin: 17 }];

  // Company-specific non-working dates (ISO 'YYYY-MM-DD') on top of the
  // Colombian public holidays. Empty by default; push dates here to extend.
  var CAP_EXTRA_HOLIDAYS = [];

  // dayType(date, extraHolidays) -> 'laboral' | 'finDeSemana' | 'festivo'
  function dayType(date, extraHolidays) {
    var d = asUTCDate(date);
    if (!d) return null;
    var dow = d.getUTCDay();
    if (dow === 0 || dow === 6) return 'finDeSemana';
    var iso = isoDate(d);
    var extra = extraHolidays || CAP_EXTRA_HOLIDAYS;
    if (colombianHolidays(d.getUTCFullYear()).has(iso) || extra.indexOf(iso) !== -1) return 'festivo';
    return 'laboral';
  }

  // Union of [start, end] intervals (sorted; overlapping/adjacent ones merged)
  // so duplicated blocks (e.g. block 1 and block 3 with the same interval)
  // are never double-subtracted.
  function mergeIntervals(list) {
    var sorted = list.filter(function (i) { return i && i[1] > i[0]; })
      .map(function (i) { return [i[0], i[1]]; })
      .sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    var out = [];
    sorted.forEach(function (i) {
      var last = out[out.length - 1];
      if (last && i[0] <= last[1]) last[1] = Math.max(last[1], i[1]);
      else out.push(i);
    });
    return out;
  }

  // freeSlots(merged busy intervals) -> gaps inside AGENDA_VENTANAS.
  function freeSlots(busy) {
    var free = [];
    AGENDA_VENTANAS.forEach(function (w) {
      var cursor = w.inicio;
      busy.forEach(function (b) {
        if (b[1] <= cursor || b[0] >= w.fin) return;
        if (b[0] > cursor) free.push({ start: cursor, end: b[0], hours: round4(b[0] - cursor) });
        cursor = Math.max(cursor, b[1]);
      });
      if (cursor < w.fin) free.push({ start: cursor, end: w.fin, hours: round4(w.fin - cursor) });
    });
    return free;
  }

  function sumIntervals(list) {
    return round4(list.reduce(function (s, i) { return s + (i[1] - i[0]); }, 0));
  }

  // buildAgenda(tickets, filters, extraRows, opts): filters = { recursos,
  // cliente, proyecto, from, to } (same shape as buildCapacidad). opts =
  // { from, to, extraHolidays } overrides the range (the calendar's visible
  // range, which can differ from the top filters). Recursos narrows the team;
  // Cliente/Proyecto never remove resources or blocks -- they only set
  // `matchesFilter` (other clients' and extra-source blocks stay busy time).
  // Returns { from, to, days: ['YYYY-MM-DD'...], recursos: [{ recurso,
  // days: { iso: day } }] }. Per day: tipo, blocks (each with start/end/hours/
  // cliente/proyecto/ticketId/actividad/fuente/matchesFilter), busy (merged),
  // free slots, capacidad, bookedHours, availableHours, pct and status.
  function buildAgenda(tickets, filters, extraRows, opts) {
    filters = filters || {};
    opts = opts || {};
    tickets = Array.isArray(tickets) ? tickets : [];
    extraRows = Array.isArray(extraRows) ? extraRows : [];
    var from = asUTCDate(opts.from || filters.from);
    var to = asUTCDate(opts.to || filters.to);
    if (!from || !to || from.getTime() > to.getTime()) return { from: null, to: null, days: [], recursos: [] };
    var extraHolidays = opts.extraHolidays || CAP_EXTRA_HOLIDAYS;
    // Optional absences (opts.novedades, else filters.novedades).
    var novedades = Array.isArray(opts.novedades) ? opts.novedades : filters.novedades;

    var resolveExtra = buildExtraSourcesResolver(tickets, extraRows);
    function teamName(raw) { return resolveExtra ? resolveExtra(raw) : raw; }
    function proyectoLabel(raw) { return raw && raw !== 'Sin dato' ? raw : 'Sin proyecto'; }
    var clienteSet = !!(filters.cliente && filters.cliente !== 'all');
    var proyectoSet = !!(filters.proyecto && filters.proyecto !== 'all');
    var anyFilter = clienteSet || proyectoSet;

    var teamSet = {};
    tickets.forEach(function (t) {
      var n = teamName(t.recursoSoporte);
      if (n && n !== 'Sin dato') teamSet[n] = true;
    });
    extraRows.forEach(function (r) {
      var n = teamName(r.recurso);
      if (n && n !== 'Sin dato') teamSet[n] = true;
    });
    var team = Object.keys(teamSet).sort();
    if (!isAllSelector(filters.recursos)) team = filters.recursos.filter(function (r) { return teamSet[r]; });
    // Resources retired for the whole visible range get no calendar row.
    team = team.filter(function (r) { return !isRecursoInactiveWholePeriod(novedades, r, from, to); });
    var blocksByRecurso = {};
    team.forEach(function (r) { blocksByRecurso[r] = []; });

    function pushBlock(recurso, date, start, end, meta) {
      if (!blocksByRecurso[recurso] || !date || start == null || end == null || !(end > start)) return;
      var d = asUTCDate(date);
      if (!d || d.getTime() < from.getTime() || d.getTime() > to.getTime()) return;
      meta.date = isoDate(d); meta.start = start; meta.end = end; meta.hours = round4(end - start);
      blocksByRecurso[recurso].push(meta);
    }

    tickets.forEach(function (t) {
      if (!t.recursoSoporte || t.recursoSoporte === 'Sin dato') return;
      var recurso = teamName(t.recursoSoporte);
      var proyecto = proyectoLabel(t.proyecto);
      var matches = (!clienteSet || t.cliente === filters.cliente) &&
        (!proyectoSet || proyecto === proyectoLabel(filters.proyecto));
      ticketHours(t).blocks.forEach(function (b) {
        pushBlock(recurso, b.date, b.start, b.end, {
          cliente: t.cliente || null, proyecto: proyecto, ticketId: t.id != null ? t.id : null,
          actividad: t.producto || null, fuente: 'Ticket', matchesFilter: matches
        });
      });
    });
    extraRows.forEach(function (r) {
      if (!r.recurso || r.recurso === 'Sin dato') return;
      pushBlock(teamName(r.recurso), r.fecha, r.horaInicio, r.horaFin, {
        cliente: null, proyecto: 'Sin proyecto', ticketId: null,
        actividad: r.fuente || null, fuente: r.fuente || 'Otra fuente', matchesFilter: !anyFilter
      });
    });

    var days = [];
    for (var cur = new Date(from.getTime()); cur.getTime() <= to.getTime(); cur.setUTCDate(cur.getUTCDate() + 1)) {
      days.push(isoDate(cur));
    }

    var recursos = team.map(function (recurso) {
      var byDay = {};
      blocksByRecurso[recurso].forEach(function (b) { (byDay[b.date] = byDay[b.date] || []).push(b); });
      var daysOut = {};
      var retiros = inactiveIntervals(novedades, recurso);
      days.forEach(function (iso) {
        var tipo = dayType(iso, extraHolidays);
        var laboral = tipo === 'laboral';
        // Retired days: no capacity and no free time; booked blocks stay as history.
        var inactive = retiros.some(function (i) { return iso >= i.from && (i.to == null || iso <= i.to); });
        var blocks = (byDay[iso] || []).slice().sort(function (a, b) { return a.start - b.start || a.end - b.end; });
        var busy = mergeIntervals(blocks.map(function (b) { return [b.start, b.end]; }));
        // Novedades block free time but are not booked work (own block type).
        var novs = laboral && !inactive ? novedadesForDay(novedades, recurso, iso, extraHolidays) : [];
        var novBusy = mergeIntervals(novs.map(function (n) { return [n.start, n.end]; }));
        var free = laboral && !inactive ? freeSlots(mergeIntervals(busy.concat(novBusy))) : [];
        var booked = sumIntervals(busy);
        // Same rule as buildCapacidad: hours booked inside the franjas de
        // trámite extend that day's capacity; novedades reduce it.
        var tramite = laboral ? busy.reduce(function (s, i) { return s + tramiteOverlapHours(iso, i[0], i[1]); }, 0) : 0;
        var capacidad = laboral && !inactive
          ? round4(Math.max(0, JORNADA.lunesAJueves.capacidadNetaAgendableHoras + tramite - novedadBlockedHours(novedades, recurso, iso, extraHolidays)))
          : 0;
        var available = round4(free.reduce(function (s, f) { return s + f.hours; }, 0));
        var pct = capacidad > 0 ? round4(booked / capacidad * 100) : 0;
        var estado = capacityStatus(pct);
        daysOut[iso] = {
          date: iso, tipo: tipo, inactive: inactive, estadoLaboral: inactive ? 'Retirado' : 'Activo',
          blocks: blocks, novedades: novs, busy: busy, free: free,
          capacidad: capacidad, bookedHours: booked, availableHours: available, pct: pct,
          estado: estado.estado, color: estado.color, badgeClass: estado.badgeClass
        };
      });
      return { recurso: recurso, days: daysOut };
    });

    return { from: isoDate(from), to: isoDate(to), days: days, recursos: recursos };
  }

  // buildTicketStatsPorRecurso(tickets, filters): ticket count ("Recuento de
  // ID") and average minutes ("Promedio de Minutos") per resource, for the
  // "Promedio en minutos y Recuento de Tickets por Recurso" chart and the
  // "Total Tickets Atendidos" KPI. filters = the SAME shape passed to
  // buildCapacidad ({ from, to, recursos, cliente, proyecto }).
  //
  // A ticket counts when its `Fecha` falls inside [from, to] and it passes
  // the Cliente/Proyecto filters -- the same per-ticket rule as
  // buildCapacidad. Tickets only: the 4 extra sources have no ID,
  // Fecha or Minutos. Resources are matched accent/case-insensitively; with
  // an explicit recursos list every listed person gets a row (0 tickets
  // included) in the list's own order, so the chart keeps a stable axis.
  //
  // Recuento counts tickets with a non-empty ID (Power BI's Recuento de ID
  // skips blanks). Promedio = sum(Minutos) / tickets WITH a Minutos value,
  // so blanks don't drag the average down; null when there are none.
  function buildTicketStatsPorRecurso(tickets, filters) {
    filters = filters || {};
    tickets = Array.isArray(tickets) ? tickets : [];
    var period = resolvePeriod(tickets, filters);
    var from = period.from, to = period.to;
    var hasMinutos = tickets.some(function (t) { return t.minutos !== undefined; });

    function keyOf(name) { return recursoGroupKey(toTitleCase(name)); }
    function proyectoLabel(raw) { return raw && raw !== 'Sin dato' ? raw : 'Sin proyecto'; }

    var recursosFilter = isAllSelector(filters.recursos) ? null : filters.recursos;
    var nameByKey = {};
    var order = [];
    var acc = {};
    function ensure(k, name) {
      if (!nameByKey[k]) {
        nameByKey[k] = name;
        order.push(k);
        acc[k] = { tickets: 0, minutosSum: 0, conMinutos: 0 };
      }
    }
    if (recursosFilter) recursosFilter.forEach(function (n) { ensure(keyOf(n), n); });

    tickets.forEach(function (t) {
      if (!t.recursoSoporte || t.recursoSoporte === 'Sin dato') return;
      if (t.id == null || String(t.id).trim() === '') return;
      var d = t.fecha ? asUTCDate(t.fecha) : null;
      if (!d || d.getTime() < from.getTime() || d.getTime() > to.getTime()) return;
      if (filters.cliente && filters.cliente !== 'all' && t.cliente !== filters.cliente) return;
      if (filters.proyecto && filters.proyecto !== 'all' && proyectoLabel(t.proyecto) !== proyectoLabel(filters.proyecto)) return;
      var k = keyOf(t.recursoSoporte);
      if (recursosFilter) {
        if (!nameByKey[k]) return;
      } else {
        ensure(k, t.recursoSoporte);
      }
      var a = acc[k];
      a.tickets += 1;
      if (typeof t.minutos === 'number' && isFinite(t.minutos)) {
        a.minutosSum += t.minutos;
        a.conMinutos += 1;
      }
    });

    function avg(sum, n) { return n > 0 ? Math.round(sum / n * 10) / 10 : null; }

    var porRecurso = order.map(function (k) {
      var a = acc[k];
      return {
        recurso: nameByKey[k],
        tickets: a.tickets,
        conMinutos: a.conMinutos,
        minutosSum: round4(a.minutosSum),
        promedioMinutos: avg(a.minutosSum, a.conMinutos)
      };
    });
    // No explicit list -> most tickets first; an explicit list keeps its order.
    if (!recursosFilter) {
      porRecurso.sort(function (a, b) { return (b.tickets - a.tickets) || a.recurso.localeCompare(b.recurso); });
    }

    var totalTickets = porRecurso.reduce(function (s, r) { return s + r.tickets; }, 0);
    var totalMinutos = porRecurso.reduce(function (s, r) { return s + r.minutosSum; }, 0);

    // "Total Tickets Atendidos" KPI = CountAll over ID12086_Tickets_medidor:
    // every ticket row whose Fecha falls in [from, to], whatever its resource
    // (not only the Capacidad team) and even with a blank ID. Cliente/
    // Proyecto still apply, and so does an EXPLICIT Recursos pick
    // (filters.recursosSeleccion, empty = everyone) -- the implicit "whole
    // team" default does not narrow it.
    var seleccion = Array.isArray(filters.recursosSeleccion) && filters.recursosSeleccion.length
      ? filters.recursosSeleccion.map(keyOf) : null;
    var todosTickets = 0, todosMinutos = 0, todosConMinutos = 0;
    tickets.forEach(function (t) {
      var d = t.fecha ? asUTCDate(t.fecha) : null;
      if (!d || d.getTime() < from.getTime() || d.getTime() > to.getTime()) return;
      if (filters.cliente && filters.cliente !== 'all' && t.cliente !== filters.cliente) return;
      if (filters.proyecto && filters.proyecto !== 'all' && proyectoLabel(t.proyecto) !== proyectoLabel(filters.proyecto)) return;
      if (seleccion && seleccion.indexOf(keyOf(t.recursoSoporte)) === -1) return;
      todosTickets += 1;
      if (typeof t.minutos === 'number' && isFinite(t.minutos)) { todosMinutos += t.minutos; todosConMinutos += 1; }
    });
    var totalConMinutos = porRecurso.reduce(function (s, r) { return s + r.conMinutos; }, 0);

    return {
      porRecurso: porRecurso,
      hasMinutos: hasMinutos,
      totales: {
        tickets: totalTickets,
        conMinutos: totalConMinutos,
        promedioMinutos: avg(totalMinutos, totalConMinutos)
      },
      todos: {
        tickets: todosTickets,
        conMinutos: todosConMinutos,
        promedioMinutos: avg(todosMinutos, todosConMinutos)
      },
      periodo: { from: isoDate(from), to: isoDate(to) }
    };
  }

  // buildRecursoTickets(tickets, filters, recurso, extraRows): the
  // ticket-level rows that back ONE resource's Reservadas figure from
  // buildCapacidad, for the "Detalle por Recurso" Power-BI-style drill-down.
  // filters = the SAME shape passed to buildCapacidad ({ from, to, cliente,
  // proyecto } — `recursos` is ignored here since the caller already knows
  // which row was clicked). extraRows is the SAME optional array
  // buildCapacidad accepts (defaults to []); when present, each matching
  // extra-source row becomes its own drill-down row (no Cliente/Proyecto/
  // Hora Inicial-Final/Tiempo Real/Prioridad — those columns don't exist on
  // those 4 entities), tagged with its own `fuente` so the modal can show
  // whether an hour came from a Ticket, Tarea, Tarea con Revisión,
  // Seguimiento Cliente or Capacitación. Mirrors buildCapacidad's own row-
  // collection logic exactly (same resolveExtra/teamName resolution, same
  // ticket-level cliente/proyecto gates, then per-block period check) so
  // `total` is guaranteed to equal that resource's porRecurso.reservadas.
  function buildRecursoTickets(tickets, filters, recurso, extraRows) {
    filters = filters || {};
    tickets = Array.isArray(tickets) ? tickets : [];
    extraRows = Array.isArray(extraRows) ? extraRows : [];
    var period = resolvePeriod(tickets, filters);
    var from = period.from, to = period.to;

    var resolveExtra = buildExtraSourcesResolver(tickets, extraRows);
    function teamName(raw) { return resolveExtra ? resolveExtra(raw) : raw; }

    function proyectoLabel(raw) { return raw && raw !== 'Sin dato' ? raw : 'Sin proyecto'; }
    function inPeriod(date) { return date && date.getTime() >= from.getTime() && date.getTime() <= to.getTime(); }

    var rows = [];
    tickets.forEach(function (t) {
      if (teamName(t.recursoSoporte) !== recurso) return;
      if (filters.cliente && filters.cliente !== 'all' && t.cliente !== filters.cliente) return;
      var proyecto = proyectoLabel(t.proyecto);
      if (filters.proyecto && filters.proyecto !== 'all' && proyecto !== proyectoLabel(filters.proyecto)) return;

      // Re-derive block 1 / block 3 explicitly by name (not via ticketHours()'s
      // positional blocks[] array) so the UI can show block 1's raw times as
      // the primary Hora Inicial/Final and block 3 as a separate hint, per
      // "Hora Inicial/Final show block 1 ... append a muted + bloque 3 hint".
      var h1 = blockHours(t.horaCalInicial, t.horaCalFinal);
      var h3 = blockHours(t.horaCalInicial3, t.horaCalFinal3);
      var block1InPeriod = h1 != null && inPeriod(t.fechaBloque1);
      var block3InPeriod = h3 != null && inPeriod(t.fechaBloque3);
      if (!block1InPeriod && !block3InPeriod) return; // ticket doesn't count in this period

      var horasConsumidas = round4((block1InPeriod ? h1 : 0) + (block3InPeriod ? h3 : 0));
      rows.push({
        id: t.id,
        fecha: block1InPeriod ? t.fechaBloque1 : t.fechaBloque3,
        cliente: t.cliente, // null while the Cliente column is absent -> UI shows "—"
        proyecto: proyecto,
        producto: t.producto,
        horaInicial: t.horaCalInicial || null,
        horaFinal: t.horaCalFinal || null,
        bloque3: block3InPeriod ? { inicio: t.horaCalInicial3, fin: t.horaCalFinal3 } : null,
        horasConsumidas: horasConsumidas,
        tiempoLlamadaReal: t.tiempoDeLlamada,
        prioridad: t.prioridadRaw || t.prioridad,
        fuente: 'Ticket'
      });
    });

    // Extra sources: one row per matching record, dated by the entity's own
    // "fecha inicial" field (see normalizeExtraRow in data-sources.js) — no
    // block/Cliente/Proyecto/Tiempo Real/Prioridad structure, so the UI
    // shows "—" for those columns on this row.
    extraRows.forEach(function (r) {
      if (teamName(r.recurso) !== recurso) return;
      if (!r.fecha || !(r.horas > 0) || !inPeriod(r.fecha)) return;
      rows.push({
        id: null,
        fecha: r.fecha,
        cliente: null,
        proyecto: 'Sin proyecto',
        producto: null,
        horaInicial: null,
        horaFinal: null,
        bloque3: null,
        horasConsumidas: round4(r.horas),
        tiempoLlamadaReal: null,
        prioridad: null,
        fuente: r.fuente
      });
    });

    rows.sort(function (a, b) { return (a.fecha ? a.fecha.getTime() : 0) - (b.fecha ? b.fecha.getTime() : 0); });
    var total = round4(rows.reduce(function (s, r) { return s + r.horasConsumidas; }, 0));
    return { rows: rows, total: total };
  }

  /* ==================== Tickets Activos ====================
     Business rules confirmed with the user (see test/mapper.test.js's
     "Tickets Activos" section and README.md's matching documentation
     section):
       - Universe: Estado == 1 (already coerced to a number by
         normalizeTickets/parseEstado) AND Accion (accionNorm, already
         trimmed/uppercased) != 'CREAR'. Estado == 2 means inactive; any
         other value is simply excluded from the universe.
       - Bucket Servicios / Bucket Calidad below -- ACTUALIZAR VERSION is
         accepted as an alias of ACTUALIZA VERSION. Any other active Accion
         counts toward kpis.total but neither bucket.
       - Every chart's resource dimension is Recurso_Accion (recursoAccion),
         not Recurso_Soporte / Recurso_Entrega_Final.
       - KPI aggregation is COUNT DISTINCT on ID (a Set per bucket, not a
         raw .length) -- defensive against a duplicate ID row rather than an
         expected shape of the feed. */

  // The 4 Primer Nivel acciones. "AGENDAR ENTREGA FINAL" is accepted as an
  // alias of the feed's "AGENDA ENTREGA FINAL" (same acción, both spellings).
  var ACTIVOS_SERVICIOS_ACCIONES = ['REALIZAR', 'AGENDA ENTREGA FINAL', 'AGENDAR ENTREGA FINAL', 'ENTREGA FINAL', 'CIERRE'];
  // Primer Nivel de Atención view: the Servicios acciones plus CREAR (the
  // ticket was just created and is still waiting for first-level work).
  var PRIMER_NIVEL_ACCIONES = ['CREAR'].concat(ACTIVOS_SERVICIOS_ACCIONES);
  var ACTIVOS_CALIDAD_ACCIONES = ['REVISION EN PLANTA', 'REVISION CALIDAD', 'REVISION DEV', 'REVISION SOLUCION', 'ACTUALIZA VERSION', 'ACTUALIZAR VERSION'];

  // Per-bar color mapping for "Tickets Abiertos por Acción (General)",
  // taken from the shared theme (series color follows the accion). Acciones
  // without their own color (and any outside both buckets) fold into the
  // neutral gray.
  var ACTIVOS_ACCION_COLORS = THEME.accion;
  var ACTIVOS_ACCION_COLOR_FALLBACK = THEME.other;

  // { label: count } -> [{label, value}], sorted desc by value -- shared by
  // every buildActivos series (recursosServicios/porCliente/porAccion/porProducto).
  function sortedCounts(counts) {
    return Object.keys(counts)
      .map(function (label) { return { label: label, value: counts[label] }; })
      .sort(function (a, b) { return b.value - a.value; });
  }

  // recursoAsignado(t): the user a Primer Nivel ticket is assigned to.
  // Recurso_Accion first (the owner of the current acción); when the feed
  // leaves it empty, the owner implied by the acción itself -- Recurso_
  // Entrega_Final for the entrega acciones, Recurso_Soporte otherwise.
  // Title-Cased like recursoSoporte, so "LAURA SOFIA BELLO CABRERA" and
  // "Laura Sofia Bello Cabrera" are one person (accent variants are fused
  // afterwards by resolveRecursoDisplayNames inside buildActivos).
  var ENTREGA_ACCIONES = ['ENTREGA FINAL', 'AGENDA ENTREGA FINAL', 'AGENDAR ENTREGA FINAL'];
  function recursoAsignado(t) {
    function valid(v) { return v && v !== 'Sin recurso' && v !== 'Sin dato'; }
    if (valid(t.recursoAccion)) return toTitleCase(t.recursoAccion);
    if (ENTREGA_ACCIONES.indexOf(t.accionNorm) !== -1 && valid(t.recursoEntregaFinal)) return toTitleCase(t.recursoEntregaFinal);
    if (valid(t.recursoSoporte)) return toTitleCase(t.recursoSoporte);
    return 'Sin recurso';
  }

  // buildActivos(tickets, filters, opts): filters = { fechaCreacionFrom,
  // fechaCreacionTo, requerimientos, recursos }. "Fecha de creación" is the
  // ticket's Fecha Soporte Inicial. tickets must already be normalized.
  // Every resource dimension (charts, Recurso filter, table) uses
  // recursoAsignado. opts.equipo (optional name list): the view's team --
  // anyone outside it is shown as RECURSO_OTRO ("Otro"), team names use the
  // list's own spelling, and recursoOptions = the whole team (even people
  // with no ticket) + "Otro"/"Sin recurso" when present.
  // opts.acciones (optional list, e.g. ACTIVOS_SERVICIOS_ACCIONES): every
  // chart series, porAccion and rows only consider those acciones. The KPIs
  // (total / servicios / calidad) still count the whole active universe
  // under the date/Recurso/Requerimiento filters -- otherwise "Abiertos
  // Calidad" could never be anything but 0.
  //   - filters.recursos: free multi-select over Recurso_Accion, isAllSelector
  //     semantics (empty/['all'] = no filter) -- same as Capacidad's Recursos
  //     and Segundo Nivel's own filters.recursos. Narrows `filtered` before
  //     the kpis/recursosServicios/porCliente/porAccion/porProducto/rows
  //     aggregation, so it affects the whole computed output at once.
  //   - filters.productos: same semantics, exact match on the ticket's producto.
  // Fecha desde la que el requerimiento está activo en su acción ACTUAL
  // (filtro de fechas de Primer/Segundo Nivel y tarjetas del Dashboard):
  //   REALIZAR                          -> Fecha Soporte Inicial
  //   ENTREGA FINAL / AGENDAR ENTREGA   -> Fecha Entrega Inicial
  //   CIERRE                            -> Fecha Entrega Final (si no, Soporte Final)
  //   REVISION CALIDAD                  -> Fecha Inicial Diagnóstico Calidad
  //   REVISION DEV                      -> Fecha DEV Inicial
  //   REVISION SOLUCION / ACTUALIZAR V. -> Fecha Inicial Revisión Solución
  // Si la fecha de esa acción viene vacía, se usa Fecha Soporte Inicial.
  function fechaAccionActual(t) {
    var a = t.accionNorm, d = null;
    if (a === 'CREAR') return t.fechaSoporteInicial || t.fecha || null;
    if (a === 'ENTREGA FINAL' || a === 'AGENDA ENTREGA FINAL' || a === 'AGENDAR ENTREGA FINAL') d = t.fechaEntregaInicial;
    else if (a === 'CIERRE') d = t.fechaEntregaFinal || t.fechaSoporteFinal;
    else if (a === 'REVISION CALIDAD') d = t.fechaCalidadInicial;
    else if (a === 'REVISION DEV') d = t.fechaDevInicial;
    else if (a === 'REVISION SOLUCION' || a === 'ACTUALIZA VERSION' || a === 'ACTUALIZAR VERSION') d = t.fechaSolucionInicial;
    return d || t.fechaSoporteInicial || null;
  }

  var RECURSO_OTRO = 'Otro';
  function buildActivos(tickets, filters, opts) {
    filters = filters || {};
    opts = opts || {};
    var equipo = Array.isArray(opts.equipo) && opts.equipo.length ? opts.equipo : null;
    var accionesPermitidas = Array.isArray(opts.acciones) && opts.acciones.length ? opts.acciones : null;
    var equipoByKey = {};
    if (equipo) equipo.forEach(function (n) { equipoByKey[recursoGroupKey(toTitleCase(n))] = n; });
    tickets = Array.isArray(tickets) ? tickets : [];

    var hasCliente = hasClienteColumn(tickets);
    var hasRequerimiento = tickets.some(function (t) { return t.requerimientoOpcion !== null; });

    // Universe first (Estado + Accion), independent of the optional filters
    // below -- matches "filters apply on top of the universe" from the spec.
    // CREAR stays out unless the view explicitly lists it (Primer Nivel).
    var incluyeCrear = !!accionesPermitidas && accionesPermitidas.indexOf('CREAR') !== -1;
    var universe = tickets.filter(function (t) { return t.estado === 1 && (incluyeCrear || t.accionNorm !== 'CREAR'); });
    var displayName = resolveRecursoDisplayNames(universe.map(recursoAsignado));
    // Real name, used for the detail (table / summary) even when the
    // resource is grouped as "Otro" in filters and charts.
    function nombreDe(t) {
      var n = recursoAsignado(t);
      if (n === 'Sin recurso') return n;
      return (equipo && equipoByKey[recursoGroupKey(n)]) || displayName(n);
    }
    function recursoDe(t) {
      var n = recursoAsignado(t);
      if (n === 'Sin recurso') return n;
      if (equipo) return equipoByKey[recursoGroupKey(n)] || RECURSO_OTRO;
      return displayName(n);
    }
    var recursoDeTicket = new Map();
    universe.forEach(function (t) { recursoDeTicket.set(t, recursoDe(t)); });

    // requerimientoOptions/recursoOptions reflect the whole active universe,
    // not narrowed by the currently applied filters (same "options don't
    // shrink as you filter" pattern as populateCapFilters' Recursos list in
    // render.js / buildSegundoNivel's own recursoOptions).
    var requerimientoOptions = hasRequerimiento
      ? Array.from(new Set(universe.map(function (t) { return t.requerimientoOpcion; }).filter(Boolean))).sort()
      : [];
    var recursoOptions;
    if (equipo) {
      var present = new Set(universe.map(function (t) { return recursoDeTicket.get(t); }));
      recursoOptions = equipo.slice().sort(function (a, b) { return a.localeCompare(b); });
      if (present.has(RECURSO_OTRO)) recursoOptions.push(RECURSO_OTRO);
      if (present.has('Sin recurso')) recursoOptions.push('Sin recurso');
    } else {
      // Sin equipo fijo (Segundo Nivel): solo quien tiene requerimientos
      // activos en las acciones de la vista (opts.acciones).
      var conAcciones = accionesPermitidas
        ? universe.filter(function (t) { return accionesPermitidas.indexOf(t.accionNorm) !== -1; })
        : universe;
      recursoOptions = Array.from(new Set(conAcciones.map(function (t) { return recursoDeTicket.get(t); }))).sort();
    }

    var clienteOptions = hasCliente ? Array.from(new Set((accionesPermitidas
      ? universe.filter(function (t) { return accionesPermitidas.indexOf(t.accionNorm) !== -1; })
      : universe).map(function (t) { return t.cliente || 'Sin cliente'; }))).sort(function (a, b) { return a.localeCompare(b); }) : [];

    // Same whole-universe rule as clienteOptions (the view's acciones only).
    var productoOptions = Array.from(new Set((accionesPermitidas
      ? universe.filter(function (t) { return accionesPermitidas.indexOf(t.accionNorm) !== -1; })
      : universe).map(function (t) { return t.producto; }))).sort(function (a, b) { return a.localeCompare(b); });
    var procesoOptions = Array.from(new Set((accionesPermitidas
      ? universe.filter(function (t) { return accionesPermitidas.indexOf(t.accionNorm) !== -1; })
      : universe).map(function (t) { return t.proceso; }).filter(Boolean))).sort(function (a, b) { return a.localeCompare(b); });

    var creacionFrom = filters.fechaCreacionFrom ? asUTCDate(filters.fechaCreacionFrom) : null;
    var creacionTo = filters.fechaCreacionTo ? asUTCDate(filters.fechaCreacionTo) : null;
    var requerimientosFilter = isAllSelector(filters.requerimientos) ? null : filters.requerimientos;
    var recursosFilter = isAllSelector(filters.recursos) ? null : filters.recursos;
    var clientesFilter = isAllSelector(filters.clientes) ? null : filters.clientes;
    var productosFilter = isAllSelector(filters.productos) ? null : filters.productos;
    // filters.proceso: single value ("Mantenimiento" / "Implementación"),
    // 'all'/falsy = no filter. Applies to KPIs, charts and rows alike.
    var procesoFilter = filters.proceso && filters.proceso !== 'all' ? filters.proceso : null;

    // Compare by calendar day (both sides truncated to UTC midnight) so a
    // ticket stamped 14:30 on the "hasta" day is still inside the range.
    function outsideRange(date, from, to) {
      if (!from && !to) return false;
      if (!date) return true;
      var day = toUTCDateOnly(date).getTime();
      if (from && day < from.getTime()) return true;
      if (to && day > to.getTime()) return true;
      return false;
    }

    var filtered = universe.filter(function (t) {
      if (outsideRange(fechaAccionActual(t), creacionFrom, creacionTo)) return false;
      if (clientesFilter && clientesFilter.indexOf(t.cliente || 'Sin cliente') === -1) return false;
      if (productosFilter && productosFilter.indexOf(t.producto) === -1) return false;
      if (procesoFilter && t.proceso !== procesoFilter) return false;
      if (requerimientosFilter && requerimientosFilter.indexOf(t.requerimientoOpcion) === -1) return false;
      if (recursosFilter && recursosFilter.indexOf(recursoDeTicket.get(t)) === -1) return false;
      return true;
    });

    // Future-scheduled support ("fechas futuras" note under the KPIs).
    // Fecha Soporte Inicial is the SCHEDULED support date, so tickets still
    // to be done (mostly REALIZAR) can carry a date after today. For the
    // permitted acciones under the Recurso/Requerimiento filters:
    //   - excluidosPosterior: left out because that date is after "hasta"
    //   - futuros: counted now with a date after today (filters.now, a
    //     test-only override like resolvePeriod's, defaults to today)
    // each with a per-acción breakdown.
    var hoy = filters.now ? asUTCDate(filters.now) : localTodayAsUTC(new Date());
    var fechasFuturas = { hoy: isoDate(hoy), hasta: creacionTo ? isoDate(creacionTo) : null,
      excluidosPosterior: 0, excluidosPorAccion: {}, futuros: 0, futurosPorAccion: {} };
    universe.forEach(function (t) {
      if (accionesPermitidas && accionesPermitidas.indexOf(t.accionNorm) === -1) return;
      if (requerimientosFilter && requerimientosFilter.indexOf(t.requerimientoOpcion) === -1) return;
      if (recursosFilter && recursosFilter.indexOf(recursoDeTicket.get(t)) === -1) return;
      if (clientesFilter && clientesFilter.indexOf(t.cliente || 'Sin cliente') === -1) return;
      if (productosFilter && productosFilter.indexOf(t.producto) === -1) return;
      if (procesoFilter && t.proceso !== procesoFilter) return;
      var fa = fechaAccionActual(t);
      if (!fa) return;
      var day = toUTCDateOnly(fa).getTime();
      if (creacionTo && day > creacionTo.getTime()) {
        fechasFuturas.excluidosPosterior += 1;
        fechasFuturas.excluidosPorAccion[t.accionNorm] = (fechasFuturas.excluidosPorAccion[t.accionNorm] || 0) + 1;
      } else if (day > hoy.getTime() && !(creacionFrom && day < creacionFrom.getTime())) {
        fechasFuturas.futuros += 1;
        fechasFuturas.futurosPorAccion[t.accionNorm] = (fechasFuturas.futurosPorAccion[t.accionNorm] || 0) + 1;
      }
    });

    var totalIds = new Set();
    var serviciosIds = new Set();
    var calidadIds = new Set();
    var recursosServiciosCount = {};
    var clienteCount = {};
    var accionCount = {};
    var productoCount = {};

    // KPIs: the whole filtered active universe (every acción).
    filtered.forEach(function (t) {
      totalIds.add(t.id);
      if (ACTIVOS_SERVICIOS_ACCIONES.indexOf(t.accionNorm) !== -1) serviciosIds.add(t.id);
      else if (ACTIVOS_CALIDAD_ACCIONES.indexOf(t.accionNorm) !== -1) calidadIds.add(t.id);
      // Any other active accion: counted in totalIds above, no bucket.
    });

    // Charts, porAccion and rows: only the permitted acciones (opts.acciones).
    var visibles = accionesPermitidas
      ? filtered.filter(function (t) { return accionesPermitidas.indexOf(t.accionNorm) !== -1; })
      : filtered;
    // filters.acciones (the Acción selection; empty = all): narrows the
    // charts and rows, but NOT porAccion / totalAcciones, so the acción KPI
    // cards always show the full breakdown. "AGENDA" and "AGENDAR ENTREGA
    // FINAL" match each other.
    var ACCION_ALIAS = { 'AGENDAR ENTREGA FINAL': 'AGENDA ENTREGA FINAL', 'ACTUALIZAR VERSION': 'ACTUALIZA VERSION' };
    function canonAccion(a) { return ACCION_ALIAS[a] || a; }
    var accionesSel = isAllSelector(filters.acciones) ? null : filters.acciones.map(canonAccion);
    function enSeleccion(t) { return !accionesSel || accionesSel.indexOf(canonAccion(t.accionNorm)) !== -1; }

    var visiblesIds = new Set();
    visibles.forEach(function (t) {
      visiblesIds.add(t.id);
      accionCount[t.accionNorm] = (accionCount[t.accionNorm] || 0) + 1;
      if (!enSeleccion(t)) return;
      productoCount[t.producto] = (productoCount[t.producto] || 0) + 1;
      if (hasCliente) clienteCount[t.cliente] = (clienteCount[t.cliente] || 0) + 1;
      // With opts.acciones, the per-resource chart counts exactly those
      // acciones (Segundo Nivel uses its own); without it, the Servicios bucket.
      if (accionesPermitidas || ACTIVOS_SERVICIOS_ACCIONES.indexOf(t.accionNorm) !== -1) {
        recursosServiciosCount[recursoDeTicket.get(t)] = (recursosServiciosCount[recursoDeTicket.get(t)] || 0) + 1;
      }
    });

    var porAccion = sortedCounts(accionCount).map(function (entry) {
      entry.color = ACTIVOS_ACCION_COLORS[entry.label] || ACTIVOS_ACCION_COLOR_FALLBACK;
      return entry;
    });

    // Per-ticket rows for the "Requerimientos de Primer Nivel" table -- every
    // ticket in `filtered` (post Recurso/date/requerimiento filters), same
    // shape/sort as buildSegundoNivel's own rows. asunto: t.asunto is always
    // null here (Asunto column confirmed absent from the real feed, same
    // graceful degradation Segundo Nivel already established) -> UI shows "—".
    var rows = visibles.filter(enSeleccion).map(function (t) {
      return {
        id: t.id,
        recursoAccion: recursoDeTicket.get(t), // group: team member, "Otro" or "Sin recurso"
        recursoNombre: nombreDe(t),            // the person's real name, for the detail
        cliente: t.cliente, // null while the Cliente column is absent -> UI shows "—"
        producto: t.producto,
        accion: t.accionNorm,
        asunto: t.asunto,
        fechaAccion: fechaAccionActual(t) ? isoDate(toUTCDateOnly(fechaAccionActual(t))) : null
      };
    });
    rows.sort(function (a, b) { return String(a.id).localeCompare(String(b.id), undefined, { numeric: true }); });

    return {
      // totalAcciones = distinct tickets in the permitted acciones (= total
      // when opts.acciones is not given).
      kpis: { total: totalIds.size, servicios: serviciosIds.size, calidad: calidadIds.size, totalAcciones: visiblesIds.size },
      recursosServicios: sortedCounts(recursosServiciosCount),
      porCliente: hasCliente ? sortedCounts(clienteCount) : [],
      porAccion: porAccion,
      porProducto: sortedCounts(productoCount),
      hasCliente: hasCliente,
      hasRequerimiento: hasRequerimiento,
      requerimientoOptions: requerimientoOptions,
      recursoOptions: recursoOptions,
      clienteOptions: clienteOptions,
      productoOptions: productoOptions,
      procesoOptions: procesoOptions,
      fechasFuturas: fechasFuturas,
      rows: rows
    };
  }

  /* ==================== Segundo Nivel de Atención ====================
     Business rule confirmed with the user: the universe is every ticket
     where estado === 1 (same active gate Tickets Activos uses) AND
     accionNorm is one of the five values below -- the same list as
     ACTIVOS_CALIDAD_ACCIONES minus REVISION EN PLANTA, which the user did
     not include in this catalog. ACTUALIZAR VERSION stays as the existing
     alias of ACTUALIZA VERSION. */
  var SEGUNDO_NIVEL_ACCIONES = ['REVISION CALIDAD', 'REVISION DEV', 'REVISION SOLUCION', 'ACTUALIZA VERSION', 'ACTUALIZAR VERSION'];

  // Accion dropdown options collapse the ACTUALIZA VERSION / ACTUALIZAR
  // VERSION alias into a single selectable value (same real-world accion,
  // two feed spellings) -- mirrors the color-slot alias ACTIVOS_ACCION_COLORS
  // already uses for the same pair. `value` is what filters.accion carries;
  // `accionesNorm` is what it matches against accionNorm.
  var SEGUNDO_NIVEL_ACCION_OPTIONS = [
    { value: 'REVISION CALIDAD', accionesNorm: ['REVISION CALIDAD'] },
    { value: 'REVISION DEV', accionesNorm: ['REVISION DEV'] },
    { value: 'REVISION SOLUCION', accionesNorm: ['REVISION SOLUCION'] },
    { value: 'ACTUALIZAR VERSION', accionesNorm: ['ACTUALIZA VERSION', 'ACTUALIZAR VERSION'] }
  ];

  // Picks the highest-count entry from a { label: count } map, or null for
  // an empty map -- shared by the insight panel's "top producto/diagnóstico/
  // acción for this resource" fields.
  function topEntry(counts) {
    var sorted = sortedCounts(counts);
    return sorted.length ? sorted[0] : null;
  }

  // buildSegundoNivel(tickets, filters): filters = { recursos: string[],
  // accion: string, selectedResource: string|null }. tickets must already
  // be normalized.
  //   - filters.recursos: free multi-select over Recurso_Accion, isAllSelector
  //     semantics (empty/['all'] = no filter) -- same as Capacidad's Recursos.
  //   - filters.accion: one of SEGUNDO_NIVEL_ACCION_OPTIONS' values, or
  //     'all'/falsy for no narrowing (the universe is already confined to
  //     the five second-level acciones, so "all" never leaks outside it).
  //   - filters.selectedResource: set by the bar-click interaction on the
  //     Recurso_Accion chart -- narrows only `rows`/`insight` below, never
  //     the charts themselves (clicking a bar highlights/filters the table,
  //     it doesn't make the other bars disappear).
  // NOTE (2026-10-02): the Segundo Nivel view no longer calls this -- it is
  // built from the same template as Primer Nivel (render.js
  // createNivelView) on top of buildActivos with opts.acciones =
  // SEGUNDO_NIVEL_ACCIONES. Kept (and still tested) only because the
  // Resumen view shares its acción catalog; safe to remove later.
  function buildSegundoNivel(tickets, filters) {
    filters = filters || {};
    tickets = Array.isArray(tickets) ? tickets : [];

    var hasCliente = hasClienteColumn(tickets);
    var hasDiagnostico = tickets.some(function (t) { return t.diagnostico !== null; });

    var universe = tickets.filter(function (t) {
      return t.estado === 1 && SEGUNDO_NIVEL_ACCIONES.indexOf(t.accionNorm) !== -1;
    });

    // recursoOptions reflects the whole second-level universe, not narrowed
    // by the currently applied filters -- same "options don't shrink as you
    // filter" pattern as buildActivos' requerimientoOptions.
    var recursoOptions = Array.from(new Set(universe.map(function (t) { return t.recursoAccion; }))).sort();

    var recursosFilter = isAllSelector(filters.recursos) ? null : filters.recursos;
    var accionGroup = null;
    if (filters.accion && filters.accion !== 'all') {
      accionGroup = SEGUNDO_NIVEL_ACCION_OPTIONS.find(function (o) { return o.value === filters.accion; }) || null;
    }

    var filtered = universe.filter(function (t) {
      if (recursosFilter && recursosFilter.indexOf(t.recursoAccion) === -1) return false;
      if (accionGroup && accionGroup.accionesNorm.indexOf(t.accionNorm) === -1) return false;
      return true;
    });

    var recursoCount = {};
    var clienteCount = {};
    var productoCount = {};
    var diagnosticoCount = {};
    filtered.forEach(function (t) {
      recursoCount[t.recursoAccion] = (recursoCount[t.recursoAccion] || 0) + 1;
      productoCount[t.producto] = (productoCount[t.producto] || 0) + 1;
      if (hasCliente) clienteCount[t.cliente] = (clienteCount[t.cliente] || 0) + 1;
      if (hasDiagnostico) diagnosticoCount[t.diagnostico] = (diagnosticoCount[t.diagnostico] || 0) + 1;
    });

    // Table + insight panel: filtered further narrowed by the bar-click
    // selection, per the division of labor documented above.
    var tableTickets = filters.selectedResource
      ? filtered.filter(function (t) { return t.recursoAccion === filters.selectedResource; })
      : filtered;

    var rows = tableTickets.map(function (t) {
      return {
        id: t.id,
        recurso: t.recursoAccion,
        cliente: t.cliente, // null while the Cliente column is absent -> UI shows "—"
        producto: t.producto,
        accion: t.accionNorm,
        asunto: t.asunto // null while the Asunto column is absent -> UI shows "—"
      };
    });
    rows.sort(function (a, b) { return String(a.id).localeCompare(String(b.id), undefined, { numeric: true }); });

    var insight = null;
    if (filters.selectedResource) {
      var insightProductoCount = {};
      var insightDiagnosticoCount = {};
      var insightAccionCount = {};
      tableTickets.forEach(function (t) {
        insightProductoCount[t.producto] = (insightProductoCount[t.producto] || 0) + 1;
        insightAccionCount[t.accionNorm] = (insightAccionCount[t.accionNorm] || 0) + 1;
        if (hasDiagnostico) insightDiagnosticoCount[t.diagnostico] = (insightDiagnosticoCount[t.diagnostico] || 0) + 1;
      });
      insight = {
        recurso: filters.selectedResource,
        total: tableTickets.length,
        topProducto: topEntry(insightProductoCount),
        topDiagnostico: hasDiagnostico ? topEntry(insightDiagnosticoCount) : null,
        topAccion: topEntry(insightAccionCount)
      };
    }

    return {
      kpis: { total: filtered.length },
      porRecurso: sortedCounts(recursoCount),
      porCliente: hasCliente ? sortedCounts(clienteCount).slice(0, 10) : [],
      porProducto: sortedCounts(productoCount),
      porDiagnostico: hasDiagnostico ? sortedCounts(diagnosticoCount) : [],
      hasCliente: hasCliente,
      hasDiagnostico: hasDiagnostico,
      recursoOptions: recursoOptions,
      accionOptions: SEGUNDO_NIVEL_ACCION_OPTIONS.map(function (o) { return o.value; }),
      rows: rows,
      insight: insight
    };
  }

  /* ==================== Dual Node/browser export ====================
     Same pattern as the reference project's mapper.js: attach to
     window in the browser, export via module.exports under Node (so
     test/mapper.test.js can require() this file directly). */
  var _root = (typeof window !== 'undefined') ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
  /* ==================== Dashboard central ====================
     Resumen de todos los módulos sobre los MISMOS tickets normalizados:
       - Tarjetas: tickets activos (Estado = 1, sin CREAR) con Fecha Soporte
         Inicial dentro del rango -- exactamente el universo de los KPIs de
         Primer/Segundo Nivel (buildActivos) --, desglosados por acción y por
         Proceso (Mantenimiento / Implementación).
       - Línea de tiempo: eventos por acción, cada uno con su propia fecha:
           REALIZAR          -> Fecha Soporte Inicial
           REVISION CALIDAD  -> Fecha Inicial Diagnóstico Calidad
           REVISION DEV      -> Fecha DEV Inicial
           REVISION SOLUCION -> Fecha Inicial Revisión Solución
           ENTREGA FINAL     -> Fecha Entrega Inicial
           CIERRE            -> ticket inactivo; fecha = la última entre
                                Fecha Entrega Final y Fecha Soporte Final
         (ACTUALIZAR VERSION y AGENDAR ENTREGA FINAL no tienen fecha propia.)
       - Tops: clientes (activos), recursos de Primer Nivel y de Calidad
         (filas de buildActivos con la configuración de cada módulo).
     filters = { desde, hasta, accion, proceso, nivel: 'todos'|'primer'|'segundo', now } */
  var DASH_ACCION_ALIAS = { 'AGENDAR ENTREGA FINAL': 'AGENDA ENTREGA FINAL', 'ACTUALIZAR VERSION': 'ACTUALIZA VERSION' };
  var DASH_ORDEN_ACCIONES = ['REALIZAR', 'AGENDA ENTREGA FINAL', 'ENTREGA FINAL', 'CIERRE', 'REVISION CALIDAD', 'REVISION DEV', 'REVISION SOLUCION', 'ACTUALIZA VERSION'];
  var DASH_SERIES = [
    { accion: 'REALIZAR', nivel: 'primer', campo: 'Fecha Soporte Inicial', fecha: function (t) { return t.fechaSoporteInicial; } },
    { accion: 'ENTREGA FINAL', nivel: 'primer', campo: 'Fecha Entrega Inicial', fecha: function (t) { return t.fechaEntregaInicial; } },
    { accion: 'CIERRE', nivel: 'primer', campo: 'ticket inactivo (Fecha Entrega Final / Soporte Final)', fecha: function (t) {
      if (t.estado === 1) return null;
      var a = t.fechaEntregaFinal, b = t.fechaSoporteFinal;
      if (a && b) return a > b ? a : b;
      return a || b || null;
    } },
    { accion: 'REVISION CALIDAD', nivel: 'segundo', campo: 'Fecha Inicial Diagnóstico Calidad', col: 'fechaCalidadInicial', fecha: function (t) { return t.fechaCalidadInicial; } },
    { accion: 'REVISION DEV', nivel: 'segundo', campo: 'Fecha DEV Inicial', col: 'fechaDevInicial', fecha: function (t) { return t.fechaDevInicial; } },
    { accion: 'REVISION SOLUCION', nivel: 'segundo', campo: 'Fecha Inicial Revisión Solución', col: 'fechaSolucionInicial', fecha: function (t) { return t.fechaSolucionInicial; } }
  ];

  function dashCanonAccion(a) { return DASH_ACCION_ALIAS[a] || a; }

  // statsPorRecursoDeTickets(tickets): ticket count ("Recuento de ID") and
  // average minutes ("Promedio de Minutos") per Recurso_Soporte over an
  // ALREADY filtered ticket list. Resources are fused accent/case-insensitively
  // and listed most tickets first. Same rules as buildTicketStatsPorRecurso:
  // blank-ID tickets and the "Sin dato" resource are skipped, and Promedio =
  // sum(Minutos) / tickets WITH a Minutos value (null when there are none).
  function statsPorRecursoDeTickets(tickets) {
    tickets = Array.isArray(tickets) ? tickets : [];
    var byKey = {}, order = [];
    tickets.forEach(function (t) {
      if (!t.recursoSoporte || t.recursoSoporte === 'Sin dato') return;
      if (t.id == null || String(t.id).trim() === '') return;
      var k = recursoGroupKey(toTitleCase(t.recursoSoporte));
      if (!byKey[k]) { byKey[k] = { recurso: t.recursoSoporte, tickets: 0, minutosSum: 0, conMinutos: 0 }; order.push(k); }
      var a = byKey[k];
      a.tickets += 1;
      if (typeof t.minutos === 'number' && isFinite(t.minutos)) { a.minutosSum += t.minutos; a.conMinutos += 1; }
    });
    function avg(sum, n) { return n > 0 ? Math.round(sum / n * 10) / 10 : null; }
    var porRecurso = order.map(function (k) {
      var a = byKey[k];
      return { recurso: a.recurso, tickets: a.tickets, conMinutos: a.conMinutos, minutosSum: round4(a.minutosSum), promedioMinutos: avg(a.minutosSum, a.conMinutos) };
    }).sort(function (x, y) { return (y.tickets - x.tickets) || x.recurso.localeCompare(y.recurso); });
    var tot = porRecurso.reduce(function (s, r) {
      return { tickets: s.tickets + r.tickets, conMinutos: s.conMinutos + r.conMinutos, minutosSum: s.minutosSum + r.minutosSum };
    }, { tickets: 0, conMinutos: 0, minutosSum: 0 });
    return {
      porRecurso: porRecurso,
      totales: { tickets: tot.tickets, conMinutos: tot.conMinutos, promedioMinutos: avg(tot.minutosSum, tot.conMinutos) }
    };
  }

  function buildDashboardCentral(tickets, filters) {
    filters = filters || {};
    tickets = Array.isArray(tickets) ? tickets : [];
    var desde = filters.desde ? asUTCDate(filters.desde) : null;
    var hasta = filters.hasta ? asUTCDate(filters.hasta) : null;
    var accionSel = filters.accion ? dashCanonAccion(filters.accion) : null;
    var procesoSel = filters.proceso || null;
    var nivel = filters.nivel || 'todos';
    var hoy = filters.now ? asUTCDate(filters.now) : localTodayAsUTC(new Date());

    function enRango(d, to) {
      if (!d) return !desde && !to;
      var day = toUTCDateOnly(d).getTime();
      if (desde && day < desde.getTime()) return false;
      if (to && day > to.getTime()) return false;
      return true;
    }
    var esProceso = function (t) { return !procesoSel || t.proceso === procesoSel; };
    var esAccion = function (t) { return !accionSel || dashCanonAccion(t.accionNorm) === accionSel; };

    // ---- Tarjetas (mismo universo que los KPIs de los módulos) ----
    var activos = tickets.filter(function (t) {
      return t.estado === 1 && t.accionNorm !== 'CREAR' && enRango(fechaAccionActual(t), hasta);
    });
    var porAccion = {}, porProceso = {}, total = 0;
    activos.forEach(function (t) {
      var a = dashCanonAccion(t.accionNorm);
      if (esProceso(t)) porAccion[a] = (porAccion[a] || 0) + 1;
      if (esAccion(t)) porProceso[t.proceso] = (porProceso[t.proceso] || 0) + 1;
      if (esProceso(t) && esAccion(t)) total += 1;
    });
    var acciones = Object.keys(porAccion).sort(function (x, y) {
      var ix = DASH_ORDEN_ACCIONES.indexOf(x), iy = DASH_ORDEN_ACCIONES.indexOf(y);
      return (ix === -1 ? 99 : ix) - (iy === -1 ? 99 : iy) || x.localeCompare(y);
    }).map(function (a) {
      return { accion: a, value: porAccion[a], nivel: ACTIVOS_CALIDAD_ACCIONES.indexOf(a) !== -1 ? 'segundo' : 'primer' };
    });

    // ---- Línea de tiempo ----
    // Sin "hasta", la línea llega hasta hoy (Fecha Soporte Inicial puede estar
    // programada a futuro y no es un evento ocurrido).
    var hastaLinea = hasta || hoy;
    var series = DASH_SERIES.filter(function (sd) {
      if (nivel !== 'todos' && sd.nivel !== nivel) return false;
      if (accionSel && sd.accion !== accionSel) return false;
      return true;
    });
    var base = tickets.filter(function (t) { return t.accionNorm !== 'CREAR' && esProceso(t); });
    var eventos = series.map(function (sd) {
      var disponible = !sd.col || base.some(function (t) { return t[sd.col] !== undefined; });
      var fechas = [];
      if (disponible) base.forEach(function (t) {
        var d = sd.fecha(t);
        if (d && enRango(d, hastaLinea)) fechas.push(toUTCDateOnly(d));
      });
      return { accion: sd.accion, nivel: sd.nivel, campo: sd.campo, disponible: disponible, fechas: fechas };
    });
    var minT = null, maxT = null;
    eventos.forEach(function (e) { e.fechas.forEach(function (d) {
      var x = d.getTime(); if (minT === null || x < minT) minT = x; if (maxT === null || x > maxT) maxT = x;
    }); });
    // Sin "desde": últimos 12 meses (evita arrastrar años casi vacíos por
    // fechas antiguas aisladas).
    var end = hastaLinea.getTime();
    var start = desde ? desde.getTime() : (minT === null ? null : Math.max(minT, end - 364 * 86400000));
    var granularidad = 'dia', buckets = [];
    if (start !== null && end !== null && start <= end) {
      var dias = Math.round((end - start) / 86400000) + 1;
      granularidad = dias <= 62 ? 'dia' : dias <= 370 ? 'semana' : 'mes';
      var keyOf = function (d) {
        if (granularidad === 'dia') return isoDate(d);
        if (granularidad === 'mes') return isoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
        var dow = (d.getUTCDay() + 6) % 7; // lunes = 0
        return isoDate(new Date(d.getTime() - dow * 86400000));
      };
      var cur = new Date(start), seen = {};
      while (cur.getTime() <= end) {
        var k = keyOf(cur); if (!seen[k]) { seen[k] = true; buckets.push(k); }
        cur = new Date(cur.getTime() + 86400000);
      }
      eventos.forEach(function (e) {
        var counts = {};
        e.fechas.forEach(function (d) { if (d.getTime() < start) return; var k = keyOf(d); counts[k] = (counts[k] || 0) + 1; });
        e.data = buckets.map(function (k) { return counts[k] || 0; });
        e.total = e.data.reduce(function (a, b) { return a + b; }, 0);
      });
    } else {
      eventos.forEach(function (e) { e.data = []; e.total = 0; });
    }
    eventos.forEach(function (e) { delete e.fechas; });

    // ---- Tops ----
    var activosFiltrados = activos.filter(function (t) { return esProceso(t) && esAccion(t); });
    var clienteCount = {};
    activosFiltrados.forEach(function (t) {
      var c = t.cliente || 'Sin cliente';
      clienteCount[c] = (clienteCount[c] || 0) + 1;
    });
    var byId = {};
    tickets.forEach(function (t) { byId[t.id] = t; });
    function topRecursos(opts) {
      var res = buildActivos(tickets, {
        fechaCreacionFrom: filters.desde || null, fechaCreacionTo: filters.hasta || null,
        acciones: accionSel ? [accionSel] : null
      }, opts);
      var counts = {};
      res.rows.forEach(function (r) {
        var t = byId[r.id];
        if (t && !esProceso(t)) return;
        counts[r.recursoAccion] = (counts[r.recursoAccion] || 0) + 1; // mismo agrupamiento que la gráfica del módulo
      });
      return sortedCounts(counts).slice(0, 10);
    }

    // "Promedio en minutos y Recuento de Tickets por Recurso": same filtered
    // set as the tops (activos in the range + acción/proceso). hasMinutos
    // looks at the whole feed so "no Minutos column" is told apart from
    // "column present but no value in this range".
    var ticketStats = statsPorRecursoDeTickets(activosFiltrados);
    ticketStats.hasMinutos = tickets.some(function (t) { return t.minutos !== undefined; });

    return {
      cards: { activos: total, acciones: acciones, mantenimiento: porProceso['Mantenimiento'] || 0, implementacion: porProceso['Implementación'] || 0 },
      linea: { granularidad: granularidad, labels: buckets, series: eventos, desde: start !== null ? isoDate(new Date(start)) : null, hasta: isoDate(hastaLinea) },
      topClientes: sortedCounts(clienteCount).slice(0, 10),
      topRecursosPrimer: topRecursos({ equipo: CAP_CARD_RECURSOS, acciones: ACTIVOS_SERVICIOS_ACCIONES }),
      topRecursosCalidad: topRecursos({ acciones: SEGUNDO_NIVEL_ACCIONES }),
      ticketStats: ticketStats,
      hasCliente: hasClienteColumn(tickets)
    };
  }

  var SOFIA_MAPPER = {
    detectColumns: detectColumns,
    findAliasColumn: findAliasColumn,
    parseFecha: parseFecha,
    monthKey: monthKey,
    toTitleCase: toTitleCase,
    recursoAsignado: recursoAsignado,
    resolveRecursoDisplayNames: resolveRecursoDisplayNames,
    initialsFromName: initialsFromName,
    CAP_CARD_RECURSOS: CAP_CARD_RECURSOS,
    CAP_DEFAULT_RECURSOS: CAP_DEFAULT_RECURSOS,
    normalizeSearchText: normalizeSearchText,
    textMatchesQuery: textMatchesQuery,
    pickDefaultRecursos: pickDefaultRecursos,
    filterRecursosByList: filterRecursosByList,
    isRecursoInList: isRecursoInList,
    normalizeRecurso: normalizeRecurso,
    groupPrioridad: groupPrioridad,
    normalizeTickets: normalizeTickets,
    buildResumen: buildResumen,
    hasClienteColumn: hasClienteColumn,
    PRODUCTO_COLORS: PRODUCTO_COLORS,
    PRODUCTO_COLOR_OTROS: PRODUCTO_COLOR_OTROS,
    JORNADA: JORNADA,
    tramiteOverlapHours: tramiteOverlapHours,
    UMBRALES: UMBRALES,
    parseHHMM: parseHHMM,
    parseTiempoLlamada: parseTiempoLlamada,
    ticketHours: ticketHours,
    easterSunday: easterSunday,
    colombianHolidays: colombianHolidays,
    countWorkingDays: countWorkingDays,
    periodCapacity: periodCapacity,
    capacityStatus: capacityStatus,
    buildCapacidad: buildCapacidad,
    AGENDA_VENTANAS: AGENDA_VENTANAS,
    CAP_EXTRA_HOLIDAYS: CAP_EXTRA_HOLIDAYS,
    dayType: dayType,
    mergeIntervals: mergeIntervals,
    freeSlots: freeSlots,
    novedadesForDay: novedadesForDay,
    novedadBlockedHours: novedadBlockedHours,
    novedadPeriodHours: novedadPeriodHours,
    inactiveIntervals: inactiveIntervals,
    isRecursoActiveOn: isRecursoActiveOn,
    isRecursoInactiveWholePeriod: isRecursoInactiveWholePeriod,
    buildAgenda: buildAgenda,
    buildTicketStatsPorRecurso: buildTicketStatsPorRecurso,
    statsPorRecursoDeTickets: statsPorRecursoDeTickets,
    RECURSO_OTRO: RECURSO_OTRO,
    buildRecursoTickets: buildRecursoTickets,
    buildActivos: buildActivos,
    fechaAccionActual: fechaAccionActual,
    buildDashboardCentral: buildDashboardCentral,
    DASH_SERIES: DASH_SERIES,
    ACTIVOS_SERVICIOS_ACCIONES: ACTIVOS_SERVICIOS_ACCIONES,
    PRIMER_NIVEL_ACCIONES: PRIMER_NIVEL_ACCIONES,
    SEGUNDO_NIVEL_ACCIONES: SEGUNDO_NIVEL_ACCIONES,
    buildSegundoNivel: buildSegundoNivel
  };
  _root.SOFIA_MAPPER = SOFIA_MAPPER;
  if (typeof module !== 'undefined' && module.exports) module.exports = SOFIA_MAPPER;
})();
