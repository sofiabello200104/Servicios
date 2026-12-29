'use strict';

// Vercel function: POST (session, "Tomar foto ahora") or GET (Vercel Cron with
// `Authorization: Bearer ${CRON_SECRET}`) /api/flujo-snapshot.
// Fetches the tickets OData server-side (~3 min), diffs them against the
// previous snapshot and stores the day. Needs Upstash Redis env vars and, for
// the daily cron, CRON_SECRET (refused when unset).

const { snapshotHandler } = require('../lib/flujo-api');
const { resolveFlujoStore } = require('../lib/flujo-store');
const { fetchTicketRows, configFromEnv } = require('../lib/odata-fetch');
const { requireSession } = require('../lib/vercel-auth');

module.exports = function handler(req, res) {
  return snapshotHandler(req, res, {
    env: process.env,
    store: resolveFlujoStore(process.env, null),
    fetchRows: () => fetchTicketRows(configFromEnv(process.env), process.env),
    requireSession
  });
};
