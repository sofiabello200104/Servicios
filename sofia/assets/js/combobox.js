(function () {
  'use strict';

  /* Searchable combobox over a hidden native <select>. The <select> stays the
     source of truth (value, options, disabled state and its 'change' event),
     so existing readers and listeners keep working; the text input + listbox
     are only its UI. Matching ignores accents and case
     (SOFIA_MAPPER.textMatchesQuery). Used by Capacidad's Cliente filter and
     the Novedades Recurso field. */

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // wire(sel, input, box) -> { sync }. sync() copies the selected option's
  // text and the disabled state into the input; call it after rebuilding
  // the options or changing sel.value from code.
  function wire(sel, input, box) {
    const M = window.SOFIA_MAPPER;
    let active = -1;

    function sync() {
      const opt = sel.options[sel.selectedIndex];
      input.disabled = sel.disabled;
      // An empty-value option ("Selecciona...") leaves the field blank so its
      // placeholder shows instead.
      input.value = opt && opt.value !== '' ? opt.textContent : '';
    }

    function setOpen(open) {
      box.hidden = !open;
      input.setAttribute('aria-expanded', String(open));
      if (!open) active = -1;
    }

    function visibleOptions() { return Array.from(box.querySelectorAll('.combo-option')); }

    function setActive(i) {
      const opts = visibleOptions();
      if (!opts.length) { active = -1; return; }
      active = (i + opts.length) % opts.length;
      opts.forEach((el, n) => el.classList.toggle('active', n === active));
      opts[active].scrollIntoView({ block: 'nearest' });
    }

    // query '' lists everything; otherwise only the matching options.
    function renderList(query) {
      const rows = Array.from(sel.options).filter((o) => M.textMatchesQuery(o.textContent, query));
      box.innerHTML = rows.length
        ? rows.map((o) => (
            '<div class="multi-select-option combo-option" role="option" data-value="' + escapeHtml(o.value) + '"' +
            ' aria-selected="' + (o.value === sel.value) + '">' + escapeHtml(o.textContent) + '</div>'
          )).join('')
        : '<div class="combo-empty">Sin coincidencias</div>';
      active = -1;
    }

    function openList(query) {
      if (input.disabled) return;
      renderList(query || '');
      setOpen(true);
    }

    function choose(value) {
      const changed = sel.value !== value;
      sel.value = value;
      sync();
      setOpen(false);
      // Same event the native <select> fires, so existing listeners run.
      if (changed) sel.dispatchEvent(new Event('change'));
    }

    // Focusing lists everything and selects the text, so typing replaces it.
    input.addEventListener('focus', () => { if (!input.disabled) { input.select(); openList(''); } });
    input.addEventListener('click', () => { if (box.hidden) openList(''); });
    input.addEventListener('input', () => openList(input.value));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (box.hidden) openList('');
        setActive(active + (e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const opts = visibleOptions();
        // Enter with nothing highlighted picks the only match, if unique.
        const pick = active >= 0 ? opts[active] : (opts.length === 1 ? opts[0] : null);
        if (pick) choose(pick.dataset.value);
      } else if (e.key === 'Escape' && !box.hidden) {
        // Close only the list; an enclosing dialog must not see this Escape.
        e.stopPropagation();
        setOpen(false);
        sync();
      }
    });
    // mousedown (not click) so it lands before the input's blur.
    box.addEventListener('mousedown', (e) => {
      const opt = e.target.closest('.combo-option');
      if (!opt) return;
      e.preventDefault();
      choose(opt.dataset.value);
    });
    // Leaving the field without picking restores the current selection.
    input.addEventListener('blur', () => { setOpen(false); sync(); });

    sync();
    return { sync: sync };
  }

  window.SOFIA_COMBOBOX = { wire: wire };
})();
