/* ============================================================
   MEDDONATE SHARED DATA LAYER (data.js)
   Centralizes localStorage reads/writes across dashboards
   without duplicating existing keys (meddonate_batches,
   meddonate_requests, meddonate_user).
   ============================================================ */
(function (global) {
  'use strict';

  var KEYS = {
    DONATIONS: 'donations',
    BATCHES:   'meddonate_batches',
    REQUESTS:  'meddonate_requests',
    USER:      'meddonate_user'
  };

  /* Safe localStorage JSON wrapper */
  var DB = {
    get: function (key, fallback) {
      try {
        var raw = localStorage.getItem(key);
        if (raw === null || raw === '') return fallback;
        var parsed = JSON.parse(raw);
        return parsed === null ? fallback : parsed;
      } catch (err) {
        console.warn('DB.get failed for key "' + key + '":', err);
        return fallback;
      }
    },
    save: function (key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (err) {
        console.error('DB.save failed for key "' + key + '":', err);
        return false;
      }
    }
  };

  function isoDaysAgo(days) {
    var d = new Date();
    d.setDate(d.getDate() - days);
    return d.toISOString().split('T')[0];
  }

  function isoDaysFromNow(days) {
    var d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().split('T')[0];
  }

  /* NOTE: Donor login is a demo only.
     In production, real authentication / session state would replace CURRENT_DONOR. */
  function getCurrentDonor() {
    var stored = DB.get(KEYS.USER, null);
    if (!stored || typeof stored !== 'object') {
      stored = {
        id: 'donor-demo-1',
        firstName: 'Devraj',
        lastName: 'Sharma',
        city: 'New Delhi',
        region: 'Delhi NCR',
        pincode: '110016',
        phone: '9876543210',
        email: 'devraj.sharma@example.com',
        address: 'Flat 302, Green Park Extension, New Delhi - 110016',
        photo: '',
        prefs: {
          statusUpdates: true,
          campaignMilestones: true,
          receiptReady: true,
          monthlyImpact: false
        }
      };
      DB.save(KEYS.USER, stored);
    }

    var fullName = stored.name
      ? stored.name
      : [stored.firstName, stored.lastName].filter(Boolean).join(' ') || 'Devraj Sharma';

    var fallbackAddr = [stored.city, stored.region, stored.pincode].filter(Boolean).join(', ');

    return {
      id: stored.id || 'donor-demo-1',
      name: fullName,
      firstName: stored.firstName || fullName.split(' ')[0] || 'Donor',
      lastName: stored.lastName || fullName.split(' ').slice(1).join(' ') || '',
      phone: stored.phone || '9876543210',
      email: stored.email || 'devraj.sharma@example.com',
      address: stored.address || fallbackAddr || 'New Delhi, Delhi NCR',
      city: stored.city || 'New Delhi',
      region: stored.region || 'Delhi NCR',
      pincode: stored.pincode || '110016',
      photo: stored.photo || '',
      prefs: Object.assign({
        statusUpdates: true,
        campaignMilestones: true,
        receiptReady: true,
        monthlyImpact: false
      }, stored.prefs || {})
    };
  }

  function saveCurrentDonor(updated) {
    var existing = DB.get(KEYS.USER, {});
    if (!existing || typeof existing !== 'object') existing = {};

    var trimmedName = String(updated.name || '').trim();
    var parts = trimmedName.split(/\s+/);
    var firstName = parts[0] || existing.firstName || 'Donor';
    var lastName = parts.slice(1).join(' ');

    var merged = Object.assign({}, existing, {
      id: existing.id || updated.id || 'donor-demo-1',
      name: trimmedName,
      firstName: firstName,
      lastName: lastName,
      phone: String(updated.phone || '').trim(),
      email: String(updated.email || '').trim(),
      address: String(updated.address || '').trim(),
      photo: updated.photo !== undefined ? updated.photo : (existing.photo || ''),
      prefs: updated.prefs || existing.prefs || {
        statusUpdates: true,
        campaignMilestones: true,
        receiptReady: true,
        monthlyImpact: false
      }
    });

    DB.save(KEYS.USER, merged);
    return getCurrentDonor();
  }

  /* Ensure meddonate_batches has matching sample batches if none exist yet */
  function ensureBatchesSeeded() {
    var list = DB.get(KEYS.BATCHES, null);
    if (Array.isArray(list) && list.length > 0) return list;

    var donor = getCurrentDonor();
    var sampleBatches = [
      {
        id: 'B-1001',
        medicine: 'Amoxicillin 500mg',
        quantity: 45,
        donor: donor.name,
        dateReceived: isoDaysAgo(12),
        expiry: isoDaysFromNow(18),
        status: 'Received',
        history: [
          { status: 'Received', date: isoDaysAgo(12) }
        ]
      },
      {
        id: 'B-1002',
        medicine: 'Metformin 500mg',
        quantity: 120,
        donor: donor.name,
        dateReceived: isoDaysAgo(20),
        expiry: isoDaysFromNow(240),
        status: 'In Stock',
        history: [
          { status: 'Received', date: isoDaysAgo(20) },
          { status: 'In Stock', date: isoDaysAgo(18) }
        ]
      },
      {
        id: 'B-1003',
        medicine: 'Omeprazole 20mg',
        quantity: 80,
        donor: donor.name,
        dateReceived: isoDaysAgo(35),
        expiry: isoDaysFromNow(180),
        status: 'Dispatched',
        history: [
          { status: 'Received', date: isoDaysAgo(35) },
          { status: 'In Stock', date: isoDaysAgo(30) },
          { status: 'Dispatched', date: isoDaysAgo(3) }
        ]
      },
      {
        id: 'B-1004',
        medicine: 'Paracetamol 650mg',
        quantity: 200,
        donor: donor.name,
        dateReceived: isoDaysAgo(50),
        expiry: isoDaysFromNow(360),
        status: 'Delivered',
        history: [
          { status: 'Received', date: isoDaysAgo(50) },
          { status: 'In Stock', date: isoDaysAgo(45) },
          { status: 'Dispatched', date: isoDaysAgo(15) },
          { status: 'Delivered', date: isoDaysAgo(10) }
        ]
      }
    ];

    DB.save(KEYS.BATCHES, sampleBatches);
    return sampleBatches;
  }

  function getBatches() {
    return ensureBatchesSeeded();
  }

  function saveBatches(list) {
    return DB.save(KEYS.BATCHES, Array.isArray(list) ? list : []);
  }

  function getBatchById(batchId) {
    if (!batchId) return null;
    var list = getBatches();
    return list.find(function (b) { return b && b.id === batchId; }) || null;
  }

  /* Ensure "donations" has 12 sample records on first run only */
  function ensureDonationsSeeded() {
    var list = DB.get(KEYS.DONATIONS, null);
    if (Array.isArray(list) && list.length > 0) return list;

    ensureBatchesSeeded();
    var donor = getCurrentDonor();
    var yr = new Date().getFullYear();

    // 12 realistic mixed Money + Medicine donations spread over 12 months
    // 4 Medicine donations are linked to real batch IDs (B-1001..B-1004)
    var sampleDonations = [
      {
        id: 'DON-2012',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Medicine',
        amount: 0,
        medicine: 'Amoxicillin 500mg',
        quantity: '45 strips',
        expiry: isoDaysFromNow(18),
        campaign: 'Monsoon Medical Aid',
        date: isoDaysAgo(12),
        status: 'Received',
        batchId: 'B-1001',
        receiptNo: '',
        reference: 'PICKUP-B1001'
      },
      {
        id: 'DON-2011',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Money',
        amount: 25000,
        medicine: '',
        quantity: '',
        expiry: '',
        campaign: 'Rural Clinic Support',
        date: isoDaysAgo(16),
        status: 'Verified',
        batchId: '',
        receiptNo: 'NGO-' + yr + '-0009',
        reference: 'UPI-9482716250'
      },
      {
        id: 'DON-2010',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Medicine',
        amount: 0,
        medicine: 'Metformin 500mg',
        quantity: '120 strips',
        expiry: isoDaysFromNow(240),
        campaign: 'Senior Care Fund',
        date: isoDaysAgo(20),
        status: 'In Stock',
        batchId: 'B-1002',
        receiptNo: 'NGO-' + yr + '-0008',
        reference: 'PICKUP-B1002'
      },
      {
        id: 'DON-2009',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Medicine',
        amount: 0,
        medicine: 'Omeprazole 20mg',
        quantity: '80 strips',
        expiry: isoDaysFromNow(180),
        campaign: 'Mobile Health Camp — Rohini',
        date: isoDaysAgo(35),
        status: 'Dispatched',
        batchId: 'B-1003',
        receiptNo: 'NGO-' + yr + '-0007',
        reference: 'PICKUP-B1003'
      },
      {
        id: 'DON-2008',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Money',
        amount: 15000,
        medicine: '',
        quantity: '',
        expiry: '',
        campaign: 'Emergency Relief Drive',
        date: isoDaysAgo(48),
        status: 'Utilized',
        batchId: '',
        receiptNo: 'NGO-' + yr + '-0006',
        reference: 'NEFT-77231048'
      },
      {
        id: 'DON-2007',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Medicine',
        amount: 0,
        medicine: 'Paracetamol 650mg',
        quantity: '200 strips',
        expiry: isoDaysFromNow(360),
        campaign: 'Rural Clinic Support',
        date: isoDaysAgo(50),
        status: 'Delivered',
        batchId: 'B-1004',
        receiptNo: 'NGO-' + yr + '-0005',
        reference: 'PICKUP-B1004'
      },
      {
        id: 'DON-2006',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Money',
        amount: 50000,
        medicine: '',
        quantity: '',
        expiry: '',
        campaign: 'Rural Clinic Support',
        date: isoDaysAgo(95),
        status: 'Utilized',
        batchId: '',
        receiptNo: 'NGO-' + yr + '-0004',
        reference: 'IMPS-40192831'
      },
      {
        id: 'DON-2005',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Medicine',
        amount: 0,
        medicine: 'Vitamin D3 60K IU',
        quantity: '36 sachets',
        expiry: isoDaysFromNow(140),
        campaign: 'Maternal Wellness Mission',
        date: isoDaysAgo(130),
        status: 'Delivered',
        batchId: '',
        receiptNo: 'NGO-' + yr + '-0003',
        reference: 'DROP-DEL-412'
      },
      {
        id: 'DON-2004',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Money',
        amount: 10000,
        medicine: '',
        quantity: '',
        expiry: '',
        campaign: 'Mobile Health Camp — Rohini',
        date: isoDaysAgo(175),
        status: 'Received',
        batchId: '',
        receiptNo: '',
        reference: 'UPI-5529018412'
      },
      {
        id: 'DON-2003',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Money',
        amount: 12500,
        medicine: '',
        quantity: '',
        expiry: '',
        campaign: 'Monsoon Medical Aid',
        date: isoDaysAgo(230),
        status: 'Utilized',
        batchId: '',
        receiptNo: 'NGO-' + yr + '-0002',
        reference: 'CARD-88321044'
      },
      {
        id: 'DON-2002',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Medicine',
        amount: 0,
        medicine: 'Atorvastatin 10mg',
        quantity: '60 tablets',
        expiry: isoDaysFromNow(280),
        campaign: 'Senior Care Fund',
        date: isoDaysAgo(290),
        status: 'Verified',
        batchId: '',
        receiptNo: 'NGO-' + yr + '-0001',
        reference: 'PICKUP-DEL-109'
      },
      {
        id: 'DON-2001',
        donorId: donor.id,
        donorName: donor.name,
        type: 'Money',
        amount: 12500,
        medicine: '',
        quantity: '',
        expiry: '',
        campaign: 'Emergency Relief Drive',
        date: isoDaysAgo(340),
        status: 'Utilized',
        batchId: '',
        receiptNo: 'NGO-' + (yr - 1) + '-0042',
        reference: 'NEFT-33109422'
      }
    ];

    DB.save(KEYS.DONATIONS, sampleDonations);
    return sampleDonations;
  }

  function getDonations() {
    return ensureDonationsSeeded();
  }

  function saveDonations(list) {
    return DB.save(KEYS.DONATIONS, Array.isArray(list) ? list : []);
  }

  function getRequests() {
    var list = DB.get(KEYS.REQUESTS, []);
    return Array.isArray(list) ? list : [];
  }

  /* Indian number grouping formatter: 125000 -> "1,25,000" */
  function formatIndian(n) {
    var num = Math.round(Number(n) || 0);
    var sign = num < 0 ? '-' : '';
    var s = String(Math.abs(num));
    if (s.length <= 3) return sign + s;
    var last3 = s.slice(-3);
    var rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    return sign + rest + ',' + last3;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  global.MedDonateDB = {
    DB: DB,
    KEYS: KEYS,
    getCurrentDonor: getCurrentDonor,
    saveCurrentDonor: saveCurrentDonor,
    getBatches: getBatches,
    saveBatches: saveBatches,
    getBatchById: getBatchById,
    getDonations: getDonations,
    saveDonations: saveDonations,
    getRequests: getRequests,
    formatIndian: formatIndian,
    escapeHtml: escapeHtml
  };
})(window);
