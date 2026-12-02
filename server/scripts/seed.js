#!/usr/bin/env node
/* =====================================================================
   IDEMPOTENT DATABASE SEED SCRIPT (server/scripts/seed.js)
   Run via: npm run seed
   Seeds demo accounts (from DEMO_ACCOUNTS when SEED_DEMO=true), the
   sample approved NGO ("Aarogya Seva Medical & Relief Trust"), and
   baseline sample operational records if absent.
   ===================================================================== */
'use strict';

var bcrypt = require('bcryptjs');
var config = require('../config');
var db = require('../db');
var models = require('../models');
var demoSeeds = require('../utils/demoSeeds');

function isoDaysFromNow(days) {
  var d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

function isoDaysAgo(days) {
  var d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0];
}

async function seedDatabase(options) {
  var opts = options || {};
  var allowDemo = typeof opts.seedDemo === 'boolean' ? opts.seedDemo : config.seedDemo;
  var summary = { usersCreated: 0, ngoCreated: false, batchesCreated: 0, requestsCreated: 0, inventoryCreated: 0, donationsCreated: 0, shiftsCreated: 0, donorListingsCreated: 0, ngoListingsCreated: 0 };

  await models.Settings.findOneAndUpdate(
    { key: 'platform' },
    {
      $setOnInsert: {
        key: 'platform',
        ngoName: 'MedDonate Community Health Foundation',
        address: '42 Seva Marg, Green Park Extension, New Delhi - 110016',
        phone: '+91 11 2685 4100',
        email: 'receipts@meddonate.org',
        lowStockThreshold: 20,
        expiryWarningDays: 30,
        receiptFooterNote: 'Verified voluntary contribution for charitable community healthcare.'
      }
    },
    { upsert: true, new: true }
  );

  if (!allowDemo) {
    return summary;
  }

  var nowIso = new Date().toISOString();
  var yr = new Date().getFullYear();

  // 1. Seed demo users idempotently (upsert by email so re-running creates zero duplicates)
  var userDocs = {};
  var roles = Object.keys(demoSeeds.DEMO_ACCOUNTS);
  for (var i = 0; i < roles.length; i++) {
    var roleKey = roles[i];
    var cfg = demoSeeds.DEMO_ACCOUNTS[roleKey];
    var existingUser = await models.User.findOne({ email: cfg.email.toLowerCase() });
    if (!existingUser) {
      var hash = await bcrypt.hash(cfg.password, 12);
      var names = cfg.name.split(/\s+/);
      existingUser = await models.User.create({
        legacyId: cfg.id,
        name: cfg.name,
        email: cfg.email.toLowerCase(),
        phone: cfg.phone || '',
        passwordHash: hash,
        role: roleKey,
        active: true,
        status: 'active',
        profile: roleKey === 'donor' ? {
          firstName: names[0],
          lastName: names.slice(1).join(' '),
          city: 'New Delhi',
          region: 'Delhi',
          pincode: '110016'
        } : {}
      });
      summary.usersCreated++;
    }
    userDocs[roleKey] = existingUser;
  }

  // 2. Seed sample NGO "Aarogya Seva Medical & Relief Trust"
  var sampleNgo = await models.Ngo.findOne({ legacyId: 'ngo-demo-001' });
  if (!sampleNgo) {
    sampleNgo = await models.Ngo.create({
      legacyId: 'ngo-demo-001',
      slug: 'aarogya-seva-medical-relief-trust',
      name: 'Aarogya Seva Medical & Relief Trust',
      status: 'approved',
      submittedAt: new Date(),
      decidedAt: new Date(),
      ownerUserId: userDocs.ngo._id,
      profile: {
        name: 'Aarogya Seva Medical & Relief Trust',
        category: 'Medicine donation',
        yearFounded: '2020',
        mission: 'Aarogya Seva Medical & Relief Trust bridges unused household medicine surpluses with underserved community clinics using transparent QR batch tracking.',
        regType: 'Trust',
        regNumber: 'DL/NGO/2021/847291-MED',
        regYear: '2020',
        state: 'Delhi',
        pan: 'AAATA8472D',
        city: 'New Delhi',
        locState: 'Delhi',
        address: 'Plot 42, Health Mission Complex, Institutional Area',
        pin: '110016',
        contactName: 'Aarogya Seva Coordinator',
        phone: '9811234567',
        email: 'contact@aarogyaseva.org',
        lat: 28.6139,
        lng: 77.2090
      },
      reviewHistory: [{ date: nowIso, by: 'system', action: 'approved', reason: 'Sample NGO verified for platform demonstration.' }],
      verificationLevel: 'verified'
    });
    summary.ngoCreated = true;
  }

  // Link demo NGO user & demo volunteer to sample NGO
  if (!userDocs.ngo.ngoId) {
    userDocs.ngo.ngoId = sampleNgo._id;
    await userDocs.ngo.save();
  }
  if (!userDocs.volunteer.ngoId) {
    userDocs.volunteer.ngoId = sampleNgo._id;
    await userDocs.volunteer.save();
  }

  if (opts.usersAndNgoOnly) {
    return summary;
  }

  // 3. Seed Inventory Items + initial StockLedger entry
  var invSeeds = [
    { legacyId: 'INV-101', name: 'Amoxicillin 500mg', category: 'Antibiotics', totalStock: 140, reservedStock: 0, reorderThreshold: 30, expiry: isoDaysFromNow(18), unit: 'strips' },
    { legacyId: 'INV-102', name: 'Metformin 500mg', category: 'Chronic Care', totalStock: 210, reservedStock: 30, reorderThreshold: 40, expiry: isoDaysFromNow(240), unit: 'strips' },
    { legacyId: 'INV-103', name: 'Paracetamol 650mg', category: 'Analgesics & Fever', totalStock: 18, reservedStock: 0, reorderThreshold: 35, expiry: isoDaysFromNow(110), unit: 'strips' },
    { legacyId: 'INV-104', name: 'ORS Electrolytes Pack', category: 'First Aid & ORS', totalStock: 85, reservedStock: 0, reorderThreshold: 25, expiry: isoDaysFromNow(360), unit: 'sachets' },
    { legacyId: 'INV-105', name: 'Azithromycin 250mg', category: 'Antibiotics', totalStock: 6, reservedStock: 0, reorderThreshold: 20, expiry: isoDaysFromNow(160), unit: 'strips' }
  ];
  for (var j = 0; j < invSeeds.length; j++) {
    var itemSeed = invSeeds[j];
    var existsInv = await models.InventoryItem.findOne({ ngoId: sampleNgo._id, nameLower: itemSeed.name.toLowerCase() });
    if (!existsInv) {
      var invDoc = await models.InventoryItem.create(Object.assign({}, itemSeed, { ngoId: sampleNgo._id }));
      await models.StockLedger.create({
        idempotencyKey: 'seed:' + itemSeed.legacyId,
        ngoId: sampleNgo._id,
        inventoryItemId: invDoc._id,
        medicineName: invDoc.name,
        kind: 'seed',
        deltaTotal: invDoc.totalStock,
        deltaReserved: invDoc.reservedStock,
        balanceTotalAfter: invDoc.totalStock,
        balanceReservedAfter: invDoc.reservedStock,
        actorEmail: 'seed',
        note: 'Initial seeded inventory balance'
      });
      summary.inventoryCreated++;
    }
  }

  // 4. Seed Batches (B-1001..B-1004)
  var batchSeeds = [
    {
      batchCode: 'B-1001', medicine: 'Amoxicillin 500mg', category: 'Antibiotics', quantity: 45,
      donor: userDocs.donor.name, donorId: userDocs.donor._id, dateReceived: isoDaysAgo(12), expiry: isoDaysFromNow(18),
      camp: 'Monsoon Medical Aid', status: 'Received', history: [{ status: 'Received', date: isoDaysAgo(12), by: 'System Seed' }]
    },
    {
      batchCode: 'B-1002', medicine: 'Metformin 500mg', category: 'Chronic Care', quantity: 120,
      donor: userDocs.donor.name, donorId: userDocs.donor._id, dateReceived: isoDaysAgo(20), expiry: isoDaysFromNow(240),
      camp: 'Senior Care Fund', status: 'In Stock',
      history: [{ status: 'Received', date: isoDaysAgo(20), by: 'System Seed' }, { status: 'In Stock', date: isoDaysAgo(18), by: 'System Seed' }]
    },
    {
      batchCode: 'B-1003', medicine: 'ORS Electrolytes Pack', category: 'First Aid & ORS', quantity: 80,
      donor: 'Priya Mehta', dateReceived: isoDaysAgo(10), expiry: isoDaysFromNow(360),
      camp: 'Emergency Relief Drive', status: 'Dispatched',
      history: [{ status: 'Received', date: isoDaysAgo(10) }, { status: 'In Stock', date: isoDaysAgo(8) }, { status: 'Dispatched', date: isoDaysAgo(4) }]
    },
    {
      batchCode: 'B-1004', medicine: 'Paracetamol 650mg', category: 'Analgesics & Fever', quantity: 60,
      donor: userDocs.donor.name, donorId: userDocs.donor._id, dateReceived: isoDaysAgo(30), expiry: isoDaysFromNow(120),
      camp: 'Rural Clinic Support', status: 'Delivered',
      history: [{ status: 'Received', date: isoDaysAgo(30) }, { status: 'In Stock', date: isoDaysAgo(28) }, { status: 'Dispatched', date: isoDaysAgo(22) }, { status: 'Delivered', date: isoDaysAgo(19) }]
    }
  ];
  for (var bIdx = 0; bIdx < batchSeeds.length; bIdx++) {
    var bs = batchSeeds[bIdx];
    if (!(await models.Batch.findOne({ batchCode: bs.batchCode }))) {
      await models.Batch.create(Object.assign({}, bs, {
        ngoId: sampleNgo._id,
        custody: bs.history.map(function (h) { return { status: h.status, date: h.date, by: h.by || 'Aarogya Seva', note: 'Batch stage' }; })
      }));
      summary.batchesCreated++;
    }
  }

  // 5. Seed Donations
  var donSeeds = [
    { legacyId: 'DON-2012', medicine: 'Amoxicillin 500mg', quantity: '45 strips', units: 45, expiry: isoDaysFromNow(18), campaign: 'Monsoon Medical Aid', date: isoDaysAgo(12), status: 'Received', batchCode: 'B-1001', reference: 'PICKUP-B1001', thanked: false },
    { legacyId: 'DON-2011', medicine: 'Azithromycin 250mg', quantity: '90 strips', units: 90, expiry: isoDaysFromNow(160), campaign: 'Rural Clinic Support', date: isoDaysAgo(16), status: 'Verified', receiptNo: 'NGO-' + yr + '-0009', reference: 'PICKUP-DEL-211', verifiedBy: 'Admin', thanked: true },
    { legacyId: 'DON-2010', medicine: 'Metformin 500mg', quantity: '120 strips', units: 120, expiry: isoDaysFromNow(240), campaign: 'Senior Care Fund', date: isoDaysAgo(20), status: 'In Stock', batchCode: 'B-1002', receiptNo: 'NGO-' + yr + '-0008', reference: 'PICKUP-B1002', verifiedBy: 'Admin', thanked: true }
  ];
  for (var dIdx = 0; dIdx < donSeeds.length; dIdx++) {
    var ds = donSeeds[dIdx];
    if (!(await models.Donation.findOne({ legacyId: ds.legacyId }))) {
      await models.Donation.create(Object.assign({}, ds, {
        ngoId: sampleNgo._id,
        donorId: userDocs.donor._id,
        donorName: userDocs.donor.name,
        type: 'Medicine'
      }));
      summary.donationsCreated++;
    }
  }

  // 6. Seed Clinic Requests
  var reqSeeds = [
    { code: '9001', medicine: 'Metformin 500mg', category: 'Chronic Care', qty: 30, area: 'Rohini', urgency: 'High', date: isoDaysAgo(1), isoDate: isoDaysAgo(1), requester: 'Rohini Community Health Post', phone: '9811100221', status: 'Pending' },
    { code: '9002', medicine: 'Amoxicillin 500mg', category: 'Antibiotics', qty: 25, area: 'Lajpat Nagar', urgency: 'High', date: isoDaysAgo(2), isoDate: isoDaysAgo(2), requester: 'SevaBhav Charitable Clinic', phone: '9810001122', status: 'Pending' },
    { code: '9003', medicine: 'ORS & First Aid Kits', category: 'First Aid & ORS', qty: 40, area: 'Najafgarh', urgency: 'Medium', date: isoDaysAgo(3), isoDate: isoDaysAgo(3), requester: 'Najafgarh Mobile Aid Unit', phone: '9899004433', status: 'Approved' }
  ];
  for (var rIdx = 0; rIdx < reqSeeds.length; rIdx++) {
    var rs = reqSeeds[rIdx];
    if (!(await models.Request.findOne({ code: rs.code }))) {
      await models.Request.create(Object.assign({}, rs, {
        ngoId: sampleNgo._id,
        history: [{ status: rs.status, date: nowIso, by: 'System Seed', note: 'Seeded request' }]
      }));
      summary.requestsCreated++;
    }
  }

  // 7. Seed Volunteer Shifts & Beneficiaries
  var shiftSeeds = [
    { legacyId: 'SHF-101', title: 'Rohini Community Health Camp', date: isoDaysFromNow(4), time: '09:30 AM – 01:30 PM', location: 'Rohini Sector 7 Dispensary', roleNeeded: 'Distribution Desk & Registration', maxSlots: 6, signups: [{ userId: userDocs.volunteer.legacyId, name: userDocs.volunteer.name, email: userDocs.volunteer.email }] },
    { legacyId: 'SHF-102', title: 'South Delhi Pickup Courier Run', date: isoDaysFromNow(6), time: '02:00 PM – 05:30 PM', location: 'Lajpat Nagar & Green Park', roleNeeded: 'Doorstep Strip Collection', maxSlots: 4, signups: [] }
  ];
  for (var sIdx = 0; sIdx < shiftSeeds.length; sIdx++) {
    var ss = shiftSeeds[sIdx];
    if (!(await models.VolunteerShift.findOne({ legacyId: ss.legacyId }))) {
      await models.VolunteerShift.create(Object.assign({}, ss, { ngoId: sampleNgo._id }));
      summary.shiftsCreated++;
    }
  }

  if (!(await models.Beneficiary.findOne({ legacyId: 'BEN-101' }))) {
    await models.Beneficiary.create({
      legacyId: 'BEN-101',
      ngoId: sampleNgo._id,
      campName: 'Rohini Community Relief Camp',
      area: 'Rohini',
      peopleServed: 240,
      medicineType: 'Chronic Care & Antibiotics',
      date: isoDaysAgo(5)
    });
  }

  // 8. Seed Donor Medicine Listings (med-101, med-102)
  var donorListSeeds = [
    {
      legacyId: 'med-101',
      donorId: userDocs.donor._id,
      donorName: userDocs.donor.name,
      name: 'Amoxicillin 625mg',
      medicineName: 'Amoxicillin 625mg',
      category: 'Tablets / Capsules',
      quantity: '2 strips (20 capsules)',
      batch: 'AMX-2049',
      expiry: '2027-08-15',
      condition: 'Sealed blister / foil pack',
      location: 'New Delhi',
      status: 'accepted',
      statusText: 'Accepted by NGO',
      acceptedBy: { name: 'Aarogya Seva Medical & Relief Trust', doctor: 'Dr. Verma', distance: '2.4 km away' },
      listedDate: 'Yesterday'
    },
    {
      legacyId: 'med-102',
      donorId: userDocs.donor._id,
      donorName: userDocs.donor.name,
      name: 'Paracetamol 650mg',
      medicineName: 'Paracetamol 650mg',
      category: 'Tablets / Capsules',
      quantity: '1 full box (3 strips)',
      batch: 'PCM-8120',
      expiry: '2027-11-30',
      condition: 'Box with tamper-proof seal',
      location: 'New Delhi',
      status: 'pending',
      statusText: 'Pending NGO Review',
      listedDate: 'Today'
    }
  ];
  for (var dlIdx = 0; dlIdx < donorListSeeds.length; dlIdx++) {
    var dls = donorListSeeds[dlIdx];
    if (!(await models.DonorListing.findOne({ legacyId: dls.legacyId }))) {
      await models.DonorListing.create(dls);
      summary.donorListingsCreated++;
    }
  }

  // 9. Seed NGO Incoming Pickup Listings (d1..d6)
  var ngoListSeeds = [
    { legacyId: 'd1', name: 'Amoxicillin 500mg', category: 'Antibiotic', qty: '14 tablets', expiry: isoDaysFromNow(120), donor: 'Rahul Sharma', phone: '9821111111', city: 'New Delhi', distance: 2.4, notes: 'Unopened strip, purchased last month.', listedAt: isoDaysAgo(1), status: 'new' },
    { legacyId: 'd2', name: 'Metformin 500mg', category: 'Diabetes', qty: '30 tablets', expiry: isoDaysFromNow(280), donor: 'Priya Mehta', phone: '9832222222', city: 'New Delhi', distance: 6.7, notes: 'Doctor switched my medication. Fully sealed box.', listedAt: isoDaysAgo(2), status: 'new' },
    { legacyId: 'd3', name: 'Omeprazole 20mg', category: 'Gastric', qty: '2 strips × 10 caps', expiry: isoDaysFromNow(220), donor: 'Arun Gupta', phone: '9843333333', city: 'New Delhi', distance: 3.1, notes: 'No longer needed after treatment.', listedAt: isoDaysAgo(2), status: 'new' },
    { legacyId: 'd4', name: 'Cetirizine 10mg', category: 'Antihistamine', qty: '20 tablets', expiry: isoDaysFromNow(45), donor: 'Ananya Bose', phone: '9854444444', city: 'New Delhi', distance: 9.2, notes: 'Season over, tablets left unused.', listedAt: isoDaysAgo(3), status: 'new' },
    { legacyId: 'd5', name: 'Paracetamol 650mg', category: 'Analgesic', qty: '1 strip × 15 tabs', expiry: isoDaysFromNow(360), donor: 'Vikram Singh', phone: '9865555555', city: 'New Delhi', distance: 18, notes: 'Bought extra during travel, surplus.', listedAt: isoDaysAgo(1), status: 'new' },
    { legacyId: 'd6', name: 'Atorvastatin 10mg', category: 'Cardiac', qty: '28 tablets', expiry: isoDaysFromNow(420), donor: 'Kavita Nair', phone: '9876666666', city: 'New Delhi', distance: 4.5, notes: 'Dosage changed by cardiologist.', listedAt: isoDaysAgo(4), status: 'new' }
  ];
  for (var nlIdx = 0; nlIdx < ngoListSeeds.length; nlIdx++) {
    var nls = ngoListSeeds[nlIdx];
    if (!(await models.NgoListing.findOne({ ngoId: sampleNgo._id, legacyId: nls.legacyId }))) {
      await models.NgoListing.create(Object.assign({}, nls, { ngoId: sampleNgo._id }));
      summary.ngoListingsCreated++;
    }
  }

  // Ensure atomic counter watermarks are above seeded numbers
  await models.Counter.findOneAndUpdate({ _id: 'receipt_' + yr }, { $max: { seq: 9 } }, { upsert: true });
  await models.Counter.findOneAndUpdate({ _id: 'batch_code' }, { $max: { seq: 1004 } }, { upsert: true });
  await models.Counter.findOneAndUpdate({ _id: 'request_code' }, { $max: { seq: 9003 } }, { upsert: true });
  await models.Counter.findOneAndUpdate({ _id: 'inv_code' }, { $max: { seq: 105 } }, { upsert: true });

  return summary;
}

if (require.main === module) {
  (async function runCli() {
    if (!config.seedDemo) {
      console.log('SEED_DEMO is not true; skipping demo seeding.');
      process.exit(0);
    }
    try {
      await db.connectDb();
      var summary = await seedDatabase({ seedDemo: true });
      console.log('Seed complete:', JSON.stringify(summary));
    } catch (err) {
      console.error('[SEED ERROR]', err && err.message ? err.message : err);
      process.exitCode = 1;
    } finally {
      await db.disconnectDb();
    }
  })();
}

module.exports = {
  seedDatabase: seedDatabase
};
