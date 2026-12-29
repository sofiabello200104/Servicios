'use strict';

// Vercel function serving the protected static files (index.html and
// /assets/*). vercel.json routes send them here as `?f=<relative path>`;
// without a valid session the visitor is redirected to /login. Only
// `index.html` and files under `assets/` can ever be served.

const fs = require('fs');
const path = require('path');
const { requirePageSession } = require('../lib/vercel-auth');
const { resolveStatic } = require('../lib/static-allowlist');

function notFound(res) {
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end('Not found');
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    return res.end();
  }
  if (!(await requirePageSession(req, res))) return;

  let f = null;
  try { f = new URL(req.url, 'http://localhost').searchParams.get('f'); } catch (e) { f = null; }
  if (!f && req.query && typeof req.query.f === 'string') f = req.query.f;
  // includeFiles places the files under the function's cwd; fall back to the
  // project root relative to this file if they are not there.
  const root = fs.existsSync(path.join(process.cwd(), 'index.html')) ? process.cwd() : path.join(__dirname, '..');
  const target = resolveStatic(f, root);
  if (!target) return notFound(res);

  fs.readFile(target.file, (err, data) => {
    if (err) return notFound(res);
    res.statusCode = 200;
    res.setHeader('Content-Type', target.contentType);
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('Content-Length', data.length);
    res.end(req.method === 'HEAD' ? undefined : data);
  });
};
