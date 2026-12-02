/* =====================================================================
   VERCEL SERVERLESS EXPRESS ENTRYPOINT (api/index.js)
   Reuses cached MongoDB connection across invocations and optionally seeds
   demo records once when SEED_DEMO=true and User collection is empty.
   ===================================================================== */
'use strict';

var config = require('../server/config');
var db = require('../server/db');
var models = require('../server/models');
var { createApp } = require('../server/app');
var { seedDatabase } = require('../server/scripts/seed');

var app = createApp();
var _seedChecked = false;
var _seedPromise = null;

async function ensureBootstrapped() {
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
  try {
    await ensureBootstrapped();
  } catch (err) {
    console.error('[VERCEL DB INIT ERROR]', err && err.message ? err.message : err);
  }
  return app(req, res);
};
