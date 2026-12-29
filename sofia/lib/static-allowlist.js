'use strict';

// Pure helpers for api/page.js: decide which on-disk file a `?f=` value may
// map to, and its Content-Type. Strict allowlist: `index.html` or a file under
// `assets/`; everything else (repo files, certs, traversal attempts) is null.

const path = require('path');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

function contentTypeFor(file) {
  return CONTENT_TYPES[path.extname(String(file)).toLowerCase()] || null;
}

// Returns { file, contentType } (absolute path under `root`) or null.
function resolveStatic(f, root) {
  if (typeof f !== 'string' || !f) return null;
  let rel;
  if (f === 'index.html') {
    rel = f;
  } else {
    if (!/^assets\/[A-Za-z0-9._/-]+$/.test(f)) return null;
    const segments = f.split('/');
    if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
    rel = f;
  }
  const contentType = contentTypeFor(rel);
  if (!contentType) return null;
  const file = path.resolve(root, rel);
  const assetsDir = path.resolve(root, 'assets') + path.sep;
  if (rel !== 'index.html' && !file.startsWith(assetsDir)) return null;
  if (rel === 'index.html' && file !== path.resolve(root, 'index.html')) return null;
  return { file, contentType };
}

module.exports = { CONTENT_TYPES, contentTypeFor, resolveStatic };
