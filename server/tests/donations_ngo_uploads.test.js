'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');

var helper = require('./_helper');
helper.initTestEnv('ngo_uploads');

var models = require('../models');

var suite;
var PNG_HEADER = Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,0x00,0x00,0x00,0x0D,0x49,0x48,0x44,0x52]);

test.before(async function () {
  suite = await helper.setupSuite('ngo_uploads');
});

test.after(async function () {
  if (suite) await suite.teardown();
});

test('Donor isolation: donor B cannot view donor A donations or delete donor A listings', async function () {
  var donorA = helper.createClient(suite.baseUrl);
  await helper.loginAs(donorA, 'donor');

  var donorB = helper.createClient(suite.baseUrl);
  await donorB.post('/api/auth/register', { name: 'Donor B', email: 'donorb@example.org', phone: '9822001122', password: 'DonorBPassword1' });

  var listA = await donorA.post('/api/donor-listings', { name: 'Ciprofloxacin', quantity: '2 strips', expiry: '2028-01-01', location: 'Delhi' });
  assert.equal(listA.status, 201);
  var donA = await donorA.post('/api/donations', { medicine: 'Ciprofloxacin', quantity: '2 strips', units: 20, expiry: '2028-01-01' });
  assert.equal(donA.status, 201);

  var getListB = await donorB.get('/api/donor-listings');
  assert.equal(getListB.status, 200);
  assert.equal(getListB.body.data.items.length, 0);

  var getDonB = await donorB.get('/api/donations');
  assert.equal(getDonB.status, 200);
  assert.equal(getDonB.body.data.items.length, 0);

  var delByB = await donorB.del('/api/donor-listings/' + listA.body.data.listing.id);
  assert.equal(delByB.status, 404);
});

test('Upload security: reject spoofed magic bytes, extension mismatch, and >2MB payloads; secure document streaming + audit', async function () {
  var payloadObj = {
    operatorName: 'Upload NGO Lead',
    operatorEmail: 'uploadngo@example.org',
    password: 'NgoPassword!99',
    profile: {
      name: 'Upload Relief Trust',
      category: 'Medicine donation',
      yearFounded: '2021',
      mission: 'Ensuring verified medical supplies reach underserved dispensaries safely with full auditability.',
      regType: 'Trust',
      regNumber: 'DL/UP/2026',
      state: 'Delhi',
      city: 'New Delhi',
      address: '21 Charity Lane',
      pin: '110002',
      contactName: 'Upload NGO Lead',
      phone: '9833001122',
      email: 'uploadngo@example.org'
    }
  };

  // 1. Spoofed EXE renamed to .jpg -> 400 MAGIC_BYTE_MISMATCH
  var badFd1 = new FormData();
  badFd1.append('payload', JSON.stringify(payloadObj));
  badFd1.append('regCert', new Blob([Buffer.from('MZfakeexecutable')], { type: 'image/jpeg' }), 'evil.jpg');
  badFd1.append('authIdProof', new Blob([PNG_HEADER], { type: 'image/png' }), 'id.png');
  var r1 = await helper.createClient(suite.baseUrl).post('/api/ngos/register', badFd1);
  assert.equal(r1.status, 400);

  // 2. Oversized PDF (> 2MB) -> 400 FILE_TOO_LARGE
  var bigPdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2.1 * 1024 * 1024, 0x20)]);
  var badFd2 = new FormData();
  badFd2.append('payload', JSON.stringify(Object.assign({}, payloadObj, { operatorEmail: 'bigpdf@example.org' })));
  badFd2.append('regCert', new Blob([bigPdf], { type: 'application/pdf' }), 'huge.pdf');
  badFd2.append('authIdProof', new Blob([PNG_HEADER], { type: 'image/png' }), 'id.png');
  var r2 = await helper.createClient(suite.baseUrl).post('/api/ngos/register', badFd2);
  assert.equal(r2.status, 400);

  // 3. Valid PNG upload -> pending status + cannot access ops endpoints until approved
  var validFd = new FormData();
  validFd.append('payload', JSON.stringify(payloadObj));
  validFd.append('regCert', new Blob([PNG_HEADER], { type: 'image/png' }), 'reg.png');
  validFd.append('authIdProof', new Blob([PNG_HEADER], { type: 'image/png' }), 'id.png');
  var ngoClient = helper.createClient(suite.baseUrl);
  var okReg = await ngoClient.post('/api/ngos/register', validFd);
  assert.equal(okReg.status, 201);
  var newNgoId = okReg.body.data.ngo.id;
  var docId = okReg.body.data.ngo.documents[0];

  // Pending NGO blocked from operational endpoints (403)
  assert.equal((await ngoClient.get('/api/donations')).status, 403);
  assert.equal((await ngoClient.get('/api/batches')).status, 403);
  assert.equal((await ngoClient.get('/api/requests')).status, 403);

  // Direct /uploads/* access blocked -> 404
  var docDb = await models.Document.findOne({ legacyId: docId });
  assert.ok(docDb && docDb.storedName);
  assert.equal((await helper.createClient(suite.baseUrl).get('/uploads/' + docDb.storedName)).status, 404);

  // Unauth document download -> 401
  assert.equal((await helper.createClient(suite.baseUrl).get('/api/documents/' + docId)).status, 401);

  // Demo NGO cross-NGO doc download -> 403
  var demoNgoClient = helper.createClient(suite.baseUrl);
  await helper.loginAs(demoNgoClient, 'ngo');
  assert.equal((await demoNgoClient.get('/api/documents/' + docId)).status, 403);

  // Admin downloads document -> 200 AND logs document_viewed in AuditLog
  var adminClient = helper.createClient(suite.baseUrl);
  await helper.loginAs(adminClient, 'admin');
  var streamRes = await adminClient.get('/api/documents/' + docId, { raw: true });
  assert.equal(streamRes.status, 200);
  var audRes = await adminClient.get('/api/audit');
  assert.ok(audRes.body.data.items.some(function (e) { return e.action === 'document_viewed'; }));

  // Approve new NGO -> now unlocked; verify NGO-level tenant isolation against Demo NGO's batches/requests!
  var decRes = await adminClient.post('/api/ngos/' + newNgoId + '/decision', { action: 'approved', reason: 'Documents validated cleanly' });
  assert.equal(decRes.status, 200);

  var newNgoBatches = await ngoClient.get('/api/batches');
  assert.equal(newNgoBatches.status, 200);
  assert.equal(newNgoBatches.body.data.items.length, 0);

  // Demo NGO's B-1001 & 9001 blocked for New NGO
  assert.equal((await ngoClient.patch('/api/batches/B-1001/status', { status: 'In Stock' })).status, 403);
  assert.equal((await ngoClient.post('/api/requests/9001/transition', { status: 'Approved' })).status, 403);
});
