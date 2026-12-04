# Capacidad: shared registry of novedades (vacaciones, días compensados, ...)

## Objective
Let the team register absences/novelties per resource (vacaciones, día
compensado, incapacidad, permiso, otra novedad) that persist in a shared
database, survive reloads, are visible to everyone, and are reflected in
Capacidad (capacity reduced, calendar blocks marked).

## Why
Capacidad today assumes every resource has 7 h/day available; known absences
make "Disponibles" and the calendar overstate real availability.

## Decisions (user-approved)
- Storage: shared database = Upstash Redis via Vercel Marketplace, accessed with
  its REST API using `fetch` (no npm dependencies). Env vars: accept
  `KV_REST_API_URL`/`KV_REST_API_TOKEN` or
  `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`.
- No app login exists: reads are open; create/delete require a shared edit key
  `SOFIA_NOVEDADES_KEY` (env var) sent in a header, entered once in the UI and
  remembered in localStorage. If the key env var is unset, writes are refused.

## Scope / constraints
- Vercel serverless function `api/novedades.js` (+ route and function entry in
  `vercel.json`) and the same endpoints in local `server.js`. Local fallback when
  no Redis env vars: a JSON file next to the existing local config.
- Record: `{ id, recurso, tipo, desde, hasta, todoElDia, horaInicio, horaFin,
  observacion, creadoEn }`. Validate server-side (known tipo, ISO dates,
  desde <= hasta, hours inside the day, text length limits, recurso non-empty).
- Effect on Capacidad: for each working day covered, a full-day novedad removes
  that resource's daily capacity (7 h); a partial one blocks its time range
  inside the schedulable windows. Weekends/holidays unaffected. Calendar shows
  novedades as a distinct labelled block (e.g. "Vacaciones") with no free time
  under it. KPIs/cards use the reduced capacity.
- UI in Capacidad: a "Novedades" card (list filtered by the current Recursos and
  date range, add form, delete with confirmation, loading/error/empty states,
  edit-key prompt). Spanish UI copy, English code. Vanilla JS, no deps.

## Tasks
- [x] T1 Storage + API: `api/novedades.js` (GET list, POST create, DELETE by id)
  with Redis REST and validation; same handlers in `server.js` with local JSON
  fallback; `vercel.json` route; pure validation helper unit-tested.
- [x] T2 Capacity integration: pure mapper logic applying novedades to
  per-day capacity and to `buildAgenda`/`buildCapacidad`; tests.
- [x] T3 UI: Novedades card + calendar rendering of novedad blocks + data load
  wired into Capacidad render; README section with Vercel setup steps.

## Checks
- TDD off. Runner `npm test` (from `sofia/`). One commit per task.

## Progress
- Branch `feat/capacidad-novedades` from main @ d85e6e7.
- T1 done: lib/novedades-core.js (validation, edit key, Redis REST + file stores, shared handler), api/novedades.js, server.js routes, vercel.json route. `npm test` 15/15 new tests pass; local curl smoke test OK (GET/POST/DELETE, 401/400 paths).
- T2 done: mapper novedadesForDay/novedadBlockedHours/novedadPeriodHours; buildCapacidad (filters.novedades) and buildAgenda (opts.novedades / filters.novedades, day.novedades) apply them. `npm test` 155 + 15 pass.
- T3 done: assets/js/novedades.js (card, API client, edit key), index.html card + banner, render.js wiring (filters.novedades), calendar.js day/week/month rendering, CSS, README Vercel setup. `npm test` 155 + 15 pass; jsdom-free DOM-stub smoke of card + calendar OK; local server serves card and API.
