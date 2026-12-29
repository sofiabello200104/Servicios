'use strict';

// Vercel function: GET /api/flujo?desde=YYYY-MM-DD&hasta=YYYY-MM-DD (session).
// Returns the stored day records of the range (packed, see lib/flujo-core.js
// unpackDay) for client-side aggregation.

const { flujoHandler } = require('../lib/flujo-api');
const { resolveFlujoStore } = require('../lib/flujo-store');
const { requireSession } = require('../lib/vercel-auth');

module.exports = function handler(req, res) {
  return flujoHandler(req, res, { store: resolveFlujoStore(process.env, null), requireSession });
};
