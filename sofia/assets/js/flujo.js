(function () {
  'use strict';

  // "Flujo de Requerimientos" view. Data comes from /api/flujo (daily snapshot
  // diffs, see lib/flujo-api.js); every aggregation is computed client-side by
  // SOFIA_FLUJO.buildFlujo so filters other than the date range never refetch.

  const F = window.SOFIA_FLUJO;
  const PAGE_SIZE = 15;
  const DAY_MS = 86400000;

  /* ==================== Helpers ==================== */

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => Number(n || 0).toLocaleString('es-CO');
  const dash = (v) => (v == null || v === '' ? '—' : escapeHtml(v));

  // America/Bogota has no DST: UTC-5 all year.
  function bogotaToday() { return new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10); }
  function shiftDay(iso, delta) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) + delta * DAY_MS).toISOString().slice(0, 10);
  }
  function isoToDMY(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? m[3] + '/' + m[2] + '/' + m[1] : (iso || '—');
  }

  const REASONS = {
    storage_not_configured: 'El almacenamiento del historial no está configurado en este entorno.',
    odata_error: 'No se pudo consultar el servidor OData. Reintenta en unos minutos.',
    no_rows: 'El servidor OData no devolvió tickets; no se guardó la foto.',
    clock_behind_last_snapshot: 'La fecha actual es anterior a la última foto guardada.',
    snapshot_error: 'No se pudo guardar la foto. Reintenta en unos minutos.',
    storage_error: 'No se pudo leer el historial guardado.',
    invalid_range: 'El rango de fechas no es válido: «desde» debe ser anterior o igual a «hasta».',
    invalid_date: 'Alguna de las fechas no es válida.',
    range_too_large: 'El rango es demasiado largo (máximo 370 días).'
  };
  const reasonText = (r) => REASONS[r] || 'Ocurrió un error inesperado.';

  /* ==================== State ==================== */

  const state = {
    shellBuilt: false,
    days: [],            // unpacked day records (incl. baseline day before desde)
    firstDay: null,
    lastDay: null,
    desde: null,
    hasta: null,
    proceso: 'all',
    loading: false,
    loadError: null,
    snapshotRunning: false,
    snapshotMsg: null,   // { ok, text }
    fueraPage: 0,
    result: null,
    reqSeq: 0
  };

  /* ==================== Multi-select (same markup/CSS as Primer Nivel) ==================== */

  function createMulti(key, label, allText, searchable, onChange) {
    const id = 'flujo-f-' + key;
    const selected = new Set();
    let options = [];
    let query = '';

    function triggerText() {
      if (!selected.size) return allText;
      if (selected.size === 1) return Array.from(selected)[0];
      return selected.size + ' seleccionados';
    }
    function renderList() {
      const list = $(id + '-list');
      if (!list) return;
      const q = query.trim().toLowerCase();
      list.innerHTML = options.filter((o) => !q || o.toLowerCase().indexOf(q) !== -1).map((o) =>
        '<label class="multi-select-option"><input type="checkbox" value="' + escapeHtml(o) + '"' +
        (selected.has(o) ? ' checked' : '') + ' /> ' + escapeHtml(o) + '</label>').join('');
      $(id + '-all').checked = selected.size === 0;
      $(id + '-trigger').textContent = triggerText();
    }
    return {
      html() {
        return '<div><label class="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1" id="' + id + '-label">' + escapeHtml(label) + '</label>' +
          '<div class="multi-select" id="' + id + '">' +
          '<button type="button" class="filter-select multi-select-trigger" id="' + id + '-trigger" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="' + id + '-label ' + id + '-trigger">' + escapeHtml(allText) + '</button>' +
          '<div class="multi-select-panel" id="' + id + '-panel" role="listbox" hidden>' +
          (searchable ? '<input type="text" id="' + id + '-search" class="multi-select-search" placeholder="Buscar..." />' : '') +
          '<label class="multi-select-option multi-select-all"><input type="checkbox" id="' + id + '-all" checked /> Todos</label>' +
          '<div class="multi-select-list" id="' + id + '-list"></div></div></div></div>';
      },
      wire() {
        const trigger = $(id + '-trigger'), panel = $(id + '-panel');
        trigger.addEventListener('click', (e) => {
          e.stopPropagation();
          panel.hidden = !panel.hidden;
          trigger.setAttribute('aria-expanded', String(!panel.hidden));
        });
        document.addEventListener('click', (e) => {
          if (!panel.hidden && !panel.contains(e.target) && e.target !== trigger) {
            panel.hidden = true;
            trigger.setAttribute('aria-expanded', 'false');
          }
        });
        $(id + '-all').addEventListener('change', () => { selected.clear(); renderList(); onChange(); });
        $(id + '-list').addEventListener('change', (e) => {
          if (e.target.tagName !== 'INPUT') return;
          if (e.target.checked) selected.add(e.target.value); else selected.delete(e.target.value);
          renderList();
          onChange();
        });
        if (searchable) $(id + '-search').addEventListener('input', (e) => { query = e.target.value; renderList(); });
      },
      setOptions(list) {
        options = list.slice();
        // Drop selections that no longer exist in the loaded range.
        Array.from(selected).forEach((v) => { if (options.indexOf(v) === -1) selected.delete(v); });
        renderList();
      },
      get() { return Array.from(selected); },
      toggle(v) { if (selected.has(v)) selected.delete(v); else selected.add(v); renderList(); },
      has(v) { return selected.has(v); },
      clear() { selected.clear(); query = ''; const s = $(id + '-search'); if (s) s.value = ''; renderList(); }
    };
  }

  const widgets = {
    recurso: createMulti('recurso', 'Recurso', 'Todos los recursos', true, onFilterChange),
    cliente: createMulti('cliente', 'Cliente', 'Todos los clientes', true, onFilterChange),
    producto: createMulti('producto', 'Producto', 'Todos los productos', true, onFilterChange),
    accion: createMulti('accion', 'Acción', 'Todas las acciones', false, onFilterChange)
  };

  /* ==================== Shell ==================== */

  const LABEL = 'block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1';

  function shellHtml() {
    return '' +
      // Header: history info + snapshot action
      '<div class="card p-4 mb-6 flex flex-wrap items-center justify-between gap-3">' +
        '<div class="text-[12px] text-slate-600">' +
          '<div id="flujo-hist" class="font-semibold text-slate-800">Historial: cargando…</div>' +
          '<div id="flujo-snapmsg" class="mt-1" role="status" aria-live="polite"></div>' +
        '</div>' +
        '<button type="button" id="flujo-snap-btn" class="btn-primary">Tomar foto ahora</button>' +
      '</div>' +
      // Filters
      '<div class="card p-4 mb-6 flex flex-wrap items-end gap-3">' +
        widgets.recurso.html() + widgets.cliente.html() + widgets.producto.html() +
        '<div><label class="' + LABEL + '" for="flujo-f-proceso">Proceso</label>' +
          '<select id="flujo-f-proceso" class="filter-select input-base"><option value="all">Todos los procesos</option></select></div>' +
        '<div><label class="' + LABEL + '" for="flujo-f-desde">Desde</label><input type="date" id="flujo-f-desde" class="filter-select input-base" /></div>' +
        '<div><label class="' + LABEL + '" for="flujo-f-hasta">Hasta</label><input type="date" id="flujo-f-hasta" class="filter-select input-base" /></div>' +
        widgets.accion.html() +
        '<div><button type="button" id="flujo-f-limpiar" class="btn-secondary">Limpiar</button></div>' +
      '</div>' +
      '<div id="flujo-status"></div>' +
      '<div id="flujo-body">' +
        '<div id="flujo-kpis" class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 mb-6"></div>' +
        '<div class="card p-5 mb-6"><h3 class="text-sm font-bold text-slate-800 mb-1">Inventario por recurso</h3>' +
          '<p class="text-[11px] text-slate-500 mb-3">Inicial + llegaron − salieron = final. Clic en una fila para filtrar por ese recurso.</p>' +
          '<div class="overflow-x-auto"><table class="tickets-table"><thead><tr>' +
            '<th>Recurso</th><th class="text-right">Inicial</th><th class="text-right">Llegaron</th><th class="text-right">Salieron</th><th class="text-right">Final</th><th class="text-right">Neto</th>' +
          '</tr></thead><tbody id="flujo-inv-body"></tbody></table></div></div>' +
        // @@PART2-MID@@
        '<div class="card p-5 mb-6"><h3 class="text-sm font-bold text-slate-800 mb-1">Movimientos fuera de flujo</h3>' +
          '<p class="text-[11px] text-slate-500 mb-3">Cambios de acción que no son el paso siguiente: salto (se omiten pasos), retroceso u otra acción fuera de la lista.</p>' +
          '<div class="overflow-x-auto"><table class="tickets-table"><thead><tr>' +
            '<th>Fecha</th><th>Ticket</th><th>De acción</th><th>A acción</th><th>Tipo</th><th>De recurso</th><th>A recurso</th><th>Cliente</th><th>Producto</th>' +
          '</tr></thead><tbody id="flujo-fuera-body"></tbody></table></div>' +
          '<div class="flex items-center justify-between mt-3 text-[12px] text-slate-500">' +
            '<span id="flujo-fuera-label">Mostrando 0 de 0</span>' +
            '<div class="flex items-center gap-2">' +
              '<button type="button" id="flujo-fuera-prev" class="btn-secondary" disabled>Anterior</button>' +
              '<button type="button" id="flujo-fuera-next" class="btn-secondary" disabled>Siguiente</button>' +
            '</div></div></div>' +
        // @@PART2-END@@
      '</div>';
  }

  function buildShell() {
    if (state.shellBuilt) return;
    state.shellBuilt = true;
    $('flujo-content').innerHTML = shellHtml();
    Object.keys(widgets).forEach((k) => widgets[k].wire());
    widgets.accion.setOptions(F.FLUJO_ACCIONES);

    state.hasta = bogotaToday();
    state.desde = shiftDay(state.hasta, -29);
    $('flujo-f-desde').value = state.desde;
    $('flujo-f-hasta').value = state.hasta;

    $('flujo-f-proceso').addEventListener('change', (e) => { state.proceso = e.target.value; onFilterChange(); });
    ['flujo-f-desde', 'flujo-f-hasta'].forEach((id) => $(id).addEventListener('change', onDatesChange));
    $('flujo-f-limpiar').addEventListener('click', clearFilters);
    $('flujo-snap-btn').addEventListener('click', takeSnapshot);
    $('flujo-fuera-prev').addEventListener('click', () => { state.fueraPage = Math.max(0, state.fueraPage - 1); renderFuera(); });
    $('flujo-fuera-next').addEventListener('click', () => { state.fueraPage += 1; renderFuera(); });
    function toggleRow(e) {
      const tr = e.target.closest('tr[data-recurso]');
      if (!tr) return;
      widgets.recurso.toggle(tr.dataset.recurso);
      onFilterChange();
    }
    $('flujo-inv-body').addEventListener('click', toggleRow);
    $('flujo-inv-body').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleRow(e); }
    });
    // @@PART2-WIRE@@
  }

  /* ==================== Data ==================== */

  async function load() {
    const seq = ++state.reqSeq;
    state.loading = true;
    state.loadError = null;
    renderStatus();
    try {
      const url = '/api/flujo?desde=' + encodeURIComponent(state.desde) + '&hasta=' + encodeURIComponent(state.hasta);
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      let body = null;
      try { body = await res.json(); } catch (e) { /* non-JSON error page */ }
      if (seq !== state.reqSeq) return; // a newer request superseded this one
      if (!res.ok || !body || !body.ok) {
        state.loadError = reasonText(body && body.reason);
        state.days = [];
      } else {
        state.days = (body.days || []).map(F.unpackDay).filter(Boolean);
        state.firstDay = body.firstDay || null;
        state.lastDay = body.lastDay || null;
      }
    } catch (e) {
      if (seq !== state.reqSeq) return;
      state.loadError = 'No se pudo conectar con el servidor. Revisa tu conexión y reintenta.';
      state.days = [];
    }
    state.loading = false;
    refreshOptions();
    recompute();
  }

  // Options come from the whole loaded range, never narrowed by the filters.
  function refreshOptions() {
    const rec = {}, cli = {}, pro = {}, prc = {};
    function add(map, v) { if (v != null && v !== '' && !map[F.personKey(v)]) map[F.personKey(v)] = v; }
    state.days.forEach((d) => {
      d.counts.forEach((r) => { add(rec, r[0]); add(cli, r[2]); add(pro, r[3]); add(prc, r[4]); });
      d.events.forEach((e) => { add(rec, e.deRecurso); add(rec, e.aRecurso); add(cli, e.cliente); add(pro, e.producto); add(prc, e.proceso); });
    });
    const sorted = (m) => Object.keys(m).map((k) => m[k]).sort((a, b) => a.localeCompare(b, 'es'));
    widgets.recurso.setOptions(sorted(rec));
    widgets.cliente.setOptions(sorted(cli));
    widgets.producto.setOptions(sorted(pro));
    const sel = $('flujo-f-proceso');
    const procesos = sorted(prc);
    sel.innerHTML = '<option value="all">Todos los procesos</option>' +
      procesos.map((p) => '<option value="' + escapeHtml(p) + '">' + escapeHtml(p) + '</option>').join('');
    if (procesos.indexOf(state.proceso) === -1) state.proceso = 'all';
    sel.value = state.proceso;
  }

  function currentFilters() {
    return {
      recursos: widgets.recurso.get(),
      clientes: widgets.cliente.get(),
      productos: widgets.producto.get(),
      proceso: state.proceso === 'all' ? null : [state.proceso],
      acciones: widgets.accion.get(),
      desde: state.desde,
      hasta: state.hasta
    };
  }

  function recompute() {
    state.result = F.buildFlujo(state.days, currentFilters());
    state.fueraPage = 0;
    renderAll();
  }

  /* ==================== Events ==================== */

  function onFilterChange() { if (!state.loading) recompute(); }

  function onDatesChange() {
    const d = $('flujo-f-desde').value, h = $('flujo-f-hasta').value;
    if (!d || !h) return;
    state.desde = d;
    state.hasta = h;
    if (d > h) {
      state.loadError = reasonText('invalid_range');
      state.days = [];
      state.result = null;
      renderStatus();
      return;
    }
    load();
  }

  function clearFilters() {
    Object.keys(widgets).forEach((k) => widgets[k].clear());
    state.proceso = 'all';
    $('flujo-f-proceso').value = 'all';
    state.hasta = bogotaToday();
    state.desde = shiftDay(state.hasta, -29);
    $('flujo-f-desde').value = state.desde;
    $('flujo-f-hasta').value = state.hasta;
    load();
  }

  async function takeSnapshot() {
    if (state.snapshotRunning) return;
    state.snapshotRunning = true;
    state.snapshotMsg = { ok: null, text: 'Tomando foto… puede tardar unos minutos.' };
    renderHeader();
    try {
      const res = await fetch('/api/flujo-snapshot', { method: 'POST', headers: { Accept: 'application/json' } });
      let body = null;
      try { body = await res.json(); } catch (e) { /* ignore */ }
      if (res.ok && body && body.ok) {
        state.snapshotMsg = {
          ok: true,
          text: 'Foto del ' + isoToDMY(body.fecha) + ' guardada: ' + fmt(body.tickets) + ' tickets activos, ' + fmt(body.events) + ' eventos.'
        };
        state.snapshotRunning = false;
        await load();
        return;
      }
      state.snapshotMsg = { ok: false, text: 'No se pudo tomar la foto. ' + reasonText(body && body.reason) };
    } catch (e) {
      state.snapshotMsg = { ok: false, text: 'No se pudo tomar la foto: se perdió la conexión con el servidor.' };
    }
    state.snapshotRunning = false;
    renderHeader();
  }

  /* ==================== Render ==================== */

  function renderHeader() {
    const hist = $('flujo-hist');
    if (!hist) return;
    hist.textContent = state.firstDay
      ? 'Historial desde ' + isoToDMY(state.firstDay) + ' · Última foto: ' + isoToDMY(state.lastDay)
      : 'Aún no hay fotos guardadas';
    const msg = $('flujo-snapmsg');
    const m = state.snapshotMsg;
    msg.textContent = m ? m.text : '';
    msg.className = 'mt-1 ' + (m && m.ok === false ? 'text-rose-600' : m && m.ok ? 'text-emerald-700' : 'text-slate-500');
    const btn = $('flujo-snap-btn');
    btn.disabled = state.snapshotRunning;
    btn.textContent = state.snapshotRunning ? 'Tomando foto…' : 'Tomar foto ahora';
  }

  const EMPTY_BASE = 'card p-6 mb-6 text-sm text-slate-600';

  // Returns whether the analysis sections should be shown.
  function renderStatus() {
    const box = $('flujo-status'), body = $('flujo-body');
    if (!box) return false;
    let html = '', showBody = true;
    if (state.loading && !state.days.length) {
      html = '<div class="' + EMPTY_BASE + '">Cargando historial…</div>';
      showBody = false;
    } else if (state.loadError) {
      html = '<div class="' + EMPTY_BASE + ' text-rose-600" role="alert">' + escapeHtml(state.loadError) + '</div>';
      showBody = false;
    } else if (!state.firstDay) {
      html = '<div class="' + EMPTY_BASE + '"><h3 class="text-base font-bold text-slate-900 mb-2">Todavía no hay historial</h3>' +
        '<p>El historial de movimientos se construye comparando fotos diarias de los tickets activos. Empieza con la primera foto, ' +
        'que se toma automáticamente cada día a las 6:00 a. m. (hora de Colombia). También puedes tomarla ahora con el botón «Tomar foto ahora».</p></div>';
      showBody = false;
    } else if (!state.days.length) {
      html = '<div class="' + EMPTY_BASE + '"><h3 class="text-base font-bold text-slate-900 mb-2">Sin fotos en el rango</h3>' +
        '<p>No hay fotos guardadas entre el ' + escapeHtml(isoToDMY(state.desde)) + ' y el ' + escapeHtml(isoToDMY(state.hasta)) +
        '. El historial empieza el ' + escapeHtml(isoToDMY(state.firstDay)) + '; ajusta las fechas para verlo.</p></div>';
      showBody = false;
    } else if (state.firstDay === state.lastDay) {
      html = '<div class="' + EMPTY_BASE + ' bg-brand-50" style="background:var(--brand-soft);border-color:var(--brand-line);">' +
        '<p><strong>Solo hay una foto (' + escapeHtml(isoToDMY(state.firstDay)) + ').</strong> Sirve como punto de partida: el inventario ya se muestra, ' +
        'pero los movimientos aparecerán a partir del segundo día, cuando haya una foto para comparar.</p></div>';
    }
    box.innerHTML = html;
    body.hidden = !showBody;
    return showBody;
  }

  function renderAll() {
    renderHeader();
    if (!renderStatus() || !state.result) return;
    renderKpis();
    renderInventario();
    renderFuera();
    // @@PART2-RENDER@@
  }

  function kpiCard(title, value, sub) {
    return '<div class="card p-4"><div class="text-[12px] font-semibold text-slate-700 leading-tight">' + escapeHtml(title) + '</div>' +
      '<div class="mt-3 text-2xl font-extrabold text-slate-900 kpi-num">' + value + '</div>' +
      '<div class="text-[11px] text-slate-500 mt-1">' + (sub || '&nbsp;') + '</div></div>';
  }

  function pct(x) { return (x * 100).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' %'; }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n)); }

  function renderKpis() {
    const k = state.result.kpis, r = state.result.rango;
    $('flujo-kpis').innerHTML =
      kpiCard('Inventario inicial', fmt(k.inicial), r.baseline ? 'al ' + escapeHtml(isoToDMY(r.baseline)) : '') +
      kpiCard('Llegaron', fmt(k.llegaron), 'a un recurso del filtro') +
      kpiCard('Salieron', fmt(k.salieron), 'de un recurso del filtro') +
      kpiCard('Inventario final', fmt(k.final), 'Neto ' + signed(k.neto)) +
      kpiCard('Movimientos', fmt(k.movimientos), 'cambios de acción o recurso') +
      kpiCard('Fuera de flujo', fmt(k.fueraDeFlujo), k.movimientos ? pct(k.tasaFueraDeFlujo) + ' de los movimientos' : 'sin movimientos');
  }

  function renderInventario() {
    const inv = state.result.inventario;
    const body = $('flujo-inv-body');
    if (!inv.filas.length) {
      body.innerHTML = '<tr><td colspan="6" class="text-center text-slate-400 py-6">Sin datos para los filtros seleccionados</td></tr>';
      return;
    }
    const num = (v) => '<td class="text-right kpi-num">' + fmt(v) + '</td>';
    const rows = inv.filas.map((r) => {
      const sel = widgets.recurso.has(r.recurso);
      return '<tr data-recurso="' + escapeHtml(r.recurso) + '" class="cursor-pointer" tabindex="0" aria-pressed="' + sel + '"' +
        ' title="Clic para filtrar por ' + escapeHtml(r.recurso) + '"' + (sel ? ' style="background:var(--brand-soft);"' : '') + '>' +
        '<td class="font-medium">' + escapeHtml(r.recurso) + '</td>' + num(r.inicial) + num(r.llegaron) + num(r.salieron) + num(r.final) +
        '<td class="text-right kpi-num">' + signed(r.neto) + '</td></tr>';
    });
    const t = inv.total;
    rows.push('<tr style="border-top:2px solid var(--line);font-weight:700;"><td>Total</td>' + num(t.inicial) + num(t.llegaron) + num(t.salieron) + num(t.final) +
      '<td class="text-right kpi-num">' + signed(t.neto) + '</td></tr>');
    body.innerHTML = rows.join('');
  }

  const TIPO_LABEL = {
    salto: ['Salto', 'chip-warn'],
    retroceso: ['Retroceso', 'chip-bad'],
    fuera_de_lista: ['Fuera de lista', 'chip-mute']
  };

  function renderFuera() {
    if (!state.result) return;
    const lista = state.result.fueraDeFlujo.lista.slice().sort((a, b) =>
      a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : (a.id < b.id ? -1 : 1));
    const pages = Math.max(1, Math.ceil(lista.length / PAGE_SIZE));
    if (state.fueraPage >= pages) state.fueraPage = pages - 1;
    const start = state.fueraPage * PAGE_SIZE;
    const slice = lista.slice(start, start + PAGE_SIZE);
    $('flujo-fuera-body').innerHTML = slice.length ? slice.map((e) => {
      const t = TIPO_LABEL[e.flowClass] || [e.flowClass, 'chip-mute'];
      return '<tr><td class="whitespace-nowrap">' + escapeHtml(isoToDMY(e.fecha)) + '</td><td class="det-id">' + escapeHtml(e.id) + '</td>' +
        '<td>' + dash(e.deAccion) + '</td><td>' + dash(e.aAccion) + '</td>' +
        '<td><span class="chip ' + t[1] + '">' + escapeHtml(t[0]) + '</span></td>' +
        '<td>' + dash(e.deRecurso) + '</td><td>' + dash(e.aRecurso) + '</td><td>' + dash(e.cliente) + '</td><td>' + dash(e.producto) + '</td></tr>';
    }).join('') : '<tr><td colspan="9" class="text-center text-slate-400 py-6">No hay movimientos fuera de flujo para los filtros seleccionados</td></tr>';
    $('flujo-fuera-label').textContent = lista.length
      ? 'Mostrando ' + (start + 1) + '–' + (start + slice.length) + ' de ' + fmt(lista.length)
      : 'Mostrando 0 de 0';
    $('flujo-fuera-prev').disabled = state.fueraPage <= 0;
    $('flujo-fuera-next').disabled = state.fueraPage >= pages - 1;
  }

  /* ==================== Public ==================== */

  let _loadedOnce = false;
  function show() {
    buildShell();
    if (!_loadedOnce) { _loadedOnce = true; load(); }
  }

  window.SOFIA_FLUJO_VIEW = { show };
})();
