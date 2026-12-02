/* =====================================================================
   AUTHENTICATION ROUTES (server/routes/auth.js)
   - POST /api/auth/register      (Donor only self-registration)
   - POST /api/auth/login         (Role-aware, DB lockout 5 attempts/5 min)
   - POST /api/auth/logout        (Clears cookie, logs audit)
   - GET  /api/auth/me            (Current authenticated user + linked NGO)
   - PUT  /api/auth/profile       (Update own donor/user profile fields)
   - POST /api/auth/change-password
   ===================================================================== */
'use strict';

var express = require('express');
var bcrypt = require('bcryptjs');
var jwt = require('jsonwebtoken');
var { z } = require('zod');

var config = require('../config');
var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var validation = require('../utils/validation');
var authMw = require('../middleware/auth');
var demoSeeds = require('../utils/demoSeeds');

var router = express.Router();
var BCRYPT_COST = 12;

var registerSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your full name (at least 2 characters)').max(120),
  email: z.string().trim().email('Please enter a valid email address').max(160),
  phone: z.string().trim().regex(/^\d{10}$/, 'Phone number must be 10 digits').optional().or(z.literal('')),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128)
}).strict();

var loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Please enter your password'),
  remember: z.boolean().optional(),
  requestedRole: z.enum(['donor', 'ngo', 'admin', 'volunteer']).optional()
}).strict();

var changePwdSchema = z.object({
  oldPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128)
}).strict();

var profileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  firstName: z.string().trim().max(60).optional(),
  lastName: z.string().trim().max(60).optional(),
  phone: z.string().trim().max(20).optional(),
  dob: z.string().trim().max(20).optional(),
  age: z.union([z.string(), z.number()]).optional(),
  city: z.string().trim().max(80).optional(),
  region: z.string().trim().max(80).optional(),
  pincode: z.string().trim().max(12).optional(),
  gender: z.string().trim().max(30).optional(),
  photo: z.string().max(400000).optional()
}).strict();

function roleMismatchArticle(label) {
  return /^([aeiou]|ngo)/i.test(String(label || '').trim()) ? 'an' : 'a';
}

function formatLockRemaining(lockUntilDate) {
  var diffMs = Math.max(0, lockUntilDate.getTime() - Date.now());
  var totalSec = Math.ceil(diffMs / 1000);
  var mins = Math.floor(totalSec / 60);
  var secs = totalSec % 60;
  return mins + ':' + (secs < 10 ? '0' + secs : secs);
}

async function applyFailedAttempt(user, action, logText) {
  var now = Date.now();
  var nextCount = (user.failedAttempts || 0) + 1;
  user.failedAttempts = nextCount;
  if (nextCount >= config.maxLoginAttempts) {
    user.lockUntil = new Date(now + config.lockoutMs);
  }
  await user.save();

  await audit.recordAudit({
    color: 'red',
    actorId: user._id,
    actorEmail: user.email,
    actorRole: user.role,
    ngoId: user.ngoId || null,
    action: action,
    text: logText + ' (attempt ' + nextCount + '/' + config.maxLoginAttempts + ')'
  });

  if (nextCount >= config.maxLoginAttempts && user.lockUntil) {
    await audit.recordAudit({
      color: 'red',
      actorId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      ngoId: user.ngoId || null,
      action: 'lockout',
      text: 'Account locked for 5 minutes: ' + user.email
    });
    return {
      locked: true,
      lockedUntil: user.lockUntil.getTime(),
      error: 'Too many failed attempts. Try again in 5 minutes.'
    };
  }
  return { locked: false };
}

async function serializeUserWithNgo(user) {
  var out = user.toJSON();
  var ngo = null;
  if (user.ngoId) {
    ngo = await models.Ngo.findById(user.ngoId);
  } else if (user.role === 'ngo') {
    ngo = await models.Ngo.findOne({ ownerUserId: user._id });
  }
  if (ngo) {
    out.ngoId = ngo.legacyId || String(ngo._id);
    out.ngo = ngo.toJSON();
  } else {
    delete out.ngoId;
  }
  return out;
}

/* POST /api/auth/register — Donor self-registration ONLY */
router.post('/register', validation.validateBody(registerSchema), response.asyncHandler(async function (req, res) {
  var body = req.validatedBody;
  if (!validation.validatePasswordComplexity(body.password)) {
    return response.sendError(res, 400, 'WEAK_PASSWORD', 'Password must be at least 8 characters and include a letter and a number.');
  }

  var emailNorm = body.email.toLowerCase();
  var existing = await models.User.findOne({ email: emailNorm });
  if (existing) {
    return response.sendError(res, 409, 'EMAIL_EXISTS', 'An account with this email already exists.');
  }

  var hash = await bcrypt.hash(body.password, BCRYPT_COST);
  var names = body.name.split(/\s+/);
  var user = await models.User.create({
    legacyId: 'usr-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100),
    name: body.name,
    email: emailNorm,
    phone: (body.phone || '').replace(/\D/g, ''),
    passwordHash: hash,
    role: 'donor',
    active: true,
    status: 'active',
    lastLoginAt: new Date(),
    profile: {
      firstName: names[0] || body.name,
      lastName: names.slice(1).join(' ')
    }
  });

  await audit.recordAudit({
    color: 'green',
    actorId: user._id,
    actorEmail: user.email,
    actorRole: 'donor',
    action: 'register',
    text: 'New Donor registered: ' + user.name + ' (' + user.email + ')'
  });

  var token = authMw.signSessionToken(user, false);
  authMw.setSessionCookie(res, token, false);

  return response.sendOk(res, { user: await serializeUserWithNgo(user) }, 201);
}));

/* POST /api/auth/login */
router.post('/login', validation.validateBody(loginSchema), response.asyncHandler(async function (req, res) {
  var body = req.validatedBody;
  var emailNorm = body.email.toLowerCase();
  var user = await models.User.findOne({ email: emailNorm });

  if (!user) {
    await audit.recordAudit({
      color: 'red',
      actorEmail: emailNorm,
      actorRole: body.requestedRole || 'unknown',
      action: 'login_failed',
      text: 'Failed sign-in attempt for unknown email ' + emailNorm
    });
    return response.sendError(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  // Check database lockout window
  if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
    return res.status(429).json({
      ok: false,
      error: {
        code: 'ACCOUNT_LOCKED',
        message: 'Too many attempts, try again in ' + formatLockRemaining(user.lockUntil),
        lockedUntil: user.lockUntil.getTime()
      }
    });
  } else if (user.lockUntil && user.lockUntil.getTime() <= Date.now()) {
    user.lockUntil = null;
    user.failedAttempts = 0;
  }

  var match = await bcrypt.compare(body.password, user.passwordHash);
  if (!match) {
    var failRes = await applyFailedAttempt(user, 'login_failed', 'Failed sign-in attempt for ' + user.email);
    if (failRes.locked) {
      return res.status(429).json({
        ok: false,
        error: { code: 'ACCOUNT_LOCKED', message: failRes.error, lockedUntil: failRes.lockedUntil }
      });
    }
    return response.sendError(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  if (user.active === false || user.status === 'disabled') {
    await audit.recordAudit({
      color: 'red',
      actorId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      ngoId: user.ngoId || null,
      action: 'disabled_login',
      text: 'Blocked login for disabled account: ' + user.email
    });
    return response.sendError(res, 403, 'ACCOUNT_DISABLED', 'Account disabled, contact the Admin');
  }

  // Verify chosen login role tab matches database role (counts toward lockout & audit log)
  if (body.requestedRole && body.requestedRole !== user.role) {
    var reqLabel = demoSeeds.ROLE_LABELS[body.requestedRole] || body.requestedRole;
    var roleFail = await applyFailedAttempt(
      user,
      'wrong_role_login',
      'Blocked sign-in: ' + user.email + ' (' + (demoSeeds.ROLE_LABELS[user.role] || user.role) + ') attempted ' + reqLabel + ' login'
    );
    if (roleFail.locked) {
      return res.status(429).json({
        ok: false,
        error: { code: 'ACCOUNT_LOCKED', message: roleFail.error, lockedUntil: roleFail.lockedUntil }
      });
    }
    return response.sendError(
      res,
      403,
      'ROLE_MISMATCH',
      'This account is not ' + roleMismatchArticle(reqLabel) + ' ' + reqLabel + ' account. Choose the correct option above.'
    );
  }

  // Clear failure counters and update login timestamp
  user.failedAttempts = 0;
  user.lockUntil = null;
  user.lastLoginAt = new Date();
  await user.save();

  await audit.recordAudit({
    color: 'green',
    actorId: user._id,
    actorEmail: user.email,
    actorRole: user.role,
    ngoId: user.ngoId || null,
    action: 'login_success',
    text: user.name + ' signed in as ' + (demoSeeds.ROLE_LABELS[user.role] || user.role)
  });

  var token = authMw.signSessionToken(user, !!body.remember);
  authMw.setSessionCookie(res, token, !!body.remember);

  return response.sendOk(res, { user: await serializeUserWithNgo(user) });
}));

/* POST /api/auth/logout */
router.post('/logout', response.asyncHandler(async function (req, res) {
  var token = req.cookies && req.cookies[config.cookieName];
  if (token) {
    try {
      var payload = jwt.verify(token, config.jwtSecret);
      var user = payload && payload.sub ? await models.User.findById(payload.sub) : null;
      if (user) {
        await audit.recordAudit({
          color: 'blue',
          actorId: user._id,
          actorEmail: user.email,
          actorRole: user.role,
          ngoId: user.ngoId || null,
          action: 'logout',
          text: user.name + ' signed out'
        });
      }
    } catch (e) { /* ignore expired/bad cookie during logout */ }
  }
  authMw.clearSessionCookie(res);
  return response.sendOk(res, { loggedOut: true });
}));

/* GET /api/auth/me */
router.get('/me', authMw.authenticate, response.asyncHandler(async function (req, res) {
  var userPayload = await serializeUserWithNgo(req.user);
  return response.sendOk(res, { user: userPayload });
}));

/* PUT /api/auth/profile — Update signed-in user's own profile (donor/personal fields) */
router.put('/profile', authMw.authenticate, validation.validateBody(profileSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var user = req.user;
  var prof = Object.assign({}, user.profile ? user.profile.toObject() : {});

  ['firstName', 'lastName', 'dob', 'city', 'region', 'pincode', 'gender', 'photo'].forEach(function (k) {
    if (b[k] !== undefined) prof[k] = b[k];
  });
  if (b.age !== undefined) prof.age = String(b.age);
  if (b.phone !== undefined) user.phone = String(b.phone).replace(/\D/g, '').slice(0, 15);

  if (b.name) {
    user.name = b.name;
  } else if (prof.firstName || prof.lastName) {
    user.name = [prof.firstName, prof.lastName].filter(Boolean).join(' ').trim() || user.name;
  }
  user.profile = prof;
  await user.save();

  await audit.recordAudit({
    color: 'blue',
    actorId: user._id,
    actorEmail: user.email,
    actorRole: user.role,
    ngoId: user.ngoId || null,
    action: 'profile_updated',
    text: 'Updated profile details for ' + user.email
  });

  return response.sendOk(res, { user: await serializeUserWithNgo(user) });
}));

/* POST /api/auth/change-password */
router.post('/change-password', authMw.authenticate, validation.validateBody(changePwdSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var user = req.user;

  var validOld = await bcrypt.compare(b.oldPassword, user.passwordHash);
  if (!validOld) {
    return response.sendError(res, 400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect.');
  }
  if (!validation.validatePasswordComplexity(b.newPassword)) {
    return response.sendError(res, 400, 'WEAK_PASSWORD', 'New password must be at least 8 characters and include a letter and a number.');
  }
  if (b.oldPassword === b.newPassword) {
    return response.sendError(res, 400, 'SAME_PASSWORD', 'New password must be different from your current password.');
  }

  user.passwordHash = await bcrypt.hash(b.newPassword, BCRYPT_COST);
  user.mustChangePassword = false;
  await user.save();

  await audit.recordAudit({
    color: 'green',
    actorId: user._id,
    actorEmail: user.email,
    actorRole: user.role,
    ngoId: user.ngoId || null,
    action: 'password_changed',
    text: 'Password updated for ' + user.email
  });

  return response.sendOk(res, { changed: true });
}));

module.exports = router;
