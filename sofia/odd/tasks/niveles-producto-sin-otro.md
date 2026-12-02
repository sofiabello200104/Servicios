# Primer / Segundo Nivel: all linked people, Producto filter, "Fecha" column

## Objective
- Primer Nivel lists every person linked to the tickets by name (no "Otro"
  grouping / tag from the fixed `CAP_CARD_RECURSOS` team).
- Both modules get a Producto filter in the top filter bar.
- Both detail tables rename the "Activo desde" column to "Fecha".

## Scope / constraints
- Both modules share one generic render (`render.js`, cfg objects ~1540 Primer
  Nivel with `equipo: M.CAP_CARD_RECURSOS`, ~1554 Segundo Nivel with
  `equipo: null`) and `buildActivos` in `mapper.js`.
- Only the table header changes to "Fecha"; the top date filter label
  "Activo desde" stays.
- The Dashboard central "Top recursos de Primer Nivel" card is out of scope (it
  still uses `CAP_CARD_RECURSOS`).
- Vanilla JS, no deps. Spanish UI copy, English code.

## Tasks
- [x] T1 Primer Nivel without "Otro": drop the fixed team so every linked person
  appears by name in filters, charts and "Resumen por recurso".
- [x] T2 Producto filter (multi-select with search, same pattern as Cliente) in
  both modules, applied by `buildActivos` to KPIs, charts, summary and table;
  cleared by Limpiar; tests.
- [x] T3 Rename the table column "Activo desde" -> "Fecha" in both modules.

## Checks
- TDD off. Runner `npm test` (from `sofia/`). One commit per task.

## Progress
- Branch `feat/niveles-producto-sin-otro` from main @ 1408e4e.
- T1 done: Primer Nivel cfg now `equipo: null`; all linked people listed by name (Otro branches in render.js are now dormant, mapper `equipo` option kept).
- T2 done: `filters.productos` + `productoOptions` in buildActivos; Producto multi-select in both modules (index.html + render.js wiring, reset in Limpiar); mapper test added.
- T3 done: table header "Activo desde" -> "Fecha" (shared ACT_TABLE_COLUMNS, both modules); date filter labels unchanged.
