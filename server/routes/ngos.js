/* =====================================================================
   NGO REGISTRATION, DIRECTORY & APPROVAL ROUTES (server/routes/ngos.js)
   - GET  /api/ngos/public      Approved NGOs safe public directory
   - POST /api/ngos/register    Multipart NGO registration + user creation
   - GET  /api/ngos             Admin: all NGOs; NGO: own NGO only
   - GET  /api/ngos/:id         Admin or owning NGO only
   - PATCH /api/ngos/:id/profile   Owning NGO only (Admin read-only preview)
   - POST /api/ngos/:id/resubmit   Owning NGO (needs_info/pending -> pending)
   - POST /api/ngos/:id/decision   Admin only state transition + reason
   ===================================================================== */
'use strict';

var express = require('express');
var bcrypt = require('bcryptjs');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var validation = require('../utils/validation');
var stateMachines = require('../utils/stateMachines');
var sse = require('../utils/sse');
var uploads = require('../utils/uploads');
var authMw = require('../middleware/auth');

var router = express.Router();
var BCRYPT_COST = 12;

var profileFieldsSchema = z.object({
  name: z.string().trim().min(2).max(180),
  category: z.string().trim().min(2).max(80),
  yearFounded: z.union([z.string(), z.number()]).transform(function (v) { return String(v).trim(); }),
  mission: z.string().trim().min(50, 'Mission statement must be at least 50 characters').max(2000),
  website: z.string().trim().max(300).optional().default(''),
  regType: z.string().trim().max(60).optional().default(''),
  regNumber: z.string().trim().max(80).optional().default(''),
  regYear: z.union([z.string(), z.number()]).optional().transform(function (v) { return v == null ? '' : String(v).trim(); }),
  state: z.string().trim().max(80).optional().default(''),
  pan: z.string().trim().max(20).optional().default(''),
  reg12A: z.string().trim().max(80).optional().default(''),
  reg80G: z.string().trim().max(80).optional().default(''),
  fcra: z.string().trim().max(80).optional().default(''),
  city: z.string().trim().min(2).max(100),
  locState: z.string().trim().max(80).optional().default(''),
  address: z.string().trim().min(3).max(300),
  pin: z.string().trim().regex(/^\d{6}$/, 'PIN must be 6 digits'),
  contactName: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\d{10}$/, 'Phone must be 10 digits'),
  email: z.string().trim().email().max(160),
  upiId: z.string().trim().max(100).optional().default(''),
  upiPayee: z.string().trim().max(120).optional().default(''),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional()
}).strict();

var registerNgoPayloadSchema = z.object({
  operatorName: z.string().trim().min(2).max(120),
  operatorEmail: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  profile: profileFieldsSchema
}).strict();

var decisionSchema = z.object({
  action: z.enum(['pending', 'under_review', 'needs_info', 'approved', 'rejected', 'suspended']),
  reason: z.string().trim().min(3, 'Please provide a decision reason (at least 3 characters)').max(600)
}).strict();

function slugify(str) {
  return String(str || 'ngo').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'ngo';
}

async function findNgoByAnyId(idParam) {
  var cond = /^[a-f0-9]{24}$/i.test(idParam)
    ? { $or: [{ _id: idParam }, { legacyId: idParam }] }
    : { legacyId: idParam };
  return models.Ngo.findOne(cond).populate('documents');
}

/* GET /api/ngos/public — Only public safe details for approved NGOs */
router.get('/public', response.asyncHandler(async function (req, res) {
  var ngos = await models.Ngo.find({ status: 'approved' }).sort({ name: 1 });
  var safeList = ngos.map(function (n) {
    return {
      id: n.legacyId || String(n._id),
      slug: n.slug,
      name: n.name,
      category: n.profile && n.profile.category,
      city: n.profile && n.profile.city,
      locState: n.profile && n.profile.locState,
      verificationLevel: n.verificationLevel,
      upiId: n.profile && n.profile.upiId,
      upiPayee: n.profile && n.profile.upiPayee
    };
  });
  return response.sendOk(res, { items: safeList });
}));

/* POST /api/ngos/register — Multipart NGO signup with verified uploads */
router.post(
  '/register',
  uploads.uploadMiddleware.fields([
    { name: 'regCert', maxCount: 1 },
    { name: 'authIdProof', maxCount: 1 },
    { name: 'addressProof', maxCount: 1 },
    { name: 'otherProof', maxCount: 1 }
  ]),
  response.asyncHandler(async function (req, res) {
    var rawPayload;
    try {
      rawPayload = typeof req.body.payload === 'string' ? JSON.parse(req.body.payload) : req.body;
    } catch (e) {
      return response.sendError(res, 400, 'INVALID_PAYLOAD', 'Invalid registration JSON payload');
    }

    var parsed = registerNgoPayloadSchema.safeParse(rawPayload);
    if (!parsed.success) {
      var issue = parsed.error.issues && parsed.error.issues[0];
      return response.sendError(res, 400, 'VALIDATION_ERROR', (issue && issue.path.join('.') + ': ' + issue.message) || 'Validation failed');
    }
    var data = parsed.data;
    if (!validation.validatePasswordComplexity(data.password)) {
      return response.sendError(res, 400, 'WEAK_PASSWORD', 'Password must be at least 8 characters and include a letter and a number.');
    }

    var emailNorm = data.operatorEmail.toLowerCase();
    if (await models.User.findOne({ email: emailNorm })) {
      return response.sendError(res, 409, 'EMAIL_EXISTS', 'An account with this email already exists.');
    }

    var filesMap = req.files || {};
    if (!filesMap.regCert || !filesMap.regCert[0] || !filesMap.authIdProof || !filesMap.authIdProof[0]) {
      return response.sendError(res, 400, 'DOCUMENTS_REQUIRED', 'Registration certificate and authorized person ID proof are required.');
    }

    var slotLabels = {
      regCert: 'Registration Certificate',
      authIdProof: 'Authorized Person ID Proof',
      addressProof: 'Address Proof',
      otherProof: 'Other Proof'
    };

    var persistedFiles = [];
    var docRecords = [];
    try {
      var slots = ['regCert', 'authIdProof', 'addressProof', 'otherProof'];
      for (var i = 0; i < slots.length; i++) {
        var slot = slots[i];
        var f = filesMap[slot] && filesMap[slot][0];
        if (!f) continue;
        var savedFile = await uploads.verifyAndPersistFile(f);
        persistedFiles.push({ storedName: savedFile.storedName, gridFsId: savedFile.gridFsId });
        docRecords.push(Object.assign({ slot: slot, slotLabel: slotLabels[slot] }, savedFile));
      }

      var hash = await bcrypt.hash(data.password, BCRYPT_COST);
      var newNgoLegacyId = 'ngo-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100);
      var uniqueSlug = slugify(data.profile.name) + '-' + Math.floor(100 + Math.random() * 900);

      // Compute risk flags (duplicate regNumber / phone / PAN)
      var riskFlags = [];
      if (data.profile.regNumber) {
        var dupReg = await models.Ngo.findOne({ 'profile.regNumber': data.profile.regNumber, status: { $ne: 'rejected' } });
        if (dupReg) riskFlags.push({ rule: 'dup_reg', text: 'Registration number matches another NGO on the platform.' });
      }
      var dupPhone = await models.Ngo.findOne({ 'profile.phone': data.profile.phone, status: { $ne: 'rejected' } });
      if (dupPhone) riskFlags.push({ rule: 'dup_phone', text: 'Phone number matches another NGO on the platform.' });

      var user = await models.User.create({
        legacyId: 'usr-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100),
        name: data.operatorName,
        email: emailNorm,
        phone: data.profile.phone,
        passwordHash: hash,
        role: 'ngo',
        active: true,
        status: 'active',
        lastLoginAt: new Date()
      });

      var ngo = await models.Ngo.create({
        legacyId: newNgoLegacyId,
        slug: uniqueSlug,
        name: data.profile.name,
        status: 'pending',
        submittedAt: new Date(),
        ownerUserId: user._id,
        profile: Object.assign({}, data.profile, {
          email: data.profile.email.toLowerCase(),
          pan: (data.profile.pan || '').toUpperCase()
        }),
        riskFlags: riskFlags,
        reviewHistory: [{
          date: new Date().toISOString(),
          by: emailNorm,
          action: 'submitted',
          reason: 'NGO registration application submitted.'
        }],
        verificationLevel: 'none'
      });

      var createdDocIds = [];
      for (var d = 0; d < docRecords.length; d++) {
        var rec = await models.Document.create(Object.assign({}, docRecords[d], {
          legacyId: 'doc-' + Date.now().toString(36) + '-' + d,
          ownerNgoId: ngo._id,
          uploadedBy: user._id
        }));
        createdDocIds.push(rec._id);
      }
      ngo.documents = createdDocIds;
      await ngo.save();

      user.ngoId = ngo._id;
      await user.save();

      await audit.recordAudit({
        color: 'green',
        actorId: user._id,
        actorEmail: user.email,
        actorRole: 'ngo',
        ngoId: ngo._id,
        action: 'ngo_submitted',
        text: 'New NGO registered: ' + ngo.name + ' (status: pending review)'
      });

      var token = authMw.signSessionToken(user, false);
      authMw.setSessionCookie(res, token, false);

      var populatedNgo = await models.Ngo.findById(ngo._id).populate('documents');
      return response.sendOk(res, { user: user.toJSON(), ngo: populatedNgo.toJSON() }, 201);
    } catch (err) {
      await uploads.removeStoredFiles(persistedFiles);
      throw err;
    }
  })
);

/* GET /api/ngos — Admin lists all NGOs; NGO sees own NGO only */
router.get('/', authMw.authenticate, authMw.requireRole('admin', 'ngo'), response.asyncHandler(async function (req, res) {
  var pg = validation.parsePagination(req.query);
  var filter = {};

  if (req.user.role === 'ngo') {
    var ownedId = req.user.ngoId || (await models.Ngo.findOne({ ownerUserId: req.user._id }).select('_id'));
    if (!ownedId) return response.sendOk(res, { items: [], total: 0, page: pg.page, limit: pg.limit });
    filter._id = ownedId._id || ownedId;
  } else {
    if (req.query.status && ['pending', 'under_review', 'needs_info', 'approved', 'rejected', 'suspended'].indexOf(req.query.status) !== -1) {
      filter.status = req.query.status;
    }
    if (req.query.q) {
      var safeQ = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: new RegExp(safeQ, 'i') },
        { 'profile.city': new RegExp(safeQ, 'i') },
        { 'profile.pan': new RegExp(safeQ, 'i') }
      ];
    }
  }

  var total = await models.Ngo.countDocuments(filter);
  var docs = await models.Ngo.find(filter)
    .populate('documents')
    .sort({ submittedAt: -1 })
    .skip(pg.skip)
    .limit(pg.limit);

  return response.sendOk(res, {
    items: docs.map(function (d) { return d.toJSON(); }),
    total: total,
    page: pg.page,
    limit: pg.limit
  });
}));

/* GET /api/ngos/:id */
router.get('/:id', authMw.authenticate, authMw.requireRole('admin', 'ngo'), response.asyncHandler(async function (req, res) {
  var ngo = await findNgoByAnyId(req.params.id);
  if (!ngo) return response.sendError(res, 404, 'NGO_NOT_FOUND', 'NGO not found');

  if (req.user.role === 'ngo') {
    var owns = (req.user.ngoId && String(req.user.ngoId) === String(ngo._id)) || String(ngo.ownerUserId) === String(req.user._id);
    if (!owns) return response.sendError(res, 403, 'FORBIDDEN', 'You can only view your own NGO');
  }

  return response.sendOk(res, { ngo: ngo.toJSON() });
}));

/* PATCH /api/ngos/:id/profile — Strictly own NGO edits only (Admin is read-only) */
router.patch('/:id/profile', authMw.authenticate, authMw.requireRole('ngo'), validation.validateBody(profileFieldsSchema), response.asyncHandler(async function (req, res) {
  var ngo = await findNgoByAnyId(req.params.id);
  if (!ngo) return response.sendError(res, 404, 'NGO_NOT_FOUND', 'NGO not found');

  var owns = (req.user.ngoId && String(req.user.ngoId) === String(ngo._id)) || String(ngo.ownerUserId) === String(req.user._id);
  if (!owns) return response.sendError(res, 403, 'FORBIDDEN', 'You can only edit your own NGO profile');

  var p = req.validatedBody;
  ngo.name = p.name;
  ngo.profile = Object.assign({}, ngo.profile ? ngo.profile.toObject() : {}, p, {
    email: p.email.toLowerCase(),
    pan: (p.pan || '').toUpperCase()
  });
  ngo.reviewHistory.unshift({
    date: new Date().toISOString(),
    by: req.user.email,
    action: 'Profile Updated',
    reason: 'Updated organisation details in NGO Workspace.'
  });
  await ngo.save();

  await audit.recordAudit({
    color: 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: 'ngo',
    ngoId: ngo._id,
    action: 'ngo_profile_updated',
    text: 'Updated profile for NGO "' + ngo.name + '"'
  });

  return response.sendOk(res, { ngo: ngo.toJSON() });
}));

/* POST /api/ngos/:id/resubmit — Owning NGO resubmits after needs_info */
router.post('/:id/resubmit', authMw.authenticate, authMw.requireRole('ngo'), response.asyncHandler(async function (req, res) {
  var ngo = await findNgoByAnyId(req.params.id);
  if (!ngo) return response.sendError(res, 404, 'NGO_NOT_FOUND', 'NGO not found');

  var owns = (req.user.ngoId && String(req.user.ngoId) === String(ngo._id)) || String(ngo.ownerUserId) === String(req.user._id);
  if (!owns) return response.sendError(res, 403, 'FORBIDDEN', 'You can only resubmit your own NGO');

  if (!stateMachines.canTransition(stateMachines.NGO_TRANSITIONS, ngo.status, 'pending')) {
    return response.sendError(res, 409, 'INVALID_TRANSITION', 'Cannot resubmit NGO from status "' + ngo.status + '"');
  }

  ngo.status = 'pending';
  ngo.reviewHistory.unshift({
    date: new Date().toISOString(),
    by: req.user.email,
    action: 'resubmitted',
    reason: 'NGO representative resubmitted application for Admin review.'
  });
  await ngo.save();

  await audit.recordAudit({
    color: 'blue',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: 'ngo',
    ngoId: ngo._id,
    action: 'ngo_resubmitted',
    text: 'NGO "' + ngo.name + '" resubmitted for review'
  });

  return response.sendOk(res, { ngo: ngo.toJSON() });
}));

/* POST /api/ngos/:id/decision — Admin approval/review/rejection/suspension */
router.post('/:id/decision', authMw.authenticate, authMw.requireRole('admin'), validation.validateBody(decisionSchema), response.asyncHandler(async function (req, res) {
  var ngo = await findNgoByAnyId(req.params.id);
  if (!ngo) return response.sendError(res, 404, 'NGO_NOT_FOUND', 'NGO not found');

  var b = req.validatedBody;
  if (!stateMachines.canTransition(stateMachines.NGO_TRANSITIONS, ngo.status, b.action)) {
    return response.sendError(res, 409, 'INVALID_TRANSITION', 'Illegal NGO status transition: ' + ngo.status + ' -> ' + b.action);
  }

  var actionLabels = {
    approved: 'Approved',
    under_review: 'Marked Under Review',
    needs_info: 'Requested More Info',
    rejected: 'Rejected',
    suspended: 'Suspended',
    pending: 'Returned to Pending'
  };

  var nowIso = new Date().toISOString();
  ngo.status = b.action;
  if (b.action === 'approved' || b.action === 'rejected' || b.action === 'suspended') {
    ngo.decidedAt = new Date();
  }
  if (b.action === 'approved' && ngo.verificationLevel !== 'trusted') {
    ngo.verificationLevel = 'verified';
  }
  if ((b.action === 'rejected' || b.action === 'suspended') && ngo.verificationLevel === 'verified') {
    ngo.verificationLevel = 'basic';
  }

  ngo.reviewHistory.unshift({
    date: nowIso,
    by: req.user.name + ' (Admin)',
    action: actionLabels[b.action] || b.action,
    reason: b.reason
  });
  ngo.messages.unshift({
    date: nowIso,
    from: req.user.name + ' (Admin)',
    text: '[' + (actionLabels[b.action] || b.action) + '] ' + b.reason
  });
  await ngo.save();

  var notif = await models.Notification.create({
    userId: ngo.ownerUserId,
    ngoId: ngo._id,
    type: b.action === 'approved' ? 'success' : 'warning',
    title: 'NGO Application Update',
    message: (actionLabels[b.action] || b.action) + ': ' + b.reason
  });

  sse.publishToUser(ngo.ownerUserId, 'ngo_status', {
    ngoId: ngo.legacyId || String(ngo._id),
    status: ngo.status,
    notification: notif.toJSON()
  });

  await audit.recordAudit({
    color: b.action === 'approved' ? 'green' : (b.action === 'rejected' || b.action === 'suspended' ? 'red' : 'blue'),
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: 'admin',
    ngoId: ngo._id,
    action: 'ngo_' + b.action,
    text: (actionLabels[b.action] || b.action) + ' NGO "' + ngo.name + '" — Reason: ' + b.reason
  });

  return response.sendOk(res, { ngo: ngo.toJSON() });
}));

module.exports = router;
