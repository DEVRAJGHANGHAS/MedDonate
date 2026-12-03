/* =====================================================================
   ADMIN USER MANAGEMENT ROUTES (server/routes/users.js)
   Admin-only endpoints to list accounts, create Admin/Volunteer/Donor
   accounts, enable/disable with mandatory reason, change roles, and reset
   temporary passwords while protecting self and last active Admin.
   ===================================================================== */
'use strict';

var express = require('express');
var bcrypt = require('bcryptjs');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var validation = require('../utils/validation');
var authMw = require('../middleware/auth');

var router = express.Router();
var BCRYPT_COST = 12;

router.use(authMw.authenticate, authMw.requireRole('admin'));

var createUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().max(20).optional().default(''),
  role: z.enum(['donor', 'ngo', 'volunteer', 'admin']).default('volunteer'),
  ngoId: z.string().trim().optional().default(''),
  password: z.string().min(8).max(128)
}).strict();

var statusSchema = z.object({
  active: z.boolean(),
  reason: z.string().trim().min(3, 'Please provide a reason (at least 3 characters)').max(500)
}).strict();

var roleSchema = z.object({
  role: z.enum(['donor', 'ngo', 'volunteer', 'admin'])
}).strict();

var resetPwdSchema = z.object({
  newPassword: z.string().min(8).max(128)
}).strict();

async function findUserByAnyId(idParam) {
  var query = /^[a-f0-9]{24}$/i.test(idParam)
    ? { $or: [{ _id: idParam }, { legacyId: idParam }] }
    : { legacyId: idParam };
  return models.User.findOne(query).populate('ngoId', 'legacyId name status');
}

/* GET /api/users */
router.get('/', response.asyncHandler(async function (req, res) {
  var pg = validation.parsePagination(req.query);
  var filter = {};
  if (req.query.role && ['donor', 'ngo', 'admin', 'volunteer'].indexOf(req.query.role) !== -1) {
    filter.role = req.query.role;
  }
  if (req.query.q) {
    var safeQ = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { name: new RegExp(safeQ, 'i') },
      { email: new RegExp(safeQ, 'i') }
    ];
  }

  var total = await models.User.countDocuments(filter);
  var users = await models.User.find(filter)
    .populate('ngoId', 'legacyId name status')
    .sort({ createdAt: -1 })
    .skip(pg.skip)
    .limit(pg.limit);

  var items = users.map(function (u) {
    var j = u.toJSON();
    if (u.ngoId && typeof u.ngoId === 'object') {
      j.ngoId = u.ngoId.legacyId || String(u.ngoId._id);
      j.ngoName = u.ngoId.name;
    }
    return j;
  });

  return response.sendOk(res, { items: items, total: total, page: pg.page, limit: pg.limit });
}));

/* POST /api/users — Admin creates Admin / Volunteer / Donor account */
router.post('/', validation.validateBody(createUserSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  if (!validation.validatePasswordComplexity(b.password)) {
    return response.sendError(res, 400, 'WEAK_PASSWORD', 'Password must be at least 8 characters with a letter and a number.');
  }
  var emailNorm = b.email.toLowerCase();
  if (await models.User.findOne({ email: emailNorm })) {
    return response.sendError(res, 409, 'EMAIL_EXISTS', 'An account with this email already exists.');
  }

  var ngoObjId = null;
  if (b.ngoId) {
    var ngoDoc = await models.Ngo.findOne({
      $or: [
        { legacyId: b.ngoId },
        (/^[a-f0-9]{24}$/i.test(b.ngoId) ? { _id: b.ngoId } : { _id: null })
      ]
    });
    if (!ngoDoc) return response.sendError(res, 400, 'INVALID_NGO', 'Specified ngoId does not exist.');
    ngoObjId = ngoDoc._id;
  }

  var hash = await bcrypt.hash(b.password, BCRYPT_COST);
  var created = await models.User.create({
    legacyId: 'usr-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100),
    name: b.name,
    email: emailNorm,
    phone: (b.phone || '').replace(/\D/g, ''),
    passwordHash: hash,
    role: b.role,
    ngoId: ngoObjId,
    active: true,
    status: 'active',
    mustChangePassword: true
  });

  await audit.recordAudit({
    color: 'blue',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: 'admin',
    ngoId: ngoObjId,
    action: 'user_created',
    text: 'Created ' + b.role + ' user: ' + created.email + ' (by ' + req.user.email + ')'
  });

  return response.sendOk(res, { user: created.toJSON() }, 201);
}));

/* PATCH /api/users/:id/status */
router.patch('/:id/status', validation.validateBody(statusSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var target = await findUserByAnyId(req.params.id);
  if (!target) return response.sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

  if (String(target._id) === String(req.user._id) && !b.active) {
    return response.sendError(res, 409, 'SELF_DISABLE_BLOCKED', 'You cannot disable your own active Admin account.');
  }

  if (!b.active && target.role === 'admin') {
    var activeAdmins = await models.User.countDocuments({ role: 'admin', active: true, status: 'active' });
    if (activeAdmins <= 1) {
      return response.sendError(res, 409, 'LAST_ADMIN_PROTECTED', 'Cannot disable the last active Admin account.');
    }
  }

  target.active = !!b.active;
  target.status = b.active ? 'active' : 'disabled';
  await target.save();

  await audit.recordAudit({
    color: b.active ? 'green' : 'red',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: 'admin',
    action: b.active ? 'user_enabled' : 'user_disabled',
    text: (b.active ? 'Enabled ' : 'Disabled ') + target.email + ' (Reason: ' + b.reason + ') by ' + req.user.email
  });

  return response.sendOk(res, { user: target.toJSON() });
}));

/* PATCH /api/users/:id/role */
router.patch('/:id/role', validation.validateBody(roleSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var target = await findUserByAnyId(req.params.id);
  if (!target) return response.sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

  if (String(target._id) === String(req.user._id) && b.role !== 'admin') {
    return response.sendError(res, 409, 'SELF_DEMOTE_BLOCKED', 'You cannot demote your own active Admin account.');
  }

  if (target.role === 'admin' && b.role !== 'admin') {
    var activeAdmins = await models.User.countDocuments({ role: 'admin', active: true, status: 'active' });
    if (activeAdmins <= 1) {
      return response.sendError(res, 409, 'LAST_ADMIN_PROTECTED', 'Cannot remove the Admin role from the last active Admin.');
    }
  }

  var prevRole = target.role;
  target.role = b.role;
  await target.save();

  await audit.recordAudit({
    color: 'blue',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: 'admin',
    action: 'user_role_changed',
    text: 'Changed role of ' + target.email + ' from ' + prevRole + ' to ' + b.role
  });

  return response.sendOk(res, { user: target.toJSON() });
}));

/* POST /api/users/:id/reset-password */
router.post('/:id/reset-password', validation.validateBody(resetPwdSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  if (!validation.validatePasswordComplexity(b.newPassword)) {
    return response.sendError(res, 400, 'WEAK_PASSWORD', 'Password must be at least 8 characters with a letter and a number.');
  }
  var target = await findUserByAnyId(req.params.id);
  if (!target) return response.sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

  target.passwordHash = await bcrypt.hash(b.newPassword, BCRYPT_COST);
  target.mustChangePassword = true;
  target.failedAttempts = 0;
  target.lockUntil = null;
  await target.save();

  await audit.recordAudit({
    color: 'gold',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: 'admin',
    action: 'password_reset',
    text: 'Admin ' + req.user.email + ' issued password reset for ' + target.email
  });

  return response.sendOk(res, { reset: true, email: target.email });
}));

module.exports = router;
