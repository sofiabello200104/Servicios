/* Capacidad y Rendimiento: availability calendar (Diario / Semanal / Mensual).
   Pure rendering + local view state. All business rules (schedulable windows,
   trámite franjas, holidays, merged busy time, status bands) come from
   SOFIA_MAPPER.buildAgenda, so this file never re-implements them. It is fed
   by render.js' renderCapacidad(), so it follows every top filter, including
   Limpiar. */
(function () {
  'use strict';

  const M = window.SOFIA_MAPPER;

  const VIEWS = ['day', 'week', 'month'];
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const DOW_LONG = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const DOW_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  const state = {
    view: 'week',
    focus: null,        // ISO date the current view is centred on
    rangeKey: null,     // last "from|to" of the top filters (detects range changes)
    showFree: true,
    tickets: [],
    extraRows: [],
    filters: {}
  };

  /* ---------- small helpers ---------- */

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Multi-line tooltip text for a title="" attribute.
  function tip(lines) {
    return escapeHtml(lines.filter(Boolean).join('\n')).replace(/\n/g, '&#10;');
  }

  function toDate(iso) { return new Date(iso + 'T00:00:00Z'); }
  function toIso(d) { return d.toISOString().slice(0, 10); }
  function addDays(iso, n) { const d = toDate(iso); d.setUTCDate(d.getUTCDate() + n); return toIso(d); }
  function dow(iso) { return toDate(iso).getUTCDay(); }
  function mondayOf(iso) { const w = dow(iso); return addDays(iso, w === 0 ? -6 : 1 - w); }
  function monthStart(iso) { return iso.slice(0, 8) + '01'; }
  function monthEnd(iso) { const d = toDate(monthStart(iso)); d.setUTCMonth(d.getUTCMonth() + 1, 0); return toIso(d); }
  function addMonths(iso, n) {
    const d = toDate(monthStart(iso)); d.setUTCMonth(d.getUTCMonth() + n);
    return toIso(d);
  }
  function localToday() {
    const n = new Date();
    return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
  }
  function dayNum(iso) { return Number(iso.slice(8, 10)); }
  function shortDate(iso) { return dayNum(iso) + ' ' + MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3); }

  // Decimal hours -> "H:MM" (e.g. 9.5 -> "9:30").
  function fmtTime(h) {
    const total = Math.round(h * 60);
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }
  // Duration in hours -> "2h" / "1,5h".
  function fmtDur(h) {
    const r = Math.round(h * 100) / 100;
    return String(r).replace('.', ',') + 'h';
  }
  function fmtRange(s, e) { return fmtTime(s) + ' - ' + fmtTime(e); }

  function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  function dayTypeLabel(tipo) {
    return tipo === 'festivo' ? 'Festivo' : tipo === 'finDeSemana' ? 'Fin de semana' : '';
  }

  function clamp(iso, from, to) {
    if (from && iso < from) return from;
    if (to && iso > to) return to;
    return iso;
  }

  // Visible range of the current view for the focus date.
  function viewRange() {
    const f = state.focus;
    if (state.view === 'day') return { from: f, to: f };
    if (state.view === 'week') { const m = mondayOf(f); return { from: m, to: addDays(m, 4) }; }
    return { from: monthStart(f), to: monthEnd(f) };
  }

  function viewLabel() {
    const f = state.focus;
    if (state.view === 'day') return capitalize(DOW_LONG[dow(f)]) + ', ' + dayNum(f) + ' de ' + MONTHS[Number(f.slice(5, 7)) - 1] + ' de ' + f.slice(0, 4);
    if (state.view === 'week') {
      const r = viewRange();
      return 'Semana del ' + shortDate(r.from) + ' al ' + shortDate(r.to) + ' de ' + r.to.slice(0, 4);
    }
    return capitalize(MONTHS[Number(f.slice(5, 7)) - 1]) + ' de ' + f.slice(0, 4);
  }

  /* ---------- views (T3 / T4) ---------- */

  /* ---------- Day view (T3) ---------- */

  const AXIS_START = 8;
  const AXIS_END = 17.5;
  const AXIS_SPAN = AXIS_END - AXIS_START;
  const LUNCH = { start: 12 + 50 / 60, end: 14 };

  function pctX(h) { return Math.max(0, Math.min(100, (h - AXIS_START) / AXIS_SPAN * 100)); }
  function posStyle(start, end) {
    const l = pctX(start);
    return 'left:' + l.toFixed(3) + '%;width:' + Math.max(0, pctX(end) - l).toFixed(3) + '%;';
  }

  function resourceCell(name, color) {
    return '<div class="cal-rowlabel">' +
      '<div class="cap-avatar cal-avatar" style="background:' + escapeHtml(color) + ';" aria-hidden="true">' + escapeHtml(M.initialsFromName(name)) + '</div>' +
      '<span class="cal-rowname" title="' + escapeHtml(name) + '">' + escapeHtml(name) + '</span></div>';
  }

  // Assigns each block a lane so overlapping activities (e.g. a duplicated
  // block 1 / block 3) stack instead of hiding each other.
  function assignLanes(blocks) {
    const laneEnds = [];
    const lanes = blocks.map((b) => {
      let i = laneEnds.findIndex((e) => e <= b.start);
      if (i === -1) { i = laneEnds.length; laneEnds.push(0); }
      laneEnds[i] = b.end;
      return i;
    });
    return { lanes: lanes, count: Math.max(1, laneEnds.length) };
  }

  function blockTitle(b, dim) {
    return tip([
      dim ? 'Ocupado en otro proyecto' : (b.fuente === 'Ticket' ? 'Ticket' : b.fuente),
      b.cliente ? 'Cliente: ' + b.cliente : '',
      'Proyecto: ' + (b.proyecto || 'Sin proyecto'),
      b.ticketId != null ? 'Ticket: ' + b.ticketId : '',
      b.actividad && b.actividad !== b.fuente ? 'Actividad: ' + b.actividad : (b.fuente !== 'Ticket' ? 'Fuente: ' + b.fuente : ''),
      'Horario: ' + fmtRange(b.start, b.end) + ' (' + fmtDur(b.hours) + ')'
    ]);
  }

  function novedadTitle(n) {
    return tip([
      'Novedad: ' + n.tipo,
      n.todoElDia ? 'Todo el día' : 'Horario: ' + fmtRange(n.start, n.end),
      n.observacion ? 'Observación: ' + n.observacion : ''
    ]);
  }

  // Distinct tipos of a day's novedades, for compact labels.
  function novedadTipos(day) {
    return Array.from(new Set((day.novedades || []).map((n) => n.tipo)));
  }

  function dayTrackHtml(day, filterActive) {
    if (day.tipo !== 'laboral') {
      return '<div class="cal-track cal-track-off"><span class="cal-off-label">' + dayTypeLabel(day.tipo) + '</span></div>';
    }
    // Retired days (Retiro/Reintegro): no free time; booked history stays visible.
    let html = '<div class="cal-track' + (day.inactive ? ' cal-track-retirado' : '') + '">';
    if (day.inactive) html += '<span class="cal-retirado-tag">Retirado</span>';
    // Static shading: lunch and the trámite franjas of that weekday.
    html += '<div class="cal-shade cal-shade-lunch" style="' + posStyle(LUNCH.start, LUNCH.end) + '" title="Almuerzo (no laborable)"></div>';
    const franjas = dow(day.date) === 5 ? M.JORNADA.viernes.franjasTramite : M.JORNADA.lunesAJueves.franjasTramite;
    franjas.forEach((f) => {
      html += '<div class="cal-shade cal-shade-tramite" style="' + posStyle(f.inicio, f.fin) + '" title="Trámite: ' + fmtRange(f.inicio, f.fin) + '"></div>';
    });
    if (state.showFree) {
      day.free.forEach((f) => {
        html += '<div class="cal-free" style="' + posStyle(f.start, f.end) + '" title="' + tip(['Espacio disponible', fmtRange(f.start, f.end) + ' (' + fmtDur(f.hours) + ')']) + '">' +
          '<span>Libre: ' + fmtRange(f.start, f.end) + ' (' + fmtDur(f.hours) + ')</span></div>';
      });
    }
    // Novedades (vacaciones, permisos, ...): own block type, under booked work.
    (day.novedades || []).forEach((n) => {
      html += '<div class="cal-novedad" style="' + posStyle(n.start, n.end) + '" title="' + novedadTitle(n) + '">' +
        '<span>' + escapeHtml(n.tipo) + '</span></div>';
    });
    const placed = assignLanes(day.blocks);
    day.blocks.forEach((b, i) => {
      const dim = filterActive && !b.matchesFilter;
      const h = 100 / placed.count;
      html += '<div class="cal-block' + (dim ? ' cal-block-dim' : '') + '" style="' + posStyle(b.start, b.end) + 'top:' + (placed.lanes[i] * h).toFixed(2) + '%;height:' + h.toFixed(2) + '%;" title="' + blockTitle(b, dim) + '">' +
        '<span>' + escapeHtml(dim ? 'Ocupado en otro proyecto' : (b.proyecto || b.actividad || 'Ocupado')) + '</span></div>';
    });
    return html + '</div>';
  }

  function renderDayView(agenda) {
    const iso = agenda.days[0];
    const f = state.filters || {};
    const filterActive = !!((f.cliente && f.cliente !== 'all') || (f.proyecto && f.proyecto !== 'all'));
    let axis = '<div class="cal-row cal-row-head"><div class="cal-rowlabel cal-rowlabel-head">Recurso</div><div class="cal-track cal-axis">';
    for (let h = AXIS_START; h < AXIS_END; h += 0.5) {
      axis += '<span class="cal-tick' + (h % 1 ? ' cal-tick-half' : '') + '" style="left:' + pctX(h).toFixed(3) + '%;">' + (h % 1 ? '' : fmtTime(h)) + '</span>';
    }
    axis += '</div><div class="cal-rowsum cal-rowsum-head">Resumen</div></div>';
    const rows = agenda.recursos.map((r) => {
      const day = r.days[iso];
      const summary = day.tipo !== 'laboral'
        ? '<span class="cal-pill-status cal-pill-off">' + dayTypeLabel(day.tipo) + '</span>'
        : day.inactive
          ? '<span class="cal-pill-status cal-pill-off">Retirado</span>' + (day.bookedHours > 0 ? '<span class="cal-sum-free">' + fmtDur(day.bookedHours) + ' ocup.</span>' : '')
          : '<span class="cal-pill-status ' + escapeHtml(day.badgeClass) + '" title="' + escapeHtml(day.estado) + '">' + fmtDur(day.bookedHours) + ' ocup. · ' + Math.round(day.pct) + '%</span>' +
          (state.showFree ? '<span class="cal-sum-free">' + fmtDur(day.availableHours) + ' disp.</span>' : '') +
          (day.novedades && day.novedades.length ? '<span class="cal-sum-nov">' + escapeHtml(novedadTipos(day).join(', ')) + '</span>' : '');
      return '<div class="cal-row">' + resourceCell(r.recurso, day.color) + dayTrackHtml(day, filterActive) + '<div class="cal-rowsum">' + summary + '</div></div>';
    }).join('');
    return '<div class="cal-day">' + axis + rows + '</div>';
  }
  /* ---------- Week view (T4) ---------- */

  function weekCellHtml(day) {
    if (day.tipo !== 'laboral') {
      return '<div class="cal-cell cal-cell-off"><span class="cal-pill-status cal-pill-off">' + dayTypeLabel(day.tipo) + '</span></div>';
    }
    if (day.inactive) {
      const booked = day.bookedHours > 0 ? '<span class="cal-cell-free">' + fmtDur(day.bookedHours) + ' ocup.</span>' : '';
      return '<button type="button" class="cal-cell cal-cell-btn cal-cell-retirado" data-cal-date="' + day.date + '" title="' +
        tip([shortDate(day.date) + ' · Retirado', day.bookedHours > 0 ? 'Ocupado: ' + fmtDur(day.bookedHours) : '']) + '">' +
        '<span class="cal-pill-status cal-pill-off">Retirado</span>' + booked + '</button>';
    }
    const title = tip([
      shortDate(day.date) + ' · ' + day.estado,
      'Ocupado: ' + fmtDur(day.bookedHours) + ' de ' + fmtDur(day.capacidad) + ' (' + Math.round(day.pct) + '%)',
      'Disponible: ' + fmtDur(day.availableHours),
      day.free.length ? 'Libre: ' + day.free.map((s) => fmtRange(s.start, s.end)).join(', ') : '',
      ...(day.novedades || []).map((n) => n.tipo + (n.todoElDia ? ' (todo el día)' : ' (' + fmtRange(n.start, n.end) + ')'))
    ]);
    let html = '<button type="button" class="cal-cell cal-cell-btn" data-cal-date="' + day.date + '" title="' + title + '">' +
      '<span class="cal-pill-status ' + escapeHtml(day.badgeClass) + '">' + fmtDur(day.bookedHours) + ' ocup.' +
      (state.showFree ? ' · ' + fmtDur(day.availableHours) + ' libres' : '') + '</span>';
    if (state.showFree && day.free.length) {
      const shown = day.free.slice(0, 2).map((s) => '<span>' + fmtRange(s.start, s.end) + '</span>').join('');
      html += '<span class="cal-cell-free">' + shown + (day.free.length > 2 ? '<span>+' + (day.free.length - 2) + ' más</span>' : '') + '</span>';
    }
    const nt = novedadTipos(day);
    if (nt.length) html += '<span class="cal-cell-nov">' + escapeHtml(nt.join(', ')) + '</span>';
    return html + '</button>';
  }

  function renderWeekView(agenda) {
    const cols = 'grid-template-columns:190px repeat(' + agenda.days.length + ',minmax(120px,1fr));';
    let html = '<div class="cal-week" style="' + cols + '">';
    html += '<div class="cal-wk-head cal-wk-head-first">Recurso</div>';
    agenda.days.forEach((iso) => {
      const type = M.dayType(iso);
      html += '<div class="cal-wk-head' + (type !== 'laboral' ? ' cal-wk-head-off' : '') + '">' + DOW_SHORT[dow(iso)] + ' ' + dayNum(iso) + '</div>';
    });
    agenda.recursos.forEach((r) => {
      const first = r.days[agenda.days[0]];
      html += '<div class="cal-wk-name">' + resourceCell(r.recurso, first.color) + '</div>';
      agenda.days.forEach((iso) => { html += '<div class="cal-wk-cell">' + weekCellHtml(r.days[iso]) + '</div>'; });
    });
    return html + '</div>';
  }

  /* ---------- Month view (T4) ---------- */

  function monthCellHtml(iso, agenda) {
    const tipo = M.dayType(iso);
    const head = '<span class="cal-mo-num">' + dayNum(iso) + '</span>';
    if (tipo !== 'laboral') {
      return '<div class="cal-mo-cell cal-mo-off">' + head + '<span class="cal-mo-tag">' + dayTypeLabel(tipo) + '</span></div>';
    }
    let booked = 0, cap = 0, avail = 0, freeCount = 0, novCount = 0;
    agenda.recursos.forEach((r) => {
      const d = r.days[iso];
      booked += d.bookedHours; cap += d.capacidad; avail += d.availableHours;
      if (d.availableHours > 0) freeCount++;
      if (d.novedades && d.novedades.length) novCount++;
    });
    const pct = cap > 0 ? booked / cap * 100 : 0;
    const st = M.capacityStatus(pct);
    const title = tip([
      shortDate(iso) + ' · ' + st.estado,
      'Equipo: ' + fmtDur(booked) + ' ocupadas de ' + fmtDur(cap) + ' (' + Math.round(pct) + '%)',
      'Disponible: ' + fmtDur(avail),
      novCount ? 'Con novedad: ' + novCount + (novCount === 1 ? ' recurso' : ' recursos') : ''
    ]);
    return '<button type="button" class="cal-mo-cell cal-mo-btn" data-cal-date="' + iso + '" title="' + title + '">' + head +
      '<span class="cal-pill-status ' + escapeHtml(st.badgeClass) + '">' + Math.round(pct) + '% uso</span>' +
      (state.showFree ? '<span class="cal-mo-free">' + freeCount + ' recursos libres · ' + fmtDur(avail) + ' disp.</span>' : '') +
      (novCount ? '<span class="cal-cell-nov">' + novCount + ' con novedad</span>' : '') +
      '</button>';
  }

  function renderMonthView(agenda) {
    let html = '<div class="cal-month">';
    ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].forEach((d) => { html += '<div class="cal-wk-head">' + d + '</div>'; });
    const pad = (dow(agenda.days[0]) + 6) % 7; // Monday-first offset
    for (let i = 0; i < pad; i++) html += '<div class="cal-mo-cell cal-mo-empty"></div>';
    agenda.days.forEach((iso) => { html += monthCellHtml(iso, agenda); });
    return html + '</div>';
  }

  /* ---------- section shell ---------- */

  function el(id) { return document.getElementById(id); }

  function legendHtml() {
    return '<div class="cal-legend">' +
      '<span><i class="cal-dot cal-dot-busy"></i>Ocupado</span>' +
      (state.showFree ? '<span><i class="cal-dot cal-dot-free"></i>Libre</span>' : '') +
      '<span><i class="cal-dot cal-dot-tramite"></i>Trámite</span>' +
      '<span><i class="cal-dot cal-dot-novedad"></i>Novedad</span>' +
      '<span><i class="cal-dot cal-dot-retirado"></i>Retirado</span>' +
      '<span><i class="cal-dot cal-dot-off"></i>Festivo / no laboral</span>' +
      '</div>';
  }

  function paint() {
    const section = el('cap-calendario');
    if (!section || !state.focus) return;

    el('cap-cal-label').textContent = viewLabel();
    el('cap-cal-free').checked = state.showFree;
    section.querySelectorAll('[data-cal-view]').forEach((b) => {
      const on = b.getAttribute('data-cal-view') === state.view;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    const range = viewRange();
    const agenda = M.buildAgenda(state.tickets, state.filters, state.extraRows, { from: range.from, to: range.to });
    const body = el('cap-cal-body');
    if (!agenda.recursos.length) {
      body.innerHTML = '<p class="cal-empty">No hay recursos para los filtros seleccionados.</p>';
      return;
    }
    const html = state.view === 'day' ? renderDayView(agenda) : state.view === 'week' ? renderWeekView(agenda) : renderMonthView(agenda);
    body.innerHTML = legendHtml() + html;
  }

  // Called by render.js on every Capacidad render (data load, any filter
  // change, Limpiar). The focus date follows Desde; it is re-synced whenever
  // the Desde/Hasta range changes and otherwise only clamped into it, so
  // calendar navigation never touches the top filters.
  function renderCalendarSection(tickets, extraRows, filters) {
    state.tickets = tickets || [];
    state.extraRows = extraRows || [];
    state.filters = filters || {};
    const from = state.filters.from || null;
    const to = state.filters.to || null;
    const key = (from || '') + '|' + (to || '');
    if (!state.focus || key !== state.rangeKey) {
      state.focus = clamp(from || to || localToday(), from, to);
      state.rangeKey = key;
    }
    paint();
  }

  function step(dir) {
    if (state.view === 'day') {
      state.focus = addDays(state.focus, dir);
    } else if (state.view === 'week') {
      state.focus = addDays(state.focus, 7 * dir);
    } else {
      state.focus = addMonths(state.focus, dir);
    }
    paint();
  }

  function wire() {
    const section = el('cap-calendario');
    if (!section) return;
    section.querySelectorAll('[data-cal-view]').forEach((b) => {
      b.addEventListener('click', () => {
        const v = b.getAttribute('data-cal-view');
        if (VIEWS.indexOf(v) !== -1) { state.view = v; paint(); }
      });
    });
    el('cap-cal-prev').addEventListener('click', () => step(-1));
    el('cap-cal-next').addEventListener('click', () => step(1));
    el('cap-cal-today').addEventListener('click', () => { state.focus = localToday(); paint(); });
    el('cap-cal-free').addEventListener('change', (e) => { state.showFree = e.target.checked; paint(); });
    // Week cells / month days drill into the Day view of that date.
    el('cap-cal-body').addEventListener('click', (e) => {
      const target = e.target.closest('[data-cal-date]');
      if (!target) return;
      state.view = 'day';
      state.focus = target.getAttribute('data-cal-date');
      paint();
    });
  }

  wire();

  window.SOFIA_CALENDAR = {
    renderCalendarSection: renderCalendarSection,
    renderDayView: renderDayView,
    renderWeekView: renderWeekView,
    renderMonthView: renderMonthView
  };
})();
