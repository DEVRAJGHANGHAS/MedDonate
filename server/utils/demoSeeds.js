/* =====================================================================
   SHARED DEMO CREDENTIALS & SEED HELPER (server/utils/demoSeeds.js)
   Mirrors existing DEMO_ACCOUNTS from js/auth.js without inventing new
   credentials. Seeded strictly when SEED_DEMO=true.
   ===================================================================== */
'use strict';

var DEMO_ACCOUNTS = {
  donor:     { id: 'usr-demo-donor',     name: 'Devraj Sharma',                       email: 'donor@ngo.demo',     password: 'Donor@123',     phone: '9876543210' },
  ngo:       { id: 'usr-demo-ngo',       name: 'Aarogya Seva Medical & Relief Trust', email: 'ngo@ngo.demo',       password: 'NGO@1234',      phone: '9811234567' },
  admin:     { id: 'usr-demo-admin',     name: 'Dr. Sunita Sharma',                   email: 'admin@ngo.demo',     password: 'Admin@123',     phone: '9800000001' },
  volunteer: { id: 'usr-demo-volunteer', name: 'Rajesh Verma',                        email: 'volunteer@ngo.demo', password: 'Volunteer@123', phone: '9800000002' }
};

var ROLE_LABELS = {
  donor: 'Donor',
  ngo: 'NGO',
  admin: 'Admin',
  volunteer: 'Volunteer'
};

module.exports = {
  DEMO_ACCOUNTS: DEMO_ACCOUNTS,
  ROLE_LABELS: ROLE_LABELS
};
