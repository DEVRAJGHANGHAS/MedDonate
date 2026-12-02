/* =====================================================================
   SHARED TEST HARNESS (server/tests/_helper.js)
   Safety: Forces NODE_ENV=test and aborts immediately unless MONGODB_URI
   points to a *_test database so dev/external DBs are never touched.
   ===================================================================== */
'use strict';

var fs = require('node:fs');
var path = require('node:path');
var assert = require('node:assert/strict');
var mongoose = require('mongoose');

function initTestEnv(suiteTag) {
  var safeTag = String(suiteTag || 'default').replace(/[^a-z0-9_]/gi, '_').toLowerCase();
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEMO = 'true';
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/meddonate_' + safeTag + '_test';
}

function assertTestDatabase() {
  var dbName = mongoose.connection && mongoose.connection.db && mongoose.connection.db.databaseName;
  if (!dbName || !dbName.endsWith('_test')) {
    throw new Error('ABORTED: Refusing to modify non-test database: ' + dbName);
  }
  return dbName;
}

async function cleanupUploadedTestDocs() {
  try {
    var config = require('../config');
    var docs = await mongoose.model('Document').find({}).lean();
    for (var i = 0; i < docs.length; i++) {
      if (docs[i] && docs[i].storedName) {
        try {
          fs.unlinkSync(path.join(config.uploadDir, path.basename(docs[i].storedName)));
        } catch (e) {}
      }
    }
  } catch (e) {}
}

async function setupSuite(suiteTag) {
  initTestEnv(suiteTag);
  var db = require('../db');
  var { createApp } = require('../app');
  var { seedDatabase } = require('../scripts/seed');

  await db.connectDb();
  assertTestDatabase();
  await mongoose.connection.db.dropDatabase();
  await seedDatabase({ seedDemo: true });

  var app = createApp();
  var server = app.listen(0, '127.0.0.1');
  await new Promise(function (resolve) { server.once('listening', resolve); });
  var baseUrl = 'http://127.0.0.1:' + server.address().port;

  return {
    baseUrl: baseUrl,
    server: server,
    async reset() {
      assertTestDatabase();
      await cleanupUploadedTestDocs();
      await mongoose.connection.db.dropDatabase();
      await seedDatabase({ seedDemo: true });
    },
    async teardown() {
      assertTestDatabase();
      await cleanupUploadedTestDocs();
      await mongoose.connection.db.dropDatabase();
      await new Promise(function (resolve) { server.close(resolve); });
      await db.disconnectDb();
    }
  };
}

function createClient(baseUrl) {
  var cookieVal = '';
  return {
    getCookie: function () { return cookieVal; },
    setCookie: function (rawKv) { cookieVal = rawKv || ''; },
    async request(urlPath, opts) {
      var o = opts || {};
      var headers = Object.assign({
        'X-Requested-With': 'fetch',
        'Origin': baseUrl
      }, o.headers || {});
      if (o.omitCsrfHeader) delete headers['X-Requested-With'];
      if (o.omitOrigin) delete headers['Origin'];
      if (cookieVal) headers['Cookie'] = cookieVal;

      var body = o.body;
      var isForm = (typeof FormData !== 'undefined') && (body instanceof FormData);
      var mUpper = String(o.method || 'GET').toUpperCase();
      if (!isForm && mUpper !== 'GET' && mUpper !== 'HEAD' && mUpper !== 'OPTIONS') {
        headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      }
      if (body !== undefined && body !== null && !isForm && typeof body !== 'string') {
        headers['Content-Type'] = headers['Content-Type'] || 'application/json';
        body = JSON.stringify(body);
      }

      var res = await fetch(baseUrl + urlPath, {
        method: o.method || 'GET',
        headers: headers,
        body: body,
        signal: o.signal
      });

      var setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      if (setCookies.length) {
        var kv = setCookies[0].split(';')[0];
        cookieVal = kv.endsWith('=') ? '' : kv;
      }

      if (o.raw) return { status: res.status, headers: res.headers, res: res };

      var ct = (res.headers.get('content-type') || '').toLowerCase();
      var data = ct.indexOf('application/json') !== -1 ? await res.json() : await res.text();
      return { status: res.status, headers: res.headers, body: data };
    },
    get: function (p, o) { return this.request(p, Object.assign({}, o || {}, { method: 'GET' })); },
    post: function (p, b, o) { return this.request(p, Object.assign({}, o || {}, { method: 'POST', body: b === undefined ? {} : b })); },
    put: function (p, b, o) { return this.request(p, Object.assign({}, o || {}, { method: 'PUT', body: b === undefined ? {} : b })); },
    patch: function (p, b, o) { return this.request(p, Object.assign({}, o || {}, { method: 'PATCH', body: b === undefined ? {} : b })); },
    del: function (p, o) { return this.request(p, Object.assign({}, o || {}, { method: 'DELETE' })); }
  };
}

async function loginAs(client, role) {
  var demoSeeds = require('../utils/demoSeeds');
  var cfg = demoSeeds.DEMO_ACCOUNTS[role];
  assert.ok(cfg, 'Missing demo account for ' + role);
  var r = await client.post('/api/auth/login', {
    email: cfg.email,
    password: cfg.password,
    requestedRole: role
  });
  assert.equal(r.status, 200, 'Expected login 200 for ' + role + ': ' + JSON.stringify(r.body));
  return r.body.data.user;
}

module.exports = {
  initTestEnv: initTestEnv,
  setupSuite: setupSuite,
  createClient: createClient,
  loginAs: loginAs
};
