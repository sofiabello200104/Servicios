// Vercel Routing Middleware: runs before every request (static files and
// API functions included) and enforces the shared-credential session.
// The decision logic lives in lib/auth-core.js (shared with server.js).
//
// Zero dependencies: instead of importing next() from @vercel/functions we
// build the exact response it builds, `x-middleware-next: 1`, which tells
// Vercel to continue to the matched route.

import core from './lib/auth-core.js';

export const config = { runtime: 'nodejs' };

const NO_STORE = { 'Cache-Control': 'no-store' };

export default async function middleware(request) {
  const url = new URL(request.url);
  const decision = await core.decide(process.env, {
    method: request.method,
    pathname: url.pathname,
    cookieHeader: request.headers.get('cookie') || ''
  });

  switch (decision.action) {
    case 'allow':
      return new Response(null, { headers: { 'x-middleware-next': '1' } });
    case 'unauthorized':
      return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401, headers: NO_STORE });
    case 'not_configured':
      return Response.json({ ok: false, reason: 'auth_not_configured' }, { status: 503, headers: NO_STORE });
    default:
      return new Response(null, { status: 302, headers: Object.assign({ Location: decision.location }, NO_STORE) });
  }
}
