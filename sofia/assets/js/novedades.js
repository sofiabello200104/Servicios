/* Capacidad y Rendimiento: shared registry of novedades (vacaciones, días
   compensados, incapacidades, permisos, ...). Owns the "Novedades" modal (opened from the calendar header button: list,
   add form, delete, edit-key handling) and the /api/novedades calls. The
   capacity maths live in SOFIA_MAPPER (buildCapacidad / buildAgenda); this
   file only loads the records, hands them to render.js via getAll() and asks
   it to re-render (setOnChange) after every load/write. */
(function () {
  'use strict';

  const M = window.SOFIA_MAPPER;

  const API = '/api/novedades';
  const KEY_STORAGE = 'sofia.novedades.editKey';
  // Same list as lib/novedades-core.js (the server validates it again).
  const TIPOS = ['Vacaciones', 'Día compensado', 'Incapacidad', 'Permiso', 'Otra novedad', 'Retiro', 'Reintegro'];
  // Single-date status events (one "Fecha", no Hasta / hours).
  const TIPOS_ESTADO = ['Retiro', 'Reintegro'];
  function isEstado(tipo) { return TIPOS_ESTADO.indexOf(tipo) !== -1; }

  const state = {
    items: [],
    status: 'idle',      // idle | loading | ready | error
    errorMsg: '',
    busy: false,
    filters: {},
    recursos: [],
    onChange: null
  };

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function el(id) { return document.getElementById(id); }

  /* ---------- edit key (kept in localStorage, which can be unavailable) ---------- */

  function getKey() {
    try { return window.localStorage.getItem(KEY_STORAGE) || ''; } catch (e) { return ''; }
  }
  function setKey(v) {
    try {
      if (v) window.localStorage.setItem(KEY_STORAGE, v);
      else window.localStorage.removeItem(KEY_STORAGE);
      return true;
    } catch (e) { return false; }
  }

  /* ---------- API ---------- */

  const REASONS = {
    storage_not_configured: 'El almacenamiento compartido no está configurado en este despliegue (ver README: Upstash Redis en Vercel).',
    edit_key_not_configured: 'El servidor no tiene configurada la clave de edición (SOFIA_NOVEDADES_KEY).',
    invalid_edit_key: 'Clave de edición incorrecta.',
    storage_error: 'No se pudo acceder al almacenamiento. Intenta de nuevo en unos segundos.',
    not_found: 'La novedad ya no existe.',
    body_too_large: 'La solicitud es demasiado grande.'
  };

  // Resolves { ok, status, data, message }; never rejects.
  async function request(method, query, body) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (method !== 'GET') headers['x-sofia-edit-key'] = getKey();
    try {
      const res = await fetch(API + (query || ''), {
        method: method, headers: headers, cache: 'no-store', body: body ? JSON.stringify(body) : undefined
      });
      let data = null;
      try { data = await res.json(); } catch (e) { /* non-JSON (e.g. SPA fallback) */ }
      if (res.ok && data && data.ok) return { ok: true, status: res.status, data: data };
      let message = 'No se pudo completar la operación (HTTP ' + res.status + ').';
      if (data && data.reason === 'invalid_payload' && Array.isArray(data.errors)) message = data.errors.join(' ');
      else if (data && REASONS[data.reason]) message = REASONS[data.reason];
      return { ok: false, status: res.status, data: data, message: message };
    } catch (e) {
      return { ok: false, status: 0, data: null, message: 'No hay conexión con el servidor.' };
    }
  }

  function notify() { if (typeof state.onChange === 'function') state.onChange(); }

  async function reload() {
    state.status = 'loading';
    state.errorMsg = '';
    paintList();
    const r = await request('GET');
    if (r.ok) {
      state.items = Array.isArray(r.data.novedades) ? r.data.novedades : [];
      state.status = 'ready';
    } else {
      state.items = [];
      state.status = 'error';
      state.errorMsg = r.message;
    }
    notify(); // re-renders Capacidad (KPIs, cards, calendar) and this card
  }

  // Loads once (the first Capacidad render); later reloads follow writes.
  function ensureLoaded() {
    if (state.status === 'idle') reload();
  }

  /* ---------- card rendering ---------- */

  function fmtDate(iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4); }

  // Novedades matching the Capacidad filters: selected Recursos (empty = all)
  // and overlap with Desde/Hasta (an empty bound is open).
  function visibleItems() {
    const f = state.filters || {};
    const recursos = Array.isArray(f.recursos) && f.recursos.length ? f.recursos : null;
    return state.items.filter((n) => {
      if (recursos && !M.isRecursoInList(n.recurso, recursos)) return false;
      // A Retiro/Reintegro keeps applying after its date, so only a later one is out of range.
      if (f.from && n.hasta < f.from && !isEstado(n.tipo)) return false;
      if (f.to && n.desde > f.to) return false;
      return true;
    });
  }

  // Count badge on the calendar header button: novedades visible for the
  // current Capacidad filters; hidden when there are none.
  function paintBadge() {
    const badge = el('nov-open-badge');
    if (!badge) return;
    const n = state.status === 'ready' ? visibleItems().length : 0;
    badge.textContent = String(n);
    badge.hidden = n === 0;
    const btn = el('nov-open-btn');
    if (btn) btn.setAttribute('aria-label', n ? 'Novedades (' + n + ' en el periodo y recursos seleccionados)' : 'Novedades');
  }

  function paintList() {
    paintBadge();
    const box = el('nov-list');
    if (!box) return;
    if (state.status === 'idle') {
      box.innerHTML = '<p class="text-[12px] text-slate-500">Las novedades se cargan junto con los datos de Capacidad.</p>';
      return;
    }
    if (state.status === 'loading') {
      box.innerHTML = '<p class="text-[12px] text-slate-500">Cargando novedades...</p>';
      return;
    }
    if (state.status === 'error') {
      box.innerHTML = '<div class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800" role="alert">' +
        escapeHtml(state.errorMsg) + ' <button type="button" class="underline font-semibold" data-nov-retry>Reintentar</button></div>';
      return;
    }
    const items = visibleItems();
    if (!items.length) {
      box.innerHTML = '<p class="text-[12px] text-slate-500">' + (state.items.length
        ? 'No hay novedades para los recursos y el rango seleccionados.'
        : 'Aún no hay novedades registradas.') + '</p>';
      return;
    }
    const rows = items.map((n) => {
      const estado = isEstado(n.tipo);
      const horario = estado ? '—' : n.todoElDia ? 'Todo el día' : escapeHtml(n.horaInicio) + ' - ' + escapeHtml(n.horaFin);
      const rango = estado ? n.tipo + ' desde ' + fmtDate(n.desde)
        : n.desde === n.hasta ? fmtDate(n.desde) : fmtDate(n.desde) + ' - ' + fmtDate(n.hasta);
      return '<tr class="border-t border-slate-100">' +
        '<td class="py-2 pr-3 font-semibold text-slate-800">' + escapeHtml(n.recurso) + '</td>' +
        '<td class="py-2 pr-3"><span class="nov-chip">' + escapeHtml(n.tipo) + '</span></td>' +
        '<td class="py-2 pr-3 whitespace-nowrap">' + escapeHtml(rango) + '</td>' +
        '<td class="py-2 pr-3 whitespace-nowrap">' + horario + '</td>' +
        '<td class="py-2 pr-3 text-slate-600">' + escapeHtml(n.observacion || '') + '</td>' +
        '<td class="py-2 text-right"><button type="button" class="btn-secondary" data-nov-del="' + escapeHtml(n.id) + '"' +
        (state.busy ? ' disabled' : '') + ' aria-label="Eliminar novedad de ' + escapeHtml(n.recurso) + '">Eliminar</button></td></tr>';
    }).join('');
    box.innerHTML = '<div class="overflow-x-auto"><table class="w-full text-[12px] text-left">' +
      '<thead><tr class="text-[11px] uppercase tracking-wide text-slate-500">' +
      '<th class="pb-1 pr-3">Recurso</th><th class="pb-1 pr-3">Tipo</th><th class="pb-1 pr-3">Fechas</th>' +
      '<th class="pb-1 pr-3">Horario</th><th class="pb-1 pr-3">Observación</th><th class="pb-1"></th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<p class="text-[11px] text-slate-500 mt-2">' + items.length + ' novedad' + (items.length === 1 ? '' : 'es') + ' en el periodo y recursos seleccionados.</p>';
  }

  function setMsg(text, kind) {
    const p = el('nov-form-msg');
    if (!p) return;
    p.textContent = text || '';
    p.className = 'text-[12px] basis-full ' + (kind === 'ok' ? 'text-emerald-700' : 'text-red-700');
    p.hidden = !text;
  }

  function paintRecursoOptions() {
    const sel = el('nov-recurso');
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = '<option value="">Selecciona un recurso...</option>' +
      state.recursos.map((r) => '<option value="' + escapeHtml(r) + '">' + escapeHtml(r) + '</option>').join('');
    const picked = Array.isArray(state.filters.recursos) ? state.filters.recursos : [];
    if (prev && state.recursos.indexOf(prev) !== -1) sel.value = prev;
    else if (picked.length === 1 && state.recursos.indexOf(picked[0]) !== -1) sel.value = picked[0];
    if (recursoCombo) recursoCombo.sync();
  }

  // Called by render.js on every Capacidad render: filters = readCapFilters()
  // result, recursos = every resource name of the Capacidad list.
  function renderCard(filters, recursos) {
    state.filters = filters || {};
    const names = Array.isArray(recursos) ? recursos : [];
    if (names.join('|') !== state.recursos.join('|')) {
      state.recursos = names;
      paintRecursoOptions();
    }
    const desde = el('nov-desde'), hasta = el('nov-hasta');
    if (desde && !desde.value && state.filters.from) desde.value = state.filters.from;
    if (hasta && !hasta.value && state.filters.from) hasta.value = state.filters.from;
    paintList();
  }

  /* ---------- form + actions ---------- */

  function showKeyRow(show) {
    const row = el('nov-key-row');
    if (!row) return;
    row.hidden = !show;
    el('nov-key-btn').setAttribute('aria-expanded', String(show));
    if (show) {
      el('nov-key-input').value = getKey();
      el('nov-key-input').focus();
    }
  }

  function updateKeyLabel() {
    const btn = el('nov-key-btn');
    if (btn) btn.textContent = getKey() ? 'Clave de edición: guardada' : 'Clave de edición';
  }

  // Retiro/Reintegro: one "Fecha"; hide Hasta, Todo el día and the hours.
  function syncTipoFields() {
    const estado = isEstado(el('nov-tipo').value);
    el('nov-desde-label').textContent = estado ? 'Fecha' : 'Desde';
    ['nov-hasta-wrap', 'nov-todo-wrap', 'nov-horas-wrap'].forEach((id) => { el(id).style.display = estado ? 'none' : ''; });
  }

  function syncHoursEnabled() {
    const all = el('nov-todo').checked;
    el('nov-hora-inicio').disabled = all;
    el('nov-hora-fin').disabled = all;
    el('nov-horas-wrap').classList.toggle('opacity-50', all);
  }

  function readForm() {
    const estado = isEstado(el('nov-tipo').value);
    const todo = estado || el('nov-todo').checked;
    return {
      recurso: el('nov-recurso').value,
      tipo: el('nov-tipo').value,
      desde: el('nov-desde').value,
      hasta: estado ? el('nov-desde').value : el('nov-hasta').value,
      todoElDia: todo,
      horaInicio: todo ? null : el('nov-hora-inicio').value,
      horaFin: todo ? null : el('nov-hora-fin').value,
      observacion: el('nov-observacion').value
    };
  }

  function validateLocal(v) {
    if (!v.recurso) return 'Selecciona un recurso.';
    if (isEstado(v.tipo)) return v.desde ? '' : 'Indica la fecha.';
    if (!v.desde || !v.hasta) return 'Indica las fechas desde y hasta.';
    if (v.desde > v.hasta) return '"Desde" no puede ser posterior a "hasta".';
    if (!v.todoElDia) {
      if (!v.horaInicio || !v.horaFin) return 'Indica la hora de inicio y de fin.';
      if (v.horaInicio >= v.horaFin) return 'La hora de inicio debe ser anterior a la de fin.';
    }
    return '';
  }

  function setBusy(busy) {
    state.busy = busy;
    const btn = el('nov-submit');
    if (btn) btn.disabled = busy;
    paintList();
  }

  async function onSubmit(e) {
    e.preventDefault();
    if (state.busy) return;
    const v = readForm();
    const problem = validateLocal(v);
    if (problem) return setMsg(problem);
    if (!getKey()) {
      showKeyRow(true);
      return setMsg('Ingresa la clave de edición y guarda; luego vuelve a pulsar "Agregar novedad".');
    }
    setMsg('');
    setBusy(true);
    const r = await request('POST', '', v);
    if (!r.ok) {
      setBusy(false);
      if (r.status === 401) showKeyRow(true);
      return setMsg(r.message);
    }
    el('nov-observacion').value = '';
    setMsg('Novedad registrada.', 'ok');
    await reload();
    setBusy(false);
  }

  async function onDelete(id) {
    if (state.busy) return;
    const n = state.items.find((x) => x.id === id);
    if (!n) return;
    const cuando = isEstado(n.tipo) ? 'desde ' + fmtDate(n.desde) : fmtDate(n.desde) + ' - ' + fmtDate(n.hasta);
    if (!window.confirm('¿Eliminar la novedad "' + n.tipo + '" de ' + n.recurso + ' (' + cuando + ')?')) return;
    if (!getKey()) {
      showKeyRow(true);
      return setMsg('Ingresa la clave de edición y guarda; luego vuelve a eliminar.');
    }
    setMsg('');
    setBusy(true);
    const r = await request('DELETE', '?id=' + encodeURIComponent(id));
    if (!r.ok && r.status !== 404) {
      setBusy(false);
      if (r.status === 401) showKeyRow(true);
      return setMsg(r.message);
    }
    setMsg('Novedad eliminada.', 'ok');
    await reload();
    setBusy(false);
  }

  /* ---------- modal ---------- */

  function focusables() {
    return Array.prototype.filter.call(
      el('cap-novedades').querySelectorAll('button, [href], input, select, textarea'),
      (n) => !n.disabled && !n.hidden && n.offsetParent !== null
    );
  }

  function openModal() {
    const modal = el('nov-modal');
    if (!modal || !modal.hidden) return;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onModalKey);
    el('nov-recurso-input').focus();
  }

  function closeModal() {
    const modal = el('nov-modal');
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    document.removeEventListener('keydown', onModalKey);
    el('nov-open-btn').focus();
  }

  function onModalKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); return closeModal(); }
    if (e.key !== 'Tab') return;
    const items = focusables();
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  }

  // Searchable Recurso field (combobox.js) over the hidden #nov-recurso.
  let recursoCombo = null;

  function wire() {
    const card = el('cap-novedades');
    if (!card) return;
    recursoCombo = window.SOFIA_COMBOBOX.wire(el('nov-recurso'), el('nov-recurso-input'), el('nov-recurso-listbox'));
    el('nov-open-btn').addEventListener('click', openModal);
    el('nov-modal').addEventListener('click', (e) => {
      if (e.target.closest('[data-nov-close]')) closeModal();
    });
    el('nov-tipo').innerHTML = TIPOS.map((t) => '<option value="' + escapeHtml(t) + '">' + escapeHtml(t) + '</option>').join('');
    el('nov-todo').addEventListener('change', syncHoursEnabled);
    el('nov-tipo').addEventListener('change', syncTipoFields);
    syncHoursEnabled();
    syncTipoFields();
    updateKeyLabel();
    el('nov-form').addEventListener('submit', onSubmit);
    el('nov-key-btn').addEventListener('click', () => showKeyRow(el('nov-key-row').hidden));
    el('nov-key-save').addEventListener('click', () => {
      const v = el('nov-key-input').value.trim();
      if (!v) return setMsg('Escribe la clave de edición.');
      if (!setKey(v)) return setMsg('Este navegador no permite guardar la clave; no se podrá recordar.');
      updateKeyLabel();
      showKeyRow(false);
      setMsg('Clave guardada en este navegador.', 'ok');
    });
    el('nov-key-clear').addEventListener('click', () => {
      setKey('');
      el('nov-key-input').value = '';
      updateKeyLabel();
      setMsg('Clave olvidada.', 'ok');
    });
    el('nov-list').addEventListener('click', (e) => {
      const del = e.target.closest('[data-nov-del]');
      if (del) return onDelete(del.getAttribute('data-nov-del'));
      if (e.target.closest('[data-nov-retry]')) reload();
    });
  }

  wire();

  window.SOFIA_NOVEDADES = {
    TIPOS: TIPOS,
    getAll: function () { return state.items; },
    setOnChange: function (fn) { state.onChange = fn; },
    ensureLoaded: ensureLoaded,
    reload: reload,
    renderCard: renderCard
  };
})();
