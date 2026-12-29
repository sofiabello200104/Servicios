# Novedades: Retiro / Reintegro (single-date employment status)

## Objective
Register when a person leaves (Retiro) or comes back (Reintegro) with ONE date,
so Capacidad stops counting them from the retiro date and counts them again from
the reintegro date, without touching history before the change.

## Rules (user-approved)
- New tipos `Retiro` and `Reintegro`, each with a single date (`desde`); no
  `hasta`, no hours, no 366-day limit. Other tipos unchanged.
- Per resource, events sorted by date define inactive intervals:
  Retiro D1 -> inactive from D1; a later Reintegro D2 ends it (inactive
  D1 .. D2-1). Reintegro with no previous Retiro has no effect. Repeated
  retiro/reintegro cycles allowed. Same-day conflicts: the later-created event
  wins (by creadoEn).
- Inactive working days: capacity 0 for that resource (like a full-day
  novedad), calendar shows the day as "Retirado" (no free time).
- If the whole selected period is inactive for a resource, it is excluded from
  Capacidad team totals, the Detalle por recurso cards and the calendar rows
  (still selectable in the Recursos filter, marked e.g. "(retirado)").
- Tickets in inactive days are still shown/counted as booked work (history);
  only capacity changes.
- Novedades modal: when tipo is Retiro/Reintegro, show a single "Fecha" field
  (hide Hasta / Todo el día / horas); list shows "Retiro desde 15/12/2026".

## Scope
- `lib/novedades-core.js` validation + tests (`test/novedades-core.test.js`).
- `assets/js/mapper.js` pure status logic (inactive intervals, isActive on a
  date, period fully inactive) applied in buildCapacidad / buildAgenda + tests.
- `assets/js/novedades.js`, `index.html`, `assets/js/calendar.js`,
  `assets/js/render.js`, README.

## Tasks
- [x] T1 Validation + mapper status logic + capacity/agenda integration + tests.
- [x] T2 UI: form single date for Retiro/Reintegro, list wording, calendar
  "Retirado", exclusion of fully inactive resources, "(retirado)" mark in the
  Recursos filter, README.

## Checks
- TDD off. `npm test` (from `sofia/`). One commit per task.

## Progress
- Branch `feat/novedades-retiro-reintegro` from main @ 6d5b2f3.
- T1 done: core validation (Retiro/Reintegro single date), mapper status helpers
  (inactiveIntervals, isRecursoActiveOn, isRecursoInactiveWholePeriod) applied in buildCapacidad
  and buildAgenda (day.inactive / estadoLaboral "Retirado"); npm test 164+17 pass.
- T2 done: novedades.js single-date form/list wording, calendar "Retirado" (day/week), "(retirado)"
  mark in the Recursos filter (render.js), CSS, README; npm test 164+17 pass. UI not exercised in a browser.
