# Warm Spring theme + collapsible sidebar

## Objective
- The left sidebar (module navigation) can be hidden/shown on desktop, with the
  choice remembered per browser.
- Replace the sky-blue look with a clean, warm theme based on the user's
  "Warm Spring" palette, applied consistently to every module.

## Decisions
- Brand: Teal `#00968A` (deep `#0F6E68`, soft `#E3F4F1`) replaces `--brand`
  `#0EA5E9` / `--brand-deep` `#0369A1` / `--brand-soft` `#E0F2FE` and every
  hard-coded sky/blue accent.
- Neutrals (clean, warm): page bg `#F7F5F0`, panel `#FFFFFF`, line `#E7E1D6`,
  ink `#2A2520`, ink-soft `#5C544B`, ink-mute `#9A9086`.
- Sidebar: light (cream `#FBF8F2`, border `#E7E1D6`), ink text, active item teal
  soft background + teal text/indicator. Replaces the dark navy sidebar.
- Chart categorical order (validated with the dataviz validator, light mode:
  all checks pass, CVD worst adjacent ΔE 8.0): `#00968A` teal, `#E0701F`
  pumpkin, `#6577D4` periwinkle, `#D9475C` coral, `#B98500` marigold,
  `#9B59B6` plum. Fixed order, never cycled; a 7th+ series folds into "Otros".
  Series color follows the entity, not its rank.
- Status (semáforo, reserved, never used as series colors): Alta Disponibilidad
  `#3F72AF` (soft `#E6EEF8`), Óptimo `#2E8B57` (soft `#E4F3EA`), Límite
  `#B07A00` (soft `#FBF0D6`), Saturado `#C0392B` (soft `#F9E3E0`). Keep their
  labels so status is never color-only.
- Text never uses series colors; grids/axes recessive (line/ink-mute).

## Scope / constraints
- Centralize: CSS custom properties in `assets/css/app.css` + one JS palette
  object (e.g. in `charts.js`) consumed by render.js, dashboard.js,
  calendar.js, correspondencia.js, novedades.js. Remove scattered hex where
  practical. Tailwind CDN utility classes with sky/blue/indigo colors are
  replaced by the tokens.
- No dark mode exists today; do not add one.
- Vanilla JS, no deps. Spanish UI copy, English code.

## Tasks
- [x] T1 Collapsible sidebar: toggle button (header or sidebar edge), main
  content expands, state in localStorage (try/catch), keyboard accessible
  (aria-expanded), existing mobile behaviour (`#sidebar-backdrop`) unchanged.
  Charts resize after toggling.
- [x] T2 Theme tokens + light sidebar + all UI accents (buttons, pills, badges,
  banners, filters, tables, calendar, novedades, KPI cards) across modules.
- [x] T3 Chart palette + status colors centralized and applied in every chart
  of every module (Dashboard central, Capacidad, Primer/Segundo Nivel,
  Correspondencia); update tests that assert colors.

## Checks
- TDD off. Runner `npm test` (from `sofia/`). One commit per task.

## Progress
- Branch `feat/tema-warm-spring` from main @ cca135f.
- T1 done: hamburger toggles desktop collapse (body.sidebar-collapsed, localStorage sofia.sidebarCollapsed), aria-expanded, resize dispatched. npm test: 155+15 pass, 0 fail.
- T2 done: warm tokens in :root, Tailwind config remaps slate-* to warm greys + brand-* teal scale, light sidebar, banners/chips/buttons/calendar/novedades restyled via tokens. npm test: 155+15 pass.
- T3 done: assets/js/theme.js (SOFIA_THEME) loaded first and consumed by mapper/charts/render/dashboard/correspondencia; semaforo badges now .badge-* classes; tests updated. npm test: 155+15 pass. Leftover scan for sky/blue hex: clean.
