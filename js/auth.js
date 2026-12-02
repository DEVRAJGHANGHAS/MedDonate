/* ============================================================
   MEDDONATE AUTHENTICATION MODULE (js/auth.js)
   ============================================================
   WARNING: This is browser-only demo authentication.
   It is NOT secure against someone who edits the code or
   localStorage. Real security needs a server.

   All authentication, password hashing, session expiry, idle
   timeout, brute-force lockouts, and role permissions live in
   this single file exposing window.Auth. Data persistence calls
   go strictly through window.DB (data.js).
   ============================================================ */
(function (global) {
  'use strict';

  /* DEMO ONLY: remove before real use */
  var DEMO_MODE = true;

  /* When true, NGO users can sign in on login.html and open ngo-portal.html.
     Set to false to hide the NGO login tab, NGO demo button, and ngo-portal.html
     access so registered NGOs remain directory records managed by the Admin. */
  var NGO_LOGIN_ENABLED = true;

  var DEMO_ACCOUNTS = {
    donor:     { email: 'donor@ngo.demo',     password: 'Donor@123' },
    ngo:       { email: 'ngo@ngo.demo',       password: 'NGO@1234' },
    admin:     { email: 'admin@ngo.demo',     password: 'Admin@123' },
    volunteer: { email: 'volunteer@ngo.demo', password: 'Volunteer@123' }
  };
  var DEMO_SEED_META = {
    donor:     { id: 'usr-demo-donor',     name: 'Devraj Sharma',                            phone: '9876543210' },
    ngo:       { id: 'usr-demo-ngo',       name: 'Aarogya Seva Medical & Relief Trust',      phone: '9811234567', ngoId: 'ngo-demo-001' },
    admin:     { id: 'usr-demo-admin',     name: 'Dr. Sunita Sharma',                        phone: '9800000001' },
    volunteer: { id: 'usr-demo-volunteer', name: 'Rajesh Verma',                             phone: '9800000002', ngoId: 'ngo-demo-001' }
  };

  /* ============================================================
     SINGLE SOURCE OF TRUTH FOR ROLE LABELS, ICONS & PORTALS
     Keep internal keys ('donor', 'ngo', 'admin', 'volunteer') unchanged so
     existing localStorage records keep working seamlessly.
     ============================================================ */
  var ROLES = {
    donor: {
      label: 'Donor',
      icon: '🤝',
      home: 'donor-dashboard.html',
      canRegister: true,
      description: 'Donate surplus unexpired medicines, track batch pickups, and download PDF receipts.',
      benefits: [
        'List unused sealed medicines for nearby verification',
        'Track live batch pickup and clinic delivery status',
        'Download official PDF medicine donation receipts'
      ]
    },
    ngo: {
      label: 'NGO',
      icon: '🏥',
      home: 'ngo-portal.html',
      canRegister: false,
      description: 'Register your organization, get approved, then accept donor listings and coordinate pickups.',
      benefits: [
        'Register your NGO with documents for platform review',
        'Accept nearby donor medicine listings & coordinate pickups',
        'Manage batches, stock & clinic requests for your NGO'
      ]
    },
    admin: {
      label: 'Admin',
      icon: '🛡️',
      home: 'ngo-dashboard.html',
      canRegister: false,
      description: 'Approve NGOs and oversee all requests, stock, donations and the demand map.',
      benefits: [
        'Review NGO applications, users, audit logs & settings',
        'Oversee requests, QR batches & donations across NGOs',
        'Filter operational analytics & demand maps by NGO'
      ]
    },
    volunteer: {
      label: 'Volunteer',
      icon: '🙋',
      home: 'volunteer.html',
      canRegister: false,
      description: 'Join medical camp shifts, coordinate local pickups, and log service hours.',
      benefits: [
        'Sign up for open medical camp and pickup shifts',
        'View active clinic supply needs in your region',
        'Log and track verified community service hours'
      ]
    }
  };

  var PBKDF2_ITERATIONS = 100000;
  var REMEMBER_TTL_MS = 7 * 24 * 60 * 60 * 1000;   // 7 days
  var SESSION_TTL_MS  = 8 * 60 * 60 * 1000;        // 8 hours browser session
  var IDLE_ADMIN_MS   = 30 * 60 * 1000;            // 30 minutes for Admin
  var IDLE_OTHER_MS   = 60 * 60 * 1000;            // 60 minutes for donor/ngo/volunteer
  var IDLE_WARN_MS    = 60 * 1000;                 // Warn 1 minute before logout
  var MAX_ATTEMPTS    = 5;
  var LOCKOUT_MS      = 5 * 60 * 1000;             // 5 minutes

  var VALID_ROLES = Object.keys(ROLES);

  /* Allowed pages per role used for ?next= validation and nav filtering. */
  var PAGE_ACCESS = {
    'admin-dashboard.html':  ['admin'],
    'ngo-dashboard.html':    ['admin'],
    'ngo-portal.html':       ['ngo', 'admin'],
    'pending-approval.html': ['ngo', 'admin'],
    'donor-dashboard.html':  ['donor', 'admin'],
    'volunteer.html':        ['volunteer', 'admin']
  };

  /* Human-friendly destination labels used on login.html redirect banners. */
  var PAGE_LABELS = {
    'admin-dashboard.html':  'the Admin Console',
    'ngo-dashboard.html':    'the Admin Dashboard',
    'ngo-portal.html':       'the NGO Portal',
    'pending-approval.html': 'NGO Approval Status',
    'donor-dashboard.html':  'your Donor Dashboard',
    'volunteer.html':        'the Volunteer Portal',
    'register-ngo.html':     'NGO Registration'
  };

  /* Role permissions checked via Auth.can(action).
     Backend plug-in point: server RBAC middleware / custom claims. */
  var ROLE_PERMISSIONS = {
    view_admin_portal:      ['admin'],
    view_ngo_portal:        ['ngo', 'admin'],
    view_donor_portal:      ['donor', 'admin'],
    view_volunteer_portal:  ['volunteer', 'admin'],
    manage_users:           ['admin'],
    view_audit_log:         ['admin'],
    manage_backups:         ['admin'],
    approve_ngo:            ['admin'],
    manage_requests:        ['admin', 'ngo'],
    manage_batches:         ['admin', 'ngo'],
    manage_donations:       ['admin', 'ngo'],
    reset_demo_data:        ['admin'],
    donate:                 ['donor', 'admin'],
    signup_shift:           ['volunteer', 'admin'],
    log_hours:              ['volunteer', 'admin']
  };

  var _seedPromise = null;
  var _idleMonitorActive = false;
  var _idleLastActivity = Date.now();
  var _idleWarnShown = false;
  var _storageListenerAttached = false;
  var _memUser = null;
  var _memNgo = null;
  var _memSession = null;
  var _memLoaded = false;
  var _memInitPromise = null;
  var _authChannel = (typeof BroadcastChannel !== 'undefined') ? new BroadcastChannel('meddonate_auth') : null;

  function isBackendMode() {
    return Boolean(global.MEDDONATE_CONFIG && global.MEDDONATE_CONFIG.BACKEND_MODE && global.API);
  }

  function toMemSession(user) {
    if (!user) return null;
    return {
      userId: user.id || user.legacyId,
      name: user.name,
      email: user.email,
      role: user.role,
      ngoId: user.ngoId || (user.ngo && user.ngo.id) || null,
      phone: user.phone || '',
      profile: user.profile || {},
      ngo: user.ngo || null,
      expiresAt: Date.now() + SESSION_TTL_MS
    };
  }

  function setSessionFromServer(user, ngo) {
    _memUser = user || null;
    _memNgo = ngo || (user && user.ngo) || null;
    if (_memUser && _memNgo && !_memUser.ngo) _memUser.ngo = _memNgo;
    _memSession = toMemSession(_memUser);
    _memLoaded = true;
    _idleLastActivity = Date.now();
    try {
      global.dispatchEvent(new CustomEvent('meddonate:authchange', { detail: { session: _memSession } }));
    } catch (e) {}
    return _memSession;
  }

  async function init(forceRefresh) {
    if (!isBackendMode()) {
      await ensureSeeded();
      return getSession();
    }
    if (_memLoaded && !forceRefresh) return _memSession;
    if (_memInitPromise && !forceRefresh) return _memInitPromise;
    _memInitPromise = (async function () {
      var res = await global.API.get('/auth/me', { redirectOn401: false });
      if (res.ok && res.data && res.data.user) {
        setSessionFromServer(res.data.user, res.data.user.ngo || null);
      } else {
        setSessionFromServer(null, null);
      }
      _memInitPromise = null;
      return _memSession;
    })();
    return _memInitPromise;
  }

  function getDB() {
    if (!global.DB) {
      throw new Error('MedDonate DB (data.js) must be loaded before js/auth.js');
    }
    return global.DB;
  }

  function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  /* Verify Web Crypto subtle availability; never fall back to plain text. */
  function isCryptoAvailable() {
    return !!(
      global.crypto &&
      global.crypto.subtle &&
      typeof global.crypto.subtle.importKey === 'function' &&
      typeof global.crypto.subtle.deriveBits === 'function' &&
      typeof global.crypto.getRandomValues === 'function'
    );
  }

  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      var h = bytes[i].toString(16);
      out += h.length === 1 ? '0' + h : h;
    }
    return out;
  }

  function hexToBytes(hex) {
    var len = hex.length / 2;
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i++) {
      out[i] = parseInt(hex.substr(i * 2, 2), 16);
    }
    return out;
  }

  function constantTimeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
      return false;
    }
    var diff = 0;
    for (var i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  /* Derive salted PBKDF2-SHA256 hash using crypto.subtle.
     Backend plug-in point: server bcrypt/argon2 or Firebase Auth scrypt. */
  async function hashPassword(password, saltHex) {
    if (!isCryptoAvailable()) {
      throw new Error('CRYPTO_UNAVAILABLE');
    }
    var saltBytes = saltHex
      ? hexToBytes(saltHex)
      : global.crypto.getRandomValues(new Uint8Array(16));
    var enc = new TextEncoder();
    var keyMaterial = await global.crypto.subtle.importKey(
      'raw',
      enc.encode(String(password)),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    var bits = await global.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256'
      },
      keyMaterial,
      256
    );
    return {
      salt: bytesToHex(saltBytes),
      hash: bytesToHex(new Uint8Array(bits)),
      algo: 'PBKDF2-SHA256-' + PBKDF2_ITERATIONS
    };
  }

  async function verifyPassword(password, saltHex, expectedHash) {
    if (!saltHex || !expectedHash) return false;
    var derived = await hashPassword(password, saltHex);
    return constantTimeEqual(derived.hash, expectedHash);
  }

  /* Sanitize user record before returning to UI (NEVER expose passwordHash or salt). */
  function toPublicUser(u) {
    if (!u) return null;
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone || '',
      role: u.role,
      ngoId: u.ngoId || null,
      active: u.active !== false,
      createdAt: u.createdAt || null
    };
  }

  /* Seed demo accounts defined in DEMO_ACCOUNTS when DEMO_MODE is true.
     If DEMO_MODE is false, demo accounts are NOT seeded (even after storage reset)
     so real/production builds never re-create known demo passwords.
     Creates any missing role demo account so quick-fill never targets a missing user.
     Backend plug-in point: server seed migration (removed in production). */
  async function ensureSeeded() {
    if (isBackendMode() || !DEMO_MODE) {
      return { ok: true };
    }
    if (_seedPromise) return _seedPromise;
    _seedPromise = (async function () {
      if (!isCryptoAvailable()) {
        return { ok: false, error: 'Secure cryptography (Web Crypto subtle) is unavailable in this insecure context. Please open over http://localhost or HTTPS.' };
      }
      var DB = getDB();
      var existing = DB.getUsers().slice();
      var added = false;

      var roleKeys = Object.keys(ROLES);
      for (var i = 0; i < roleKeys.length; i++) {
        var roleKey = roleKeys[i];
        var cfg = DEMO_ACCOUNTS[roleKey];
        if (!cfg || !cfg.email || !cfg.password) continue;

        var emailNorm = normalizeEmail(cfg.email);
        var meta = DEMO_SEED_META[roleKey] || {};
        var exists = existing.some(function (u) {
          return u && normalizeEmail(u.email) === emailNorm;
        });
        if (exists) continue;

        var derived = await hashPassword(cfg.password);
        var defaultNgoId = meta.ngoId || (roleKey === 'volunteer' ? 'ngo-demo-001' : undefined);
        var seedRecord = {
          id: meta.id || ('usr-demo-' + roleKey),
          name: meta.name || (ROLES[roleKey].label + ' Demo'),
          email: emailNorm,
          phone: meta.phone || '',
          role: roleKey,
          active: true,
          salt: derived.salt,
          passwordHash: derived.hash,
          hashAlgo: derived.algo,
          createdAt: new Date().toISOString()
        };
        if (defaultNgoId) seedRecord.ngoId = defaultNgoId;
        existing.push(seedRecord);
        added = true;
      }

      // Attach Demo NGO to demo ngo and volunteer accounts if missing
      existing.forEach(function (u) {
        if (u && (u.role === 'ngo' || u.role === 'volunteer') && !u.ngoId) {
          u.ngoId = 'ngo-demo-001';
          added = true;
        }
      });

      if (added) {
        DB.saveUsers(existing);
      }
      runRoleClarityMigration();
      _seedPromise = null;
      return { ok: true };
    })().catch(function (err) {
      _seedPromise = null;
      return { ok: false, error: err && err.message ? err.message : 'Could not initialize auth.' };
    });
    return _seedPromise;
  }

  function getIdleLimitMs(role) {
    return role === 'admin' ? IDLE_ADMIN_MS : IDLE_OTHER_MS;
  }

  function formatCountdown(ms) {
    var totalSec = Math.max(1, Math.ceil(ms / 1000));
    var m = Math.floor(totalSec / 60);
    var s = totalSec % 60;
    return m + ':' + (s < 10 ? '0' + s : s);
  }

  function getRoleConfig(role) {
    return ROLES[role] || {
      label: 'User',
      icon: '👤',
      home: 'index.html',
      canRegister: false,
      description: 'Sign in to access your MedDonate account.',
      benefits: []
    };
  }

  function getRoleLabel(role) {
    return getRoleConfig(role).label;
  }

  function getPortalForRole(role) {
    return (ROLES[role] && ROLES[role].home) ? ROLES[role].home : 'index.html';
  }

  /* Map a page URL (e.g. "admin-dashboard.html") to a human-readable destination label. */
  function getPageLabel(targetUrl) {
    var page = String(targetUrl || '').split('?')[0].split('#')[0].split('/').pop().toLowerCase();
    return PAGE_LABELS[page] || 'the page you requested';
  }

  /* Return the primary required role for a guarded ?next= URL, or null if unknown/public. */
  function getRequiredRoleForPage(targetUrl) {
    var page = String(targetUrl || '').split('?')[0].split('#')[0].split('/').pop().toLowerCase();
    if (!PAGE_ACCESS.hasOwnProperty(page) || !Array.isArray(PAGE_ACCESS[page]) || !PAGE_ACCESS[page].length) {
      return null;
    }
    return PAGE_ACCESS[page][0];
  }

  function isSafeRelativePage(nextUrl) {
    if (!nextUrl || typeof nextUrl !== 'string') return false;
    var trimmed = nextUrl.trim();
    if (!trimmed || /^[a-z]+:/i.test(trimmed) || trimmed.indexOf('//') === 0 || trimmed.indexOf('..') !== -1) {
      return false;
    }
    var page = trimmed.split('?')[0].split('#')[0].split('/').pop();
    return /\.html$/i.test(page);
  }

  function canRoleVisitPage(role, targetUrl) {
    var page = String(targetUrl || '').split('?')[0].split('#')[0].split('/').pop().toLowerCase();
    if (!NGO_LOGIN_ENABLED && page === 'ngo-portal.html') return false;
    if (!PAGE_ACCESS.hasOwnProperty(page)) return true; // public pages
    return PAGE_ACCESS[page].indexOf(role) !== -1;
  }

  /* ---------------- PUBLIC AUTH API ---------------- */

  /* Register a new DONOR account (enforces donor role only).
     Backend plug-in point: firebase.auth().createUserWithEmailAndPassword + /users write. */
  async function register(input) {
    if (isBackendMode()) {
      var res = await global.API.post('/auth/register', {
        name: String((input && input.name) || '').trim(),
        email: String((input && input.email) || '').trim(),
        phone: String((input && input.phone) || '').replace(/\D/g, ''),
        password: String((input && input.password) || '')
      });
      if (!res.ok) {
        return { ok: false, error: (res.error && res.error.message) || 'Registration failed.' };
      }
      var sess = setSessionFromServer(res.data.user, res.data.user && res.data.user.ngo);
      if (_authChannel) { try { _authChannel.postMessage({ type: 'login' }); } catch (e) {} }
      return { ok: true, session: sess };
    }
    if (!isCryptoAvailable()) {
      return { ok: false, error: 'Secure password hashing (crypto.subtle) requires HTTPS or localhost.' };
    }
    var seedRes = await ensureSeeded();
    if (!seedRes.ok) return seedRes;

    var name = String((input && input.name) || '').trim();
    var email = normalizeEmail(input && input.email);
    var phone = String((input && input.phone) || '').replace(/\D/g, '');
    var password = String((input && input.password) || '');

    if (!name || name.length < 2) {
      return { ok: false, error: 'Please enter your full name.' };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    if (!/^\d{10}$/.test(phone)) {
      return { ok: false, error: 'Please enter a valid 10-digit mobile number.' };
    }
    if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
      return { ok: false, error: 'Password must be at least 8 characters and include a letter and a number.' };
    }

    var DB = getDB();
    var users = DB.getUsers();
    if (users.some(function (u) { return normalizeEmail(u.email) === email; })) {
      return { ok: false, error: 'An account with this email already exists.' };
    }

    var derived = await hashPassword(password);
    var newUser = {
      id: 'usr-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100),
      name: name,
      email: email,
      phone: phone,
      role: 'donor', // Strictly locked to donor on self-signup
      active: true,
      salt: derived.salt,
      passwordHash: derived.hash,
      hashAlgo: derived.algo,
      createdAt: new Date().toISOString()
    };

    users.push(newUser);
    DB.saveUsers(users);

    // Initialize scoped donor profile & log into donor session immediately
    DB.saveCurrentDonor({
      id: newUser.id,
      name: name,
      email: email,
      phone: phone,
      address: ''
    });

    DB.addAuditEvent({
      color: 'green',
      actorEmail: email,
      actorRole: 'donor',
      action: 'register',
      text: 'New donor registered: ' + name + ' (' + email + ')'
    });

    var sess = createSessionForUser(newUser, false);
    return { ok: true, session: sess };
  }

  function createSessionForUser(user, remember) {
    var DB = getDB();
    var now = Date.now();
    var ttl = remember ? REMEMBER_TTL_MS : SESSION_TTL_MS;
    var session = {
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      ngoId: user.ngoId || null,
      expiresAt: now + ttl,
      lastActivityAt: now,
      remember: !!remember
    };
    DB.saveSessionRecord(session, !!remember);
    _idleLastActivity = now;
    return session;
  }

  /* Confirm an already-verified user account matches the role requested at sign-in. */
  function verifyRoleMatch(user, requestedRole) {
    if (!requestedRole || !ROLES[requestedRole]) return { ok: true };
    if (user && user.role === requestedRole) return { ok: true };
    var label = ROLES[requestedRole].label;
    var article = /^([aeiou]|ngo)/i.test(label) ? 'an' : 'a';
    return {
      ok: false,
      error: 'This account is not ' + article + ' ' + label + ' account. Choose the correct option above.'
    };
  }

  /* Authenticate email + password with PBKDF2 verification, 5-attempt lockout,
     and requestedRole verification (password checked BEFORE role check).
     Backend plug-in point: firebase.auth().signInWithEmailAndPassword / POST /api/auth/login. */
  async function login(emailInput, password, remember, requestedRole) {
    if (isBackendMode()) {
      var payload = {
        email: normalizeEmail(emailInput),
        password: String(password || ''),
        remember: !!remember
      };
      if (requestedRole) payload.requestedRole = requestedRole;
      var res = await global.API.post('/auth/login', payload, { redirectOn401: false });
      if (!res.ok) {
        return {
          ok: false,
          lockedUntil: res.error && res.error.lockedUntil ? res.error.lockedUntil : undefined,
          error: (res.error && res.error.message) || 'Invalid email or password'
        };
      }
      var sess = setSessionFromServer(res.data.user, res.data.user && res.data.user.ngo);
      if (_authChannel) { try { _authChannel.postMessage({ type: 'login' }); } catch (e) {} }
      return { ok: true, session: sess };
    }
    if (!isCryptoAvailable()) {
      return { ok: false, error: 'Secure cryptography (crypto.subtle) is unavailable in this insecure context. Use localhost or HTTPS.' };
    }
    var seedRes = await ensureSeeded();
    if (!seedRes.ok) return seedRes;

    var DB = getDB();
    var email = normalizeEmail(emailInput);
    var pwd = String(password || '');

    if (!email || !pwd) {
      return { ok: false, error: 'Invalid email or password' };
    }

    var attemptsMap = DB.getAttemptsMap();
    var rec = attemptsMap[email] || { count: 0, lockedUntil: 0 };
    var now = Date.now();

    if (rec.lockedUntil && rec.lockedUntil > now) {
      return {
        ok: false,
        lockedUntil: rec.lockedUntil,
        error: 'Too many attempts, try again in ' + formatCountdown(rec.lockedUntil - now)
      };
    } else if (rec.lockedUntil && rec.lockedUntil <= now) {
      rec = { count: 0, lockedUntil: 0 };
    }

    var users = DB.getUsers();
    var user = users.find(function (u) { return normalizeEmail(u.email) === email; }) || null;

    var matched = false;
    if (user) {
      matched = await verifyPassword(pwd, user.salt, user.passwordHash);
    } else {
      // Constant-work verification timing mitigation against nonexistent account probes
      await hashPassword(pwd, '0123456789abcdef0123456789abcdef');
    }

    function recordFailedAttempt(auditAction, auditText) {
      rec.count = (rec.count || 0) + 1;
      if (rec.count >= MAX_ATTEMPTS) {
        rec.lockedUntil = Date.now() + LOCKOUT_MS;
        attemptsMap[email] = rec;
        DB.saveAttemptsMap(attemptsMap);
        DB.addAuditEvent({
          color: 'red',
          actorEmail: email,
          actorRole: user ? user.role : 'anonymous',
          action: 'lockout',
          text: 'Account locked for 5 minutes after 5 failed attempts: ' + email
        });
        return {
          locked: true,
          lockedUntil: rec.lockedUntil,
          error: 'Too many attempts, try again in ' + formatCountdown(LOCKOUT_MS)
        };
      }
      attemptsMap[email] = rec;
      DB.saveAttemptsMap(attemptsMap);
      DB.addAuditEvent({
        color: 'gold',
        actorEmail: email,
        actorRole: user ? user.role : 'anonymous',
        action: auditAction,
        text: auditText + ' (' + rec.count + '/' + MAX_ATTEMPTS + ')'
      });
      return { locked: false };
    }

    if (!matched) {
      var failInfo = recordFailedAttempt('failed_login', 'Failed login attempt for ' + email);
      if (failInfo.locked) {
        return { ok: false, lockedUntil: failInfo.lockedUntil, error: failInfo.error };
      }
      return { ok: false, error: 'Invalid email or password' };
    }

    if (!NGO_LOGIN_ENABLED && (requestedRole === 'ngo' || (user && user.role === 'ngo'))) {
      return { ok: false, error: 'NGO portal sign-in is currently disabled. Contact the Admin.' };
    }

    if (user.active === false) {
      DB.addAuditEvent({
        color: 'red',
        actorEmail: user.email,
        actorRole: user.role,
        action: 'disabled_login',
        text: 'Blocked login for disabled account: ' + user.email
      });
      return { ok: false, error: 'Account disabled, contact the Admin' };
    }

    // Verify requested role matches stored account role (counts toward lockout & audit log)
    var roleCheck = verifyRoleMatch(user, requestedRole);
    if (!roleCheck.ok) {
      var reqLabel = getRoleLabel(requestedRole);
      var roleFail = recordFailedAttempt(
        'wrong_role_login',
        'Blocked sign-in: ' + user.email + ' (' + getRoleLabel(user.role) + ') attempted ' + reqLabel + ' login'
      );
      if (roleFail.locked) {
        return { ok: false, lockedUntil: roleFail.lockedUntil, error: roleFail.error };
      }
      return { ok: false, error: roleCheck.error };
    }

    // Clear failed attempts on success
    delete attemptsMap[email];
    DB.saveAttemptsMap(attemptsMap);

    var sess = createSessionForUser(user, !!remember);
    DB.addAuditEvent({
      color: 'green',
      actorEmail: user.email,
      actorRole: user.role,
      action: 'login',
      text: 'Signed in as ' + getRoleLabel(user.role) + ' (' + user.email + ')'
    });

    return { ok: true, session: sess };
  }

  /* Destroy current session and notify other tabs via storage signal.
     Backend plug-in point: POST /api/auth/logout + firebase.auth().signOut(). */
  async function logout(options) {
    if (isBackendMode()) {
      setSessionFromServer(null, null);
      removeIdleWarningModal();
      global.API.stopEvents();
      if (_authChannel) { try { _authChannel.postMessage({ type: 'logout' }); } catch (e) {} }
      try {
        await global.API.post('/auth/logout', {}, { redirectOn401: false });
      } catch (e) {}
      var bOpts = options || {};
      if (bOpts.redirect !== false) {
        var bTarget = bOpts.redirectTo || 'login.html';
        if (bOpts.reason) {
          bTarget += (bTarget.indexOf('?') === -1 ? '?' : '&') + 'reason=' + encodeURIComponent(bOpts.reason);
        }
        global.location.replace(bTarget);
      }
      return;
    }

    var DB = getDB();
    var current = getSession();
    if (current) {
      DB.addAuditEvent({
        color: 'blue',
        actorEmail: current.email,
        actorRole: current.role,
        action: 'logout',
        text: 'Logged out: ' + current.email
      });
    }
    DB.clearSessionRecord();
    removeIdleWarningModal();

    var opts = options || {};
    if (opts.redirect !== false) {
      var target = opts.redirectTo || 'login.html';
      if (opts.reason) {
        target += (target.indexOf('?') === -1 ? '?' : '&') + 'reason=' + encodeURIComponent(opts.reason);
      }
      global.location.replace(target);
    }
  }

  /* Return active valid session { userId, name, email, role, expiresAt } or null.
     Enforces expiry, idle timeout, and active user status.
     Backend plug-in point: decoded verified session token / current user hook. */
  function getSession() {
    if (isBackendMode()) {
      return _memSession ? Object.assign({}, _memSession) : null;
    }
    var DB = getDB();
    var rec = DB.getSessionRecord();
    if (!rec || !rec.session) return null;

    var sess = rec.session;
    var now = Date.now();
    if (!sess.userId || !sess.role || (sess.expiresAt && now > sess.expiresAt)) {
      DB.clearSessionRecord();
      return null;
    }

    var idleLimit = getIdleLimitMs(sess.role);
    if (sess.lastActivityAt && (now - sess.lastActivityAt) > idleLimit) {
      DB.clearSessionRecord();
      return null;
    }

    // Check against user directory (if seeded) to enforce admin deactivation/role changes immediately
    var users = DB.getUsers();
    if (users.length > 0) {
      var matched = users.find(function (u) { return u.id === sess.userId; });
      if (!matched || matched.active === false) {
        DB.clearSessionRecord();
        return null;
      }
      sess.role = matched.role;
      sess.name = matched.name;
      sess.ngoId = matched.ngoId || sess.ngoId || null;
    }

    return {
      userId: sess.userId,
      name: sess.name,
      email: sess.email,
      role: sess.role,
      ngoId: sess.ngoId || null,
      expiresAt: sess.expiresAt
    };
  }

  /* Guard placed at the very top of protected pages before body content renders.
     Starts idle timeout + multi-tab logout monitoring when authorized.
     Backend plug-in point: Next.js/Express route middleware + token verification. */
  async function requireRole(allowedRoles, redirectTo) {
    startMultiTabSync();
    var curFile = (global.location.pathname || '').split('/').pop() || 'index.html';
    var sess = null;

    if (isBackendMode()) {
      sess = await init(false);
    } else {
      runRoleClarityMigration();
      ensureSeeded();
      sess = getSession();
    }

    if (!sess) {
      var loginUrl = redirectTo || ('login.html?next=' + encodeURIComponent(curFile));
      global.location.replace(loginUrl);
      return null;
    }

    if (!NGO_LOGIN_ENABLED && curFile.toLowerCase() === 'ngo-portal.html') {
      var destDisabled = sess.role === 'admin' ? 'ngo-dashboard.html' : 'login.html';
      global.location.replace(destDisabled);
      return null;
    }

    var allowed = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
    if (allowed.indexOf(sess.role) === -1) {
      if (!isBackendMode()) {
        try {
          getDB().savePendingForm({
            authNotice: 'You do not have access to that page'
          });
        } catch (e) {}
      }
      var ownPortal = getPortalForOperator(sess);
      var sep = ownPortal.indexOf('?') === -1 ? '?' : '&';
      global.location.replace(ownPortal + sep + 'denied=1');
      return null;
    }

    // For NGO accounts opening ngo-portal.html, enforce approval gate
    if (sess.role === 'ngo') {
      var curPage = curFile.toLowerCase();
      if (curPage === 'ngo-portal.html') {
        try {
          var userNgo = isBackendMode() ? (_memNgo || sess.ngo) : getDB().getNgoForUser(sess.userId);
          var ngoStatus = userNgo ? userNgo.status : null;
          if (!userNgo || ngoStatus !== 'approved') {
            var targetPage = userNgo
              ? 'pending-approval.html?ngo=' + encodeURIComponent(userNgo.id)
              : 'pending-approval.html';
            global.location.replace(targetPage);
            return null;
          }
        } catch (e) {}
      }
    }

    // Reveal guarded document cleanly once authorized
    if (global.document && global.document.documentElement) {
      global.document.documentElement.classList.remove('auth-checking');
    }
    startIdleMonitor();
    consumeAccessDeniedNotice();

    return sess;
  }

  /* Check permission for UI visibility/button gating without server round-trip.
     Backend plug-in point: server checks claims on every API request as authority. */
  function can(action) {
    var sess = getSession();
    if (!sess) return false;
    var roles = ROLE_PERMISSIONS[action];
    if (!roles) return sess.role === 'admin';
    return roles.indexOf(sess.role) !== -1;
  }

  /* Change own password (re-verifies old password and re-salts PBKDF2 hash).
     Backend plug-in point: reauthenticateWithCredential + updatePassword(). */
  async function changePassword(oldPassword, newPassword) {
    if (isBackendMode()) {
      var res = await global.API.post('/auth/change-password', {
        oldPassword: String(oldPassword || ''),
        newPassword: String(newPassword || '')
      });
      if (!res.ok) {
        return { ok: false, error: (res.error && res.error.message) || 'Failed to update password.' };
      }
      return { ok: true };
    }
    if (!isCryptoAvailable()) {
      return { ok: false, error: 'Secure cryptography (crypto.subtle) is unavailable.' };
    }
    var sess = getSession();
    if (!sess) return { ok: false, error: 'You must be logged in.' };

    var newPwd = String(newPassword || '');
    if (newPwd.length < 8 || !/[a-zA-Z]/.test(newPwd) || !/\d/.test(newPwd)) {
      return { ok: false, error: 'New password must be at least 8 characters with a letter and a number.' };
    }

    var DB = getDB();
    var users = DB.getUsers();
    var idx = users.findIndex(function (u) { return u.id === sess.userId; });
    if (idx === -1) return { ok: false, error: 'Account not found.' };

    var validOld = await verifyPassword(String(oldPassword || ''), users[idx].salt, users[idx].passwordHash);
    if (!validOld) {
      return { ok: false, error: 'Current password is incorrect.' };
    }

    var derived = await hashPassword(newPwd);
    users[idx].salt = derived.salt;
    users[idx].passwordHash = derived.hash;
    users[idx].hashAlgo = derived.algo;
    DB.saveUsers(users);

    DB.addAuditEvent({
      color: 'blue',
      actorEmail: sess.email,
      actorRole: sess.role,
      action: 'password_change',
      text: 'Password updated by ' + sess.email
    });

    return { ok: true };
  }

  /* ---------------- ADMIN-ONLY USER MANAGEMENT API ---------------- */

  function requireAdminActor() {
    var sess = getSession();
    if (!sess || sess.role !== 'admin') {
      throw new Error('Unauthorized: Admin role required.');
    }
    return sess;
  }

  /* List all user accounts without password hashes or salts.
     Backend plug-in point: GET /api/admin/users. */
  function listUsers() {
    if (isBackendMode()) {
      return global.API.get('/users').then(function (res) {
        return (res.ok && res.data && res.data.items) ? res.data.items : [];
      });
    }
    requireAdminActor();
    return getDB().getUsers().map(toPublicUser);
  }

  /* Admin create user for any valid role (admin / volunteer / donor).
     Backend plug-in point: POST /api/admin/users. */
  async function createUser(input) {
    if (isBackendMode()) {
      var res = await global.API.post('/users', {
        name: String((input && input.name) || '').trim(),
        email: normalizeEmail(input && input.email),
        role: String((input && input.role) || '').toLowerCase(),
        tempPassword: String((input && input.tempPassword) || '')
      });
      if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to create user.' };
      return { ok: true, user: res.data.user };
    }
    var actor = requireAdminActor();
    if (!isCryptoAvailable()) {
      return { ok: false, error: 'Secure cryptography (crypto.subtle) is unavailable.' };
    }
    var name = String((input && input.name) || '').trim();
    var email = normalizeEmail(input && input.email);
    var role = String((input && input.role) || '').toLowerCase();
    var tempPwd = String((input && input.tempPassword) || '');

    if (!name) return { ok: false, error: 'Name is required.' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, error: 'Valid email is required.' };
    if (VALID_ROLES.indexOf(role) === -1) return { ok: false, error: 'Invalid role.' };
    if (tempPwd.length < 8 || !/[a-zA-Z]/.test(tempPwd) || !/\d/.test(tempPwd)) {
      return { ok: false, error: 'Temporary password must be 8+ characters with a letter and a number.' };
    }

    var DB = getDB();
    var users = DB.getUsers();
    if (users.some(function (u) { return normalizeEmail(u.email) === email; })) {
      return { ok: false, error: 'Email is already registered.' };
    }

    var derived = await hashPassword(tempPwd);
    var created = {
      id: 'usr-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100),
      name: name,
      email: email,
      phone: '',
      role: role,
      active: true,
      salt: derived.salt,
      passwordHash: derived.hash,
      hashAlgo: derived.algo,
      createdAt: new Date().toISOString()
    };
    users.push(created);
    DB.saveUsers(users);

    if (role === 'donor') {
      DB.saveCurrentDonor({ id: created.id, name: name, email: email, phone: '', address: '' });
    }

    DB.addAuditEvent({
      color: 'green',
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'user_created',
      text: getRoleLabel('admin') + ' created ' + getRoleLabel(role) + ' user: ' + name + ' (' + email + ')'
    });

    return { ok: true, user: toPublicUser(created) };
  }

  /* Enable or disable a user account (never allows disabling self or last active Admin).
     Backend plug-in point: PATCH /api/admin/users/:id/status. */
  function setUserActive(userId, boolVal, reason) {
    if (isBackendMode()) {
      return global.API.patch('/users/' + encodeURIComponent(userId) + '/status', {
        active: !!boolVal,
        reason: reason ? String(reason).trim() : ''
      }).then(function (res) {
        if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to update status.' };
        return { ok: true, user: res.data.user };
      });
    }
    var actor = requireAdminActor();
    if (actor.userId === userId && !boolVal) {
      return { ok: false, error: 'You cannot disable your own active ' + getRoleLabel('admin') + ' account.' };
    }
    var DB = getDB();
    var users = DB.getUsers();
    var idx = users.findIndex(function (u) { return u.id === userId; });
    if (idx === -1) return { ok: false, error: 'User not found.' };

    if (!boolVal && users[idx].role === 'admin') {
      var activeAdmins = users.filter(function (u) { return u && u.role === 'admin' && u.active !== false; });
      if (activeAdmins.length <= 1) {
        return { ok: false, error: 'Cannot disable the last active Admin account.' };
      }
    }

    users[idx].active = !!boolVal;
    DB.saveUsers(users);

    var noteSuffix = reason && String(reason).trim() ? (' (Reason: ' + String(reason).trim() + ')') : '';
    DB.addAuditEvent({
      color: boolVal ? 'green' : 'red',
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'user_status_changed',
      text: (boolVal ? 'Activated' : 'Disabled') + ' account: ' + users[idx].email + noteSuffix
    });

    return { ok: true, user: toPublicUser(users[idx]) };
  }

  /* Admin reset user password with new salted PBKDF2 hash.
     Backend plug-in point: POST /api/admin/users/:id/reset-password. */
  async function resetPassword(userId, tempPassword) {
    if (isBackendMode()) {
      var res = await global.API.post('/users/' + encodeURIComponent(userId) + '/reset-password', {
        newPassword: String(tempPassword || '')
      });
      if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to reset password.' };
      return { ok: true };
    }
    var actor = requireAdminActor();
    if (!isCryptoAvailable()) {
      return { ok: false, error: 'Secure cryptography (crypto.subtle) is unavailable.' };
    }
    var pwd = String(tempPassword || '');
    if (pwd.length < 8 || !/[a-zA-Z]/.test(pwd) || !/\d/.test(pwd)) {
      return { ok: false, error: 'Temporary password must be 8+ characters with a letter and a number.' };
    }
    var DB = getDB();
    var users = DB.getUsers();
    var idx = users.findIndex(function (u) { return u.id === userId; });
    if (idx === -1) return { ok: false, error: 'User not found.' };

    var derived = await hashPassword(pwd);
    users[idx].salt = derived.salt;
    users[idx].passwordHash = derived.hash;
    users[idx].hashAlgo = derived.algo;
    DB.saveUsers(users);

    // Also clear any brute-force lockout for that user
    var attempts = DB.getAttemptsMap();
    delete attempts[normalizeEmail(users[idx].email)];
    DB.saveAttemptsMap(attempts);

    DB.addAuditEvent({
      color: 'gold',
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'password_reset',
      text: getRoleLabel('admin') + ' reset password for: ' + users[idx].email
    });

    return { ok: true };
  }

  /* Admin change user role (never demotes the last active Admin).
     Backend plug-in point: PATCH /api/admin/users/:id/role. */
  function setUserRole(userId, role) {
    if (isBackendMode()) {
      return global.API.patch('/users/' + encodeURIComponent(userId) + '/role', {
        role: String(role || '').toLowerCase()
      }).then(function (res) {
        if (!res.ok) return { ok: false, error: (res.error && res.error.message) || 'Failed to update role.' };
        return { ok: true, user: res.data.user };
      });
    }
    var actor = requireAdminActor();
    var normalized = String(role || '').toLowerCase();
    if (VALID_ROLES.indexOf(normalized) === -1) {
      return { ok: false, error: 'Invalid role.' };
    }
    if (actor.userId === userId && normalized !== 'admin') {
      return { ok: false, error: 'You cannot demote your own active ' + getRoleLabel('admin') + ' account.' };
    }
    var DB = getDB();
    var users = DB.getUsers();
    var idx = users.findIndex(function (u) { return u.id === userId; });
    if (idx === -1) return { ok: false, error: 'User not found.' };

    if (users[idx].role === 'admin' && normalized !== 'admin') {
      var activeAdmins = users.filter(function (u) { return u && u.role === 'admin' && u.active !== false; });
      if (activeAdmins.length <= 1) {
        return { ok: false, error: 'Cannot remove the Admin role from the last active Admin.' };
      }
    }

    var oldRole = users[idx].role;
    users[idx].role = normalized;
    DB.saveUsers(users);

    DB.addAuditEvent({
      color: 'gold',
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'role_changed',
      text: 'Changed role for ' + users[idx].email + ' from ' + getRoleLabel(oldRole) + ' to ' + getRoleLabel(normalized)
    });

    return { ok: true, user: toPublicUser(users[idx]) };
  }

  /* ---------------- IDLE TIMEOUT & CROSS-TAB LOGOUT ---------------- */

  function refreshActivityTimestamp(pingServer) {
    var now = Date.now();
    _idleLastActivity = now;
    _idleWarnShown = false;
    removeIdleWarningModal();
    if (isBackendMode()) {
      if (pingServer) {
        global.API.get('/auth/me', { redirectOn401: false }).then(function (res) {
          if (res.ok && res.data && res.data.user) {
            setSessionFromServer(res.data.user, res.data.user.ngo || null);
          }
        });
      }
      return;
    }
    var DB = getDB();
    var rec = DB.getSessionRecord();
    if (rec && rec.session) {
      rec.session.lastActivityAt = now;
      DB.saveSessionRecord(rec.session, rec.persistent);
    }
  }

  function showIdleWarningModal(remainingSec) {
    var modal = global.document.getElementById('authIdleWarningModal');
    if (!modal) {
      modal = global.document.createElement('div');
      modal.id = 'authIdleWarningModal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'authIdleWarnTitle');
      modal.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,24,19,0.62);display:flex;align-items:center;justify-content:center;padding:16px;';
      modal.innerHTML =
        '<div style="background:var(--surface,#fff);color:var(--ink,#1B231E);border:1px solid var(--line,#D3DBCC);border-radius:14px;max-width:410px;width:100%;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,0.28);font-family:var(--font-body,sans-serif);">' +
          '<h3 id="authIdleWarnTitle" style="margin:0 0 8px;font-family:var(--font-display,Georgia,serif);font-size:1.25rem;">Session Expiring Soon</h3>' +
          '<p style="margin:0 0 18px;font-size:0.93rem;color:var(--ink-soft,#566259);">You will be logged out in <strong id="authIdleWarnSec">' + remainingSec + 's</strong> due to inactivity. Stay signed in?</p>' +
          '<div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">' +
            '<button type="button" id="authIdleLogoutBtn" style="padding:9px 14px;border-radius:8px;border:1px solid var(--line,#D3DBCC);background:transparent;color:inherit;font-weight:600;cursor:pointer;">Logout</button>' +
            '<button type="button" id="authIdleStayBtn" style="padding:9px 16px;border-radius:8px;border:0;background:#1F5C4E;color:#fff;font-weight:700;cursor:pointer;">Stay Signed In</button>' +
          '</div>' +
        '</div>';
      global.document.body.appendChild(modal);
      global.document.getElementById('authIdleStayBtn').addEventListener('click', function () {
        refreshActivityTimestamp(true);
      });
      global.document.getElementById('authIdleLogoutBtn').addEventListener('click', function () {
        logout({ reason: 'manual' });
      });
    } else {
      var secEl = global.document.getElementById('authIdleWarnSec');
      if (secEl) secEl.textContent = remainingSec + 's';
    }
  }

  function removeIdleWarningModal() {
    if (!global.document) return;
    var modal = global.document.getElementById('authIdleWarningModal');
    if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
  }

  function startIdleMonitor() {
    if (_idleMonitorActive || !global.document) return;
    _idleMonitorActive = true;

    var lastThrottledReset = 0;
    function onUserActivity() {
      var now = Date.now();
      // While warning is showing, require clicking "Stay Signed In" so accidental scroll does not silently dismiss
      if (_idleWarnShown) return;
      if (now - lastThrottledReset > 4000) {
        lastThrottledReset = now;
        refreshActivityTimestamp();
      }
    }

    ['click', 'keydown', 'scroll'].forEach(function (evName) {
      global.addEventListener(evName, onUserActivity, { passive: true });
    });

    global.setInterval(function () {
      if (isBackendMode()) {
        if (!_memSession) return;
        var bLimit = getIdleLimitMs(_memSession.role);
        var bRemaining = bLimit - (Date.now() - _idleLastActivity);
        if (bRemaining <= 0) {
          logout({ reason: 'idle' });
          return;
        }
        if (bRemaining <= IDLE_WARN_MS) {
          _idleWarnShown = true;
          showIdleWarningModal(Math.max(1, Math.ceil(bRemaining / 1000)));
        }
        return;
      }

      var DB = getDB();
      var rec = DB.getSessionRecord();
      if (!rec || !rec.session) return;
      var sess = rec.session;
      var limit = getIdleLimitMs(sess.role);
      var lastAct = Math.max(_idleLastActivity, sess.lastActivityAt || 0);
      var elapsed = Date.now() - lastAct;
      var remaining = limit - elapsed;

      if (remaining <= 0) {
        DB.addAuditEvent({
          color: 'gold',
          actorEmail: sess.email,
          actorRole: sess.role,
          action: 'idle_logout',
          text: 'Auto-logged out after idle timeout: ' + sess.email
        });
        logout({ reason: 'idle' });
        return;
      }

      if (remaining <= IDLE_WARN_MS) {
        _idleWarnShown = true;
        showIdleWarningModal(Math.max(1, Math.ceil(remaining / 1000)));
      }
    }, 5000);
  }

  /* Listen to localStorage changes so logging out in one tab logs out all open tabs. */
  function startMultiTabSync() {
    if (_storageListenerAttached || !global.addEventListener) return;
    _storageListenerAttached = true;

    if (_authChannel) {
      _authChannel.onmessage = function (ev) {
        var msg = ev && ev.data;
        if (!msg) return;
        if (msg.type === 'logout') {
          setSessionFromServer(null, null);
          var pageB = (global.location.pathname || '').split('/').pop().toLowerCase();
          if (PAGE_ACCESS.hasOwnProperty(pageB)) {
            global.location.replace('login.html?reason=logged_out');
          }
        } else if (msg.type === 'login' && isBackendMode()) {
          init(true);
        }
      };
    }

    global.addEventListener('storage', function (e) {
      if (isBackendMode()) return;
      var DB = getDB();
      if (!e) return;
      if (e.key === DB.KEYS.LOGOUT_SIGNAL || (e.key === DB.KEYS.SESSION && !e.newValue)) {
        // Session cleared in another tab — verify and redirect if currently on a protected page
        DB.remove(DB.KEYS.SESSION, true);
        var page = (global.location.pathname || '').split('/').pop().toLowerCase();
        if (PAGE_ACCESS.hasOwnProperty(page)) {
          global.location.replace('login.html?reason=logged_out');
        } else {
          // Public page: dispatch custom event so navbar updates immediately
          try {
            global.dispatchEvent(new CustomEvent('meddonate:authchange', { detail: { session: null } }));
          } catch (err) {}
        }
      } else if (e.key === DB.KEYS.SESSION || e.key === DB.KEYS.AUTH_USERS) {
        var curSess = getSession();
        if (!curSess) {
          var p = (global.location.pathname || '').split('/').pop().toLowerCase();
          if (PAGE_ACCESS.hasOwnProperty(p)) {
            global.location.replace('login.html');
          }
        }
        try {
          global.dispatchEvent(new CustomEvent('meddonate:authchange', { detail: { session: curSess } }));
        } catch (err) {}
      }
    });
  }

  function consumeAccessDeniedNotice() {
    if (!global.location || !global.location.search) return;
    if (global.location.search.indexOf('denied=1') === -1) return;
    var showMsg = function () {
      var msg = 'You do not have access to that page';
      if (global.MedDonateSite && typeof global.MedDonateSite.siteToast === 'function') {
        global.MedDonateSite.siteToast(msg, 'error');
      } else if (typeof global.showToast === 'function') {
        global.showToast(msg, 'red');
      } else {
        var toastEl = global.document.createElement('div');
        toastEl.textContent = msg;
        toastEl.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:99999;background:#B3452F;color:#fff;padding:12px 18px;border-radius:10px;font-weight:600;box-shadow:0 10px 25px rgba(0,0,0,0.2);';
        global.document.body.appendChild(toastEl);
        setTimeout(function () { if (toastEl.parentNode) toastEl.parentNode.removeChild(toastEl); }, 3500);
      }
      if (global.history && global.history.replaceState) {
        var clean = global.location.pathname + global.location.hash;
        global.history.replaceState(null, '', clean);
      }
    };
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', showMsg);
    } else {
      setTimeout(showMsg, 120);
    }
  }

  /* ---------------- ONE-TIME ROLE CLARITY MIGRATION ---------------- */

  var _migratedRoleAccounts = [];

  /* Migrate accounts registered by NGOs (ngoId present and != 'ngo-demo-001')
     from legacy role 'admin' to 'ngo'. Keeps seeded Admin account as 'admin'.
     Backed up in memory so any failure restores the previous users list cleanly. */
  function runRoleClarityMigration() {
    var DB;
    try { DB = getDB(); } catch (e) { return []; }
    if (!DB.KEYS || !DB.KEYS.ROLE_CLARITY_MIGRATED) return [];
    if (DB.get(DB.KEYS.ROLE_CLARITY_MIGRATED, false)) return _migratedRoleAccounts;

    var users = DB.getUsers();
    if (!Array.isArray(users) || !users.length) {
      DB.save(DB.KEYS.ROLE_CLARITY_MIGRATED, true);
      return [];
    }

    var backupUsers = JSON.parse(JSON.stringify(users));
    var migratedList = [];
    try {
      var changed = false;
      users.forEach(function (u) {
        if (!u) return;
        var emailNorm = normalizeEmail(u.email);
        // Keep seeded Admin account strictly role:'admin' and detach from single sample NGO
        if (u.id === 'usr-demo-admin' || emailNorm === normalizeEmail(DEMO_ACCOUNTS.admin.email)) {
          u.role = 'admin';
          if (u.ngoId) {
            delete u.ngoId;
            changed = true;
          }
          return;
        }
        // Any NGO-registered account pointing to an NGO other than sample NGO becomes role:'ngo'
        if (u.role === 'admin' && u.ngoId && u.ngoId !== 'ngo-demo-001') {
          u.role = 'ngo';
          changed = true;
          migratedList.push({ id: u.id, email: u.email, ngoId: u.ngoId, from: 'admin', to: 'ngo' });
          DB.addAuditEvent({
            color: 'blue',
            actorEmail: 'system',
            actorRole: 'system',
            action: 'role_clarity_migration',
            text: 'Migrated NGO account ' + u.email + ' (NGO ' + u.ngoId + ') from role "admin" to "ngo".'
          });
        }
      });
      if (changed) {
        DB.saveUsers(users);
        // Sync active session if the currently signed-in user's role migrated
        var curSess = getSession();
        if (curSess && migratedList.some(function (m) { return m.id === curSess.userId; })) {
          curSess.role = 'ngo';
          saveSession(curSess, !!curSess.remember);
        }
      }
      DB.save(DB.KEYS.ROLE_CLARITY_MIGRATED, true);
      _migratedRoleAccounts = migratedList;
      return migratedList;
    } catch (err) {
      // Restore snapshot on any failure
      DB.saveUsers(backupUsers);
      return [];
    }
  }

  /* ---------------- NGO ACCOUNT REGISTRATION ---------------- */

  /* Register a new NGO account (role:'ngo', linked to an NGO id).
     Function name registerNgoOperator preserved for compatibility.
     input: { name, email, phone, password, ngoId }
     Backend plug-in point: POST /api/ngo/register. */
  async function registerNgoOperator(input) {
    if (!isCryptoAvailable()) {
      return { ok: false, error: 'Secure password hashing requires HTTPS or localhost.' };
    }
    var seedRes = await ensureSeeded();
    if (!seedRes.ok) return seedRes;

    var name     = String((input && input.name)     || '').trim();
    var email    = normalizeEmail(input && input.email);
    var phone    = String((input && input.phone)    || '').replace(/\D/g, '');
    var password = String((input && input.password) || '');
    var ngoId    = String((input && input.ngoId)    || '').trim();

    if (!name || name.length < 2)
      return { ok: false, error: 'Please enter your full name (at least 2 characters).' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))
      return { ok: false, error: 'Please enter a valid email address.' };
    if (!/^\d{10}$/.test(phone))
      return { ok: false, error: 'Please enter a valid 10-digit mobile number.' };
    if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password))
      return { ok: false, error: 'Password must be at least 8 characters with a letter and a number.' };
    if (!ngoId)
      return { ok: false, error: 'No NGO id provided.' };

    var DB = getDB();
    var users = DB.getUsers();
    if (users.some(function (u) { return normalizeEmail(u.email) === email; })) {
      return { ok: false, error: 'An account with this email already exists.' };
    }

    var derived = await hashPassword(password);
    var newUser = {
      id:           'usr-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100),
      name:         name,
      email:        email,
      phone:        phone,
      role:         'ngo',
      ngoId:        ngoId,
      active:       true,
      salt:         derived.salt,
      passwordHash: derived.hash,
      hashAlgo:     derived.algo,
      createdAt:    new Date().toISOString()
    };

    users.push(newUser);
    DB.saveUsers(users);

    DB.addAuditEvent({
      color:     'green',
      actorEmail: email,
      actorRole: 'ngo',
      action:    'ngo_account_registered',
      text:      'New NGO account registered: ' + name + ' (' + email + ') for NGO ' + ngoId
    });

    var sess = createSessionForUser(newUser, false);
    return { ok: true, session: sess, userId: newUser.id };
  }

  /* Determine the correct post-login portal for a session (NGO status-aware).
     Function name getPortalForOperator preserved for compatibility. */
  function getPortalForOperator(sess) {
    if (!sess) return 'login.html';
    if (sess.role === 'admin') return 'ngo-dashboard.html';
    if (sess.role !== 'ngo') return getPortalForRole(sess.role);
    if (!NGO_LOGIN_ENABLED) return 'login.html';
    try {
      var ngo = (sess && sess.ngo) || _memNgo || (!isBackendMode() ? getDB().getNgoForUser(sess.userId) : null);
      if (!ngo) return 'pending-approval.html'; // No NGO yet -> pending
      if (ngo.status === 'approved') return 'ngo-portal.html';
      return 'pending-approval.html?ngo=' + encodeURIComponent(ngo.id);
    } catch (e) {
      return 'pending-approval.html';
    }
  }

  /* ---------------- INITIALIZATION ---------------- */

  startMultiTabSync();
  if (!isBackendMode()) {
    runRoleClarityMigration();
    ensureSeeded();
    if (getSession()) {
      startIdleMonitor();
    }
  } else {
    init(false).then(function (sess) {
      if (sess) startIdleMonitor();
    });
  }

  /* Expose single global Auth object */
  global.Auth = {
    init: init,
    isBackendMode: isBackendMode,
    setSessionFromServer: setSessionFromServer,
    getCurrentNgo: function () { return _memNgo; },
    getCachedUser: function () { return _memUser; },
    updateCachedNgo: function (ngo) {
      _memNgo = ngo || null;
      if (_memSession) _memSession.ngo = _memNgo;
    },
    register: register,
    login: login,
    logout: logout,
    getSession: getSession,
    requireRole: requireRole,
    can: can,
    changePassword: changePassword,

    /* Admin-only management */
    listUsers: listUsers,
    createUser: createUser,
    setUserActive: setUserActive,
    resetPassword: resetPassword,
    setUserRole: setUserRole,

    /* Role config & helpers */
    DEMO_MODE: DEMO_MODE,
    NGO_LOGIN_ENABLED: NGO_LOGIN_ENABLED,
    DEMO_ACCOUNTS: DEMO_ACCOUNTS,
    ROLES: ROLES,
    PAGE_LABELS: PAGE_LABELS,
    getRoleConfig: getRoleConfig,
    getRoleLabel: getRoleLabel,
    getPageLabel: getPageLabel,
    getRequiredRoleForPage: getRequiredRoleForPage,
    verifyRoleMatch: verifyRoleMatch,
    ensureSeeded: ensureSeeded,
    isCryptoAvailable: isCryptoAvailable,
    getPortalForRole: getPortalForRole,
    isSafeRelativePage: isSafeRelativePage,
    canRoleVisitPage: canRoleVisitPage,
    registerNgoOperator: registerNgoOperator,
    getPortalForOperator: getPortalForOperator,
    getPortalForNgo: getPortalForOperator,
    getMigratedRoleAccounts: function () { return _migratedRoleAccounts.slice(); }
  };
})(window);
