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
    collapsed: false,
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

  function renderDayView(agenda) { return '<p class="text-xs text-slate-500">Vista diaria en construcción.</p>'; }
  function renderWeekView(agenda) { return '<p class="text-xs text-slate-500">Vista semanal en construcción.</p>'; }
  function renderMonthView(agenda) { return '<p class="text-xs text-slate-500">Vista mensual en construcción.</p>'; }

  /* ---------- section shell ---------- */

  function el(id) { return document.getElementById(id); }

  function legendHtml() {
    return '<div class="cal-legend">' +
      '<span><i class="cal-dot cal-dot-busy"></i>Ocupado</span>' +
      (state.showFree ? '<span><i class="cal-dot cal-dot-free"></i>Libre</span>' : '') +
      '<span><i class="cal-dot cal-dot-tramite"></i>Trámite</span>' +
      '<span><i class="cal-dot cal-dot-off"></i>Festivo / no laboral</span>' +
      '</div>';
  }

  function paint() {
    const section = el('cap-calendario');
    if (!section || !state.focus) return;

    el('cap-cal-body-wrap').classList.toggle('hidden', state.collapsed);
    el('cap-cal-toggle').setAttribute('aria-expanded', String(!state.collapsed));
    el('cap-cal-toggle-label').textContent = state.collapsed ? 'Expandir' : 'Colapsar';
    el('cap-cal-toggle-icon').style.transform = state.collapsed ? 'rotate(-90deg)' : '';
    el('cap-cal-label').textContent = viewLabel();
    el('cap-cal-free').checked = state.showFree;
    section.querySelectorAll('[data-cal-view]').forEach((b) => {
      const on = b.getAttribute('data-cal-view') === state.view;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    if (state.collapsed) return;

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
    el('cap-cal-toggle').addEventListener('click', () => { state.collapsed = !state.collapsed; paint(); });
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
