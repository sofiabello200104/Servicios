# Capacidad filters + tickets-stats chart move to Dashboard central

## Objective
Show every resource in Capacidad y Rendimiento (no hardcoded subset), improve the
Recursos and Cliente filter UX, and move the "Promedio en minutos y Recuento de
Tickets por Recurso" chart from Capacidad to the Dashboard central.

## Problem / why
- Capacidad only offers and renders the 12 people in `CAP_CARD_RECURSOS`
  (`assets/js/mapper.js`). The OData query itself has no `$filter`; the
  restriction is client-side.
- Recursos multi-select has no search box; Cliente is a native `<select>` that is
  hard to use with many clients.
- The tickets-stats chart belongs with the Dashboard central tops.

## Scope / constraints
- Stack is vanilla JS (`index.html`, `assets/js/*`), Node `server.js`, Vercel. No
  framework migration, no new dependencies, no build step.
- Matching of names is accent- and case-insensitive (reuse existing helpers such
  as `M.isRecursoInList` / normalizers where they fit).
- Keep existing styles and loading/empty-state patterns.

## Tasks
- [x] T1 Remove the `CAP_CARD_RECURSOS` restriction: Recursos filter lists 100% of
  resources (empty/null names excluded or bucketed safely); resource cards show
  every resource in the current selection. Default selection (initial load and
  "Limpiar") = exactly these 6 (exact or partial, accent/case-insensitive):
  Lina María Peralta Montealegre, Xiomara Lizeth Naranjo Pascuas, Edwin Yitzjak
  Campos Pisso, Marlon Hernando Serna Loaiza, Jaiber Mauricio Torrente Quintero,
  Jaider David Ramirez Lozada. User can freely tick/untick any resource; "Todos"
  master checkbox toggles all. Update tests and README sections that describe the
  12-person scope.
- [x] T2 Recursos multi-select: search input at the top of the panel, real-time,
  accent/case-insensitive (same pattern as the existing Primer Nivel recurso
  search).
- [x] T3 Cliente filter: replace native `<select>` with a searchable combobox
  (real-time, accent/case-insensitive), "Todos los clientes" first, keeps the
  Cliente -> Proyecto cascade and the "Limpiar" reset, disabled/help state when
  the Cliente column is absent.
- [x] T4 Move "Promedio en minutos y Recuento de Tickets por Recurso" (chart +
  summary footer: Tickets del equipo / Promedio del equipo) out of Capacidad into
  the Dashboard central, full width (`col-span-full`) directly below the 3 top
  cards (which keep 3 columns on desktop). Fed by the Dashboard central data and
  its active filters; same styling (light blue Promedio de Minutos, dark blue
  Recuento de Tickets, value labels on top, summary footer); long x-axis names
  must not overlap.

## Acceptance criteria
- Capacidad opens with the 6 default resources ticked; "Limpiar" restores them.
- Any resource in the data can be selected; search filters both lists live.
- Capacidad no longer shows the tickets-stats chart; Dashboard central does, and
  it reacts to its filters.
- `npm test` passes.

## Checks
- TDD: off (no project TDD config; same as previous feature docs). Runner:
  `npm test` (from `sofia/`).
- Delivery strategy: ask-on-risk. One work-unit commit per task on
  `feat/capacidad-filtros-dashboard`.

## Progress
- Branch `feat/capacidad-filtros-dashboard` created from `origin/main` @ 30c3c09.
- T1 done: CAP_DEFAULT_RECURSOS + pickDefaultRecursos; Capacidad lists every
  resource; empty or full selection = no Recursos filter; `npm test` 138 pass.

- T2 done: search box in the Recursos panel using M.textMatchesQuery (tested in T1).

- T3 done: Cliente combobox (input + listbox) over the hidden native select, which
  keeps value/cascade/disabled state; no new pure logic (reuses textMatchesQuery).

- T4 done: chart moved to Dashboard central (dashboard.js renderTicketStats), fed by
  buildDashboardCentral().ticketStats (statsPorRecursoDeTickets); Capacidad render
  code removed; `npm test` 140 pass.

- Native review (assess: medium, 649 lines) granted; lineage
  review-7ded86786c72a236. Reviewer capture unavailable: the in-process reviewer
  needs the `claude` CLI on PATH (not found). No review verdict yet.

## Next step
Make the `claude` CLI available on PATH and rerun the reliability capture, or
skip the review; then browser check and delivery decision (push/PR user-owned).
