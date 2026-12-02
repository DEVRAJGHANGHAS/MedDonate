#!/usr/bin/env node
/* =====================================================================
   IDEMPOTENT JSON BACKUP IMPORTER (server/scripts/import-backup.js)
   Run via: npm run import-backup <path-to-backup.json>

   Supports backups exported from:
   - Legacy browser DB.exportBackup()
   - Server GET /api/backup

   Safety rules:
   - Never imports password hashes/salts; assigns random temporary passwords
     for new user accounts with mustChangePassword=true (printed once to stdout).
   - Skips existing records cleanly so re-runs are 100% idempotent.
   - Resolves legacy string IDs into real Mongo ObjectIds in topological order:
     Users -> NGOs -> Inventory -> Batches -> Donations -> DonorListings ->
     Requests -> Shifts/Hours -> Settings -> AuditLog -> Counter watermarks.
   - Writes non-secret import summary JSON into backups/.
   ===================================================================== */
'use strict';

var fs = require('node:fs');
var path = require('node:path');
var crypto = require('node:crypto');
var bcrypt = require('bcryptjs');

var config = require('../config');
var db = require('../db');
var models = require('../models');

var BCRYPT_COST = 12;

function normalizePayloadRoot(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Backup JSON must be an object.');
  }
  // Unwrap API envelope { ok: true, data: { exportedAt, data: {...} } } if present
  var outer = (raw.ok === true && raw.data && raw.data.data) ? raw.data : raw;
  if (!outer.data || typeof outer.data !== 'object' || Array.isArray(outer.data)) {
    throw new Error('Backup JSON is missing top-level "data" object.');
  }
  return outer.data;
}

function generateTempPassword() {
  return crypto.randomBytes(8).toString('base64url') + 'A1!';
}

function slugify(str) {
  return String(str || 'ngo').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'ngo';
}

function parseUnits(qtyStr, fallback) {
  if (typeof fallback === 'number' && !isNaN(fallback) && fallback > 0) return fallback;
  var m = String(qtyStr || '').match(/(\d+)/);
  return m ? Math.max(1, parseInt(m[1], 10)) : 10;
}

async function importBackupObject(rawJson, options) {
  var opts = options || {};
  var d = normalizePayloadRoot(rawJson);

  var counts = {
    usersCreated: 0,
    usersSkipped: 0,
    ngosCreated: 0,
    ngosSkipped: 0,
    inventoryCreated: 0,
    batchesCreated: 0,
    donationsCreated: 0,
    donorListingsCreated: 0,
    requestsCreated: 0,
    shiftsCreated: 0,
    hoursCreated: 0,
    auditCreated: 0
  };
  var tempCredentials = [];

  var userIdMap = {}; // legacyUserId -> User doc._id
  var ngoIdMap = {};  // legacyNgoId -> Ngo doc._id
  var donorProfiles = (d.donorProfiles && typeof d.donorProfiles === 'object') ? d.donorProfiles : {};

  // 1. Users (skip existing emails, never trust imported password hashes)
  var usersArr = Array.isArray(d.users) ? d.users : [];
  for (var ui = 0; ui < usersArr.length; ui++) {
    var u = usersArr[ui];
    if (!u || !u.email) continue;
    var emailNorm = String(u.email).trim().toLowerCase();
    var legacyUId = u.id ? String(u.id) : null;

    var existingU = await models.User.findOne({ email: emailNorm });
    if (existingU) {
      if (legacyUId) userIdMap[legacyUId] = existingU._id;
      counts.usersSkipped++;
      continue;
    }

    var role = ['donor', 'ngo', 'admin', 'volunteer'].indexOf(u.role) !== -1 ? u.role : 'donor';
    var tempPwd = generateTempPassword();
    var hash = await bcrypt.hash(tempPwd, BCRYPT_COST);
    var dp = (legacyUId && donorProfiles[legacyUId]) ? donorProfiles[legacyUId] : {};

    var createdU = await models.User.create({
      legacyId: legacyUId || ('usr-' + crypto.randomUUID().slice(0, 8)),
      name: String(u.name || emailNorm.split('@')[0]).trim(),
      email: emailNorm,
      phone: String(u.phone || dp.phone || '').trim(),
      passwordHash: hash,
      role: role,
      active: u.active !== false,
      status: u.active === false ? 'disabled' : 'active',
      mustChangePassword: true,
      profile: {
        firstName: dp.firstName || '',
        lastName: dp.lastName || '',
        city: dp.city || '',
        region: dp.region || '',
        pincode: dp.pincode || ''
      }
    });
    if (legacyUId) userIdMap[legacyUId] = createdU._id;
    counts.usersCreated++;
    tempCredentials.push({ email: emailNorm, role: role, tempPassword: tempPwd });
  }

  // Build existing user legacyId lookup too
  var allExistingUsers = await models.User.find({}, '_id legacyId ngoId');
  allExistingUsers.forEach(function (eu) {
    if (eu.legacyId && !userIdMap[eu.legacyId]) userIdMap[eu.legacyId] = eu._id;
  });

  // 2. NGOs
  var ngosArr = Array.isArray(d.ngos) ? d.ngos : [];
  for (var ni = 0; ni < ngosArr.length; ni++) {
    var n = ngosArr[ni];
    if (!n || !n.name) continue;
    var legacyNgoId = n.id ? String(n.id) : ('ngo-' + slugify(n.name));
    var existingN = await models.Ngo.findOne({
      $or: [{ legacyId: legacyNgoId }, { slug: String(n.slug || slugify(n.name)) }]
    });
    if (existingN) {
      ngoIdMap[legacyNgoId] = existingN._id;
      counts.ngosSkipped++;
      continue;
    }

    var ownerObjId = (n.ownerUserId && userIdMap[String(n.ownerUserId)]) || null;
    if (!ownerObjId) {
      var fallbackOwner = await models.User.findOne({ role: { $in: ['ngo', 'admin'] } }).select('_id');
      ownerObjId = fallbackOwner ? fallbackOwner._id : null;
    }
    var validStatus = ['pending', 'under_review', 'needs_info', 'approved', 'rejected', 'suspended'].indexOf(n.status) !== -1
      ? n.status
      : 'pending';

    var createdN = await models.Ngo.create({
      legacyId: legacyNgoId,
      slug: String(n.slug || slugify(n.name)) + '-' + Math.floor(100 + Math.random() * 899),
      name: String(n.name).trim(),
      status: validStatus,
      submittedAt: n.submittedAt ? new Date(n.submittedAt) : new Date(),
      decidedAt: n.decidedAt ? new Date(n.decidedAt) : null,
      ownerUserId: ownerObjId,
      profile: n.profile || {},
      documents: [],
      riskFlags: Array.isArray(n.riskFlags) ? n.riskFlags : [],
      reviewHistory: Array.isArray(n.reviewHistory) ? n.reviewHistory : [],
      messages: Array.isArray(n.messages) ? n.messages : [],
      verificationLevel: ['none', 'basic', 'verified', 'trusted'].indexOf(n.verificationLevel) !== -1 ? n.verificationLevel : 'none'
    });
    ngoIdMap[legacyNgoId] = createdN._id;
    counts.ngosCreated++;
  }

  // Link imported users whose backup had ngoId
  for (var luIdx = 0; luIdx < usersArr.length; luIdx++) {
    var lu = usersArr[luIdx];
    if (lu && lu.id && lu.ngoId && userIdMap[lu.id] && ngoIdMap[lu.ngoId]) {
      await models.User.updateOne({ _id: userIdMap[lu.id], ngoId: null }, { $set: { ngoId: ngoIdMap[lu.ngoId] } });
    }
  }

  // Preload NGO legacyId lookup & default fallback NGO
  var allNgos = await models.Ngo.find({}, '_id legacyId');
  allNgos.forEach(function (ng) {
    if (ng.legacyId && !ngoIdMap[ng.legacyId]) ngoIdMap[ng.legacyId] = ng._id;
  });
  var defaultNgoDoc = await models.Ngo.findOne({ legacyId: 'ngo-demo-001' }) || allNgos[0] || null;

  function resolveNgoObjId(rawId) {
    if (rawId && ngoIdMap[String(rawId)]) return ngoIdMap[String(rawId)];
    return defaultNgoDoc ? defaultNgoDoc._id : null;
  }

  // 3. Inventory Items
  var invArr = Array.isArray(d.inventory) ? d.inventory : [];
  for (var ii = 0; ii < invArr.length; ii++) {
    var inv = invArr[ii];
    var ngoObjInv = resolveNgoObjId(inv && inv.ngoId);
    if (!inv || !inv.name || !ngoObjInv) continue;
    var nameLower = String(inv.name).trim().toLowerCase();
    var existsInv = await models.InventoryItem.findOne({ ngoId: ngoObjInv, nameLower: nameLower });
    if (existsInv) continue;

    var legInvId = inv.id ? String(inv.id) : ('INV-IMP-' + ii + '-' + Date.now().toString(36));
    if (await models.InventoryItem.findOne({ legacyId: legInvId })) {
      legInvId = 'INV-IMP-' + crypto.randomUUID().slice(0, 8);
    }
    var createdInv = await models.InventoryItem.create({
      legacyId: legInvId,
      ngoId: ngoObjInv,
      name: String(inv.name).trim(),
      category: String(inv.category || 'General'),
      totalStock: Math.max(0, Number(inv.totalStock) || 0),
      reservedStock: Math.max(0, Number(inv.reservedStock) || 0),
      reorderThreshold: Math.max(1, Number(inv.reorderThreshold) || 20),
      expiry: String(inv.expiry || ''),
      unit: String(inv.unit || 'units'),
      retired: Boolean(inv.retired)
    });
    await models.StockLedger.create({
      idempotencyKey: 'import:' + String(ngoObjInv) + ':' + nameLower,
      ngoId: ngoObjInv,
      inventoryItemId: createdInv._id,
      medicineName: createdInv.name,
      kind: 'seed',
      deltaTotal: createdInv.totalStock,
      deltaReserved: createdInv.reservedStock,
      balanceTotalAfter: createdInv.totalStock,
      balanceReservedAfter: createdInv.reservedStock,
      actorEmail: 'import-backup',
      note: 'Imported from JSON backup'
    });
    counts.inventoryCreated++;
  }

  // 4. Batches
  var maxBatchNum = 1004;
  var batchesArr = Array.isArray(d.batches) ? d.batches : [];
  for (var bi = 0; bi < batchesArr.length; bi++) {
    var b = batchesArr[bi];
    var codeB = String((b && (b.batchCode || b.id)) || '').trim().toUpperCase();
    var ngoObjB = resolveNgoObjId(b && b.ngoId);
    if (!codeB || !ngoObjB || !b.medicine) continue;
    var bm = codeB.match(/^B-(\d+)$/);
    if (bm) maxBatchNum = Math.max(maxBatchNum, parseInt(bm[1], 10));
    if (await models.Batch.findOne({ batchCode: codeB })) continue;

    await models.Batch.create({
      batchCode: codeB,
      ngoId: ngoObjB,
      medicine: String(b.medicine).trim(),
      category: String(b.category || 'General'),
      quantity: Math.max(0, Number(b.quantity) || 0),
      donor: String(b.donor || 'Anonymous'),
      donorId: (b.donorId && userIdMap[String(b.donorId)]) || null,
      dateReceived: String(b.dateReceived || new Date().toISOString().split('T')[0]),
      expiry: String(b.expiry || ''),
      camp: String(b.camp || ''),
      status: ['Received', 'In Stock', 'Dispatched', 'Delivered'].indexOf(b.status) !== -1 ? b.status : 'Received',
      history: Array.isArray(b.history) ? b.history : [],
      custody: Array.isArray(b.custody) ? b.custody : []
    });
    counts.batchesCreated++;
  }

  // 5. Donations
  var donArr = Array.isArray(d.donations) ? d.donations : [];
  for (var di = 0; di < donArr.length; di++) {
    var don = donArr[di];
    if (!don || !don.id || !don.medicine || don.type === 'Money') continue;
    var ngoObjD = resolveNgoObjId(don.ngoId);
    if (!ngoObjD) continue;
    if (await models.Donation.findOne({ legacyId: String(don.id) })) continue;

    var docD = {
      legacyId: String(don.id),
      ngoId: ngoObjD,
      donorId: (don.donorId && userIdMap[String(don.donorId)]) || null,
      donorName: String(don.donorName || 'Donor'),
      type: 'Medicine',
      medicine: String(don.medicine).trim(),
      quantity: don.quantity !== undefined ? don.quantity : '10 units',
      units: parseUnits(don.quantity, don.units),
      expiry: String(don.expiry || ''),
      campaign: String(don.campaign || 'Rural Clinic Support'),
      date: String(don.date || new Date().toISOString().split('T')[0]),
      status: ['Received', 'Verified', 'In Stock', 'Dispatched', 'Delivered', 'Rejected'].indexOf(don.status) !== -1 ? don.status : 'Received',
      batchCode: String(don.batchId || don.batchCode || ''),
      verifiedBy: String(don.verifiedBy || ''),
      thanked: Boolean(don.thanked)
    };
    if (don.receiptNo && !(await models.Donation.findOne({ receiptNo: don.receiptNo }))) {
      docD.receiptNo = don.receiptNo;
    }
    if (don.reference && !(await models.Donation.findOne({ reference: don.reference }))) {
      docD.reference = don.reference;
    }
    await models.Donation.create(docD);
    counts.donationsCreated++;
  }

  // 6. Donor Listings
  var dlArr = Array.isArray(d.donorListings) ? d.donorListings : [];
  for (var dli = 0; dli < dlArr.length; dli++) {
    var dl = dlArr[dli];
    if (!dl || !dl.id || !dl.name) continue;
    var ownerDonorObjId = (dl.donorId && userIdMap[String(dl.donorId)]) || Object.values(userIdMap)[0];
    if (!ownerDonorObjId) continue;
    if (await models.DonorListing.findOne({ legacyId: String(dl.id) })) continue;

    await models.DonorListing.create({
      legacyId: String(dl.id),
      donorId: ownerDonorObjId,
      donorName: String(dl.donorName || ''),
      name: String(dl.name).trim(),
      medicineName: String(dl.medicineName || dl.name).trim(),
      category: String(dl.category || 'General'),
      quantity: String(dl.quantity || ''),
      batch: String(dl.batch || ''),
      expiry: String(dl.expiry || ''),
      condition: String(dl.condition || ''),
      location: String(dl.location || ''),
      phone: String(dl.phone || ''),
      notes: String(dl.notes || ''),
      status: ['pending', 'accepted', 'completed', 'rejected'].indexOf(dl.status) !== -1 ? dl.status : 'pending',
      statusText: String(dl.statusText || 'Pending NGO Review'),
      acceptedBy: dl.acceptedBy || null,
      listedDate: String(dl.listedDate || 'Imported')
    });
    counts.donorListingsCreated++;
  }

  // 7. Requests
  var maxReqCode = 9003;
  var reqArr = Array.isArray(d.requests) ? d.requests : [];
  for (var ri = 0; ri < reqArr.length; ri++) {
    var rq = reqArr[ri];
    var rCode = String((rq && (rq.code || rq.id)) || '').trim();
    var ngoObjR = resolveNgoObjId(rq && rq.ngoId);
    if (!rCode || !ngoObjR || !rq.medicine) continue;
    if (/^\d+$/.test(rCode)) maxReqCode = Math.max(maxReqCode, parseInt(rCode, 10));
    if (await models.Request.findOne({ code: rCode })) continue;

    await models.Request.create({
      code: rCode,
      ngoId: ngoObjR,
      medicine: String(rq.medicine).trim(),
      category: String(rq.category || 'General'),
      qty: Math.max(1, Number(rq.qty) || 1),
      area: String(rq.area || ''),
      urgency: ['Critical', 'High', 'Medium', 'Low'].indexOf(rq.urgency) !== -1 ? rq.urgency : 'Medium',
      requester: String(rq.requester || 'Community Clinic'),
      phone: String(rq.phone || ''),
      date: String(rq.date || new Date().toISOString().split('T')[0]),
      isoDate: String(rq.isoDate || rq.date || new Date().toISOString().split('T')[0]),
      status: ['Pending', 'Approved', 'Packed', 'Dispatched', 'Delivered', 'Rejected'].indexOf(rq.status) !== -1 ? rq.status : 'Pending',
      reservedQty: Math.max(0, Number(rq.reservedQty) || 0),
      batchCode: String(rq.batchId || rq.batchCode || ''),
      rejectReason: String(rq.rejectReason || ''),
      history: Array.isArray(rq.history) ? rq.history : []
    });
    counts.requestsCreated++;
  }

  // 8. Volunteer Shifts & Hours
  var shArr = Array.isArray(d.volunteerShifts) ? d.volunteerShifts : [];
  for (var si = 0; si < shArr.length; si++) {
    var sh = shArr[si];
    if (!sh || !sh.id || !sh.title) continue;
    var ngoObjS = resolveNgoObjId(sh.ngoId);
    if (!ngoObjS) continue;
    if (await models.VolunteerShift.findOne({ legacyId: String(sh.id) })) continue;

    await models.VolunteerShift.create({
      legacyId: String(sh.id),
      ngoId: ngoObjS,
      title: String(sh.title).trim(),
      date: String(sh.date || new Date().toISOString().split('T')[0]),
      time: String(sh.time || ''),
      location: String(sh.location || ''),
      roleNeeded: String(sh.roleNeeded || ''),
      maxSlots: Math.max(1, Number(sh.maxSlots) || 4),
      signups: Array.isArray(sh.signups) ? sh.signups : []
    });
    counts.shiftsCreated++;
  }

  var hrArr = Array.isArray(d.volunteerHours) ? d.volunteerHours : [];
  for (var hi = 0; hi < hrArr.length; hi++) {
    var hr = hrArr[hi];
    if (!hr || !hr.id || !hr.activity) continue;
    var volObjId = (hr.userId && userIdMap[String(hr.userId)]) || Object.values(userIdMap)[0];
    if (!volObjId) continue;
    if (await models.VolunteerHour.findOne({ legacyId: String(hr.id) })) continue;

    await models.VolunteerHour.create({
      legacyId: String(hr.id),
      userId: volObjId,
      userLegacyId: String(hr.userId || ''),
      userName: String(hr.userName || 'Volunteer'),
      date: String(hr.date || new Date().toISOString().split('T')[0]),
      activity: String(hr.activity).trim(),
      hours: Math.min(24, Math.max(0.5, Number(hr.hours) || 1)),
      notes: String(hr.notes || '')
    });
    counts.hoursCreated++;
  }

  // 9. Settings & AuditLog
  if (d.settings && typeof d.settings === 'object' && !Array.isArray(d.settings)) {
    var existingSet = await models.Settings.findOne({ key: 'platform' });
    if (!existingSet) {
      await models.Settings.create(Object.assign({}, d.settings, { key: 'platform' }));
    }
  }

  var audArr = Array.isArray(d.auditLog) ? d.auditLog : [];
  for (var ai = 0; ai < audArr.length; ai++) {
    var ev = audArr[ai];
    if (!ev || !ev.id) continue;
    if (await models.AuditLog.findOne({ legacyId: String(ev.id) })) continue;
    await models.AuditLog.create({
      legacyId: String(ev.id),
      time: ev.time ? new Date(ev.time) : new Date(),
      color: ['green', 'red', 'gold', 'blue'].indexOf(ev.color) !== -1 ? ev.color : 'blue',
      actorEmail: String(ev.actorEmail || ''),
      actorRole: String(ev.actorRole || ''),
      action: String(ev.action || 'event'),
      text: String(ev.text || '')
    });
    counts.auditCreated++;
  }

  // Update atomic counters above imported numbers
  await models.Counter.findOneAndUpdate({ _id: 'batch_code' }, { $max: { seq: maxBatchNum } }, { upsert: true });
  await models.Counter.findOneAndUpdate({ _id: 'request_code' }, { $max: { seq: maxReqCode } }, { upsert: true });

  await models.AuditLog.create({
    legacyId: 'AUD-IMP-' + Date.now().toString(36),
    color: 'blue',
    actorEmail: 'cli:import-backup',
    actorRole: 'admin',
    action: 'backup_imported',
    text: 'CLI imported JSON backup (usersCreated=' + counts.usersCreated + ', batchesCreated=' + counts.batchesCreated + ', donationsCreated=' + counts.donationsCreated + ')'
  });

  if (opts.writeSummaryLog !== false) {
    var backupsDir = path.join(process.cwd(), 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    var stamp = new Date().toISOString().replace(/[:.]/g, '-');
    var logPath = path.join(backupsDir, 'import-summary-' + stamp + '.json');
    fs.writeFileSync(logPath, JSON.stringify({
      importedAt: new Date().toISOString(),
      sourceFile: opts.sourceFile || 'memory',
      counts: counts
    }, null, 2));
  }

  return { counts: counts, tempCredentials: tempCredentials };
}

if (require.main === module) {
  (async function runCli() {
    var fileArg = process.argv[2];
    if (!fileArg) {
      console.error('Usage: npm run import-backup -- <path-to-backup.json>');
      process.exit(1);
    }
    var resolved = path.resolve(process.cwd(), fileArg);
    if (!fs.existsSync(resolved)) {
      console.error('File not found:', resolved);
      process.exit(1);
    }
    var parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    } catch (e) {
      console.error('Invalid JSON file:', e.message);
      process.exit(1);
    }

    try {
      await db.connectDb();
      var res = await importBackupObject(parsed, { sourceFile: resolved, writeSummaryLog: true });
      console.log('Import complete:', JSON.stringify(res.counts));
      if (res.tempCredentials.length) {
        console.log('Temporary passwords generated (users must change on first login):');
        res.tempCredentials.forEach(function (c) {
          console.log('  ', c.role, c.email, '->', c.tempPassword);
        });
      }
    } catch (err) {
      console.error('[IMPORT ERROR]', err && err.message ? err.message : err);
      process.exitCode = 1;
    } finally {
      await db.disconnectDb();
    }
  })();
}

module.exports = {
  importBackupObject: importBackupObject
};
