/* =====================================================================
   AUTH & RBAC MIDDLEWARE (server/middleware/auth.js)
   Reads signed JWT from httpOnly cookie, loads fresh User from MongoDB,
   verifies idle & absolute deadlines with sliding window refresh, and
   provides requireRole + requireApprovedNgo + NGO scope resolution.
   ===================================================================== */
'use strict';

var jwt = require('jsonwebtoken');
var config = require('../config');
var models = require('../models');
var response = require('../utils/response');

function signSessionToken(user, remember, absExpMs) {
  var now = Date.now();
  var ttlMs = remember ? config.rememberTtlMs : config.sessionTtlMs;
  var absExp = absExpMs || (now + ttlMs);
  var remainingSec = Math.max(1, Math.floor((absExp - now) / 1000));

  return jwt.sign({
    sub: String(user._id),
    role: user.role,
    remember: !!remember,
    absExp: absExp,
    lastAct: now
  }, config.jwtSecret, {
    expiresIn: remainingSec
  });
}

function setSessionCookie(res, token, remember) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: remember ? config.rememberTtlMs : undefined,
    path: '/'
  });
}

function clearSessionCookie(res) {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/'
  });
}

async function resolveAuthContext(req, res) {
  var token = req.cookies && req.cookies[config.cookieName];
  if (!token) return { errorStatus: 401, code: 'UNAUTHENTICATED', message: 'Authentication required' };

  var payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch (err) {
    clearSessionCookie(res);
    return { errorStatus: 401, code: 'SESSION_EXPIRED', message: 'Your session has expired. Please sign in again.' };
  }

  var now = Date.now();
  if (payload.absExp && now > payload.absExp) {
    clearSessionCookie(res);
    return { errorStatus: 401, code: 'SESSION_EXPIRED', message: 'Session expired. Please sign in again.' };
  }

  // Always load fresh User from MongoDB so role changes or disabling take effect immediately
  var user = await models.User.findById(payload.sub);
  if (!user) {
    clearSessionCookie(res);
    return { errorStatus: 401, code: 'UNAUTHENTICATED', message: 'Account not found' };
  }
  if (user.active === false || user.status === 'disabled') {
    clearSessionCookie(res);
    return { errorStatus: 403, code: 'ACCOUNT_DISABLED', message: 'Account disabled, contact the Admin' };
  }

  var idleLimit = user.role === 'admin' ? config.idleAdminMs : config.idleOtherMs;
  if (payload.lastAct && (now - payload.lastAct) > idleLimit) {
    clearSessionCookie(res);
    return { errorStatus: 401, code: 'IDLE_TIMEOUT', message: 'Signed out due to inactivity' };
  }

  // Sliding idle refresh (skip streaming SSE endpoint once opened)
  if (!res.headersSent && req.path !== '/events') {
    var refreshed = signSessionToken(user, !!payload.remember, payload.absExp);
    setSessionCookie(res, refreshed, !!payload.remember);
  }

  return { user: user, tokenPayload: payload };
}

async function authenticate(req, res, next) {
  try {
    var ctx = await resolveAuthContext(req, res);
    if (ctx.errorStatus) {
      return response.sendError(res, ctx.errorStatus, ctx.code, ctx.message);
    }
    req.user = ctx.user;
    req.authPayload = ctx.tokenPayload;
    return next();
  } catch (err) {
    return next(err);
  }
}

/* Optional auth for routes like /api/settings (public subset vs Admin view) */
async function optionalAuth(req, _res, next) {
  try {
    var token = req.cookies && req.cookies[config.cookieName];
    if (!token) return next();
    var payload = jwt.verify(token, config.jwtSecret);
    if (!payload || (payload.absExp && Date.now() > payload.absExp)) return next();
    var user = await models.User.findById(payload.sub);
    if (user && user.active !== false && user.status !== 'disabled') {
      var idleLimit = user.role === 'admin' ? config.idleAdminMs : config.idleOtherMs;
      if (!payload.lastAct || (Date.now() - payload.lastAct) <= idleLimit) {
        req.user = user;
      }
    }
  } catch (e) { /* treat invalid optional cookie as unauthenticated */ }
  return next();
}

function requireRole() {
  var allowed = Array.prototype.slice.call(arguments);
  return function roleGuard(req, res, next) {
    if (!req.user) {
      return response.sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required');
    }
    if (allowed.indexOf(req.user.role) === -1) {
      return response.sendError(res, 403, 'FORBIDDEN', 'You do not have permission to perform this action');
    }
    return next();
  };
}

/* Enforce NGO approval gate on protected operational endpoints for NGO accounts */
async function requireApprovedNgo(req, res, next) {
  try {
    if (!req.user) {
      return response.sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required');
    }
    if (req.user.role === 'admin') {
      return next();
    }
    if (req.user.role !== 'ngo') {
      return next();
    }
    var ngo = null;
    if (req.user.ngoId) ngo = await models.Ngo.findById(req.user.ngoId);
    if (!ngo) ngo = await models.Ngo.findOne({ ownerUserId: req.user._id });
    if (!ngo) {
      return response.sendError(res, 403, 'NGO_NOT_FOUND', 'No NGO registration linked to this account');
    }
    if (ngo.status === 'suspended') {
      return response.sendError(res, 403, 'NGO_SUSPENDED', 'Your NGO account has been suspended by the platform Admin');
    }
    if (ngo.status !== 'approved') {
      return response.sendError(res, 403, 'NGO_NOT_APPROVED', 'Your NGO must be approved before accessing this workspace');
    }
    req.userNgo = ngo;
    return next();
  } catch (err) {
    return next(err);
  }
}

/* Resolve NGO ObjectId filter strictly from authenticated user context:
   - NGO users are ALWAYS locked to their own ngoId (never trusting client ngoId!)
   - Admins may filter by ?ngoId=<legacyId|objectId> or null for All NGOs */
async function resolveTargetNgoObjectId(user, requestedNgoKey) {
  if (!user) return null;
  if (user.role === 'ngo') {
    if (user.ngoId) return user.ngoId;
    var owned = await models.Ngo.findOne({ ownerUserId: user._id }).select('_id');
    return owned ? owned._id : null;
  }
  if (!requestedNgoKey || requestedNgoKey === 'all') return null;
  var ngo = await models.Ngo.findOne({
    $or: [
      { legacyId: String(requestedNgoKey) },
      (/^[a-f0-9]{24}$/i.test(String(requestedNgoKey)) ? { _id: requestedNgoKey } : { _id: null })
    ]
  }).select('_id');
  return ngo ? ngo._id : '__nonexistent__';
}

module.exports = {
  signSessionToken: signSessionToken,
  setSessionCookie: setSessionCookie,
  clearSessionCookie: clearSessionCookie,
  authenticate: authenticate,
  optionalAuth: optionalAuth,
  requireRole: requireRole,
  requireApprovedNgo: requireApprovedNgo,
  resolveTargetNgoObjectId: resolveTargetNgoObjectId
};
