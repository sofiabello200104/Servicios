# Novedades button + fixed calendar

## Objective
- Calendar section in Capacidad is always expanded: remove the collapse toggle.
- The Novedades card no longer sits permanently below the calendar; a
  "Novedades" button in the calendar header opens it in a modal dialog (form,
  edit-key controls and list), same behaviour as today.

## Scope / constraints
- Files: `index.html` (`#cap-cal-toggle` ~285, `#cap-novedades` ~315),
  `assets/js/calendar.js` (collapse state ~21, ~309-320, ~375),
  `assets/js/novedades.js`, `assets/css/app.css`.
- Modal: accessible (role="dialog", aria-modal, labelled title, focus moves in
  and returns to the button, Esc and backdrop click close, close button), fits
  phone width with internal scroll, uses theme tokens.
- Button shows a count badge of novedades visible for the current filters when
  > 0. Saving/deleting still refreshes Capacidad (KPIs, cards, calendar).
- Vanilla JS, Spanish UI copy, English code.

## Tasks
- [x] T1 Remove calendar collapse (markup, state, CSS); move Novedades into a
  modal opened from a "Novedades" button in the calendar header.

## Checks
- TDD off. `npm test` (from `sofia/`). One commit.

## Progress
- Branch `feat/novedades-boton` from main @ d75fd84.
- T1 done: collapse removed; Novedades modal + calendar-header button with count badge. npm test 155/155 pass (observed); node --check ok. Manual browser check not run.
