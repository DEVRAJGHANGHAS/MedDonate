'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var jwt = require('jsonwebtoken');

var helper = require('./_helper');
helper.initTestEnv('auth_rbac');

var config = require('../config');
var demoSeeds = require('../utils/demoSeeds');
var models = require('../models');

var suite;

test.before(async function () {
  suite = await helper.setupSuite('auth_rbac');
});

test.after(async function () {
  if (suite) await suite.teardown();
});

test('Auth: register Donor, reject duplicate email, reject weak password, never leak hashes', async function () {
  var c = helper.createClient(suite.baseUrl);
  var weak = await c.post('/api/auth/register', { name: 'Bad Pwd', email: 'weak@example.org', phone: '9811112200', password: 'short' });
  assert.equal(weak.status, 400);

  var reg = await c.post('/api/auth/register', { name: 'Asha Donor', email: 'asha@example.org', phone: '9811112201', password: 'StrongPwd12' });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.data.user.role, 'donor');
  assert.equal(reg.body.data.user.passwordHash, undefined);
  assert.ok(c.getCookie().indexOf('meddonate_token=') === 0);

  var dup = await helper.createClient(suite.baseUrl).post('/api/auth/register', { name: 'Dup', email: 'asha@example.org', phone: '9811112202', password: 'StrongPwd12' });
  assert.equal(dup.status, 409);

  var me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.email, 'asha@example.org');
});

test('Auth: wrong password, wrong role tab, 5-attempt lockout & disabled account checks', async function () {
  var c = helper.createClient(suite.baseUrl);
  await c.post('/api/auth/register', { name: 'Lock Target', email: 'locktarget@example.org', phone: '9811112209', password: 'LockTarget1!' });

  // Wrong role tab on valid credentials -> 403
  var wrongRole = await helper.createClient(suite.baseUrl).post('/api/auth/login', {
    email: 'locktarget@example.org', password: 'LockTarget1!', requestedRole: 'admin'
  });
  assert.equal(wrongRole.status, 403);

  // 4 more failed attempts -> 5th hits 429 lockout
  for (var i = 0; i < 3; i++) {
    var fail = await helper.createClient(suite.baseUrl).post('/api/auth/login', {
      email: 'locktarget@example.org', password: 'WrongPassword1', requestedRole: 'donor'
    });
    assert.equal(fail.status, 401);
  }
  var locked = await helper.createClient(suite.baseUrl).post('/api/auth/login', {
    email: 'locktarget@example.org', password: 'WrongPassword1', requestedRole: 'donor'
  });
  assert.equal(locked.status, 429);
  assert.ok(locked.body.error.lockedUntil > Date.now());

  // Valid password while locked must still fail
  var lockedEvenRight = await helper.createClient(suite.baseUrl).post('/api/auth/login', {
    email: 'locktarget@example.org', password: 'LockTarget1!', requestedRole: 'donor'
  });
  assert.equal(lockedEvenRight.status, 429);
});

test('Auth: idle timeout & absolute session expiry reject requests cleanly and clear cookie', async function () {
  var c = helper.createClient(suite.baseUrl);
  await helper.loginAs(c, 'donor');
  var userDoc = await models.User.findOne({ email: demoSeeds.DEMO_ACCOUNTS.donor.email });

  // Craft stale idle token (lastAct 2 hours ago)
  var staleIdle = jwt.sign({
    sub: String(userDoc._id),
    role: 'donor',
    remember: false,
    absExp: Date.now() + 60 * 60 * 1000,
    lastAct: Date.now() - 2 * 60 * 60 * 1000
  }, config.jwtSecret, { expiresIn: 3600 });
  c.setCookie('meddonate_token=' + staleIdle);
  var idleRes = await c.get('/api/auth/me');
  assert.equal(idleRes.status, 401);
  assert.equal(idleRes.body.error.code, 'IDLE_TIMEOUT');

  // Craft past absExp token
  var staleAbs = jwt.sign({
    sub: String(userDoc._id),
    role: 'donor',
    remember: false,
    absExp: Date.now() - 5000,
    lastAct: Date.now()
  }, config.jwtSecret, { expiresIn: 3600 });
  c.setCookie('meddonate_token=' + staleAbs);
  var absRes = await c.get('/api/auth/me');
  assert.equal(absRes.status, 401);
  assert.equal(absRes.body.error.code, 'SESSION_EXPIRED');

  // Logout clears cookie cleanly
  await helper.loginAs(c, 'donor');
  var outRes = await c.post('/api/auth/logout', {});
  assert.equal(outRes.status, 200);
  var afterOut = await c.get('/api/auth/me');
  assert.equal(afterOut.status, 401);
});

test('Admin protections: last active Admin cannot be disabled/demoted & disabled user cannot log in', async function () {
  var adm = helper.createClient(suite.baseUrl);
  var admUser = await helper.loginAs(adm, 'admin');
  var donorUser = await models.User.findOne({ email: demoSeeds.DEMO_ACCOUNTS.donor.email });

  // Cannot disable self / last admin
  var selfDis = await adm.patch('/api/users/' + admUser.id + '/status', { active: false, reason: 'self test' });
  assert.ok([400, 409].indexOf(selfDis.status) !== -1, 'Expected 400/409, got ' + selfDis.status);
  var selfRole = await adm.patch('/api/users/' + admUser.id + '/role', { role: 'donor' });
  assert.ok([400, 409].indexOf(selfRole.status) !== -1, 'Expected 400/409, got ' + selfRole.status);

  // Disable donor -> login returns 403 -> re-enable
  var disRes = await adm.patch('/api/users/' + donorUser.legacyId + '/status', { active: false, reason: 'Temporary review' });
  assert.equal(disRes.status, 200);
  var dClient = helper.createClient(suite.baseUrl);
  var dTry = await dClient.post('/api/auth/login', {
    email: demoSeeds.DEMO_ACCOUNTS.donor.email, password: demoSeeds.DEMO_ACCOUNTS.donor.password, requestedRole: 'donor'
  });
  assert.equal(dTry.status, 403);
  await adm.patch('/api/users/' + donorUser.legacyId + '/status', { active: true, reason: 'Restored' });
});

test('RBAC & CSRF: enforce role gates across APIs and reject missing CSRF / bad Origin', async function () {
  var anon = helper.createClient(suite.baseUrl);
  assert.equal((await anon.get('/api/users')).status, 401);
  assert.equal((await anon.get('/api/audit')).status, 401);
  assert.equal((await anon.get('/api/backup')).status, 401);
  assert.equal((await anon.get('/api/donations')).status, 401);
  assert.equal((await anon.get('/api/events')).status, 401);

  var donor = helper.createClient(suite.baseUrl);
  await helper.loginAs(donor, 'donor');
  assert.equal((await donor.get('/api/users')).status, 403);
  assert.equal((await donor.get('/api/audit')).status, 403);
  assert.equal((await donor.get('/api/backup')).status, 403);
  assert.equal((await donor.put('/api/settings', { lowStockThreshold: 99 })).status, 403);
  assert.equal((await donor.post('/api/batches', { medicine: 'X', quantity: 1, donor: 'D' })).status, 403);

  // CSRF missing header -> 403
  var noCsrf = await donor.post('/api/donations', { medicine: 'Dolo', quantity: '10', units: 10 }, { omitCsrfHeader: true });
  assert.equal(noCsrf.status, 403);

  // Origin mismatch -> 403
  var badOrig = await donor.post('/api/donations', { medicine: 'Dolo', quantity: '10', units: 10 }, { headers: { Origin: 'https://evil.example' } });
  assert.equal(badOrig.status, 403);

  // Blocked sensitive static paths -> 404
  assert.equal((await anon.get('/.env')).status, 404);
  assert.equal((await anon.get('/server/config.js')).status, 404);
  assert.equal((await anon.get('/package.json')).status, 404);
});
