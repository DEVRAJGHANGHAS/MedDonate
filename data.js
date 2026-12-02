/* ============================================================
   MEDDONATE SHARED DATA LAYER (data.js)
   Single abstraction for ALL browser persistence (localStorage /
   sessionStorage). Pages and Auth must call DB.* / MedDonateDB.*
   rather than touching Web Storage directly so a real backend
   (e.g. Firebase Firestore / REST API) can replace these internals.
   ============================================================ */
(function (global) {
  'use strict';

  var KEYS = {
    DONATIONS:          'donations',
    DONOR_LISTINGS:     'meddonate_donations',
    BATCHES:            'meddonate_batches',
    REQUESTS:           'meddonate_requests',
    STOCK:              'meddonate_stock',
    INVENTORY:          'meddonate_inventory',
    BENEFICIARIES:      'meddonate_beneficiaries',
    CAMPS:              'meddonate_camps',
    NOTIFICATIONS:      'notifications',
    SETTINGS:           'meddonate_settings',
    SCHEMA_VERSION:     'meddonate_schema_version',
    NGO_LISTINGS:       'meddonate_ngo_listings',
    NGO_PROFILE:        'meddonate_ngo',
    NGO_APPS:           'meddonate_ngo_applications',
    USER:               'meddonate_user',
    DONOR_PROFILES:     'meddonate_donor_profiles',
    LEGACY_USERS:       'meddonate_users',
    AUTH_USERS:         'meddonate_auth_users',
    SESSION:            'meddonate_session',
    LOGOUT_SIGNAL:      'meddonate_logout_signal',
    AUTH_ATTEMPTS:      'meddonate_auth_attempts',
    AUDIT_LOG:          'meddonate_audit_log',
    VOLUNTEERS:         'meddonate_volunteers',
    VOLUNTEER_SHIFTS:   'meddonate_volunteer_shifts',
    VOLUNTEER_HOURS:    'meddonate_volunteer_hours',
    CHAT:               'meddonate_chat_messages',
    CONTACT_MSGS:       'meddonate_contact_messages',
    NEWSLETTER:         'meddonate_newsletter',
    PENDING_FORM:       'meddonate_pending_form',
    THEME:              'meddonate_theme',
    NGO_TAB:            'meddonate_ngo_active_tab',
    NGO_HERO:           'meddonate_ngo_hero_expanded',
    DONOR_TAB:          'meddonate_donor_active_tab',
    DONOR_HERO:         'meddonate_donor_hero_expanded',
    /* NGO multi-platform collections */
    NGOS:                 'meddonate_ngos',
    NGO_REG_DRAFT:        'meddonate_ngo_reg_draft',
    PLATFORM_MIGRATED:    'meddonate_platform_migrated',
    ROLE_CLARITY_MIGRATED:'meddonate_role_clarity_migrated',
    OPS_NGO_MIGRATED:     'meddonate_ops_ngo_migrated'
  };

  var CURRENT_SCHEMA_VERSION = 3;
  var DEMO_DONOR_USER_ID = 'usr-demo-donor';
  var SAMPLE_NGO_ID = 'ngo-demo-001';

  /* ---------------- BACKEND MODE CACHE & HYDRATION ---------------- */
  function isBackendMode() {
    return Boolean(global.MEDDONATE_CONFIG && global.MEDDONATE_CONFIG.BACKEND_MODE && global.API);
  }

  var _apiCache = {
    hydrated: false,
    lastNgoFilter: null,
    ngos: [],
    batches: [],
    donations: [],
    donorListings: [],
    ngoListings: [],
    requests: [],
    inventory: [],
    beneficiaries: [],
    shifts: [],
    hours: [],
    volunteers: [],
    auditLog: [],
    settings: null,
    notifications: [],
    stockMap: {}
  };

  function upsertCacheItem(arr, item, idField) {
    if (!Array.isArray(arr) || !item) return arr;
    var key = idField || 'id';
    var itemId = String(item[key] || '');
    var idx = arr.findIndex(function (x) { return x && String(x[key]) === itemId; });
    if (idx !== -1) arr[idx] = item;
    else arr.unshift(item);
    return arr;
  }

  function rebuildStockMapFromCache() {
    var map = {};
    (_apiCache.inventory || []).forEach(function (inv) {
      if (inv && !inv.retired && inv.name) {
        map[inv.name.toLowerCase()] = Math.max(0, (inv.totalStock || 0) - (inv.reservedStock || 0));
      }
    });
    _apiCache.stockMap = map;
  }

  async function hydrateScope(opts) {
    if (!isBackendMode()) return _apiCache;
    var o = opts || {};
    var sess = global.Auth ? await global.Auth.init(Boolean(o.forceAuth)) : null;

    var setRes = await global.API.get('/settings', { redirectOn401: false });
    if (setRes.ok && setRes.data && setRes.data.settings) {
      _apiCache.settings = setRes.data.settings;
    }

    if (!sess) {
      _apiCache.hydrated = true;
      return _apiCache;
    }

    var q = {};
    if (o.ngoId && o.ngoId !== 'all') {
      q.ngoId = o.ngoId;
      _apiCache.lastNgoFilter = o.ngoId;
    } else if (o.ngoId === 'all') {
      _apiCache.lastNgoFilter = null;
    }

    var role = sess.role;
    var reqs = [];

    if (role === 'donor') {
      reqs = [
        global.API.get('/donations', { query: { limit: 200 } }).then(function (r) { if (r.ok && r.data) _apiCache.donations = r.data.items || []; }),
        global.API.get('/donor-listings').then(function (r) { if (r.ok && r.data) _apiCache.donorListings = r.data.items || []; }),
        global.API.get('/batches', { query: { limit: 200 } }).then(function (r) { if (r.ok && r.data) _apiCache.batches = r.data.items || []; }),
        global.API.get('/notifications').then(function (r) { if (r.ok && r.data) _apiCache.notifications = r.data.items || []; })
      ];
    } else if (role === 'volunteer') {
      reqs = [
        global.API.get('/volunteer/shifts').then(function (r) { if (r.ok && r.data) _apiCache.shifts = r.data.items || []; }),
        global.API.get('/volunteer/hours').then(function (r) { if (r.ok && r.data) _apiCache.hours = r.data.items || []; }),
        global.API.get('/requests', { query: { limit: 200 } }).then(function (r) { if (r.ok && r.data) _apiCache.requests = r.data.items || []; }),
        global.API.get('/notifications').then(function (r) { if (r.ok && r.data) _apiCache.notifications = r.data.items || []; })
      ];
    } else if (role === 'ngo' || role === 'admin') {
      var ngoStatus = sess.ngo && sess.ngo.status;
      var fetchOps = (role === 'admin') || (ngoStatus === 'approved');
      reqs.push(global.API.get('/ngos', { query: { limit: 100 } }).then(function (r) { if (r.ok && r.data) _apiCache.ngos = r.data.items || []; }));
      reqs.push(global.API.get('/notifications').then(function (r) { if (r.ok && r.data) _apiCache.notifications = r.data.items || []; }));

      if (fetchOps) {
        reqs.push(global.API.get('/donations', { query: Object.assign({ limit: 200 }, q) }).then(function (r) { if (r.ok && r.data) _apiCache.donations = r.data.items || []; }));
        reqs.push(global.API.get('/batches', { query: Object.assign({ limit: 200 }, q) }).then(function (r) { if (r.ok && r.data) _apiCache.batches = r.data.items || []; }));
        reqs.push(global.API.get('/requests', { query: Object.assign({ limit: 200 }, q) }).then(function (r) { if (r.ok && r.data) _apiCache.requests = r.data.items || []; }));
        reqs.push(global.API.get('/ngo-listings', { query: q }).then(function (r) { if (r.ok && r.data) _apiCache.ngoListings = r.data.items || []; }));
        reqs.push(global.API.get('/inventory', { query: q }).then(function (r) { if (r.ok && r.data) _apiCache.inventory = r.data.items || []; }));
        reqs.push(global.API.get('/beneficiaries', { query: q }).then(function (r) { if (r.ok && r.data) _apiCache.beneficiaries = r.data.items || []; }));
        reqs.push(global.API.get('/volunteer/roster', { query: q }).then(function (r) { if (r.ok && r.data) _apiCache.volunteers = r.data.items || []; }));
      }
      if (role === 'admin') {
        reqs.push(global.API.get('/audit', { query: { limit: 250 } }).then(function (r) { if (r.ok && r.data) _apiCache.auditLog = r.data.items || []; }));
        reqs.push(global.API.get('/volunteer/shifts').then(function (r) { if (r.ok && r.data) _apiCache.shifts = r.data.items || []; }));
        reqs.push(global.API.get('/volunteer/hours').then(function (r) { if (r.ok && r.data) _apiCache.hours = r.data.items || []; }));
      }
    }

    await Promise.all(reqs);
    rebuildStockMapFromCache();
    _apiCache.hydrated = true;
    return _apiCache;
  }

  /* ---------------- NGO TENANT SCOPING HELPERS (DB-ENFORCED) ----------------
     When signed in as role 'ngo', DB locks EVERY operational read and write
     strictly to that user's linked ngoId, regardless of what page or argument calls DB. */

  function getActiveAuthScope() {
    if (isBackendMode()) {
      var sB = global.Auth && global.Auth.getSession ? global.Auth.getSession() : null;
      if (!sB || sB.role !== 'ngo') return null;
      return { role: 'ngo', userId: sB.userId, ngoId: sB.ngoId || '__unassigned__' };
    }
    try {
      var rec = getSessionRecord();
      if (!rec || !rec.session || !rec.session.userId) return null;
      var s = rec.session;
      if (s.expiresAt && Date.now() > s.expiresAt) return null;
      var users = rawGet(KEYS.AUTH_USERS, []);
      if (!Array.isArray(users)) users = [];
      var user = users.find(function (u) { return u && u.id === s.userId; }) || s;
      if (!user || user.role !== 'ngo') return null;
      var linkedNgoId = user.ngoId || '';
      if (!linkedNgoId) {
        var ngos = rawGet(KEYS.NGOS, []);
        if (Array.isArray(ngos)) {
          var owned = ngos.find(function (n) { return n && n.ownerUserId === user.id; });
          if (owned) linkedNgoId = owned.id;
        }
      }
      return { role: 'ngo', userId: user.id, ngoId: linkedNgoId || '__unassigned__' };
    } catch (e) {
      return null;
    }
  }

  /* Resolve effective ngoId scope: NGO users are always locked to their own NGO. */
  function resolveEffectiveNgoId(requestedNgoId) {
    var forced = getActiveAuthScope();
    if (forced) return forced.ngoId;
    if (!requestedNgoId || requestedNgoId === 'all') return null;
    return String(requestedNgoId).trim();
  }

  function filterByScope(list, scopeId) {
    var arr = Array.isArray(list) ? list : [];
    if (!scopeId) return arr;
    return arr.filter(function (item) {
      return item && item.ngoId === scopeId;
    });
  }

  function saveScopedArray(key, scopedItems, scopeId) {
    var clean = Array.isArray(scopedItems) ? scopedItems.slice() : [];
    if (!scopeId) {
      clean.forEach(function (item) {
        if (item && typeof item === 'object' && !item.ngoId) item.ngoId = SAMPLE_NGO_ID;
      });
      return rawSave(key, clean);
    }
    var all = rawGet(key, []);
    if (!Array.isArray(all)) all = [];
    var others = all.filter(function (item) {
      return item && item.ngoId && item.ngoId !== scopeId;
    });
    var mine = clean.map(function (item) {
      return (item && typeof item === 'object') ? Object.assign({}, item, { ngoId: scopeId }) : item;
    });
    return rawSave(key, mine.concat(others));
  }

  function parseQuantityUnits(qtyStr, fallback) {
    if (typeof qtyStr === 'number' && !isNaN(qtyStr)) return Math.max(0, Math.round(qtyStr));
    var m = String(qtyStr || '').match(/(\d+)/);
    return m ? Math.max(0, parseInt(m[1], 10)) : (fallback || 0);
  }

  /* Migrate saved localStorage records cleanly across schema updates.
     Backend plug-in point: server DB migration runner. */
  function ensureSchema() {
    var ver = Number(rawGet(KEYS.SCHEMA_VERSION, 0) || 0);
    if (ver >= CURRENT_SCHEMA_VERSION) return ver;

    var reqs = rawGet(KEYS.REQUESTS, null);
    if (Array.isArray(reqs)) {
      var reqChanged = false;
      reqs.forEach(function (r) {
        if (!r) return;
        if (!r.status) { r.status = 'Pending'; reqChanged = true; }
        if (!Array.isArray(r.history)) {
          r.history = [{
            status: r.status,
            date: r.reviewedAt || r.isoDate || r.date || new Date().toISOString().split('T')[0],
            by: r.reviewedBy || r.requester || 'System',
            note: 'Initial request recorded'
          }];
          reqChanged = true;
        }
        if (r.reservedQty === undefined) {
          r.reservedQty = (r.status === 'Approved' || r.status === 'Packed') ? (Number(r.qty) || 0) : 0;
          reqChanged = true;
        }
      });
      if (reqChanged) rawSave(KEYS.REQUESTS, reqs);
    }

    var donos = rawGet(KEYS.DONATIONS, null);
    if (Array.isArray(donos)) {
      var legacyMedReplacements = {
        'DON-2011': { medicine: 'Azithromycin 250mg', quantity: '90 strips', units: 90, expiry: isoDaysFromNow(160), reference: 'PICKUP-DEL-211', status: 'Verified' },
        'DON-2008': { medicine: 'ORS & Electrolyte Packs', quantity: '150 sachets', units: 150, expiry: isoDaysFromNow(220), reference: 'DROP-DEL-208', status: 'Delivered' },
        'DON-2006': { medicine: 'Insulin Glargine 100U', quantity: '40 vials', units: 40, expiry: isoDaysFromNow(190), reference: 'PICKUP-DEL-206', status: 'Delivered' },
        'DON-2004': { medicine: 'Pediatric Syrup & Multivitamins', quantity: '60 bottles', units: 60, expiry: isoDaysFromNow(210), reference: 'DROP-DEL-204', status: 'Received' },
        'DON-2003': { medicine: 'Ciprofloxacin 500mg', quantity: '110 strips', units: 110, expiry: isoDaysFromNow(170), reference: 'PICKUP-DEL-203', status: 'Delivered' },
        'DON-2001': { medicine: 'Sterile Gauze & Bandage Kits', quantity: '100 kits', units: 100, expiry: isoDaysFromNow(300), reference: 'DROP-DEL-201', status: 'Delivered' }
      };
      var cleanedDonations = [];
      donos.forEach(function (d) {
        if (!d) return;
        if (d.type === 'Money') {
          var rep = legacyMedReplacements[d.id];
          if (rep) {
            cleanedDonations.push(Object.assign({}, d, rep, { type: 'Medicine', amount: 0 }));
          }
          // Skip unknown monetary rows since platform is medicine-only
          return;
        }
        d.type = 'Medicine';
        d.amount = 0;
        if (!d.units) d.units = parseQuantityUnits(d.quantity, 10);
        if (d.thanked === undefined) {
          d.thanked = (d.status === 'Delivered');
        }
        cleanedDonations.push(d);
      });
      rawSave(KEYS.DONATIONS, cleanedDonations);
    }

    var inv = rawGet(KEYS.INVENTORY, null);
    if (Array.isArray(inv)) {
      var invChanged = false;
      inv.forEach(function (item) {
        if (!item) return;
        if (item.reservedStock === undefined) { item.reservedStock = 0; invChanged = true; }
        if (item.retired === undefined) { item.retired = false; invChanged = true; }
      });
      if (invChanged) rawSave(KEYS.INVENTORY, inv);
    }

    rawSave(KEYS.SCHEMA_VERSION, CURRENT_SCHEMA_VERSION);
    return CURRENT_SCHEMA_VERSION;
  }

  /* Safe JSON read from localStorage.
     Backend plug-in point: replace with Firestore / REST GET query. */
  function rawGet(key, fallback, useSessionStorage) {
    try {
      var store = useSessionStorage ? sessionStorage : localStorage;
      var raw = store.getItem(key);
      if (raw === null || raw === '') return fallback;
      var parsed = JSON.parse(raw);
      return parsed === null ? fallback : parsed;
    } catch (err) {
      console.warn('DB.get failed for key "' + key + '":', err);
      return fallback;
    }
  }

  /* Safe JSON write to localStorage / sessionStorage.
     Backend plug-in point: replace with Firestore set/update or REST PUT/POST. */
  function rawSave(key, value, useSessionStorage) {
    try {
      var store = useSessionStorage ? sessionStorage : localStorage;
      store.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.error('DB.save failed for key "' + key + '":', err);
      return false;
    }
  }

  /* Safe remove from Web Storage.
     Backend plug-in point: replace with Firestore deleteDoc or REST DELETE. */
  function rawRemove(key, useSessionStorage) {
    try {
      var store = useSessionStorage ? sessionStorage : localStorage;
      store.removeItem(key);
      return true;
    } catch (err) {
      return false;
    }
  }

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

  /* ---------------- AUTH STORAGE HELPERS ---------------- */

  /* Read auth users collection (hashes + metadata).
     Backend plug-in point: Firebase Auth + /users collection. */
  function getUsers() {
    var list = rawGet(KEYS.AUTH_USERS, []);
    return Array.isArray(list) ? list : [];
  }

  /* Persist auth users collection.
     Backend plug-in point: Firebase Auth Admin SDK / backend database. */
  function saveUsers(users) {
    return rawSave(KEYS.AUTH_USERS, Array.isArray(users) ? users : []);
  }

  /* Read current session from localStorage (Remember me) or sessionStorage.
     Backend plug-in point: firebase.auth().currentUser / verified JWT cookie. */
  function getSessionRecord() {
    var localSess = rawGet(KEYS.SESSION, null, false);
    if (localSess && typeof localSess === 'object') {
      return { session: localSess, persistent: true };
    }
    var sessSess = rawGet(KEYS.SESSION, null, true);
    if (sessSess && typeof sessSess === 'object') {
      return { session: sessSess, persistent: false };
    }
    return null;
  }

  /* Write session token/payload to chosen Web Storage.
     Backend plug-in point: firebase.auth().setPersistence(...). */
  function saveSessionRecord(sessionObj, remember) {
    rawRemove(KEYS.SESSION, true);
    rawRemove(KEYS.SESSION, false);
    if (remember) {
      return rawSave(KEYS.SESSION, sessionObj, false);
    }
    return rawSave(KEYS.SESSION, sessionObj, true);
  }

  /* Clear active session and broadcast logout across browser tabs via storage event.
     Backend plug-in point: firebase.auth().signOut() / revoke refresh tokens. */
  function clearSessionRecord() {
    rawRemove(KEYS.SESSION, true);
    rawRemove(KEYS.SESSION, false);
    rawSave(KEYS.LOGOUT_SIGNAL, { at: Date.now(), nonce: Math.random() }, false);
    return true;
  }

  /* Read failed login attempts / brute-force lockouts map.
     Backend plug-in point: Redis rate limiter or Firebase Auth Identity Platform. */
  function getAttemptsMap() {
    var map = rawGet(KEYS.AUTH_ATTEMPTS, {});
    return (map && typeof map === 'object' && !Array.isArray(map)) ? map : {};
  }

  /* Persist failed login attempts / lockout map.
     Backend plug-in point: server rate-limiting store. */
  function saveAttemptsMap(map) {
    return rawSave(KEYS.AUTH_ATTEMPTS, map || {});
  }

  /* Read persistent security & admin audit log.
     Backend plug-in point: Cloud Logging / Firestore /auditLogs collection. */
  function getAuditLog() {
    if (isBackendMode()) return _apiCache.auditLog.slice();
    var list = rawGet(KEYS.AUDIT_LOG, []);
    return Array.isArray(list) ? list : [];
  }

  /* Append an entry to the audit log (most recent first, capped at 250).
     Backend plug-in point: backend append-only audit service. */
  function addAuditEvent(entry) {
    if (isBackendMode()) {
      // Audit log is append-only on server routes; do not write locally
      return entry || null;
    }
    var log = getAuditLog();
    var rec = Object.assign({
      id: 'AUD-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100),
      time: new Date().toISOString(),
      color: 'blue',
      actorEmail: '',
      actorRole: '',
      action: 'event',
      text: ''
    }, entry || {});
    log.unshift(rec);
    if (log.length > 250) log.length = 250;
    rawSave(KEYS.AUDIT_LOG, log);
    return rec;
  }

  /* ---------------- THEME & UI PREFERENCES ---------------- */

  /* Get saved UI theme ('dark' | 'light' | '').
     Backend plug-in point: user preferences endpoint. */
  function getTheme() {
    try {
      return localStorage.getItem(KEYS.THEME) || '';
    } catch (e) {
      return '';
    }
  }

  /* Save UI theme ('dark' | 'light').
     Backend plug-in point: user preferences PATCH endpoint. */
  function setTheme(theme) {
    try {
      localStorage.setItem(KEYS.THEME, theme === 'dark' ? 'dark' : 'light');
      return true;
    } catch (e) {
      return false;
    }
  }

  /* Read UI preference string (active tab, hero collapse state).
     Backend plug-in point: user UI settings endpoint. */
  function getPref(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  /* Write UI preference string.
     Backend plug-in point: user UI settings endpoint. */
  function setPref(key, val) {
    try {
      localStorage.setItem(key, String(val));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------------- PUBLIC PENDING FORM DRAFTS ---------------- */

  /* Store temporarily typed public form inputs before redirecting to login.
     Backend plug-in point: kept client-side or server draft endpoint. */
  function savePendingForm(draft) {
    return rawSave(KEYS.PENDING_FORM, draft, true);
  }

  /* Retrieve unsaved public form draft after returning from login/register.
     Backend plug-in point: client-side resume or server draft endpoint. */
  function getPendingForm() {
    return rawGet(KEYS.PENDING_FORM, null, true);
  }

  /* Clear pending form draft once restored/submitted.
     Backend plug-in point: client-side cleanup. */
  function clearPendingForm() {
    return rawRemove(KEYS.PENDING_FORM, true);
  }

  /* ---------------- DONOR PROFILES ---------------- */

  /* Build default profile record for demo/seeded or newly created donor. */
  function buildDefaultDonorProfile(userId, name, email, phone) {
    var fullName = String(name || 'Devraj Sharma').trim();
    var parts = fullName.split(/\s+/);
    var isDemo = userId === DEMO_DONOR_USER_ID;
    return {
      id: userId || DEMO_DONOR_USER_ID,
      name: fullName,
      firstName: parts[0] || 'Donor',
      lastName: parts.slice(1).join(' '),
      city: isDemo ? 'New Delhi' : '',
      region: isDemo ? 'Delhi NCR' : '',
      pincode: isDemo ? '110016' : '',
      dob: '',
      age: '',
      gender: '',
      phone: phone || (isDemo ? '9876543210' : ''),
      email: email || (isDemo ? 'donor@ngo.demo' : ''),
      address: isDemo ? 'Flat 302, Green Park Extension, New Delhi - 110016' : '',
      photo: '',
      prefs: {
        statusUpdates: true,
        campaignMilestones: true,
        receiptReady: true,
        monthlyImpact: false
      }
    };
  }

  /* Get current donor profile scoped to the active session user (or specific userId).
     Backend plug-in point: GET /api/users/:id/profile or Firestore /users/{uid}. */
  function getCurrentDonor(explicitUserId) {
    if (isBackendMode()) {
      var cachedUser = global.Auth && global.Auth.getCachedUser ? global.Auth.getCachedUser() : null;
      var memSess = global.Auth && global.Auth.getSession ? global.Auth.getSession() : null;
      var uObj = cachedUser || memSess || {};
      var prof = (uObj.profile && typeof uObj.profile === 'object') ? uObj.profile : {};
      var fName = uObj.name || [prof.firstName, prof.lastName].filter(Boolean).join(' ') || 'Donor';
      var addrFallback = [prof.city, prof.region, prof.pincode].filter(Boolean).join(', ');
      return {
        id: uObj.id || uObj.userId || explicitUserId || DEMO_DONOR_USER_ID,
        name: fName,
        firstName: prof.firstName || fName.split(' ')[0] || 'Donor',
        lastName: prof.lastName || fName.split(' ').slice(1).join(' ') || '',
        phone: uObj.phone || prof.phone || '',
        email: uObj.email || '',
        address: prof.address || addrFallback || '',
        city: prof.city || '',
        region: prof.region || '',
        pincode: prof.pincode || '',
        dob: prof.dob || '',
        age: prof.age || '',
        gender: prof.gender || '',
        photo: prof.photo || '',
        prefs: Object.assign({
          statusUpdates: true,
          campaignMilestones: true,
          receiptReady: true,
          monthlyImpact: false
        }, prof.prefs || {})
      };
    }
    var sessRec = getSessionRecord();
    var sess = sessRec && sessRec.session ? sessRec.session : null;
    var activeId = explicitUserId || (sess && sess.userId) || DEMO_DONOR_USER_ID;

    var profilesMap = rawGet(KEYS.DONOR_PROFILES, {});
    if (!profilesMap || typeof profilesMap !== 'object' || Array.isArray(profilesMap)) {
      profilesMap = {};
    }

    var profile = profilesMap[activeId] || null;
    if (!profile && activeId === DEMO_DONOR_USER_ID) {
      var legacy = rawGet(KEYS.USER, null);
      if (legacy && typeof legacy === 'object') {
        profile = Object.assign(buildDefaultDonorProfile(activeId), legacy, { id: activeId });
      } else {
        profile = buildDefaultDonorProfile(activeId, 'Devraj Sharma', 'donor@ngo.demo', '9876543210');
      }
      profilesMap[activeId] = profile;
      rawSave(KEYS.DONOR_PROFILES, profilesMap);
    }

    if (!profile && sess) {
      profile = buildDefaultDonorProfile(activeId, sess.name, sess.email, '');
      profilesMap[activeId] = profile;
      rawSave(KEYS.DONOR_PROFILES, profilesMap);
    }

    if (!profile) {
      profile = buildDefaultDonorProfile(activeId);
    }

    var fullName = profile.name
      ? profile.name
      : [profile.firstName, profile.lastName].filter(Boolean).join(' ') || 'Donor';
    var fallbackAddr = [profile.city, profile.region, profile.pincode].filter(Boolean).join(', ');

    return {
      id: profile.id || activeId,
      name: fullName,
      firstName: profile.firstName || fullName.split(' ')[0] || 'Donor',
      lastName: profile.lastName || fullName.split(' ').slice(1).join(' ') || '',
      phone: profile.phone || '',
      email: profile.email || '',
      address: profile.address || fallbackAddr || '',
      city: profile.city || '',
      region: profile.region || '',
      pincode: profile.pincode || '',
      dob: profile.dob || '',
      age: profile.age || '',
      gender: profile.gender || '',
      photo: profile.photo || '',
      prefs: Object.assign({
        statusUpdates: true,
        campaignMilestones: true,
        receiptReady: true,
        monthlyImpact: false
      }, profile.prefs || {})
    };
  }

  /* Save donor profile scoped by active userId (or explicit updated.id).
     Backend plug-in point: PATCH /api/users/:id/profile. */
  function saveCurrentDonor(updated) {
    if (isBackendMode()) {
      var u = updated || {};
      var body = {
        name: u.name || [u.firstName, u.lastName].filter(Boolean).join(' ') || undefined,
        firstName: u.firstName,
        lastName: u.lastName,
        phone: u.phone,
        dob: u.dob,
        age: u.age,
        city: u.city,
        region: u.region,
        pincode: u.pincode,
        gender: u.gender,
        photo: u.photo
      };
      Object.keys(body).forEach(function (k) { if (body[k] === undefined) delete body[k]; });
      return global.API.put('/auth/profile', body).then(function (res) {
        if (res.ok && res.data && res.data.user && global.Auth && global.Auth.setSessionFromServer) {
          global.Auth.setSessionFromServer(res.data.user, res.data.user.ngo || null);
        }
        return getCurrentDonor();
      });
    }
    var sessRec = getSessionRecord();
    var sess = sessRec && sessRec.session ? sessRec.session : null;
    var activeId = (updated && updated.id) || (sess && sess.userId) || DEMO_DONOR_USER_ID;

    var profilesMap = rawGet(KEYS.DONOR_PROFILES, {});
    if (!profilesMap || typeof profilesMap !== 'object' || Array.isArray(profilesMap)) {
      profilesMap = {};
    }
    var existing = profilesMap[activeId] || getCurrentDonor(activeId);

    var trimmedName = String(
      updated.name ||
      [updated.firstName, updated.lastName].filter(Boolean).join(' ') ||
      existing.name ||
      ''
    ).trim();
    var parts = trimmedName.split(/\s+/);

    var merged = Object.assign({}, existing, updated, {
      id: activeId,
      name: trimmedName,
      firstName: updated.firstName !== undefined ? updated.firstName : (parts[0] || existing.firstName || 'Donor'),
      lastName: updated.lastName !== undefined ? updated.lastName : (parts.slice(1).join(' ') || existing.lastName || ''),
      phone: updated.phone !== undefined ? String(updated.phone || '').trim() : existing.phone,
      email: updated.email !== undefined ? String(updated.email || '').trim() : existing.email,
      address: updated.address !== undefined ? String(updated.address || '').trim() : existing.address,
      photo: updated.photo !== undefined ? updated.photo : (existing.photo || ''),
      prefs: updated.prefs || existing.prefs || {
        statusUpdates: true,
        campaignMilestones: true,
        receiptReady: true,
        monthlyImpact: false
      }
    });

    profilesMap[activeId] = merged;
    rawSave(KEYS.DONOR_PROFILES, profilesMap);

    // Sync active legacy USER key and session name if matched
    if (sess && sess.userId === activeId) {
      rawSave(KEYS.USER, merged);
    }
    return getCurrentDonor(activeId);
  }

  /* ---------------- BATCHES (shared with NGO dashboard & donor tracker) ---------------- */

  /* Seed sample batches on first run only.
     Backend plug-in point: initial database seed migration. */
  function ensureBatchesSeeded() {
    var list = rawGet(KEYS.BATCHES, null);
    if (Array.isArray(list) && list.length > 0) return list;

    var donorName = 'Devraj Sharma';
    var sampleBatches = [
      {
        id: 'B-1001',
        ngoId: SAMPLE_NGO_ID,
        medicine: 'Amoxicillin 500mg',
        quantity: 45,
        donor: donorName,
        donorId: DEMO_DONOR_USER_ID,
        dateReceived: isoDaysAgo(12),
        expiry: isoDaysFromNow(18),
        status: 'Received',
        history: [{ status: 'Received', date: isoDaysAgo(12) }]
      },
      {
        id: 'B-1002',
        ngoId: SAMPLE_NGO_ID,
        medicine: 'Metformin 500mg',
        quantity: 120,
        donor: donorName,
        donorId: DEMO_DONOR_USER_ID,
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
        ngoId: SAMPLE_NGO_ID,
        medicine: 'Omeprazole 20mg',
        quantity: 80,
        donor: donorName,
        donorId: DEMO_DONOR_USER_ID,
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
        ngoId: SAMPLE_NGO_ID,
        medicine: 'Paracetamol 650mg',
        quantity: 200,
        donor: donorName,
        donorId: DEMO_DONOR_USER_ID,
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

    rawSave(KEYS.BATCHES, sampleBatches);
    return sampleBatches;
  }

  /* Fetch medicine batches (filtered to active NGO scope or Admin's selected NGO filter).
     Backend plug-in point: GET /api/batches?ngoId=... */
  function getBatches(ngoId, opts) {
    if (isBackendMode()) {
      var cacheB = _apiCache.batches.slice();
      if (opts && opts.rawAll && !getActiveAuthScope()) return cacheB;
      return filterByScope(cacheB, resolveEffectiveNgoId(ngoId));
    }
    var list = ensureBatchesSeeded();
    if (opts && opts.rawAll && !getActiveAuthScope()) return list;
    return filterByScope(list, resolveEffectiveNgoId(ngoId));
  }

  /* Save batches cleanly without disturbing other NGOs' records when scoped.
     Backend plug-in point: batch PUT endpoint. */
  function saveBatches(list, ngoId) {
    if (isBackendMode()) {
      _apiCache.batches = Array.isArray(list) ? list.slice() : [];
      return true;
    }
    return saveScopedArray(KEYS.BATCHES, list, resolveEffectiveNgoId(ngoId));
  }

  /* Look up a single batch by ID (respecting NGO isolation).
     Backend plug-in point: GET /api/batches/:id. */
  function getBatchById(batchId, ngoId) {
    if (!batchId) return null;
    var list = getBatches(ngoId);
    return list.find(function (b) { return b && b.id === batchId; }) || null;
  }

  /* Advance or set a batch's status (used by NGO & Admin dashboards; live-syncs to Donor tracker).
     Backend plug-in point: PATCH /api/batches/:id/status. */
  function updateBatchStatus(batchId, newStatus, ngoId, note) {
    if (isBackendMode()) {
      return global.API.patch('/batches/' + encodeURIComponent(batchId) + '/status', {
        status: newStatus,
        note: note || ''
      }).then(function (res) {
        if (!res.ok) {
          return { ok: false, error: (res.error && res.error.message) || 'Could not update batch status.' };
        }
        var updatedB = res.data.batch;
        upsertCacheItem(_apiCache.batches, updatedB, 'id');
        (_apiCache.donations || []).forEach(function (d) {
          if (d && d.batchId === batchId) d.status = updatedB.status;
        });
        return { ok: true, batch: updatedB };
      });
    }
    var scopeId = resolveEffectiveNgoId(ngoId);
    var list = getBatches(null, { rawAll: true });
    var idx = list.findIndex(function (b) { return b && b.id === batchId; });
    if (idx === -1) return null;
    if (scopeId && list[idx].ngoId !== scopeId) return null;
    var b = list[idx];
    var today = new Date().toISOString().split('T')[0];
    b.status = newStatus;
    if (!Array.isArray(b.history)) b.history = [];
    if (!b.history.some(function (h) { return h.status === newStatus; })) {
      b.history.push({ status: newStatus, date: today });
    }
    rawSave(KEYS.BATCHES, list);

    // Also mirror status on linked donation records so table filters stay in sync
    var allDonations = ensureDonationsSeeded();
    var changed = false;
    allDonations.forEach(function (d) {
      if (d && d.batchId === batchId && (!scopeId || d.ngoId === scopeId)) {
        d.status = newStatus;
        changed = true;
      }
    });
    if (changed) rawSave(KEYS.DONATIONS, allDonations);

    return b;
  }

  /* ---------------- DONATIONS (scoped & admin views) ---------------- */

  /* Seed 12 sample MEDICINE-ONLY donations linked to DEMO_DONOR_USER_ID on first run only.
     Backend plug-in point: database seed script. */
  function ensureDonationsSeeded() {
    var list = rawGet(KEYS.DONATIONS, null);
    if (Array.isArray(list) && list.length > 0) {
      var migrated = false;
      list.forEach(function (d) {
        if (!d) return;
        if (d.donorId === 'donor-demo-1') {
          d.donorId = DEMO_DONOR_USER_ID;
          migrated = true;
        }
        if (d.units === undefined) {
          d.units = parseQuantityUnits(d.quantity, 10);
          migrated = true;
        }
      });
      if (migrated) rawSave(KEYS.DONATIONS, list);
      return list;
    }

    ensureBatchesSeeded();
    var yr = new Date().getFullYear();
    var donorId = DEMO_DONOR_USER_ID;
    var donorName = 'Devraj Sharma';

    /* SAMPLE DATA ONLY (Medicine Donations Only) */
    var sampleDonations = [
      { id: 'DON-2012', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Amoxicillin 500mg', quantity: '45 strips', units: 45, expiry: isoDaysFromNow(18), campaign: 'Monsoon Medical Aid', date: isoDaysAgo(12), status: 'Received', batchId: 'B-1001', receiptNo: '', reference: 'PICKUP-B1001', thanked: false },
      { id: 'DON-2011', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Azithromycin 250mg', quantity: '90 strips', units: 90, expiry: isoDaysFromNow(160), campaign: 'Rural Clinic Support', date: isoDaysAgo(16), status: 'Verified', batchId: '', receiptNo: 'NGO-' + yr + '-0009', reference: 'PICKUP-DEL-211', thanked: true },
      { id: 'DON-2010', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Metformin 500mg', quantity: '120 strips', units: 120, expiry: isoDaysFromNow(240), campaign: 'Senior Care Fund', date: isoDaysAgo(20), status: 'In Stock', batchId: 'B-1002', receiptNo: 'NGO-' + yr + '-0008', reference: 'PICKUP-B1002', thanked: true },
      { id: 'DON-2009', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Omeprazole 20mg', quantity: '80 strips', units: 80, expiry: isoDaysFromNow(180), campaign: 'Mobile Health Camp — Rohini', date: isoDaysAgo(35), status: 'Dispatched', batchId: 'B-1003', receiptNo: 'NGO-' + yr + '-0007', reference: 'PICKUP-B1003', thanked: true },
      { id: 'DON-2008', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'ORS & Electrolyte Packs', quantity: '150 sachets', units: 150, expiry: isoDaysFromNow(220), campaign: 'Emergency Relief Drive', date: isoDaysAgo(48), status: 'Delivered', batchId: '', receiptNo: 'NGO-' + yr + '-0006', reference: 'DROP-DEL-208', thanked: true },
      { id: 'DON-2007', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Paracetamol 650mg', quantity: '200 strips', units: 200, expiry: isoDaysFromNow(360), campaign: 'Rural Clinic Support', date: isoDaysAgo(50), status: 'Delivered', batchId: 'B-1004', receiptNo: 'NGO-' + yr + '-0005', reference: 'PICKUP-B1004', thanked: true },
      { id: 'DON-2006', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Insulin Glargine 100U', quantity: '40 vials', units: 40, expiry: isoDaysFromNow(190), campaign: 'Rural Clinic Support', date: isoDaysAgo(95), status: 'Delivered', batchId: '', receiptNo: 'NGO-' + yr + '-0004', reference: 'PICKUP-DEL-206', thanked: true },
      { id: 'DON-2005', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Vitamin D3 60K IU', quantity: '36 sachets', units: 36, expiry: isoDaysFromNow(140), campaign: 'Maternal Wellness Mission', date: isoDaysAgo(130), status: 'Delivered', batchId: '', receiptNo: 'NGO-' + yr + '-0003', reference: 'DROP-DEL-412', thanked: true },
      { id: 'DON-2004', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Pediatric Syrup & Multivitamins', quantity: '60 bottles', units: 60, expiry: isoDaysFromNow(210), campaign: 'Mobile Health Camp — Rohini', date: isoDaysAgo(175), status: 'Received', batchId: '', receiptNo: '', reference: 'DROP-DEL-204', thanked: false },
      { id: 'DON-2003', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Ciprofloxacin 500mg', quantity: '110 strips', units: 110, expiry: isoDaysFromNow(170), campaign: 'Monsoon Medical Aid', date: isoDaysAgo(230), status: 'Delivered', batchId: '', receiptNo: 'NGO-' + yr + '-0002', reference: 'PICKUP-DEL-203', thanked: true },
      { id: 'DON-2002', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Atorvastatin 10mg', quantity: '60 tablets', units: 60, expiry: isoDaysFromNow(280), campaign: 'Senior Care Fund', date: isoDaysAgo(290), status: 'Verified', batchId: '', receiptNo: 'NGO-' + yr + '-0001', reference: 'PICKUP-DEL-109', thanked: true },
      { id: 'DON-2001', ngoId: SAMPLE_NGO_ID, donorId: donorId, donorName: donorName, type: 'Medicine', medicine: 'Sterile Gauze & Bandage Kits', quantity: '100 kits', units: 100, expiry: isoDaysFromNow(300), campaign: 'Emergency Relief Drive', date: isoDaysAgo(340), status: 'Delivered', batchId: '', receiptNo: 'NGO-' + (yr - 1) + '-0042', reference: 'DROP-DEL-201', thanked: true }
    ];

    rawSave(KEYS.DONATIONS, sampleDonations);
    return sampleDonations;
  }

  /* Fetch donations (scoped to NGO if signed in as role 'ngo' or filtered by ngoId).
     Backend plug-in point: GET /api/donations. */
  function getDonations(ngoId, opts) {
    if (isBackendMode()) {
      var cacheD = _apiCache.donations.slice();
      if (opts && opts.rawAll && !getActiveAuthScope()) return cacheD;
      return filterByScope(cacheD, resolveEffectiveNgoId(ngoId));
    }
    var list = ensureDonationsSeeded();
    if (opts && opts.rawAll && !getActiveAuthScope()) return list;
    return filterByScope(list, resolveEffectiveNgoId(ngoId));
  }

  /* Fetch ONLY donations owned by userId so donors never see other donors' data.
     Backend plug-in point: GET /api/donations?donorId=:userId enforced on server. */
  function getDonationsForUser(userId) {
    if (isBackendMode()) {
      return _apiCache.donations.slice();
    }
    if (!userId) return [];
    return ensureDonationsSeeded().filter(function (d) {
      return d && d.donorId === userId;
    });
  }

  /* Save donations collection (preserving other NGOs' records when scoped).
     Backend plug-in point: POST/PUT /api/donations. */
  function saveDonations(list, ngoId) {
    if (isBackendMode()) {
      _apiCache.donations = Array.isArray(list) ? list.slice() : [];
      return true;
    }
    return saveScopedArray(KEYS.DONATIONS, list, resolveEffectiveNgoId(ngoId));
  }

  /* Add a single donation record tagged with donorId & resolved ngoId.
     Backend plug-in point: POST /api/donations. */
  function addDonation(record, ngoId) {
    if (isBackendMode()) {
      var r = record || {};
      var payload = {
        medicine: r.medicine || r.name || 'Medicine',
        quantity: String(r.quantity !== undefined ? r.quantity : '10 units'),
        units: parseQuantityUnits(r.quantity, r.units || 10),
        expiry: r.expiry || '',
        campaign: r.campaign || 'Rural Clinic Support',
        reference: r.reference || ''
      };
      if (r.id) payload.id = String(r.id);
      if (r.donorName) payload.donorName = String(r.donorName);
      if (r.ngoId || ngoId) payload.ngoId = r.ngoId || ngoId;
      if (r.batchId) payload.batchId = r.batchId;
      return global.API.post('/donations', payload).then(function (res) {
        if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Could not save donation.' };
        upsertCacheItem(_apiCache.donations, res.data.donation, 'id');
        return Object.assign({ ok: true }, res.data.donation);
      });
    }
    var scopeId = resolveEffectiveNgoId(ngoId);
    var rec = Object.assign({}, record || {});
    if (scopeId) rec.ngoId = scopeId;
    else if (!rec.ngoId) rec.ngoId = SAMPLE_NGO_ID;
    var all = ensureDonationsSeeded().slice();
    all.unshift(rec);
    rawSave(KEYS.DONATIONS, all);
    return rec;
  }

  /* Fetch donor medicine card listings scoped strictly to userId.
     Backend plug-in point: GET /api/medicine-listings?donorId=:userId. */
  function getDonorListingsForUser(userId, seedListIfDemo) {
    if (isBackendMode()) {
      return _apiCache.donorListings.slice();
    }
    var list = rawGet(KEYS.DONOR_LISTINGS, null);
    if (!Array.isArray(list)) {
      list = (Array.isArray(seedListIfDemo) && userId === DEMO_DONOR_USER_ID) ? seedListIfDemo.slice() : [];
      if (list.length) rawSave(KEYS.DONOR_LISTINGS, list);
    } else if (userId === DEMO_DONOR_USER_ID) {
      var migrated = false;
      list.forEach(function (item) {
        if (item && !item.donorId && (item.id === 'med-101' || item.id === 'med-102')) {
          item.donorId = DEMO_DONOR_USER_ID;
          item.donorName = 'Devraj Sharma';
          migrated = true;
        }
      });
      if (migrated) rawSave(KEYS.DONOR_LISTINGS, list);
    }

    if (!userId) return [];
    return list.filter(function (item) {
      return item && item.donorId === userId;
    });
  }

  /* Save scoped donor medicine card listings cleanly without overwriting other donors' listings.
     Backend plug-in point: POST/PUT/DELETE /api/medicine-listings. */
  function saveDonorListingsForUser(userId, userItems) {
    if (isBackendMode()) {
      _apiCache.donorListings = Array.isArray(userItems) ? userItems.slice() : [];
      return true;
    }
    var all = rawGet(KEYS.DONOR_LISTINGS, []);
    if (!Array.isArray(all)) all = [];
    var others = all.filter(function (item) {
      return item && item.donorId && item.donorId !== userId;
    });
    var taggedMine = (Array.isArray(userItems) ? userItems : []).map(function (item) {
      return Object.assign({}, item, { donorId: userId });
    });
    return rawSave(KEYS.DONOR_LISTINGS, taggedMine.concat(others));
  }

  /* ---------------- REQUESTS (shared across NGO, Volunteer & Admin) ---------------- */

  /* Ensure at least sample pending requests exist so volunteer/admin portals work immediately.
     Backend plug-in point: GET /api/requests. */
  function ensureRequestsSeeded() {
    var list = rawGet(KEYS.REQUESTS, null);
    if (!Array.isArray(list)) {
      list = [
        {
          id: 9001,
          ngoId: SAMPLE_NGO_ID,
          medicine: 'Metformin 500mg',
          category: 'Chronic Care',
          qty: 30,
          area: 'Rohini',
          urgency: 'High',
          date: isoDaysAgo(1),
          isoDate: isoDaysAgo(1),
          requester: 'Rohini Community Health Post',
          phone: '9811100221',
          status: 'Pending'
        },
        {
          id: 9002,
          ngoId: SAMPLE_NGO_ID,
          medicine: 'Amoxicillin 500mg',
          category: 'Antibiotics',
          qty: 25,
          area: 'Lajpat Nagar',
          urgency: 'High',
          date: isoDaysAgo(2),
          isoDate: isoDaysAgo(2),
          requester: 'SevaBhav Charitable Clinic',
          phone: '9810001122',
          status: 'Pending'
        },
        {
          id: 9003,
          ngoId: SAMPLE_NGO_ID,
          medicine: 'ORS & First Aid Kits',
          category: 'First Aid & ORS',
          qty: 40,
          area: 'Najafgarh',
          urgency: 'Medium',
          date: isoDaysAgo(3),
          isoDate: isoDaysAgo(3),
          requester: 'Najafgarh Mobile Aid Unit',
          phone: '9899004433',
          status: 'Approved'
        }
      ];
      rawSave(KEYS.REQUESTS, list);
    }
    return list;
  }

  function getRequests(ngoId, opts) {
    if (isBackendMode()) {
      var cacheR = _apiCache.requests.slice();
      if (opts && opts.rawAll && !getActiveAuthScope()) return cacheR;
      return filterByScope(cacheR, resolveEffectiveNgoId(ngoId));
    }
    var list = ensureRequestsSeeded();
    if (opts && opts.rawAll && !getActiveAuthScope()) return list;
    return filterByScope(list, resolveEffectiveNgoId(ngoId));
  }

  /* Save requests list cleanly preserving other NGOs when scoped.
     Backend plug-in point: PUT/POST /api/requests. */
  function saveRequests(list, ngoId) {
    if (isBackendMode()) {
      _apiCache.requests = Array.isArray(list) ? list.slice() : [];
      return true;
    }
    return saveScopedArray(KEYS.REQUESTS, list, resolveEffectiveNgoId(ngoId));
  }

  /* Update status of a request (Approved / Rejected / Fulfilled / Pending).
     Backend plug-in point: PATCH /api/requests/:id. */
  function updateRequestStatus(requestId, status, reviewerName, scopeOpts) {
    if (isBackendMode()) {
      return transitionRequestStatus(requestId, status, Object.assign({ actorName: reviewerName }, scopeOpts || {}));
    }
    var scopeId = resolveEffectiveNgoId(scopeOpts && scopeOpts.ngoId);
    var all = getRequests(null, { rawAll: true });
    var idx = all.findIndex(function (r) { return String(r.id) === String(requestId); });
    if (idx === -1) return null;
    if (scopeId && all[idx].ngoId && all[idx].ngoId !== scopeId) return null;
    all[idx].status = status;
    all[idx].reviewedBy = reviewerName || 'Admin';
    all[idx].reviewedAt = new Date().toISOString();
    rawSave(KEYS.REQUESTS, all);
    return all[idx];
  }

  /* ---------------- VOLUNTEER DATA (camps, shifts, hours) ---------------- */

  /* Fetch volunteers directory (registrations from get-involved).
     Backend plug-in point: GET /api/volunteers. */
  function getVolunteers() {
    if (isBackendMode()) return _apiCache.volunteers.slice();
    var list = rawGet(KEYS.VOLUNTEERS, []);
    return Array.isArray(list) ? list : [];
  }

  /* Append volunteer registration.
     Backend plug-in point: POST /api/volunteers. */
  function addVolunteerRegistration(entry) {
    if (isBackendMode()) {
      return Promise.resolve({ ok: false, error: 'Create volunteer users via Admin User Management.' });
    }
    var list = getVolunteers();
    list.unshift(entry);
    rawSave(KEYS.VOLUNTEERS, list);
    return entry;
  }

  /* Fetch upcoming camps & volunteer shifts with slot limits (seeded on first run).
     Backend plug-in point: GET /api/volunteer/shifts. */
  function getVolunteerShifts() {
    if (isBackendMode()) return _apiCache.shifts.slice();
    var shifts = rawGet(KEYS.VOLUNTEER_SHIFTS, null);
    if (!Array.isArray(shifts) || !shifts.length) {
      shifts = [
        {
          id: 'SHF-101',
          title: 'Rohini Sector-14 Rural Health Camp',
          date: isoDaysFromNow(3),
          time: '08:30 AM – 01:30 PM',
          location: 'Rohini Sector-14 Community Hall, Delhi',
          roleNeeded: 'Camp Logistics & Medicine Desk',
          maxSlots: 6,
          signups: [
            { userId: 'usr-vol-seed-1', name: 'Ananya Rao', signedAt: isoDaysAgo(1) },
            { userId: 'usr-vol-seed-2', name: 'Kabir Gill', signedAt: isoDaysAgo(1) }
          ]
        },
        {
          id: 'SHF-102',
          title: 'South Delhi Household Pickup Route',
          date: isoDaysFromNow(5),
          time: '04:00 PM – 07:00 PM',
          location: 'Lajpat Nagar → Green Park → Saket',
          roleNeeded: 'Sealed Medicine Pickup Rider',
          maxSlots: 3,
          signups: [
            { userId: 'usr-demo-volunteer', name: 'Rajesh Verma', signedAt: isoDaysAgo(2) },
            { userId: 'usr-vol-seed-3', name: 'Meera Nair', signedAt: isoDaysAgo(1) }
          ]
        },
        {
          id: 'SHF-103',
          title: 'Central Warehouse Sorting & QR Labeling',
          date: isoDaysFromNow(7),
          time: '10:00 AM – 02:00 PM',
          location: 'Plot 42, Health Mission Complex',
          roleNeeded: 'Inventory Sorter (Read-only Audit Assist)',
          maxSlots: 2,
          signups: [
            { userId: 'usr-vol-seed-1', name: 'Ananya Rao', signedAt: isoDaysAgo(1) },
            { userId: 'usr-vol-seed-4', name: 'Vikram Singh', signedAt: isoDaysAgo(1) }
          ]
        },
        {
          id: 'SHF-104',
          title: 'Najafgarh Monsoon Aid Distribution',
          date: isoDaysFromNow(10),
          time: '09:00 AM – 03:00 PM',
          location: 'Najafgarh Primary Health Centre',
          roleNeeded: 'Queue & Beneficiary Support',
          maxSlots: 8,
          signups: []
        }
      ];
      rawSave(KEYS.VOLUNTEER_SHIFTS, shifts);
    }
    return shifts;
  }

  /* Toggle volunteer shift sign-up respecting maxSlots capacity.
     Backend plug-in point: POST/DELETE /api/volunteer/shifts/:id/signup. */
  function toggleVolunteerShift(shiftId, sessionUser) {
    if (isBackendMode()) {
      return global.API.post('/volunteer/shifts/' + encodeURIComponent(shiftId) + '/toggle', {}).then(function (res) {
        if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Could not update shift signup.' };
        if (res.data && res.data.shift) upsertCacheItem(_apiCache.shifts, res.data.shift, 'id');
        return { ok: true, signedUp: Boolean(res.data && res.data.signedUp), shift: res.data && res.data.shift };
      });
    }
    if (!sessionUser || !sessionUser.userId) {
      return { ok: false, error: 'You must be logged in to sign up.' };
    }
    var shifts = getVolunteerShifts();
    var idx = shifts.findIndex(function (s) { return s.id === shiftId; });
    if (idx === -1) return { ok: false, error: 'Shift not found.' };

    var shift = shifts[idx];
    if (!Array.isArray(shift.signups)) shift.signups = [];
    var existingIdx = shift.signups.findIndex(function (u) { return u.userId === sessionUser.userId; });

    if (existingIdx !== -1) {
      shift.signups.splice(existingIdx, 1);
      rawSave(KEYS.VOLUNTEER_SHIFTS, shifts);
      return { ok: true, signedUp: false, shift: shift };
    }

    if (shift.signups.length >= Number(shift.maxSlots || 1)) {
      return { ok: false, error: 'All volunteer slots for this shift are full.' };
    }

    shift.signups.push({
      userId: sessionUser.userId,
      name: sessionUser.name || sessionUser.email,
      signedAt: new Date().toISOString()
    });
    rawSave(KEYS.VOLUNTEER_SHIFTS, shifts);
    return { ok: true, signedUp: true, shift: shift };
  }

  /* Fetch volunteer logged hours (all if userId omitted, or filtered by userId).
     Backend plug-in point: GET /api/volunteer/hours?userId=... */
  function getVolunteerHours(userId) {
    if (isBackendMode()) {
      var listB = _apiCache.hours.slice();
      if (!userId) return listB;
      return listB.filter(function (h) { return h && h.userId === userId; });
    }
    var list = rawGet(KEYS.VOLUNTEER_HOURS, null);
    if (!Array.isArray(list)) {
      list = [
        { id: 'HRS-1', userId: 'usr-demo-volunteer', userName: 'Rajesh Verma', date: isoDaysAgo(6), activity: 'South Delhi Pickup Route', hours: 3.5, notes: 'Collected 4 sealed household packs' },
        { id: 'HRS-2', userId: 'usr-demo-volunteer', userName: 'Rajesh Verma', date: isoDaysAgo(2), activity: 'Mobile Camp Desk — Rohini', hours: 4.0, notes: 'Assisted 62 patients at registration' }
      ];
      rawSave(KEYS.VOLUNTEER_HOURS, list);
    }
    if (!userId) return list;
    return list.filter(function (h) { return h && h.userId === userId; });
  }

  /* Log volunteer hours entry for userId.
     Backend plug-in point: POST /api/volunteer/hours. */
  function addVolunteerHours(entry) {
    if (isBackendMode()) {
      var payload = {
        date: (entry && entry.date) || new Date().toISOString().split('T')[0],
        activity: String((entry && entry.activity) || '').trim(),
        hours: Number((entry && entry.hours) || 1),
        notes: String((entry && entry.notes) || '').trim()
      };
      return global.API.post('/volunteer/hours', payload).then(function (res) {
        if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Could not log hours.' };
        var savedH = res.data.entry;
        upsertCacheItem(_apiCache.hours, savedH, 'id');
        return savedH;
      });
    }
    var list = getVolunteerHours();
    var rec = Object.assign({
      id: 'HRS-' + Date.now().toString().slice(-6),
      createdAt: new Date().toISOString()
    }, entry || {});
    list.unshift(rec);
    rawSave(KEYS.VOLUNTEER_HOURS, list);
    return rec;
  }

  /* ---------------- SANITIZED BACKUP & RESTORE (ADMIN) ---------------- */

  /* Export platform backup JSON with sensitive password hashes & salts stripped.
     Backend plug-in point: server-side admin export job. */
  function exportBackup() {
    if (isBackendMode()) {
      return global.API.get('/backup').then(function (res) {
        return res.ok ? res.data : { error: (res.error && res.error.message) || 'Export failed.' };
      });
    }
    var safeUsers = getUsers().map(function (u) {
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone || '',
        role: u.role,
        active: u.active !== false,
        createdAt: u.createdAt || null
      };
    });

    return {
      exportedAt: new Date().toISOString(),
      app: 'MedDonate',
      version: 1,
      data: {
        users: safeUsers,
        donations: getDonations(),
        donorListings: rawGet(KEYS.DONOR_LISTINGS, []),
        batches: getBatches(),
        requests: getRequests(),
        ngoApplications: rawGet(KEYS.NGO_APPS, []),
        ngos: getNgos(),
        volunteers: getVolunteers(),
        volunteerShifts: getVolunteerShifts(),
        volunteerHours: getVolunteerHours(),
        auditLog: getAuditLog(),
        donorProfiles: rawGet(KEYS.DONOR_PROFILES, {})
      }
    };
  }

  /* Restore non-credential operational collections from a verified backup JSON.
     Backend plug-in point: server-side admin restore transaction. */
  function restoreBackup(backupObj) {
    if (!backupObj || typeof backupObj !== 'object' || !backupObj.data || typeof backupObj.data !== 'object') {
      return { ok: false, error: 'Invalid backup file format.' };
    }
    var d = backupObj.data;
    if (Array.isArray(d.donations)) saveDonations(d.donations);
    if (Array.isArray(d.donorListings)) rawSave(KEYS.DONOR_LISTINGS, d.donorListings);
    if (Array.isArray(d.batches)) saveBatches(d.batches);
    if (Array.isArray(d.requests)) saveRequests(d.requests);
    if (Array.isArray(d.ngoApplications)) rawSave(KEYS.NGO_APPS, d.ngoApplications);
    if (Array.isArray(d.ngos)) saveNgos(d.ngos);
    if (Array.isArray(d.volunteers)) rawSave(KEYS.VOLUNTEERS, d.volunteers);
    if (Array.isArray(d.volunteerShifts)) rawSave(KEYS.VOLUNTEER_SHIFTS, d.volunteerShifts);
    if (Array.isArray(d.volunteerHours)) rawSave(KEYS.VOLUNTEER_HOURS, d.volunteerHours);
    if (d.donorProfiles && typeof d.donorProfiles === 'object' && !Array.isArray(d.donorProfiles)) {
      rawSave(KEYS.DONOR_PROFILES, d.donorProfiles);
    }
    return { ok: true };
  }

  /* ---------------- NGO SETTINGS & CONFIG (Single source of truth) ---------------- */

  /* Fetch NGO portal settings & receipt config (registrationNo / taxExemptionNo empty by default).
     Backend plug-in point: GET /api/settings. */
  function getSettings() {
    var defaults = {
      ngoName: 'MedDonate Community Health Foundation',
      address: '42 Seva Marg, Green Park Extension, New Delhi - 110016',
      phone: '+91 11 2685 4100',
      email: 'receipts@meddonate.org',
      registrationNo: '',
      taxExemptionNo: '',
      lowStockThreshold: 20,
      expiryWarningDays: 30,
      receiptFooterNote: 'Verified voluntary contribution for charitable community healthcare.'
    };
    if (isBackendMode()) {
      return _apiCache.settings ? Object.assign({}, defaults, _apiCache.settings) : defaults;
    }
    var saved = rawGet(KEYS.SETTINGS, null);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
      rawSave(KEYS.SETTINGS, defaults);
      return defaults;
    }
    return Object.assign({}, defaults, saved);
  }

  /* Save updated NGO portal settings & receipt details.
     Backend plug-in point: PUT /api/settings. */
  function saveSettings(partial) {
    if (isBackendMode()) {
      return global.API.put('/settings', partial || {}).then(function (res) {
        if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to save settings.' };
        _apiCache.settings = res.data.settings;
        return getSettings();
      });
    }
    var merged = Object.assign({}, getSettings(), partial || {});
    rawSave(KEYS.SETTINGS, merged);
    return merged;
  }

  /* ---------------- INVENTORY CATALOG & STOCK LEDGER ---------------- */

  /* Seed sample medicine inventory aligned with sample batches & requests on first run only.
     Backend plug-in point: initial warehouse catalog seed. */
  function ensureInventorySeeded() {
    var list = rawGet(KEYS.INVENTORY, null);
    if (Array.isArray(list) && list.length > 0) return list;

    /* SAMPLE DATA ONLY */
    var sampleInventory = [
      { id: 'INV-101', ngoId: SAMPLE_NGO_ID, name: 'Amoxicillin 500mg',   category: 'Antibiotics',     totalStock: 45,  reservedStock: 0,  reorderThreshold: 20, expiry: isoDaysFromNow(18),  unit: 'strips',  retired: false },
      { id: 'INV-102', ngoId: SAMPLE_NGO_ID, name: 'Metformin 500mg',     category: 'Chronic Care',    totalStock: 120, reservedStock: 0,  reorderThreshold: 30, expiry: isoDaysFromNow(240), unit: 'strips',  retired: false },
      { id: 'INV-103', ngoId: SAMPLE_NGO_ID, name: 'Omeprazole 20mg',     category: 'Gastro / Relief', totalStock: 80,  reservedStock: 0,  reorderThreshold: 25, expiry: isoDaysFromNow(180), unit: 'strips',  retired: false },
      { id: 'INV-104', ngoId: SAMPLE_NGO_ID, name: 'Paracetamol 650mg',   category: 'Pain Relief',     totalStock: 200, reservedStock: 0,  reorderThreshold: 40, expiry: isoDaysFromNow(360), unit: 'strips',  retired: false },
      { id: 'INV-105', ngoId: SAMPLE_NGO_ID, name: 'ORS & First Aid Kits',category: 'First Aid & ORS', totalStock: 55,  reservedStock: 40, reorderThreshold: 25, expiry: isoDaysFromNow(290), unit: 'kits',    retired: false },
      { id: 'INV-106', ngoId: SAMPLE_NGO_ID, name: 'Vitamin D3 60K IU',   category: 'Vitamins',        totalStock: 12,  reservedStock: 0,  reorderThreshold: 20, expiry: isoDaysFromNow(140), unit: 'sachets', retired: false },
      { id: 'INV-107', ngoId: SAMPLE_NGO_ID, name: 'Atorvastatin 10mg',   category: 'Chronic Care',    totalStock: 15,  reservedStock: 0,  reorderThreshold: 20, expiry: isoDaysFromNow(280), unit: 'tablets', retired: false },
      { id: 'INV-108', ngoId: SAMPLE_NGO_ID, name: 'Azithromycin 250mg',  category: 'Antibiotics',     totalStock: 0,   reservedStock: 0,  reorderThreshold: 15, expiry: isoDaysFromNow(120), unit: 'strips',  retired: false }
    ];
    rawSave(KEYS.INVENTORY, sampleInventory);
    return sampleInventory;
  }

  /* Fetch medicine inventory catalog (filtered to NGO scope when active).
     Backend plug-in point: GET /api/inventory. */
  function getInventory(ngoId, opts) {
    if (isBackendMode()) {
      var cacheI = _apiCache.inventory.slice();
      if (opts && opts.rawAll && !getActiveAuthScope()) return cacheI;
      return filterByScope(cacheI, resolveEffectiveNgoId(ngoId));
    }
    var list = ensureInventorySeeded();
    if (opts && opts.rawAll && !getActiveAuthScope()) return list;
    return filterByScope(list, resolveEffectiveNgoId(ngoId));
  }

  /* Persist medicine inventory catalog cleanly without dropping other NGOs.
     Backend plug-in point: PUT /api/inventory. */
  function saveInventory(list, ngoId) {
    if (isBackendMode()) {
      _apiCache.inventory = Array.isArray(list) ? list.slice() : [];
      rebuildStockMapFromCache();
      return true;
    }
    return saveScopedArray(KEYS.INVENTORY, list, resolveEffectiveNgoId(ngoId));
  }

  function normalizeMedName(name) {
    return String(name || '').trim().toLowerCase();
  }

  /* Match medicine SKU case-insensitively inside scope. */
  function findInventoryByMedicineName(medicineName, ngoId) {
    var target = normalizeMedName(medicineName);
    if (!target) return null;
    var inv = getInventory(ngoId);
    return inv.find(function (item) {
      var n = normalizeMedName(item && item.name);
      return n === target || (n && target && (n.indexOf(target) !== -1 || target.indexOf(n) !== -1));
    }) || null;
  }

  /* Add or update an inventory catalog item inside NGO scope.
     Backend plug-in point: POST/PATCH /api/inventory. */
  function upsertInventoryItem(itemData, ngoId) {
    if (isBackendMode()) {
      var d = itemData || {};
      var payload = {
        name: String(d.name || '').trim(),
        category: String(d.category || 'General').trim(),
        totalStock: d.totalStock !== undefined ? Math.max(0, Number(d.totalStock) || 0) : 0,
        reorderThreshold: d.reorderThreshold !== undefined ? Math.max(1, Number(d.reorderThreshold) || 20) : 20,
        expiry: d.expiry || '',
        unit: String(d.unit || 'units').trim(),
        note: d.note || ''
      };
      if (d.id) payload.id = String(d.id);
      if (d.ngoId || ngoId) payload.ngoId = d.ngoId || ngoId;
      return global.API.post('/inventory', payload).then(function (res) {
        if (!res.ok) return null;
        upsertCacheItem(_apiCache.inventory, res.data.item, 'id');
        rebuildStockMapFromCache();
        return res.data.item;
      });
    }
    var scopeId = resolveEffectiveNgoId((itemData && itemData.ngoId) || ngoId);
    var allInv = ensureInventorySeeded().slice();
    var itemId = itemData && itemData.id ? String(itemData.id) : '';
    var idx = itemId ? allInv.findIndex(function (x) { return x && x.id === itemId; }) : -1;

    if (idx === -1) {
      var maxNum = 100;
      allInv.forEach(function (x) {
        var m = x && x.id && String(x.id).match(/^INV-(\d+)$/i);
        if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
      });
      var created = {
        id: itemId || ('INV-' + (maxNum + 1)),
        ngoId: scopeId || SAMPLE_NGO_ID,
        name: String(itemData.name || '').trim(),
        category: String(itemData.category || 'General').trim(),
        totalStock: Math.max(0, Number(itemData.totalStock) || 0),
        reservedStock: Math.max(0, Number(itemData.reservedStock) || 0),
        reorderThreshold: Math.max(1, Number(itemData.reorderThreshold) || getSettings().lowStockThreshold || 20),
        expiry: itemData.expiry || '',
        unit: String(itemData.unit || 'units').trim(),
        retired: !!itemData.retired
      };
      allInv.unshift(created);
      rawSave(KEYS.INVENTORY, allInv);
      return created;
    }

    if (scopeId && allInv[idx].ngoId !== scopeId) return null;
    var updated = Object.assign({}, allInv[idx], {
      name: itemData.name !== undefined ? String(itemData.name).trim() : allInv[idx].name,
      category: itemData.category !== undefined ? String(itemData.category).trim() : allInv[idx].category,
      totalStock: itemData.totalStock !== undefined ? Math.max(0, Number(itemData.totalStock) || 0) : allInv[idx].totalStock,
      reservedStock: itemData.reservedStock !== undefined ? Math.max(0, Number(itemData.reservedStock) || 0) : allInv[idx].reservedStock,
      reorderThreshold: itemData.reorderThreshold !== undefined ? Math.max(1, Number(itemData.reorderThreshold) || 1) : allInv[idx].reorderThreshold,
      expiry: itemData.expiry !== undefined ? itemData.expiry : allInv[idx].expiry,
      unit: itemData.unit !== undefined ? String(itemData.unit).trim() : allInv[idx].unit,
      retired: itemData.retired !== undefined ? !!itemData.retired : !!allInv[idx].retired
    });
    allInv[idx] = updated;
    rawSave(KEYS.INVENTORY, allInv);
    return updated;
  }

  /* Toggle retired state of an inventory medicine SKU.
     Backend plug-in point: PATCH /api/inventory/:id/retire. */
  function retireInventoryItem(itemId, retiredFlag, ngoId) {
    if (isBackendMode()) {
      return global.API.patch('/inventory/' + encodeURIComponent(itemId) + '/retire', {
        retired: retiredFlag === undefined ? undefined : !!retiredFlag
      }).then(function (res) {
        if (!res.ok) return null;
        upsertCacheItem(_apiCache.inventory, res.data.item, 'id');
        rebuildStockMapFromCache();
        return res.data.item;
      });
    }
    var scopeId = resolveEffectiveNgoId(ngoId);
    var allInv = ensureInventorySeeded().slice();
    var idx = allInv.findIndex(function (x) { return x && x.id === itemId; });
    if (idx === -1) return null;
    if (scopeId && allInv[idx].ngoId !== scopeId) return null;
    allInv[idx].retired = (retiredFlag === undefined) ? !allInv[idx].retired : !!retiredFlag;
    rawSave(KEYS.INVENTORY, allInv);
    return allInv[idx];
  }

  /* Adjust inventory quantities cleanly for request approval/rejection/dispatch or batch intake.
     Backend plug-in point: server stock ledger transaction. */
  function adjustInventoryStock(medicineName, opts) {
    opts = opts || {};
    var scopeId = resolveEffectiveNgoId(opts.ngoId);
    var allInv = ensureInventorySeeded().slice();
    var target = normalizeMedName(medicineName);
    var idx = allInv.findIndex(function (item) {
      if (!item) return false;
      if (scopeId && item.ngoId !== scopeId) return false;
      var n = normalizeMedName(item.name);
      return n === target || (n && target && (n.indexOf(target) !== -1 || target.indexOf(n) !== -1));
    });
    if (idx === -1) return null;

    var rec = allInv[idx];
    var total = Number(rec.totalStock) || 0;
    var reserved = Number(rec.reservedStock) || 0;

    if (opts.reserveDelta) {
      var avail = Math.max(0, total - reserved);
      var addReserve = Math.min(avail, Math.max(0, Number(opts.reserveDelta) || 0));
      rec.reservedStock = reserved + addReserve;
      allInv[idx] = rec;
      rawSave(KEYS.INVENTORY, allInv);
      return { item: rec, applied: addReserve };
    }

    if (opts.releaseDelta) {
      var rel = Math.min(reserved, Math.max(0, Number(opts.releaseDelta) || 0));
      rec.reservedStock = reserved - rel;
      allInv[idx] = rec;
      rawSave(KEYS.INVENTORY, allInv);
      return { item: rec, applied: rel };
    }

    if (opts.dispatchQty) {
      var qty = Math.max(0, Number(opts.dispatchQty) || 0);
      var relReserved = Math.min(reserved, Number(opts.reservedHeld || qty));
      rec.reservedStock = Math.max(0, reserved - relReserved);
      rec.totalStock = Math.max(0, total - qty);
      allInv[idx] = rec;
      rawSave(KEYS.INVENTORY, allInv);
      return { item: rec, applied: qty };
    }

    if (opts.addQty) {
      var inc = Math.max(0, Number(opts.addQty) || 0);
      rec.totalStock = total + inc;
      if (opts.expiry && (!rec.expiry || opts.expiry < rec.expiry)) {
        rec.expiry = opts.expiry;
      }
      allInv[idx] = rec;
      rawSave(KEYS.INVENTORY, allInv);
      return { item: rec, applied: inc };
    }

    return { item: rec, applied: 0 };
  }

  /* Transition request workflow status (Pending -> Approved -> Packed -> Dispatched -> Delivered / Rejected)
     with atomic inventory reserve / release / deduct and history timeline tracking.
     Backend plug-in point: PATCH /api/requests/:id/transition. */
  function transitionRequestStatus(requestId, newStatus, opts) {
    if (isBackendMode()) {
      var o = opts || {};
      var payload = {
        status: newStatus,
        reason: o.reason || '',
        note: o.note || '',
        idempotencyKey: o.idempotencyKey || ('req-' + requestId + '-' + newStatus + '-' + Date.now().toString(36))
      };
      if (o.batchId) payload.batchId = String(o.batchId);
      return global.API.post('/requests/' + encodeURIComponent(requestId) + '/transition', payload).then(async function (res) {
        if (!res.ok) {
          return { ok: false, error: (res.error && res.error.message) || 'Could not transition request status.' };
        }
        upsertCacheItem(_apiCache.requests, res.data.request, 'id');
        // Refresh inventory after reserve/release/dispatch cleanly
        var invRes = await global.API.get('/inventory', { query: _apiCache.lastNgoFilter ? { ngoId: _apiCache.lastNgoFilter } : {} });
        if (invRes.ok && invRes.data) {
          _apiCache.inventory = invRes.data.items || [];
          rebuildStockMapFromCache();
        }
        return { ok: true, request: res.data.request, changed: true };
      });
    }
    opts = opts || {};
    var scopeId = resolveEffectiveNgoId(opts.ngoId);
    var allRequests = ensureRequestsSeeded().slice();
    var idx = allRequests.findIndex(function (r) { return String(r.id) === String(requestId); });
    if (idx === -1) return { ok: false, error: 'Request not found.' };
    if (scopeId && allRequests[idx].ngoId !== scopeId) {
      return { ok: false, error: 'Access denied for request outside your NGO.' };
    }

    var req = allRequests[idx];
    var prevStatus = req.status || 'Pending';
    if (prevStatus === newStatus) {
      return { ok: true, request: req, changed: false };
    }

    var itemScope = req.ngoId || scopeId;
    var reqQty = Math.max(0, Number(req.qty) || 0);
    var held = Number(req.reservedQty) || 0;
    var stockInfo = null;

    if ((newStatus === 'Approved' || newStatus === 'Packed') && held === 0 && (prevStatus === 'Pending' || prevStatus === 'Rejected')) {
      stockInfo = adjustInventoryStock(req.medicine, { reserveDelta: reqQty, ngoId: itemScope });
      req.reservedQty = stockInfo ? stockInfo.applied : 0;
    } else if (newStatus === 'Rejected') {
      if (held > 0) {
        stockInfo = adjustInventoryStock(req.medicine, { releaseDelta: held, ngoId: itemScope });
      }
      req.reservedQty = 0;
      req.rejectReason = opts.reason ? String(opts.reason).trim() : (req.rejectReason || '');
    } else if (newStatus === 'Dispatched' && prevStatus !== 'Dispatched' && prevStatus !== 'Delivered') {
      stockInfo = adjustInventoryStock(req.medicine, { dispatchQty: reqQty, reservedHeld: held, ngoId: itemScope });
      req.reservedQty = 0;
    }

    if (opts.batchId) req.batchId = String(opts.batchId).trim();
    req.status = newStatus;
    req.reviewedBy = opts.actorName || 'Admin';
    req.reviewedAt = new Date().toISOString();

    if (!Array.isArray(req.history)) req.history = [];
    req.history.push({
      status: newStatus,
      date: new Date().toISOString(),
      by: req.reviewedBy,
      note: opts.note || (opts.reason ? ('Reason: ' + opts.reason) : ('Moved from ' + prevStatus + ' to ' + newStatus))
    });

    allRequests[idx] = req;
    rawSave(KEYS.REQUESTS, allRequests);
    return { ok: true, request: req, changed: true, stockInfo: stockInfo };
  }

  /* Earliest-expiry-first (FEFO) batch matcher for a medicine request inside scope. */
  function suggestBatchForRequest(requestObj, ngoId) {
    if (!requestObj) return null;
    var medName = normalizeMedName(requestObj.medicine);
    var qtyNeed = Number(requestObj.qty) || 0;
    var today = new Date().toISOString().split('T')[0];
    var targetNgo = requestObj.ngoId || ngoId;

    var candidates = getBatches(targetNgo).filter(function (b) {
      if (!b) return false;
      var bn = normalizeMedName(b.medicine);
      var matchesMed = bn === medName || (bn && medName && (bn.indexOf(medName) !== -1 || medName.indexOf(bn) !== -1));
      var usableStatus = b.status === 'Received' || b.status === 'In Stock';
      var notExpired = !b.expiry || b.expiry >= today;
      return matchesMed && usableStatus && notExpired && Number(b.quantity) > 0;
    });

    candidates.sort(function (a, b) {
      var ea = a.expiry || '9999-12-31';
      var eb = b.expiry || '9999-12-31';
      if (ea !== eb) return ea < eb ? -1 : 1;
      return (Number(b.quantity) || 0) - (Number(a.quantity) || 0);
    });

    if (!candidates.length) return null;
    var best = candidates[0];
    return {
      batch: best,
      coversFull: Number(best.quantity) >= qtyNeed
    };
  }

  /* ---------------- DONATION RECEIPTS & FUND UTILIZATION ---------------- */

  /* Assign NGO-YYYY-0001 once and persist; NEVER regenerates an existing receiptNo.
     Backend plug-in point: server receipt sequence generator. */
  function ensureReceiptNo(donationIdOrObj) {
    var all = getDonations();
    var targetId = (typeof donationIdOrObj === 'string')
      ? donationIdOrObj
      : (donationIdOrObj && donationIdOrObj.id);
    var target = targetId ? all.find(function (d) { return d && d.id === targetId; }) : null;
    var source = target || (typeof donationIdOrObj === 'object' ? donationIdOrObj : null);
    if (!source) return '';

    if (source.receiptNo && String(source.receiptNo).trim() !== '') {
      return source.receiptNo;
    }

    var yr = source.date && /^\d{4}/.test(source.date)
      ? source.date.slice(0, 4)
      : String(new Date().getFullYear());
    var prefix = 'NGO-' + yr + '-';
    var maxSeq = 0;

    all.forEach(function (item) {
      if (item && item.receiptNo && String(item.receiptNo).indexOf(prefix) === 0) {
        var n = parseInt(String(item.receiptNo).slice(prefix.length), 10);
        if (!isNaN(n) && n > maxSeq) maxSeq = n;
      }
    });

    var newNo = prefix + String(maxSeq + 1).padStart(4, '0');
    source.receiptNo = newNo;
    if (target) {
      target.receiptNo = newNo;
      saveDonations(all);
    }
    return newNo;
  }

  /* Verify a donation (Received -> Verified) & issue its receipt number once.
     Backend plug-in point: PATCH /api/donations/:id/verify. */
  function verifyDonation(donationId, actorName, scopeOpts) {
    if (isBackendMode()) {
      return global.API.post('/donations/' + encodeURIComponent(donationId) + '/verify', {}).then(function (res) {
        if (!res.ok) {
          return { ok: false, error: (res.error && res.error.message) || 'Could not verify donation.' };
        }
        upsertCacheItem(_apiCache.donations, res.data.donation, 'id');
        return { ok: true, donation: res.data.donation, receiptNo: res.data.receiptNo };
      });
    }
    var scopeId = resolveEffectiveNgoId(scopeOpts && scopeOpts.ngoId);
    var all = getDonations(null, { rawAll: true });
    var idx = all.findIndex(function (d) { return d && d.id === donationId; });
    if (idx === -1) return { ok: false, error: 'Donation not found.' };
    if (scopeId && all[idx].ngoId && all[idx].ngoId !== scopeId) {
      return { ok: false, error: 'Cannot verify donations outside your NGO.' };
    }

    var d = all[idx];
    var prev = d.status || 'Received';
    if (prev === 'Received') {
      d.status = (d.type === 'Medicine' && d.batchId) ? 'In Stock' : 'Verified';
    }
    d.verifiedBy = actorName || 'Admin';
    d.verifiedAt = new Date().toISOString();
    all[idx] = d;
    rawSave(KEYS.DONATIONS, all);

    var receiptNo = ensureReceiptNo(d.id);
    if (d.batchId) {
      var batch = getBatchById(d.batchId);
      if (batch && batch.status === 'Received') {
        updateBatchStatus(d.batchId, 'In Stock');
      }
    }

    return { ok: true, donation: getDonations(scopeId).find(function (x) { return x && x.id === donationId; }), receiptNo: receiptNo };
  }

  /* Compute medicine distribution breakdown by therapeutic area & campaign (units).
     Backend plug-in point: GET /api/inventory/distribution. */
  function getMedicineDistribution(ngoId) {
    var donations = getDonations(ngoId);
    var bucketsMap = {
      antibiotics: { id: 'antibiotics', label: 'Antibiotics & Infection Care', units: 0, color: '#1F5C4E', items: [] },
      chronic:     { id: 'chronic',     label: 'Chronic Care (Diabetes & Heart)', units: 0, color: '#2F8F6B', items: [] },
      relief:      { id: 'relief',      label: 'Pain Relief, ORS & Emergency Kits', units: 0, color: '#C8922D', items: [] },
      nutrition:   { id: 'nutrition',   label: 'Vitamins, Pediatric & General', units: 0, color: '#346E9D', items: [] }
    };

    var totalUnits = 0;
    donations.forEach(function (d) {
      if (!d || d.status === 'Rejected') return;
      var u = Number(d.units) || parseQuantityUnits(d.quantity, 10);
      totalUnits += u;
      var med = String(d.medicine || '').toLowerCase();
      var bucketKey = 'nutrition';
      if (/amoxicillin|azithromycin|cipro|cef|antibiotic/.test(med)) bucketKey = 'antibiotics';
      else if (/metformin|insulin|atorvastatin|bp|cardiac/.test(med)) bucketKey = 'chronic';
      else if (/paracetamol|omeprazole|ors|gauze|bandage|first aid/.test(med)) bucketKey = 'relief';

      bucketsMap[bucketKey].units += u;
      bucketsMap[bucketKey].items.push({
        title: (d.medicine || 'Medicine') + ' · ' + (d.campaign || 'General Drive'),
        date: d.date,
        units: u,
        status: d.status || 'Received'
      });
    });

    var buckets = Object.keys(bucketsMap).map(function (k) {
      var b = bucketsMap[k];
      b.pct = totalUnits > 0 ? Math.round((b.units / totalUnits) * 100) : 0;
      b.items = b.items.slice(0, 6);
      return b;
    });

    return {
      totalUnits: totalUnits,
      buckets: buckets
    };
  }

  /* Read beneficiaries array (full CRUD UI added in Phase 3; seeded stub helper here for Overview).
     Backend plug-in point: GET /api/beneficiaries. */
  function getBeneficiaries(ngoId) {
    if (isBackendMode()) return filterByScope(_apiCache.beneficiaries.slice(), resolveEffectiveNgoId(ngoId));
    var list = rawGet(KEYS.BENEFICIARIES, []);
    if (!Array.isArray(list)) return [];
    return filterByScope(list, resolveEffectiveNgoId(ngoId));
  }

  /* Scoped helpers for incoming donor pickup listings (meddonate_ngo_listings) and stock map */
  function getNgoListings(ngoId) {
    if (isBackendMode()) return filterByScope(_apiCache.ngoListings.slice(), resolveEffectiveNgoId(ngoId));
    var list = rawGet(KEYS.NGO_LISTINGS, []);
    if (!Array.isArray(list)) return [];
    return filterByScope(list, resolveEffectiveNgoId(ngoId));
  }

  function saveNgoListings(list, ngoId) {
    if (isBackendMode()) {
      _apiCache.ngoListings = Array.isArray(list) ? list.slice() : [];
      return true;
    }
    return saveScopedArray(KEYS.NGO_LISTINGS, list, resolveEffectiveNgoId(ngoId));
  }

  function getStockMap(ngoId) {
    if (isBackendMode()) return Object.assign({}, _apiCache.stockMap);
    var scopeId = resolveEffectiveNgoId(ngoId);
    var raw = rawGet(KEYS.STOCK, {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
    if (!scopeId) {
      // Aggregate flat map for Admin unfiltered view (prefer sample/base keys + any _byNgo entries)
      var merged = Object.assign({}, raw);
      if (merged._byNgo && typeof merged._byNgo === 'object') {
        Object.keys(merged._byNgo).forEach(function (k) {
          Object.assign(merged, merged._byNgo[k] || {});
        });
        delete merged._byNgo;
      }
      return merged;
    }
    if (raw._byNgo && raw._byNgo[scopeId]) return Object.assign({}, raw._byNgo[scopeId]);
    if (scopeId === SAMPLE_NGO_ID) {
      var base = Object.assign({}, raw);
      delete base._byNgo;
      return base;
    }
    return {};
  }

  function saveStockMap(stockObj, ngoId) {
    if (isBackendMode()) {
      _apiCache.stockMap = Object.assign({}, stockObj || {});
      return true;
    }
    var scopeId = resolveEffectiveNgoId(ngoId);
    var raw = rawGet(KEYS.STOCK, {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
    var clean = Object.assign({}, stockObj || {});
    delete clean._byNgo;
    if (!scopeId) {
      rawSave(KEYS.STOCK, clean);
      return true;
    }
    if (!raw._byNgo || typeof raw._byNgo !== 'object') raw._byNgo = {};
    raw._byNgo[scopeId] = clean;
    if (scopeId === SAMPLE_NGO_ID) {
      Object.keys(clean).forEach(function (k) { raw[k] = clean[k]; });
    }
    return rawSave(KEYS.STOCK, raw);
  }

  /* Scoped DB facade bound to a single ngoId (or 'all' for Admin).
     Enforces NGO tenant isolation at the DB layer for role 'ngo'. */
  function forNgo(requestedNgoId) {
    var effectiveId = resolveEffectiveNgoId(requestedNgoId);
    var labelId = effectiveId || 'all';
    return {
      ngoId: labelId,
      getDonations: function () { return getDonations(effectiveId); },
      saveDonations: function (l) { return saveDonations(l, effectiveId); },
      addDonation: function (r) { return addDonation(r, effectiveId); },
      getBatches: function () { return getBatches(effectiveId); },
      saveBatches: function (l) { return saveBatches(l, effectiveId); },
      getBatchById: function (id) { return getBatchById(id, effectiveId); },
      updateBatchStatus: function (id, st) { return updateBatchStatus(id, st, effectiveId); },
      getRequests: function () { return getRequests(effectiveId); },
      saveRequests: function (l) { return saveRequests(l, effectiveId); },
      updateRequestStatus: function (id, st, rev) { return updateRequestStatus(id, st, rev, { ngoId: effectiveId }); },
      transitionRequestStatus: function (id, st, opts) { return transitionRequestStatus(id, st, Object.assign({}, opts || {}, { ngoId: effectiveId })); },
      suggestBatchForRequest: function (req) { return suggestBatchForRequest(req, effectiveId); },
      getInventory: function () { return getInventory(effectiveId); },
      saveInventory: function (l) { return saveInventory(l, effectiveId); },
      findInventoryByMedicineName: function (n) { return findInventoryByMedicineName(n, effectiveId); },
      upsertInventoryItem: function (d) { return upsertInventoryItem(d, effectiveId); },
      retireInventoryItem: function (id, f) { return retireInventoryItem(id, f, effectiveId); },
      adjustInventoryStock: function (n, opts) { return adjustInventoryStock(n, Object.assign({}, opts || {}, { ngoId: effectiveId })); },
      ensureReceiptNo: function (d) { return ensureReceiptNo(d); },
      verifyDonation: function (id, actor) { return verifyDonation(id, actor, { ngoId: effectiveId }); },
      getMedicineDistribution: function () { return getMedicineDistribution(effectiveId); },
      getBeneficiaries: function () { return getBeneficiaries(effectiveId); },
      getNgoListings: function () { return getNgoListings(effectiveId); },
      saveNgoListings: function (l) { return saveNgoListings(l, effectiveId); },
      getStockMap: function () { return getStockMap(effectiveId); },
      saveStockMap: function (m) { return saveStockMap(m, effectiveId); }
    };
  }

  /* ---------------- FORMATTERS ---------------- */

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

  /* ============================================================
     NGO MULTI-PLATFORM LAYER
     All NGO collection CRUD, IndexedDB document storage,
     and one-time platform migration.
     ============================================================ */

  /* ---- IndexedDB helpers for document blobs ---- */

  var _docDB = null; // cached IDBDatabase

  /* Open (or reuse) IndexedDB for document storage.
     Returns a Promise<IDBDatabase>. */
  function initDocDB() {
    if (_docDB) return Promise.resolve(_docDB);
    return new Promise(function (resolve, reject) {
      var req;
      try {
        req = indexedDB.open('MedDonateDocsDB', 1);
      } catch (e) {
        return reject(e);
      }
      req.onupgradeneeded = function (evt) {
        var db = evt.target.result;
        if (!db.objectStoreNames.contains('documents')) {
          db.createObjectStore('documents', { keyPath: 'id' });
        }
      };
      req.onsuccess = function (evt) {
        _docDB = evt.target.result;
        resolve(_docDB);
      };
      req.onerror = function (evt) {
        reject(evt.target.error);
      };
    });
  }

  /* Save a file blob to IndexedDB under id.
     meta: { name, size, type, uploadedAt }
     Returns Promise<boolean>. */
  function saveDocument(id, file, meta) {
    return new Promise(function (resolve) {
      if (!id || !file) { resolve(false); return; }
      var reader = new FileReader();
      reader.onload = function (e) {
        initDocDB().then(function (db) {
          var tx = db.transaction('documents', 'readwrite');
          var store = tx.objectStore('documents');
          var rec = Object.assign({ id: id, data: e.target.result }, meta || {});
          var req = store.put(rec);
          req.onsuccess = function () { resolve(true); };
          req.onerror = function () { resolve(false); };
        }).catch(function () { resolve(false); });
      };
      reader.onerror = function () { resolve(false); };
      reader.readAsArrayBuffer(file);
    });
  }

  /* Retrieve a document record by id. Returns Promise<Object|null>. */
  function getDocument(id) {
    return initDocDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction('documents', 'readonly');
        var req = tx.objectStore('documents').get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    }).catch(function () { return null; });
  }

  /* Delete a document record by id. Returns Promise<boolean>. */
  function deleteDocument(id) {
    return initDocDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction('documents', 'readwrite');
        var req = tx.objectStore('documents').delete(id);
        req.onsuccess = function () { resolve(true); };
        req.onerror = function () { resolve(false); };
      });
    }).catch(function () { return false; });
  }

  /* ---- NGO collection CRUD ---- */

  /* Get all NGOs. Returns array. */
  function getNgos() {
    if (isBackendMode()) return _apiCache.ngos.slice();
    var list = rawGet(KEYS.NGOS, []);
    return Array.isArray(list) ? list : [];
  }

  /* Save full NGO list. */
  function saveNgos(list) {
    if (isBackendMode()) {
      _apiCache.ngos = Array.isArray(list) ? list.slice() : [];
      return true;
    }
    return rawSave(KEYS.NGOS, Array.isArray(list) ? list : []);
  }

  /* Get single NGO by id. Returns object or null. */
  function getNgoById(id) {
    var list = getNgos();
    return list.find(function (n) { return n.id === id; }) || null;
  }

  /* Get NGO by owner user id. Returns object or null. */
  function getNgoByOwner(userId) {
    var list = getNgos();
    return list.find(function (n) { return n.ownerUserId === userId; }) || null;
  }

  /* Get NGO by URL slug. Returns object or null. */
  function getNgoBySlug(slug) {
    var list = getNgos();
    return list.find(function (n) { return n.slug === slug; }) || null;
  }

  /* For an authenticated user (admin or volunteer), find their associated NGO.
     Admin: by ownerUserId OR ngoId on user record.
     Volunteer: by ngoId on user record.
     Returns NGO object or null. */
  function getNgoForUser(userId) {
    if (!userId) return null;
    if (isBackendMode()) {
      var authNgo = global.Auth && global.Auth.getCurrentNgo ? global.Auth.getCurrentNgo() : null;
      var memS = global.Auth && global.Auth.getSession ? global.Auth.getSession() : null;
      if (authNgo && memS && memS.userId === userId) return authNgo;
      var byOwn = getNgoByOwner(userId);
      if (byOwn) return byOwn;
      if (memS && memS.userId === userId && memS.ngoId) return getNgoById(memS.ngoId);
      return null;
    }
    // Try owner first
    var ngo = getNgoByOwner(userId);
    if (ngo) return ngo;
    // Try ngoId on user record
    var users = rawGet(KEYS.AUTH_USERS, []);
    if (!Array.isArray(users)) users = [];
    var user = users.find(function (u) { return u && u.id === userId; });
    if (user && user.ngoId) {
      return getNgoById(user.ngoId) || null;
    }
    return null;
  }

  /* Upsert (insert or update) a single NGO record. */
  function saveNgo(ngo) {
    if (!ngo || !ngo.id) return false;
    if (isBackendMode()) {
      upsertCacheItem(_apiCache.ngos, ngo, 'id');
      return true;
    }
    var list = getNgos();
    var idx = list.findIndex(function (n) { return n.id === ngo.id; });
    if (idx >= 0) {
      list[idx] = ngo;
    } else {
      list.push(ngo);
    }
    return saveNgos(list);
  }

  /* ---- Draft persistence (localStorage so users can resume if tab closes) ---- */

  function saveNgoRegDraft(draft) {
    return rawSave(KEYS.NGO_REG_DRAFT, draft, false);
  }
  function getNgoRegDraft() {
    var draft = rawGet(KEYS.NGO_REG_DRAFT, null, false);
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return null;
    return draft;
  }
  function clearNgoRegDraft() {
    return rawRemove(KEYS.NGO_REG_DRAFT, false);
  }

  /* ---- Profile completeness helper ---- */

  /* Calculate how complete an NGO profile is from filled fields and documents.
     Returns { pct: 0-100, missing: ['Label', ...], missingRequired: [...], missingOptional: [...] }. */
  function calcNgoCompleteness(ngo) {
    var p = (ngo && ngo.profile) ? ngo.profile : {};
    var docs = (ngo && Array.isArray(ngo.documents)) ? ngo.documents : [];
    var requiredFields = [
      { key: 'name',        label: 'NGO name' },
      { key: 'category',    label: 'Category' },
      { key: 'yearFounded', label: 'Year founded' },
      { key: 'regType',     label: 'Registration type' },
      { key: 'regNumber',   label: 'Registration number' },
      { key: 'regYear',     label: 'Registration year' },
      { key: 'state',       label: 'State' },
      { key: 'pan',         label: 'PAN number' },
      { key: 'address',     label: 'Address' },
      { key: 'city',        label: 'City' },
      { key: 'pin',         label: 'PIN code' },
      { key: 'contactName', label: 'Contact person name' },
      { key: 'phone',       label: 'Contact phone' },
      { key: 'email',       label: 'Contact email' }
    ];
    var missingRequired = [];
    var missingOptional = [];

    requiredFields.forEach(function (f) {
      if (!p[f.key] || String(p[f.key]).trim() === '') {
        missingRequired.push(f.label);
      }
    });
    // Mission must be at least 50 chars
    if (!p.mission || p.mission.trim().length < 50) {
      missingRequired.push('Mission statement (min 50 characters)');
    }
    // At least 2 required supporting documents (registration certificate & authorized ID)
    if (docs.length < 2) {
      missingRequired.push('Required documents (registration certificate & authorized ID)');
    }

    // Optional fields contribute to overall profile completeness
    if (!p.website || String(p.website).trim() === '') {
      missingOptional.push('Website URL (optional)');
    }
    if ((!p.reg12A || !String(p.reg12A).trim()) && (!p.reg80G || !String(p.reg80G).trim()) && (!p.fcra || !String(p.fcra).trim())) {
      missingOptional.push('12A / 80G / FCRA number (optional)');
    }
    if (!p.upiId || String(p.upiId).trim() === '' || !p.upiPayee || String(p.upiPayee).trim() === '') {
      missingOptional.push('UPI ID & payee name (optional)');
    }
    if (p.lat === null || p.lat === undefined || p.lat === '' || p.lng === null || p.lng === undefined || p.lng === '') {
      missingOptional.push('Map location pin (optional)');
    }
    if (docs.length < 3) {
      missingOptional.push('Address or additional proof document (optional)');
    }

    var missing = missingRequired.concat(missingOptional);
    var total = requiredFields.length + 2 + 5; // 14 core + mission + required docs + 5 optional groups
    var filled = total - missing.length;
    return {
      pct: Math.max(0, Math.min(100, Math.round((filled / total) * 100))),
      missing: missing,
      missingRequired: missingRequired,
      missingOptional: missingOptional
    };
  }

  /* ---- Risk flag computation ---- */

  /* Compute risk flags for an NGO profile during registration/review.
     Returns [{ rule, text }].
     ngoId is the id of the current NGO (to exclude from duplicate checks). */
  function computeRiskFlags(profile, ngoId, docCount) {
    var flags = [];
    var p = profile || {};
    var others = getNgos().filter(function (n) { return n.id !== ngoId; });

    // Duplicate registration number
    if (p.regNumber && String(p.regNumber).trim()) {
      var regNum = String(p.regNumber).trim().toLowerCase();
      var dupReg = others.find(function (n) {
        return n.profile && n.profile.regNumber &&
               String(n.profile.regNumber).trim().toLowerCase() === regNum &&
               n.status !== 'rejected';
      });
      if (dupReg) {
        flags.push({ rule: 'dup_reg', text: 'Registration number matches another NGO on the platform.' });
      }
    }

    // Duplicate phone
    if (p.phone && String(p.phone).trim()) {
      var ph = String(p.phone).replace(/\D/g, '');
      var dupPhone = others.find(function (n) {
        return n.profile && n.profile.phone &&
               String(n.profile.phone).replace(/\D/g, '') === ph &&
               n.status !== 'rejected';
      });
      if (dupPhone) {
        flags.push({ rule: 'dup_phone', text: 'Contact phone number matches another NGO on the platform.' });
      }
    }

    // Duplicate email
    if (p.email && String(p.email).trim()) {
      var em = String(p.email).trim().toLowerCase();
      var dupEmail = others.find(function (n) {
        return n.profile && n.profile.email &&
               String(n.profile.email).trim().toLowerCase() === em &&
               n.status !== 'rejected';
      });
      if (dupEmail) {
        flags.push({ rule: 'dup_email', text: 'Contact email matches another NGO on the platform.' });
      }
    }

    // UPI payee name differs from NGO name (normalized comparison)
    if (p.upiId && p.upiPayee && p.name) {
      var normalize = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); };
      if (normalize(p.upiPayee) !== normalize(p.name)) {
        flags.push({ rule: 'upi_mismatch', text: 'UPI payee name differs from the registered NGO name.' });
      }
    }

    // Incomplete optional fields (website, 12A/80G/FCRA, map location, or optional docs)
    var hasTax = Boolean((p.reg12A && String(p.reg12A).trim()) || (p.reg80G && String(p.reg80G).trim()) || (p.fcra && String(p.fcra).trim()));
    var hasWebsite = Boolean(p.website && String(p.website).trim());
    var hasUpi = Boolean(p.upiId && String(p.upiId).trim());
    var hasMap = p.lat !== null && p.lat !== undefined && p.lat !== '' && p.lng !== null && p.lng !== undefined && p.lng !== '';
    var hasOptionalDoc = typeof docCount === 'number' ? docCount >= 3 : true;
    if (!hasTax || !hasWebsite || !hasUpi || !hasMap || !hasOptionalDoc) {
      flags.push({ rule: 'incomplete_optional', text: 'Some optional fields or supporting documents were not provided.' });
    }

    return flags;
  }

  /* ---- One-time platform data migration ---- */

  /* Create the sample NGO (Aarogya Seva Medical & Relief Trust) and attach demo volunteer.
     Guarded so it only runs once. Called once at module load. */
  function ensurePlatformMigrated() {
    try {
      if (rawGet(KEYS.PLATFORM_MIGRATED, false)) return;
      var now = new Date().toISOString();
      var sampleNgo = {
        id: SAMPLE_NGO_ID,
        slug: 'aarogya-seva-medical-relief-trust',
        name: 'Aarogya Seva Medical & Relief Trust',
        status: 'approved',
        submittedAt: now,
        decidedAt: now,
        ownerUserId: 'usr-demo-ngo',
        profile: {
          name: 'Aarogya Seva Medical & Relief Trust',
          category: 'Medicine donation',
          yearFounded: 2020,
          mission: 'Aarogya Seva Medical & Relief Trust bridges unused household medicine surpluses with underserved community clinics using transparent QR batch tracking.',
          website: '',
          regType: 'Trust',
          regNumber: 'DL/NGO/2021/847291-MED',
          regYear: 2020,
          state: 'Delhi',
          pan: 'AAATA8472D',
          reg12A: '',
          reg80G: '',
          fcra: '',
          city: 'New Delhi',
          locState: 'Delhi',
          address: 'Plot 42, Health Mission Complex, Institutional Area',
          pin: '110016',
          contactName: 'Aarogya Seva Coordinator',
          phone: '9811234567',
          email: 'contact@aarogyaseva.org',
          upiId: '',
          upiPayee: '',
          lat: 28.6139,
          lng: 77.2090
        },
        documents: [],
        checklist: {},
        riskFlags: [],
        reviewHistory: [
          { date: now, by: 'system', action: 'approved', reason: 'Sample NGO verified for platform demonstration.' }
        ],
        messages: [],
        verificationLevel: 'verified'
      };
      var ngos = rawGet(KEYS.NGOS, []);
      if (!Array.isArray(ngos)) ngos = [];
      if (!ngos.some(function (n) { return n && n.id === SAMPLE_NGO_ID; })) {
        ngos.push(sampleNgo);
        rawSave(KEYS.NGOS, ngos);
      }
      rawSave(KEYS.PLATFORM_MIGRATED, true);
    } catch (e) {
      console.warn('[DB] ensurePlatformMigrated failed:', e);
    }
  }

  /* One-time migration attributing existing sample/legacy records to SAMPLE_NGO_ID
     and aligning legacy "Demo NGO" record name with Aarogya Seva Medical & Relief Trust. */
  function ensureOpsNgoMigrated() {
    try {
      if (rawGet(KEYS.OPS_NGO_MIGRATED, false)) return;

      // In-memory snapshot of touched keys so any exception restores cleanly
      var snapshot = {};
      var keysToStamp = [
        KEYS.BATCHES,
        KEYS.DONATIONS,
        KEYS.REQUESTS,
        KEYS.INVENTORY,
        KEYS.NGO_LISTINGS,
        KEYS.BENEFICIARIES,
        KEYS.VOLUNTEERS,
        KEYS.VOLUNTEER_SHIFTS
      ];
      keysToStamp.forEach(function (k) {
        snapshot[k] = rawGet(k, null);
      });
      snapshot[KEYS.NGOS] = rawGet(KEYS.NGOS, null);

      try {
        var ngos = rawGet(KEYS.NGOS, []);
        if (Array.isArray(ngos)) {
          var sample = ngos.find(function (n) { return n && n.id === SAMPLE_NGO_ID; });
          if (sample && (sample.name === 'Demo NGO' || sample.ownerUserId === 'usr-demo-admin')) {
            sample.name = 'Aarogya Seva Medical & Relief Trust';
            sample.slug = 'aarogya-seva-medical-relief-trust';
            sample.ownerUserId = 'usr-demo-ngo';
            if (sample.profile) {
              sample.profile.name = 'Aarogya Seva Medical & Relief Trust';
              if (!sample.profile.regNumber || sample.profile.regNumber === 'DEMO-REG-001') {
                sample.profile.regNumber = 'DL/NGO/2021/847291-MED';
              }
              if (!sample.profile.email || sample.profile.email === 'admin@ngo.demo') {
                sample.profile.email = 'contact@aarogyaseva.org';
              }
            }
            rawSave(KEYS.NGOS, ngos);
          }
        }

        keysToStamp.forEach(function (k) {
          var arr = rawGet(k, null);
          if (!Array.isArray(arr) || !arr.length) return;
          var modified = false;
          arr.forEach(function (item) {
            if (item && typeof item === 'object' && !item.ngoId) {
              item.ngoId = SAMPLE_NGO_ID;
              modified = true;
            }
          });
          if (modified) rawSave(k, arr);
        });

        rawSave(KEYS.OPS_NGO_MIGRATED, true);
      } catch (innerErr) {
        Object.keys(snapshot).forEach(function (k) {
          if (snapshot[k] !== null) rawSave(k, snapshot[k]);
        });
        console.warn('[DB] ensureOpsNgoMigrated rolled back:', innerErr);
      }
    } catch (e) {
      console.warn('[DB] ensureOpsNgoMigrated failed:', e);
    }
  }

  /* Explicit async REST helpers for BACKEND_MODE */
  async function apiCreateDonorListing(payload) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.post('/donor-listings', payload);
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to save listing.' };
    upsertCacheItem(_apiCache.donorListings, res.data.listing, 'id');
    return { ok: true, listing: res.data.listing };
  }

  async function apiDeleteDonorListing(id) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.del('/donor-listings/' + encodeURIComponent(id));
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to remove listing.' };
    _apiCache.donorListings = (_apiCache.donorListings || []).filter(function (x) { return x && x.id !== id; });
    return { ok: true, deletedId: res.data && res.data.deletedId };
  }

  async function apiCreateBatch(payload) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.post('/batches', payload);
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to create batch.' };
    upsertCacheItem(_apiCache.batches, res.data.batch, 'id');
    return { ok: true, batch: res.data.batch };
  }

  async function apiCreateRequest(payload) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.post('/requests', payload);
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to create request.' };
    upsertCacheItem(_apiCache.requests, res.data.request, 'id');
    return { ok: true, request: res.data.request };
  }

  async function apiGetInventoryLedger(itemId) {
    if (!isBackendMode()) return [];
    var res = await global.API.get('/inventory/' + encodeURIComponent(itemId) + '/ledger');
    return (res.ok && res.data && res.data.items) ? res.data.items : [];
  }

  async function apiDecideNgo(ngoId, action, reason) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.post('/ngos/' + encodeURIComponent(ngoId) + '/decision', { action: action, reason: reason });
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to record NGO decision.' };
    upsertCacheItem(_apiCache.ngos, res.data.ngo, 'id');
    return { ok: true, ngo: res.data.ngo };
  }

  async function apiUpdateNgoProfile(ngoId, profile) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.patch('/ngos/' + encodeURIComponent(ngoId) + '/profile', profile);
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to update NGO profile.' };
    upsertCacheItem(_apiCache.ngos, res.data.ngo, 'id');
    if (global.Auth && global.Auth.updateCachedNgo) global.Auth.updateCachedNgo(res.data.ngo);
    return { ok: true, ngo: res.data.ngo };
  }

  async function apiUpdateNgoListingStatus(id, status, reason) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.patch('/ngo-listings/' + encodeURIComponent(id) + '/status', { status: status, reason: reason || '' });
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to update listing status.' };
    upsertCacheItem(_apiCache.ngoListings, res.data.listing, 'id');
    return { ok: true, listing: res.data.listing };
  }

  async function apiSendNgoListingChat(id, text) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.post('/ngo-listings/' + encodeURIComponent(id) + '/chat', { text: text });
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to send message.' };
    upsertCacheItem(_apiCache.ngoListings, res.data.listing, 'id');
    return { ok: true, listing: res.data.listing };
  }

  async function apiTrackPublicRequest(code, phone) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.get('/requests/track', { query: { code: code, phone: phone }, redirectOn401: false });
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'No request found' };
    return { ok: true, request: res.data.request };
  }

  async function apiSendContact(payload) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.post('/public/contact', payload);
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to send message.' };
    return { ok: true, message: res.data.message };
  }

  async function apiSubscribeNewsletter(email) {
    if (!isBackendMode()) return { ok: false, error: 'Backend mode disabled' };
    var res = await global.API.post('/public/newsletter', { email: email });
    if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to subscribe.' };
    return { ok: true, subscriber: res.data.subscriber };
  }

  async function apiGetNotifications() {
    if (!isBackendMode()) return [];
    var res = await global.API.get('/notifications', { redirectOn401: false });
    if (res.ok && res.data && Array.isArray(res.data.items)) {
      _apiCache.notifications = res.data.items;
      return _apiCache.notifications;
    }
    return _apiCache.notifications || [];
  }

  async function apiMarkNotificationsRead(ids) {
    if (!isBackendMode()) return { ok: false };
    var res = await global.API.post('/notifications/read', { ids: ids });
    if (res.ok) {
      (_apiCache.notifications || []).forEach(function (n) {
        if (!ids || ids.indexOf(n.id) !== -1) n.read = true;
      });
    }
    return res;
  }

  var DB = {
    KEYS: KEYS,
    DEMO_DONOR_USER_ID: DEMO_DONOR_USER_ID,
    isBackendMode: isBackendMode,
    hydrateScope: hydrateScope,
    getNotifications: function () { return _apiCache.notifications.slice(); },
    apiCreateDonorListing: apiCreateDonorListing,
    apiDeleteDonorListing: apiDeleteDonorListing,
    apiCreateBatch: apiCreateBatch,
    apiCreateRequest: apiCreateRequest,
    apiGetInventoryLedger: apiGetInventoryLedger,
    apiDecideNgo: apiDecideNgo,
    apiUpdateNgoProfile: apiUpdateNgoProfile,
    apiUpdateNgoListingStatus: apiUpdateNgoListingStatus,
    apiSendNgoListingChat: apiSendNgoListingChat,
    apiTrackPublicRequest: apiTrackPublicRequest,
    apiSendContact: apiSendContact,
    apiSubscribeNewsletter: apiSubscribeNewsletter,
    apiGetNotifications: apiGetNotifications,
    apiMarkNotificationsRead: apiMarkNotificationsRead,

    /* Generic key-value storage wrapper */
    get: function (key, fallback, useSession) { return rawGet(key, fallback, useSession); },
    save: function (key, value, useSession) { return rawSave(key, value, useSession); },
    remove: function (key, useSession) { return rawRemove(key, useSession); },

    /* Auth / Session persistence helpers */
    getUsers: getUsers,
    saveUsers: saveUsers,
    getSessionRecord: getSessionRecord,
    saveSessionRecord: saveSessionRecord,
    clearSessionRecord: clearSessionRecord,
    getAttemptsMap: getAttemptsMap,
    saveAttemptsMap: saveAttemptsMap,
    getAuditLog: getAuditLog,
    addAuditEvent: addAuditEvent,

    /* Preferences & drafts */
    getTheme: getTheme,
    setTheme: setTheme,
    getPref: getPref,
    setPref: setPref,
    savePendingForm: savePendingForm,
    getPendingForm: getPendingForm,
    clearPendingForm: clearPendingForm,

    /* Donor & Profile */
    getCurrentDonor: getCurrentDonor,
    saveCurrentDonor: saveCurrentDonor,
    buildDefaultDonorProfile: buildDefaultDonorProfile,

    /* Batches, Donations & Listings */
    getBatches: getBatches,
    saveBatches: saveBatches,
    getBatchById: getBatchById,
    updateBatchStatus: updateBatchStatus,
    getDonations: getDonations,
    getDonationsForUser: getDonationsForUser,
    saveDonations: saveDonations,
    addDonation: addDonation,
    getDonorListingsForUser: getDonorListingsForUser,
    saveDonorListingsForUser: saveDonorListingsForUser,

    /* Requests & Volunteer Portal */
    getRequests: getRequests,
    saveRequests: saveRequests,
    updateRequestStatus: updateRequestStatus,
    transitionRequestStatus: transitionRequestStatus,
    suggestBatchForRequest: suggestBatchForRequest,
    getVolunteers: getVolunteers,
    addVolunteerRegistration: addVolunteerRegistration,
    getVolunteerShifts: getVolunteerShifts,
    toggleVolunteerShift: toggleVolunteerShift,
    getVolunteerHours: getVolunteerHours,
    addVolunteerHours: addVolunteerHours,

    /* NGO Settings, Inventory Catalog & Finance */
    getSettings: getSettings,
    saveSettings: saveSettings,
    getInventory: getInventory,
    saveInventory: saveInventory,
    findInventoryByMedicineName: findInventoryByMedicineName,
    upsertInventoryItem: upsertInventoryItem,
    retireInventoryItem: retireInventoryItem,
    adjustInventoryStock: adjustInventoryStock,
    ensureReceiptNo: ensureReceiptNo,
    verifyDonation: verifyDonation,
    getMedicineDistribution: getMedicineDistribution,
    getFundUtilization: getMedicineDistribution,
    getBeneficiaries: getBeneficiaries,

    /* Admin Backup & Utilities */
    exportBackup: exportBackup,
    restoreBackup: restoreBackup,
    formatIndian: formatIndian,
    escapeHtml: escapeHtml,

    /* NGO Multi-Platform & Scoping */
    SAMPLE_NGO_ID: SAMPLE_NGO_ID,
    forNgo: forNgo,
    getNgoListings: getNgoListings,
    saveNgoListings: saveNgoListings,
    getStockMap: getStockMap,
    saveStockMap: saveStockMap,
    getNgos: getNgos,
    saveNgos: saveNgos,
    getNgoById: getNgoById,
    getNgoByOwner: getNgoByOwner,
    getNgoBySlug: getNgoBySlug,
    getNgoForUser: getNgoForUser,
    saveNgo: saveNgo,
    calcNgoCompleteness: calcNgoCompleteness,
    computeRiskFlags: computeRiskFlags,
    saveNgoRegDraft: saveNgoRegDraft,
    getNgoRegDraft: getNgoRegDraft,
    clearNgoRegDraft: clearNgoRegDraft,
    saveDocument: saveDocument,
    getDocument: getDocument,
    deleteDocument: deleteDocument
  };

  if (!isBackendMode()) {
    ensureSchema();
    ensurePlatformMigrated();
    ensureOpsNgoMigrated();
  }

  /* Expose both global DB (per design rule) and MedDonateDB (backwards compatibility) */
  DB.ensureSchema = ensureSchema;
  global.DB = DB;
  global.MedDonateDB = DB;
})(window);
