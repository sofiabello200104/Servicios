'use strict';

// Server-side fetch of the tickets OData entity, for jobs that run inside the
// server (the Flujo daily snapshot) instead of going through /api/odata-proxy.
// Same host allowlist and "never echo upstream text" posture as the proxy.
// The feed is slow (~190 s) and ignores $top/$select, so the timeout matches
// the proxy's (280 s, below the 300 s function limit).

const https = require('https');
const http = require('http');
const zlib = require('zlib');
const { URL } = require('url');

const UPSTREAM_TIMEOUT_MS = 280000;
const DEFAULT_ODATA_HOSTS = [
  '172.16.16.171', '172.16.16.175', '172.16.16.199',
  '190.145.254.194', 'bpm.webapidashboard.integrasoftsas.co'
];

function allowedHosts(env) {
  return DEFAULT_ODATA_HOSTS.concat(String((env && env.SOFIA_ODATA_HOSTS) || '').split(',').map((h) => h.trim()).filter(Boolean));
}

function configFromEnv(env) {
  return {
    endpointUrl: env.SOFIA_ODATA_URL || '',
    authUser: env.SOFIA_ODATA_USER || '',
    authPass: env.SOFIA_ODATA_PASS || '',
    templateName: env.SOFIA_ODATA_TEMPLATE || 'ID12086_Tickets_medidor'
  };
}

// OData v2 ({ d: { results } }), v4 ({ value }) or a bare array.
function extractRows(data) {
  if (Array.isArray(data)) return data;
  if (data && data.d && Array.isArray(data.d.results)) return data.d.results;
  if (data && Array.isArray(data.value)) return data.value;
  return null;
}

function failure(code) { const e = new Error(code); e.code = code; return e; }

// cfg: { endpointUrl, authUser, authPass, templateName }. Resolves with the
// rows array; rejects with an Error whose message is a short code.
function fetchTicketRows(cfg, env) {
  return new Promise((resolve, reject) => {
    if (!cfg || !cfg.endpointUrl) return reject(failure('odata_not_configured'));
    let target;
    try {
      const u = new URL(cfg.endpointUrl.replace(/\/+$/, '') + '/' + encodeURIComponent(cfg.templateName || 'ID12086_Tickets_medidor'));
      u.searchParams.set('$format', 'json');
      target = u;
    } catch (e) { return reject(failure('odata_invalid_url')); }
    if (!allowedHosts(env || process.env).includes(target.hostname)) return reject(failure('odata_host_not_allowed'));

    const isHttps = target.protocol === 'https:';
    const headers = { Accept: 'application/json', 'Accept-Encoding': 'gzip', 'User-Agent': 'SOFIA-Dashboard/1.0' };
    if (cfg.authUser) headers.Authorization = 'Basic ' + Buffer.from(cfg.authUser + ':' + (cfg.authPass || '')).toString('base64');

    const req = (isHttps ? https : http).request({
      hostname: target.hostname,
      port: target.port ? parseInt(target.port, 10) : (isHttps ? 443 : 80),
      path: target.pathname + (target.search || ''),
      method: 'GET', headers, timeout: UPSTREAM_TIMEOUT_MS
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(failure(res.statusCode === 401 ? 'odata_unauthorized' : 'odata_http_error'));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', () => reject(failure('odata_network_error')));
      res.on('end', () => {
        try {
          let buf = Buffer.concat(chunks);
          if (/\bgzip\b/.test(res.headers['content-encoding'] || '')) buf = zlib.gunzipSync(buf);
          const rows = extractRows(JSON.parse(buf.toString('utf8')));
          if (!rows) return reject(failure('odata_unexpected_payload'));
          resolve(rows);
        } catch (e) { reject(failure('odata_unexpected_payload')); }
      });
    });
    req.on('socket', (sock) => sock.setKeepAlive(true, 15000));
    req.on('timeout', () => { req.destroy(); reject(failure('odata_timeout')); });
    req.on('error', () => reject(failure('odata_network_error')));
    req.end();
  });
}

module.exports = { allowedHosts, configFromEnv, extractRows, fetchTicketRows, UPSTREAM_TIMEOUT_MS };
