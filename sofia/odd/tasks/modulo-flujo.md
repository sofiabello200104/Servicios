# Feature: modulo-flujo

## Objective
New dashboard module "Flujo" to analyse how requirements move between people and acciones: starting inventory per person, arrivals, exits, ending inventory, transitions, out-of-flow moves, dwell time and reassignments.

## Problem / why
The OData feed (ID12086_Tickets_medidor, the only source, confirmed by the owner 2026-12-29) is a point-in-time snapshot: one row per ticket with its CURRENT accion, Recurso_Accion, Estado and some per-stage dates. It has no change history. History therefore has to be built by storing a daily snapshot and diffing consecutive snapshots.

## Decisions (owner, 2026-12-29)
- Module name: "Flujo". Filters like Primer Nivel de Atención (Recurso, Cliente, Producto, Proceso, date range, Acción) but Acción lists the 9 flow acciones.
- Official flow (single line): CREAR -> REALIZAR -> REVISION CALIDAD -> REVISION DEV -> REVISION SOLUCION -> ACTUALIZAR VERSION -> AGENDA ENTREGA FINAL -> ENTREGA FINAL -> CIERRE. Aliases: AGENDAR ENTREGA FINAL = AGENDA ENTREGA FINAL; ACTUALIZA VERSION = ACTUALIZAR VERSION.
- When the accion changes the ticket normally moves to another person (arrival for the new person, exit for the previous one).
- Out of flow = any change that is not "next step": skip (jump forward over steps), backward (retroceso), or an accion outside the flow list. Flow order is configurable in code (single constant).
- Owner asked for a "complete" analysis; complementary analyses chosen by the orchestrator: inventory per person (inicial / llegaron / salieron / final / neto), daily inventory evolution, transition matrices (accion->accion, persona->persona), out-of-flow list + rate, dwell time per accion, reassignment/rebound ranking.

## Design
- Storage: existing Upstash Redis (same env as novedades). Compact daily snapshot of active tickets (Estado = 1) `{id: [accion, recurso, cliente, producto, proceso]}`; keep only the LAST full snapshot plus append-only daily events and small daily per-person/per-accion counts (bounded storage, no full snapshot per day). Local fallback under `data/flujo/` (gitignored).
- Events from diffing previous vs current snapshot: `nuevo` (ticket appears), `movimiento` (accion and/or recurso changed), `salida` (ticket no longer active: closed/inactive). Each event: fecha (America/Bogota day), id, de/a accion, de/a recurso, cliente, producto, proceso, flowClass (`siguiente` | `salto` | `retroceso` | `fuera_de_lista` | `reasignacion` when only the person changed).
- Snapshot job: Vercel Cron once a day (Hobby limit) calling a snapshot function that fetches OData server-side, normalizes with the existing mapper, diffs, stores. Auth: Vercel cron `Authorization: Bearer CRON_SECRET` OR a valid session (manual "Tomar foto ahora" button). Idempotent per day (re-running the same day replaces that day's diff from the same base).
- Limitation (accepted): history starts the day the job first runs; multiple changes within one day collapse into one.

## Scope / tasks
- [x] T1 `lib/flujo-core.js` (pure): flow constants + aliases, classify transition, compact snapshot, diff -> events, daily counts, aggregations for the UI (per-person inventory over a range, daily series, matrices, out-of-flow list, dwell time, reassignment ranking). Tests in `test/flujo-core.test.js`, wired into `npm test`.
- [x] T2 Storage + API: Redis/file store, `api/flujo-snapshot.js` (cron or session), `api/flujo.js` (GET range data, session-protected via `lib/vercel-auth.js`), `server.js` local routes, `vercel.json` routes/functions/crons. Tests for store + handlers.
- [ ] T3 UI module "Flujo": sidebar entry, view, filters (Primer Nivel style), KPIs, charts (theme palette via `SOFIA_THEME`, dataviz rules), tables, "Tomar foto ahora", empty state explaining history starts on first snapshot.
- [ ] T4 README section + owner setup (CRON_SECRET in Vercel) + production check.

## Acceptance criteria
- After two snapshots on different days the module shows correct inicial/llegaron/salieron/final per person and lists out-of-flow moves with de/a accion and persona.
- Filters narrow every KPI, chart and table.
- Snapshot endpoint rejects requests without session or cron secret.
- Storage per day stays small (events + counts only).

## TDD / checks
- TDD: off (project config). Runner: `npm test`.

## Delivery
- Work-unit commits per task on `feat/modulo-flujo`; forecast > 400 authored lines (several slices). Merge to `main` (owner's usual flow) after T4 and owner setup.

## Progress
- Created 2026-12-29.
- T1 done (7d9509f): single UMD source `assets/js/flujo-core.js` (browser `window.SOFIA_FLUJO`, served by the protected `api/page.js` allowlist), `lib/flujo-core.js` re-exports it for functions. `test/flujo-core.test.js` 23/23. Mapper now also exports `recursoAsignado` and `resolveRecursoDisplayNames`.
- T2 done (27b0ec2): `lib/flujo-store.js` (Redis + `data/flujo/`), `lib/flujo-snapshot.js` (`runSnapshot`, idempotent per Bogota day via last+base), `lib/flujo-api.js`, `lib/odata-fetch.js`, `api/flujo.js`, `api/flujo-snapshot.js`, `server.js` routes, `vercel.json` routes/functions/cron (`0 11 * * *`). `test/flujo-api.test.js` 21/21; `npm test` all suites green. Measured: synthetic 5,000 active tickets -> packed snapshot ~122 KB (state last+base ~244 KB, under Upstash 1 MB), packed day counts ~17 KB (~3 KB gzip).

## Next step
T3 (UI). Owner setup still pending: CRON_SECRET in Vercel (T4).
