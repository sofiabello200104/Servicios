# Feature: login-dashboard

## Objective
Require a single username + password to access the SOFIA dashboard (page, assets and every API), both on Vercel and on the local `server.js`.

## Problem / why
Today everything is public: `index.html`, `/assets/*`, `/api/odata-proxy` (ticket data), `/api/config` (OData config, POST can change it), `/api/novedades`. The owner wants to be the only person with access. The local server listens on 0.0.0.0 (also reachable via a public IP), so it must be protected too.

## Decisions
- One shared credential only (owner's decision, 2026-12-28). No user management.
- Credentials live in env vars, never in code: `SOFIA_AUTH_USER`, `SOFIA_AUTH_PASSWORD` (Secret). Optional `SOFIA_AUTH_SECRET` for signing sessions; when absent, the signing key is derived from user+password (changing the password logs every session out).
- Fail closed: when the vars are unset, nothing but the login page is served and login is refused with a clear "not configured" message.
- Stateless signed session cookie `sofia_session` (HMAC-SHA256, expiry inside the payload, 12 h), `HttpOnly; Secure; SameSite=Lax; Path=/`.
- Vercel (SUPERSEDED, see T5): Routing Middleware `middleware.js` at the project root (runs on every request incl. static files; continue via `x-middleware-next: 1`, the same response `@vercel/functions` `next()` builds — keeps zero dependencies). Local: same check inside `server.js`'s router.
- Unauthenticated: `/api/*` -> 401 JSON; pages -> 302 to `/login`. Public: `/login`, `POST /api/login`, `POST /api/logout`.

## Scope
- `lib/auth-core.js` (shared, pure): credential check (timing-safe), token sign/verify, cookie parse/serialize, `isPublicPath`, request decision.
- `middleware.js` (Vercel), `api/login.js`, `api/logout.js`, `vercel.json` routes/functions.
- `server.js` integration + `/login` page.
- `login.html` (self-contained, inline styles, Warm Spring look), logout button in the sidebar, frontend 401 -> redirect to `/login`.
- Tests `test/auth-core.test.js` added to `npm test`; README section.

## Constraints
- Zero dependencies, vanilla JS, Node >= 20.
- Never commit credentials; never print them.
- Artifacts in English; UI copy in Spanish (existing project language).

## Tasks
- [x] T1 `lib/auth-core.js` + tests + `npm test` wiring. (1d353b6)
- [x] T2 Vercel: `middleware.js`, `api/login.js`, `api/logout.js`, `vercel.json`. (cc73b5a)
- [x] T3 Local `server.js` integration + `login.html` + logout button + 401 handling in the frontend. (814db59)
- [x] T5 Fix: enforce the session inside Vercel functions (middleware did not run in production with legacy routes). `lib/vercel-auth.js`, `lib/static-allowlist.js`, `api/page.js`, guard in every protected `api/*.js`, `vercel.json` routes/functions, `middleware.js` deleted, tests `test/vercel-gate.test.js`. (commit in fix/login-gate-functions)
- [x] T4 README + owner setup steps (env vars in Vercel, then deploy) + post-deploy check that `/` redirects and `/api/odata-proxy` returns 401 without a session.

## Acceptance criteria
- Without a session: `/` -> 302 `/login`; `/assets/js/app.js` -> 302 `/login`; `/api/odata-proxy`, `/api/config`, `/api/novedades` -> 401.
- Wrong credentials -> 401, no cookie. Right credentials -> cookie set, dashboard loads normally.
- Logout clears the cookie.
- Env vars unset -> login refused (503 `auth_not_configured`), nothing else served.

## TDD / checks
- TDD: off (project config). Runner: `npm test`.
- Checks: `npm test`; local smoke with `node server.js` + curl.

## Delivery
- Strategy: ask-on-risk; push to `main` only after the owner has created the env vars in Vercel (otherwise prod locks everyone out).

## Progress
- Created 2026-12-28.
- T1-T4 implemented. `npm test`: 166 + 17 + 14 tests pass (auth-core: 14).
- Local smoke (PORT=3999, https self-signed): `/` 302 /login; `/assets/js/app.js` 302; `/api/odata-proxy` and `/api/config` 401; wrong login 401 no cookie; right login 200 + Set-Cookie; with cookie `/` 200; logout clears cookie. Without env: POST /api/login 503, `/api/config` 503. Server killed, port free.
- Not verified: real Vercel deployment (middleware + legacy `routes` interplay).
- Note: `/login.js` is also public (server CSP forbids inline scripts; `/assets/*` is protected).

## Reopened 2026-12-28
- Reason: middleware did not run in production with legacy routes; moved enforcement into functions. Observed in prod: with no cookie `/`, `/assets/js/app.js`, `/api/odata-proxy`, `/api/config`, `/api/novedades` returned 200.
- T5 evidence: `npm test` = 166 + 17 + 14 + 9 pass (new vercel-gate suite). Fake req/res: page.js without cookie -> 302 /login; with valid cookie -> 200 index.html and 200 assets/js/app.js (application/javascript); f=../server.js and f=assets/../certs/key.pem -> 404; every protected API handler -> 401 without session, before any upstream call. vercel.json parses.
- Not verified: real Vercel (req.url shape with legacy routes dest query, includeFiles path).
- Production check after c72d626 (no session): `/` and `/assets/js/app.js` -> 302 /login; `/api/odata-proxy`, `/api/config`, `/api/novedades`, `/api/sample` -> 401; `/login`, `/login.js` -> 200; bad login -> 401; forged cookie -> 302; `/certs/key.pem` -> 302.
- Pending: owner confirms that after logging in on production the dashboard and its data load (logged-in path cannot be checked without the credential).

## Next step
Owner logs in on production and confirms data loads.
