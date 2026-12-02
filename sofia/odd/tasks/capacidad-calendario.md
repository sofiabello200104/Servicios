# Capacidad: availability calendar (Diario / Semanal / Mensual)

## Objective
Add an interactive availability and schedule calendar to "Capacidad y
Rendimiento", between the "Memoria de cálculo" banner (`#cap-calculo-banner`)
and "Detalle por recurso", synced with the view's filters, so a planner can see
each resource's real free time before booking new work.

## Why
The resource cards only show period totals (capacity / reserved / available);
they do not show WHEN a resource is free.

## Scope / constraints
- Vanilla JS stack (`index.html`, `assets/js/*`, `assets/css/app.css`), no
  framework, no new dependencies, no build step. The request mentioned
  React/Next.js; it does not apply to this codebase.
- "Components" = separate render functions in a new `assets/js/calendar.js`
  (`renderCalendarSection`, `renderDayView`, `renderWeekView`,
  `renderMonthView`) plus pure, tested utilities in `mapper.js` (busy blocks
  per resource/day, free-slot computation, day status).
- Reuse the existing business rules as the single source of truth: `JORNADA`,
  `tramiteOverlapHours`, `colombianHolidays`, `countWorkingDays`,
  `capacityStatus`/`UMBRALES` badges, `ticketHours` blocks, extra-source rows
  (`horaInicio`/`horaFin`), recurso resolution (`buildExtraSourcesResolver`).
- Keep the current visual language (white cards, soft borders, corporate blue,
  existing badges). Spanish UI copy, English code/comments.

## Business rules
- Schedulable: Mon-Fri 08:00-12:00 and 14:00-17:00 (7 h/day). Free gaps inside
  these windows = "Espacio disponible".
- Lunch 12:50-14:00: subtle non-working shading.
- Trámite: 12:00-12:50 Mon-Fri, 17:00-17:30 Mon-Thu: soft hatch "Trámite"; a
  booked activity there renders normally and counts as usage.
- Weekends + Colombian holidays (existing algorithm, plus an optional
  configurable extra-holiday list): grey "Festivo"/non-working, 0 available h.
- Overlapping or duplicated blocks (e.g. block 1 and block 3 with the same
  interval) are merged when computing free time, never double-subtracted;
  null dates/times are skipped safely.

## Tasks
- [x] T1 Pure utilities in mapper.js + tests: per resource/day busy blocks
  (tickets block 1 & 3 + extra sources, with cliente/proyecto/ticket/fuente
  metadata), merged intervals, free slots within schedulable windows, day
  summary (available h, booked h, % use, status badge), non-working/holiday
  detection with configurable extra holidays.
- [x] T2 Calendar section shell: card between banner and Detalle por recurso,
  collapse/expand, Diario/Semanal/Mensual pills, prev/next/today navigation,
  "Mostrar espacios disponibles" switch (on by default), focus date synced to
  Desde/Hasta, reacts to Recursos/Cliente/Proyecto/Limpiar, loading skeleton and
  empty state.
- [x] T3 Day view: hour axis 08:00-17:30, one row per selected resource (avatar
  initials + name), busy blocks with tooltip (cliente, proyecto, ticket/actividad,
  range, duration), free blocks dashed "Libre: 10:00 - 12:00 (2h)", lunch and
  trámite shading. Cliente/Proyecto filter: matching blocks highlighted, others
  grey "Ocupado en otro proyecto" (still subtract availability).
- [x] T4 Week view (Mon-Fri) and Month view: week cells Recurso x Día with
  free vs booked pill + status colour + main free ranges, click -> Day view of
  that date; month grid (weekends dimmed, holidays marked) with team available
  h, % use, "N recursos libres · X h disp.", click -> Day view.

## Assumptions
- Resource profile tags (Consultor / Asesor / Analista QA) are shown only if a
  source provides them; none does today, so they are omitted.
- Default view: Semanal.

## Acceptance criteria
- Calendar appears between the banner and Detalle por recurso and follows all
  top filters, including Limpiar.
- Free time matches the Memoria de cálculo rules; holidays (e.g. 2026-12-08,
  2026-12-25) show 0 available hours.
- `npm test` passes.

## Checks
- TDD: off (no project TDD config). Runner: `npm test` (from `sofia/`).
- Forecast ~900+ authored changed lines; delivery follows the user's habit
  (work-unit commits, push to main on request).

## Progress
- Branch `feat/capacidad-calendario` from main @ 1dc2c71 (1dc2c71 not pushed yet).
- T1 done: mapper.js buildAgenda/dayType/mergeIntervals/freeSlots/CAP_EXTRA_HOLIDAYS + 8 tests; npm test 148/148.
- T4 done: Week (Mon-Fri, recurso x day pills + free ranges) and Month views, click -> Day view; npm test 148/148.
- T3 done: Day view (hour axis 08:00-17:30, lunch/trámite shading, busy/free blocks with tooltips, dim non-matching Cliente/Proyecto blocks); npm test 148/148.
- T2 done: calendar.js shell (pills, nav, free switch, collapse, empty state) wired from renderCapacidad; section in index.html; CSS; npm test 148/148.

## Next step
Manual browser check, then push/PR on request.
