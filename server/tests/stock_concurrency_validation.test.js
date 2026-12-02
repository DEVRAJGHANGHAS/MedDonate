'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');

var helper = require('./_helper');
helper.initTestEnv('stock_conc');

var models = require('../models');
var { importBackupObject } = require('../scripts/import-backup');

var suite;

test.before(async function () {
  suite = await helper.setupSuite('stock_conc');
});

test.after(async function () {
  if (suite) await suite.teardown();
});

test('Zod strict schema validation rejects bad types & injected unknown fields', async function () {
  var c = helper.createClient(suite.baseUrl);
  // Attempting role escalation on registration rejected
  var badReg = await c.post('/api/auth/register', {
    name: 'Hacker', email: 'hack@example.org', phone: '9811112299', password: 'Password1!', role: 'admin'
  });
  assert.equal(badReg.status, 400);

  var ngo = helper.createClient(suite.baseUrl);
  await helper.loginAs(ngo, 'ngo');
  var extraFieldReq = await ngo.post('/api/requests', {
    medicine: 'Paracetamol 650mg', qty: 5, requester: 'Clinic A', area: 'Rohini', unexpectedKey: 'bad'
  });
  assert.equal(extraFieldReq.status, 400);
});

test('State machines enforce legal transitions and return 409 on illegal transitions', async function () {
  var ngo = helper.createClient(suite.baseUrl);
  await helper.loginAs(ngo, 'ngo');

  // Batch B-1001 is Received -> cannot jump straight to Delivered
  var badBatch = await ngo.patch('/api/batches/B-1001/status', { status: 'Delivered' });
  assert.equal(badBatch.status, 409);
  assert.equal(badBatch.body.error.code, 'INVALID_TRANSITION');

  // Request 9001 is Pending -> cannot jump straight to Delivered
  var badReq = await ngo.post('/api/requests/9001/transition', { status: 'Delivered' });
  assert.equal(badReq.status, 409);

  // Approve 9001 (reserves 30 Metformin) then Reject 9001 -> reservedQty releases back to 0!
  var app = await ngo.post('/api/requests/9001/transition', { status: 'Approved' });
  assert.equal(app.status, 200);
  var invAfterApp = await models.InventoryItem.findOne({ legacyId: 'INV-102' });
  assert.equal(invAfterApp.reservedStock, 60); // 30 seeded + 30 newly reserved

  var rej = await ngo.post('/api/requests/9001/transition', { status: 'Rejected', reason: 'Clinic postponed' });
  assert.equal(rej.status, 200);
  var invAfterRej = await models.InventoryItem.findOne({ legacyId: 'INV-102' });
  assert.equal(invAfterRej.reservedStock, 30);
});

test('Atomic concurrency race: two parallel reservations for last units allow exactly 1 and block 1 with zero negative stock', async function () {
  var ngo = helper.createClient(suite.baseUrl);
  await helper.loginAs(ngo, 'ngo');

  var demoNgo = await models.Ngo.findOne({ legacyId: 'ngo-demo-001' });
  var item = await models.InventoryItem.create({
    legacyId: 'INV-RACE-1',
    ngoId: demoNgo._id,
    name: 'RaceCare Insulin 100IU',
    category: 'Chronic Care',
    totalStock: 10,
    reservedStock: 0,
    reorderThreshold: 2,
    unit: 'vials'
  });

  var r1 = await ngo.post('/api/requests', {
    medicine: 'RaceCare Insulin 100IU', category: 'Chronic Care', qty: 10, area: 'Central Delhi', requester: 'Clinic One', phone: '9800112201'
  });
  var r2 = await ngo.post('/api/requests', {
    medicine: 'RaceCare Insulin 100IU', category: 'Chronic Care', qty: 10, area: 'South Delhi', requester: 'Clinic Two', phone: '9800112202'
  });
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 201);

  var [res1, res2] = await Promise.all([
    ngo.post('/api/requests/' + r1.body.data.request.id + '/transition', { status: 'Approved', idempotencyKey: 'race-1' }),
    ngo.post('/api/requests/' + r2.body.data.request.id + '/transition', { status: 'Approved', idempotencyKey: 'race-2' })
  ]);

  var statuses = [res1.status, res2.status].sort();
  assert.deepEqual(statuses, [200, 409], 'Expected exact race winner (200) and conflict loser (409): ' + JSON.stringify([res1.body, res2.body]));

  var finalInv = await models.InventoryItem.findById(item._id);
  assert.equal(finalInv.totalStock, 10);
  assert.equal(finalInv.reservedStock, 10);
  assert.ok(finalInv.reservedStock <= finalInv.totalStock);
});

test('Public request tracking, SSE auth, backup export sanitization & idempotent backup import', async function () {
  var pub = helper.createClient(suite.baseUrl);
  var found = await pub.get('/api/requests/track?code=9001&phone=9811100221');
  assert.equal(found.status, 200);
  assert.equal(found.body.data.request.medicine, 'Metformin 500mg');

  var notFound = await pub.get('/api/requests/track?code=9001&phone=0000000000');
  assert.equal(notFound.status, 404);

  // Admin backup export omits secrets; SSE returns event-stream cleanly
  var adm = helper.createClient(suite.baseUrl);
  await helper.loginAs(adm, 'admin');
  var bk = await adm.get('/api/backup');
  assert.equal(bk.status, 200);
  var rawStr = JSON.stringify(bk.body);
  assert.ok(rawStr.indexOf('passwordHash') === -1);
  assert.ok(rawStr.indexOf('storedName') === -1);

  var ac = new AbortController();
  var sse = await adm.request('/api/events', { raw: true, signal: ac.signal });
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get('content-type') || '', /text\/event-stream/);
  ac.abort();

  // Importer idempotency check
  var impPayload = {
    exportedAt: new Date().toISOString(),
    data: {
      users: [{ id: 'u-imp-t1', name: 'T1', email: 'imp_test1@example.org', role: 'donor' }],
      batches: [{ id: 'B-8881', medicine: 'Zinc 20mg', quantity: 25, donor: 'T1', status: 'Received' }]
    }
  };
  var run1 = await importBackupObject(impPayload, { writeSummaryLog: false });
  assert.equal(run1.counts.usersCreated, 1);
  assert.equal(run1.counts.batchesCreated, 1);
  var run2 = await importBackupObject(impPayload, { writeSummaryLog: false });
  assert.equal(run2.counts.usersCreated, 0);
  assert.equal(run2.counts.batchesCreated, 0);
});
