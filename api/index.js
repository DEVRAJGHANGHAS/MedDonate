/* =====================================================================
   VERCEL SERVERLESS EXPRESS ENTRYPOINT (api/index.js)
   Reuses cached MongoDB connection across invocations, surfaces clear JSON
   503 errors if required env vars (JWT_SECRET / MONGODB_URI) are missing,
   and optionally seeds demo records once when SEED_DEMO=true.
   ===================================================================== */
'use strict';

var app = null;
var initError = null;
var config = null;
var db = null;
var models = null;
var seedDatabase = null;

try {
  config = require('../server/config');
  db = require('../server/db');
  models = require('../server/models');
  var appMod = require('../server/app');
  seedDatabase = require('../server/scripts/seed').seedDatabase;
  app = appMod.createApp();
} catch (err) {
  initError = err;
  console.error('[VERCEL BOOT ERROR]', err && err.message ? err.message : err);
}

var _seedChecked = false;
var _seedPromise = null;

async function ensureBootstrapped() {
  if (!db || !config) return;
  await db.connectDb();
  if (config.seedDemo && !_seedChecked) {
    if (!_seedPromise) {
      _seedPromise = (async function () {
        var exists = await models.User.exists({});
        if (!exists) {
          await seedDatabase({ seedDemo: true });
        }
        _seedChecked = true;
      })().finally(function () {
        _seedPromise = null;
      });
    }
    await _seedPromise;
  }
}

module.exports = async function handler(req, res) {
  if (initError || !app) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({
      ok: false,
      error: {
        code: 'SERVER_MISCONFIGURED',
        message: (initError && initError.message) || 'Server initialization failed. Check Vercel Environment Variables (MONGODB_URI, JWT_SECRET).'
      }
    }));
    return;
  }

  try {
    await ensureBootstrapped();
  } catch (err) {
    console.error('[VERCEL DB INIT ERROR]', err && err.message ? err.message : err);
  }
  return app(req, res);
};
