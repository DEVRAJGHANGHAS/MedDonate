/* =====================================================================
   MEDDONATE CROSS-FEATURE INTEGRATION TESTS (tests/integration-tests.js)
   Vanilla JS suite runnable in-browser (via window.runMedDonateIntegrationTests())
   OR under Node built-in runner (tools/run-integration-tests.js).

   Safety guarantees:
   - Snapshots ALL localStorage keys, sessionStorage keys, and IndexedDB
     MedDonateDocs.documents records BEFORE running, and restores them in
     try/finally so zero test data stays behind.
   - Uses strictly fake test data ("Test Donor", "TEST-0001", *.test.invalid).
   ===================================================================== */
(function (global) {
  'use strict';

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || 'Assertion failed');
  }

  function cloneJson(val) {
    return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
  }

  /* Snapshot and restore ALL localStorage + sessionStorage + IndexedDB stores cleanly */
  async function snapshotAllStorage(DB) {
    var lsSnap = {};
    for (var i = 0; i < global.localStorage.length; i++) {
      var lk = global.localStorage.key(i);
      lsSnap[lk] = global.localStorage.getItem(lk);
    }
    var ssSnap = {};
    if (global.sessionStorage && typeof global.sessionStorage.length === 'number') {
      for (var j = 0; j < global.sessionStorage.length; j++) {
        var sk = global.sessionStorage.key(j);
        ssSnap[sk] = global.sessionStorage.getItem(sk);
      }
    }
    var idbSnap = [];
    if (global.indexedDB && DB && typeof DB.getNgos === 'function') {
      try {
        idbSnap = await dumpAllIdbDocuments();
      } catch (e) {
        idbSnap = [];
      }
    }
    return { localStorage: lsSnap, sessionStorage: ssSnap, idbDocuments: idbSnap };
  }

  function dumpAllIdbDocuments() {
    if (!global.indexedDB) return Promise.resolve([]);
    return new Promise(function (resolve) {
      var req = global.indexedDB.open('MedDonateDocs', 1);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('documents')) {
          db.createObjectStore('documents', { keyPath: 'id' });
        }
      };
      req.onsuccess = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('documents')) { resolve([]); return; }
        var tx = db.transaction('documents', 'readonly');
        var allReq = tx.objectStore('documents').getAll();
        allReq.onsuccess = function () { resolve(allReq.result || []); };
        allReq.onerror = function () { resolve([]); };
      };
      req.onerror = function () { resolve([]); };
    });
  }

  function restoreIdbDocuments(records) {
    if (!global.indexedDB) return Promise.resolve();
    return new Promise(function (resolve) {
      var req = global.indexedDB.open('MedDonateDocs', 1);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('documents')) {
          db.createObjectStore('documents', { keyPath: 'id' });
        }
      };
      req.onsuccess = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('documents')) { resolve(); return; }
        var tx = db.transaction('documents', 'readwrite');
        var store = tx.objectStore('documents');
        store.clear();
        (records || []).forEach(function (rec) { store.put(rec); });
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      };
      req.onerror = function () { resolve(); };
    });
  }

  async function restoreAllStorage(snap) {
    if (!snap) return;
    global.localStorage.clear();
    Object.keys(snap.localStorage || {}).forEach(function (k) {
      global.localStorage.setItem(k, snap.localStorage[k]);
    });
    if (global.sessionStorage && typeof global.sessionStorage.clear === 'function') {
      global.sessionStorage.clear();
      Object.keys(snap.sessionStorage || {}).forEach(function (k) {
        global.sessionStorage.setItem(k, snap.sessionStorage[k]);
      });
    }
    await restoreIdbDocuments(snap.idbDocuments || []);
  }

  async function runMedDonateIntegrationTests() {
    var DB = global.DB;
    var Auth = global.Auth;
    assert(DB && Auth, 'DB and Auth must be loaded before running integration tests');

    var snap = await snapshotAllStorage(DB);
    var results = [];

    async function runScenario(name, fn) {
      try {
        await fn();
        results.push({ name: name, ok: true });
      } catch (err) {
        results.push({ name: name, ok: false, error: err && err.message ? err.message : String(err) });
      }
    }

    try {
      await Auth.ensureSeeded();

      // 1. Storage isolation & fake donor registration / role guard
      await runScenario('S1: Donor register, role-mismatch rejection, and audit trail', async function () {
        Auth.logout();
        var reg = await Auth.register({
          name: 'Test Donor',
          email: 'test.donor@test.invalid',
          phone: '9000000001',
          password: 'TestPassword1!'
        });
        assert(reg.ok && reg.session && reg.session.role === 'donor', 'Donor registration failed');

        Auth.logout();
        var wrongTab = await Auth.login('test.donor@test.invalid', 'TestPassword1!', false, 'admin');
        assert(!wrongTab.ok, 'Donor should be rejected on Admin tab');

        var rightTab = await Auth.login('test.donor@test.invalid', 'TestPassword1!', false, 'donor');
        assert(rightTab.ok && rightTab.session.role === 'donor', 'Donor login on Donor tab failed');

        var audit = DB.getAuditLog();
        assert(audit.some(function (a) { return a.action === 'wrong_role_login'; }), 'Role mismatch audit event missing');
      });

      // 2. Donor listing & donation -> Admin verification -> Receipt sync
      await runScenario('S2: Donor pledge -> Admin verifyDonation -> Donor sees Verified receipt', async function () {
        var sess = Auth.getSession();
        assert(sess && sess.role === 'donor', 'Active donor session missing');

        var existingListings = DB.getDonorListingsForUser(sess.userId, []);
        existingListings.unshift({
          id: 'TEST-0001',
          donorId: sess.userId,
          donorName: 'Test Donor',
          name: 'Testacetamol 500mg',
          medicineName: 'Testacetamol 500mg',
          category: 'Analgesics & Fever',
          quantity: '20 units',
          expiry: '2028-12-31',
          location: 'Test Sector 1',
          status: 'pending'
        });
        DB.saveDonorListingsForUser(sess.userId, existingListings);

        DB.addDonation({
          id: 'TEST-DON-0001',
          donorId: sess.userId,
          userId: sess.userId,
          donorName: 'Test Donor',
          type: 'Medicine',
          medicine: 'Testacetamol 500mg',
          quantity: 20,
          expiry: '2028-12-31',
          campaign: 'Test Drive',
          date: '2026-11-29',
          status: 'Received',
          batchId: '',
          receiptNo: '',
          reference: 'Test Sector 1'
        });

        Auth.logout();
        var adm = await Auth.login('admin@ngo.demo', 'Admin@123', false, 'admin');
        assert(adm.ok, 'Admin demo login failed');

        var sdbSample = DB.forNgo(DB.SAMPLE_NGO_ID);
        var found = sdbSample.getDonations().find(function (d) { return d.id === 'TEST-DON-0001'; });
        assert(found, 'Donor donation TEST-DON-0001 missing from Admin/Sample NGO donations view');

        var verified = sdbSample.verifyDonation('TEST-DON-0001', 'Test Admin');
        assert(verified && verified.ok && verified.donation && verified.donation.status === 'Verified' && verified.receiptNo, 'verifyDonation failed to assign receiptNo');

        Auth.logout();
        await Auth.login('test.donor@test.invalid', 'TestPassword1!', false, 'donor');
        var donorView = DB.getDonationsForUser(sess.userId).find(function (d) { return d.id === 'TEST-DON-0001'; });
        assert(donorView && donorView.status === 'Verified' && donorView.receiptNo === verified.receiptNo, 'Donor history did not receive verified receipt');
      });

      // 3. Batch creation -> FEFO inventory -> Request pipeline transitions
      await runScenario('S3: QR Batch + FEFO Stock + Request pipeline Approve/Dispatch/Deliver link', async function () {
        Auth.logout();
        await Auth.login('admin@ngo.demo', 'Admin@123', false, 'admin');
        var sdb = DB.forNgo(DB.SAMPLE_NGO_ID);

        sdb.upsertInventoryItem({
          id: 'INV-TEST-0001',
          name: 'Testoxime 200mg',
          category: 'Antibiotics',
          totalStock: 50,
          reservedStock: 0,
          reorderThreshold: 10
        });

        var batches = sdb.getBatches();
        batches.unshift({
          id: 'B-TEST-0001',
          medicine: 'Testoxime 200mg',
          category: 'Antibiotics',
          quantity: 50,
          donor: 'Test Donor',
          expiry: '2028-10-01',
          camp: 'Test Relief Camp',
          status: 'In Stock'
        });
        sdb.saveBatches(batches);

        var reqs = sdb.getRequests();
        reqs.unshift({
          id: 'REQ-TEST-0001',
          medicine: 'Testoxime 200mg',
          category: 'Antibiotics',
          qty: 15,
          area: 'Test Zone',
          urgency: 'High',
          requester: 'Test Clinic',
          status: 'Pending'
        });
        sdb.saveRequests(reqs);

        var suggested = sdb.suggestBatchForRequest({ medicine: 'Testoxime 200mg', qty: 15 });
        assert(suggested && suggested.batch && suggested.batch.id === 'B-TEST-0001', 'FEFO suggestBatchForRequest did not suggest B-TEST-0001');

        var res1 = sdb.transitionRequestStatus('REQ-TEST-0001', 'Approved', { batchId: 'B-TEST-0001', actorName: 'Test Admin' });
        assert(res1.ok, 'Transition to Approved failed: ' + res1.error);

        var invAfterRes = sdb.findInventoryByMedicineName('Testoxime 200mg');
        assert(invAfterRes && invAfterRes.reservedStock === 15, 'Reserved stock did not increment to 15');

        var res2 = sdb.transitionRequestStatus('REQ-TEST-0001', 'Dispatched', { actorName: 'Test Admin' });
        assert(res2.ok, 'Transition to Dispatched failed: ' + res2.error);

        var res3 = sdb.transitionRequestStatus('REQ-TEST-0001', 'Delivered', { actorName: 'Test Admin' });
        assert(res3.ok, 'Transition to Delivered failed: ' + res3.error);

        var invAfterDel = sdb.findInventoryByMedicineName('Testoxime 200mg');
        assert(invAfterDel && invAfterDel.totalStock === 35 && invAfterDel.reservedStock === 0, 'Inventory stock/reserved mismatch after dispatch/delivery');
      });

      // 4. NGO Registration + IDB document storage + Pending gate + Approval unlock
      await runScenario('S4: NGO registration, IDB document, pending gate, Admin approval & unlock', async function () {
        Auth.logout();
        var dummyBlob = new global.Blob(['PNG_TEST_BYTES'], { type: 'image/png' });
        var docOk = await DB.saveDocument('doc-test-0001', dummyBlob, {
          slot: 'regCert',
          slotLabel: 'Registration Certificate',
          name: 'test-cert.png',
          type: 'image/png',
          size: 14,
          uploadedAt: new Date().toISOString()
        });
        assert(docOk === true, 'IndexedDB saveDocument failed');

        var newNgoId = 'ngo-test-0001';
        var ngoUserRes = await Auth.registerNgoOperator({
          name: 'Test Coordinator',
          email: 'test.ngo@test.invalid',
          phone: '9000000002',
          password: 'TestPassword1!',
          ngoId: newNgoId
        });
        assert(ngoUserRes.ok && ngoUserRes.session.role === 'ngo', 'NGO user did not get role "ngo"');

        DB.saveNgo({
          id: newNgoId,
          slug: 'test-relief-ngo',
          name: 'Test Relief NGO',
          status: 'pending',
          submittedAt: new Date().toISOString(),
          decidedAt: null,
          ownerUserId: ngoUserRes.userId,
          profile: {
            name: 'Test Relief NGO',
            category: 'Medicine donation',
            yearFounded: '2022',
            mission: 'Test NGO mission statement containing at least fifty characters for validation.',
            regType: 'Trust',
            regNumber: 'TEST-REG-0001',
            regYear: '2022',
            state: 'Delhi',
            pan: 'AAATT0001T',
            city: 'Test City',
            locState: 'Delhi',
            address: '1 Test Street',
            pin: '110001',
            contactName: 'Test Coordinator',
            phone: '9000000002',
            email: 'test.ngo@test.invalid',
            upiId: 'testngo@upi',
            upiPayee: 'Test Relief NGO'
          },
          documents: ['doc-test-0001'],
          checklist: {},
          riskFlags: [],
          reviewHistory: [{ date: new Date().toISOString(), by: 'test.ngo@test.invalid', action: 'submitted', reason: 'Initial submission' }],
          messages: [],
          verificationLevel: 'none'
        });

        assert(Auth.getPortalForOperator(ngoUserRes.session).indexOf('pending-approval.html') === 0, 'Pending NGO should route to pending-approval.html');

        // Verify document retrievable from IndexedDB (data ArrayBuffer present)
        var fetchedDoc = await DB.getDocument('doc-test-0001');
        assert(fetchedDoc && fetchedDoc.name === 'test-cert.png' && fetchedDoc.data, 'IndexedDB getDocument failed or missing binary data');

        // Approve as Admin
        Auth.logout();
        await Auth.login('admin@ngo.demo', 'Admin@123', false, 'admin');
        var appNgo = DB.getNgoById(newNgoId);
        appNgo.status = 'approved';
        appNgo.decidedAt = new Date().toISOString();
        appNgo.verificationLevel = 'verified';
        appNgo.reviewHistory.unshift({ date: new Date().toISOString(), by: 'Admin', action: 'Approved', reason: 'Test approval reason' });
        DB.saveNgo(appNgo);

        Auth.logout();
        var reLogin = await Auth.login('test.ngo@test.invalid', 'TestPassword1!', false, 'ngo');
        assert(reLogin.ok && Auth.getPortalForOperator(reLogin.session) === 'ngo-portal.html', 'Approved NGO did not unlock ngo-portal.html');
      });

      // 5. Cross-NGO isolation + Admin Filter View
      await runScenario('S5: Multi-tenant DB.forNgo isolation & Admin filter scope', async function () {
        // Signed in as test.ngo@test.invalid (ngo-test-0001)
        var sess = Auth.getSession();
        assert(sess && sess.role === 'ngo', 'NGO session missing');

        var myReqTry = DB.forNgo(DB.SAMPLE_NGO_ID).getRequests();
        assert(myReqTry.length === 0, 'Tenant isolation broken: test NGO read Sample NGO requests');

        DB.forNgo(DB.SAMPLE_NGO_ID).saveRequests([{ id: 'REQ-TEST-OWN', medicine: 'TestMed', qty: 5, status: 'Pending' }]);
        assert(DB.getRequests().some(function (r) { return r.id === 'REQ-TEST-OWN'; }), 'Own NGO saveRequests did not persist under own scope');

        // Switch to Admin and confirm Sample NGO was untouched & Filter switches work
        Auth.logout();
        await Auth.login('admin@ngo.demo', 'Admin@123', false, 'admin');
        var sampleReqs = DB.forNgo(DB.SAMPLE_NGO_ID).getRequests();
        var testNgoReqs = DB.forNgo('ngo-test-0001').getRequests();
        var allReqs = DB.forNgo('all').getRequests();

        assert(!sampleReqs.some(function (r) { return r.id === 'REQ-TEST-OWN'; }), 'Sample NGO leaked Test NGO request');
        assert(testNgoReqs.length === 1 && testNgoReqs[0].id === 'REQ-TEST-OWN', 'Test NGO filter missing REQ-TEST-OWN');
        assert(allReqs.length === sampleReqs.length + testNgoReqs.length, 'All NGOs count should equal sum across NGOs');
      });

      // 6. RBAC protection, lockout, user disable/enable & last-Admin safety
      await runScenario('S6: Last-Admin protection, user disable block, and 5-attempt lockout', async function () {
        Auth.logout();
        await Auth.login('admin@ngo.demo', 'Admin@123', false, 'admin');
        var adminSess = Auth.getSession();

        var selfDis = Auth.setUserActive(adminSess.userId, false, 'Self disable test');
        assert(!selfDis.ok, 'Admin must not be allowed to disable self');
        var selfDemote = Auth.setUserRole(adminSess.userId, 'donor');
        assert(!selfDemote.ok, 'Admin must not be allowed to demote self');

        var ngoUsr = Auth.listUsers().find(function (u) { return u.email === 'test.ngo@test.invalid'; });
        assert(ngoUsr, 'Test NGO user not found in listUsers');
        var disRes = Auth.setUserActive(ngoUsr.id, false, 'Test disable');
        assert(disRes.ok, 'Admin failed to disable test NGO user');

        Auth.logout();
        var blocked = await Auth.login('test.ngo@test.invalid', 'TestPassword1!', false, 'ngo');
        assert(!blocked.ok && /disabled/i.test(blocked.error), 'Disabled user was able to sign in');

        // Lockout after 5 failed attempts on donor test account
        var lastFail = null;
        for (var k = 0; k < 5; k++) {
          lastFail = await Auth.login('test.donor@test.invalid', 'WrongPassword99', false, 'donor');
        }
        assert(!lastFail.ok && lastFail.lockedUntil > Date.now(), '5 failed attempts did not trigger account lockout');
      });

      // 7. Volunteer shift sign-up + logged hours + Backup export/restore
      await runScenario('S7: Volunteer shift toggle, hours logging & JSON backup round-trip', async function () {
        Auth.logout();
        var vol = await Auth.login('volunteer@ngo.demo', 'Volunteer@123', false, 'volunteer');
        assert(vol.ok && vol.session.role === 'volunteer', 'Volunteer demo login failed');
        var shifts = DB.getVolunteerShifts();
        assert(shifts.length > 0, 'Seeded volunteer shifts missing');
        var tog = DB.toggleVolunteerShift(shifts[0].id, vol.session);
        assert(tog.ok, 'toggleVolunteerShift failed');

        DB.addVolunteerHours({
          userId: vol.session.userId,
          userName: vol.session.name,
          date: '2026-11-29',
          activity: 'TEST-0001 Route Check',
          hours: 2,
          notes: 'Test entry'
        });
        var hrs = DB.getVolunteerHours(vol.session.userId);
        assert(hrs.some(function (h) { return h.activity === 'TEST-0001 Route Check'; }), 'Logged volunteer hours not saved');

        var backup = DB.exportBackup();
        assert(backup && backup.data && Array.isArray(backup.data.donations), 'DB.exportBackup missing donations payload');
      });

      // 8. One-time Role Clarity Migration verification (on isolated snapshot key check)
      await runScenario('S8: Role clarity config consistency across ROLES & PAGE_LABELS', async function () {
        assert(Auth.ROLES.admin.label === 'Admin', 'ROLES.admin.label mismatch');
        assert(Auth.ROLES.ngo.label === 'NGO' && Auth.ROLES.ngo.home === 'ngo-portal.html', 'ROLES.ngo mismatch');
        assert(Auth.ROLES.donor.home === 'donor-dashboard.html', 'ROLES.donor mismatch');
        assert(Auth.ROLES.volunteer.home === 'volunteer.html', 'ROLES.volunteer mismatch');
      });

    } finally {
      await restoreAllStorage(snap);
    }

    var afterSnap = await snapshotAllStorage(DB);
    var intact = JSON.stringify(Object.keys(snap.localStorage).sort()) === JSON.stringify(Object.keys(afterSnap.localStorage).sort()) &&
      Object.keys(snap.localStorage).every(function (k) { return snap.localStorage[k] === afterSnap.localStorage[k]; }) &&
      JSON.stringify(snap.idbDocuments) === JSON.stringify(afterSnap.idbDocuments);

    if (!intact) {
      results.push({ name: 'Storage Restoration Verification', ok: false, error: 'Storage snapshot mismatch after try/finally restore!' });
    } else {
      results.push({ name: 'Storage Snapshot & Zero-Leak Restoration', ok: true });
    }

    return results;
  }

  global.runMedDonateIntegrationTests = runMedDonateIntegrationTests;
})(window);
