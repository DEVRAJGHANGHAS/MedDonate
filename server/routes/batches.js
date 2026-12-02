/* =====================================================================
   BATCHES & QR CUSTODY ROUTES (server/routes/batches.js)
   - GET  /api/batches             Scoped batches (Admin/NGO; Donor sees own batches)
   - GET  /api/batches/:code       Single batch lookup (for tracker/QR view)
   - POST /api/batches             Create batch with atomic B-XXXX code
   - PATCH /api/batches/:code/status  Enforce BATCH_TRANSITIONS & append custody
   ===================================================================== */
'use strict';

var express = require('express');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var validation = require('../utils/validation');
var stateMachines = require('../utils/stateMachines');
var authMw = require('../middleware/auth');

var router = express.Router();

var createBatchSchema = z.object({
  batchCode: z.string().trim().max(40).optional(),
  ngoId: z.string().trim().max(64).optional(),
  medicine: z.string().trim().min(1).max(180),
  category: z.string().trim().max(80).optional().default('General'),
  quantity: z.number().int().min(1).max(100000),
  donor: z.string().trim().min(1).max(120),
  dateReceived: z.string().trim().max(30).optional(),
  expiry: z.string().trim().max(30).optional().default(''),
  camp: z.string().trim().max(120).optional().default('General Inventory')
}).strict();

var statusSchema = z.object({
  status: z.enum(['Received', 'In Stock', 'Dispatched', 'Delivered']),
  note: z.string().trim().max(300).optional().default('')
}).strict();

/* GET /api/batches */
router.get('/', authMw.authenticate, authMw.requireRole('donor', 'ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var pg = validation.parsePagination(req.query);
  var filter = {};

  if (req.user.role === 'donor') {
    filter.donorId = req.user._id;
  } else {
    var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, req.query.ngoId);
    if (ngoObjId === '__nonexistent__') return response.sendOk(res, { items: [], total: 0, page: pg.page, limit: pg.limit });
    if (ngoObjId) filter.ngoId = ngoObjId;
  }

  if (req.query.status && req.query.status !== 'all') filter.status = req.query.status;

  var total = await models.Batch.countDocuments(filter);
  var docs = await models.Batch.find(filter)
    .populate('ngoId', 'legacyId name')
    .populate('donorId', 'legacyId name')
    .sort({ createdAt: -1 })
    .skip(pg.skip)
    .limit(pg.limit);

  return response.sendOk(res, { items: docs.map(function (b) { return b.toJSON(); }), total: total, page: pg.page, limit: pg.limit });
}));

/* GET /api/batches/:code */
router.get('/:code', authMw.authenticate, authMw.requireRole('donor', 'ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var code = String(req.params.code || '').toUpperCase();
  var batch = await models.Batch.findOne({ batchCode: code }).populate('ngoId', 'legacyId name').populate('donorId', 'legacyId name');
  if (!batch) return response.sendError(res, 404, 'BATCH_NOT_FOUND', 'Batch not found');

  if (req.user.role === 'donor') {
    // Donors may view only batches linked to their own userId or donations
    var ownsBatch = batch.donorId && String(batch.donorId._id || batch.donorId) === String(req.user._id);
    if (!ownsBatch) {
      var hasLinkedDonation = await models.Donation.exists({ donorId: req.user._id, batchCode: code });
      if (!hasLinkedDonation) return response.sendError(res, 403, 'FORBIDDEN', 'You can only view your own donated batches');
    }
  } else if (req.user.role === 'ngo') {
    var scopeNgo = await authMw.resolveTargetNgoObjectId(req.user);
    if (!scopeNgo || String(batch.ngoId._id || batch.ngoId) !== String(scopeNgo)) {
      return response.sendError(res, 403, 'FORBIDDEN', 'Batch belongs to another NGO');
    }
  }

  return response.sendOk(res, { batch: batch.toJSON() });
}));

/* POST /api/batches */
router.post('/', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, validation.validateBody(createBatchSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, b.ngoId);
  if (!ngoObjId || ngoObjId === '__nonexistent__') {
    var defNgo = await models.Ngo.findOne({ legacyId: 'ngo-demo-001' }) || await models.Ngo.findOne({ status: 'approved' });
    if (!defNgo) return response.sendError(res, 400, 'NGO_REQUIRED', 'Please select an approved NGO');
    ngoObjId = defNgo._id;
  }

  var batchCode = b.batchCode ? b.batchCode.toUpperCase() : ('B-' + await validation.nextSequence('batch_code', 1004));
  var recDate = b.dateReceived || new Date().toISOString().split('T')[0];

  var created = await models.Batch.create({
    batchCode: batchCode,
    ngoId: ngoObjId,
    medicine: b.medicine,
    category: b.category,
    quantity: b.quantity,
    donor: b.donor,
    dateReceived: recDate,
    expiry: b.expiry,
    camp: b.camp,
    status: 'Received',
    history: [{ status: 'Received', date: recDate, by: req.user.name }],
    custody: [{ status: 'Received', date: recDate, by: req.user.name, note: 'Batch registered' }]
  });

  await audit.recordAudit({
    color: 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    ngoId: ngoObjId,
    action: 'batch_created',
    text: 'Registered batch ' + created.batchCode + ' (' + created.medicine + ', ' + created.quantity + ' units)'
  });

  return response.sendOk(res, { batch: created.toJSON() }, 201);
}));

/* PATCH /api/batches/:code/status — Append custody event + mirror linked donations */
router.patch('/:code/status', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, validation.validateBody(statusSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var batch = await models.Batch.findOne({ batchCode: String(req.params.code || '').toUpperCase() });
  if (!batch) return response.sendError(res, 404, 'BATCH_NOT_FOUND', 'Batch not found');

  if (req.user.role === 'ngo') {
    var scopeNgo = await authMw.resolveTargetNgoObjectId(req.user);
    if (!scopeNgo || String(batch.ngoId) !== String(scopeNgo)) {
      return response.sendError(res, 403, 'FORBIDDEN', 'Batch belongs to another NGO');
    }
  }

  if (!stateMachines.canTransition(stateMachines.BATCH_TRANSITIONS, batch.status, b.status)) {
    return response.sendError(res, 409, 'INVALID_TRANSITION', 'Illegal batch transition: ' + batch.status + ' -> ' + b.status);
  }

  var today = new Date().toISOString().split('T')[0];
  batch.status = b.status;
  batch.history.push({ status: b.status, date: today, by: req.user.name });
  batch.custody.push({ status: b.status, date: today, by: req.user.name, note: b.note || ('Updated to ' + b.status) });
  await batch.save();

  // Mirror status on linked donations
  await models.Donation.updateMany(
    { batchCode: batch.batchCode, ngoId: batch.ngoId },
    { $set: { status: b.status } }
  );

  await audit.recordAudit({
    color: 'blue',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    ngoId: batch.ngoId,
    action: 'batch_status_updated',
    text: 'Batch ' + batch.batchCode + ' moved to ' + b.status
  });

  return response.sendOk(res, { batch: batch.toJSON() });
}));

module.exports = router;
