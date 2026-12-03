/* =====================================================================
   REQUEST PIPELINE & PUBLIC TRACKING ROUTES (server/routes/requests.js)
   - GET  /api/requests/track?code=&phone=  Rate-limited public tracking
   - GET  /api/requests/export.csv          CSV export (NGO/Admin)
   - GET  /api/requests                     Scoped list (Volunteer read-only)
   - POST /api/requests                     Create request (NGO/Admin)
   - POST /api/requests/:code/transition    Atomic transition + StockLedger
   ===================================================================== */
'use strict';

var crypto = require('crypto');
var express = require('express');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var validation = require('../utils/validation');
var stateMachines = require('../utils/stateMachines');
var stockLedger = require('../utils/stockLedger');
var authMw = require('../middleware/auth');

var router = express.Router();

var createRequestSchema = z.object({
  code: z.string().trim().max(40).optional(),
  ngoId: z.string().trim().max(64).optional(),
  medicine: z.string().trim().min(1).max(180),
  category: z.string().trim().max(80).optional().default('General'),
  qty: z.number().int().min(1).max(50000),
  area: z.string().trim().min(1).max(120),
  urgency: z.enum(['Critical', 'High', 'Medium', 'Low']).optional().default('Medium'),
  requester: z.string().trim().min(1).max(160),
  phone: z.string().trim().max(20).optional().default('')
}).strict();

var transitionSchema = z.object({
  status: z.enum(['Pending', 'Approved', 'Packed', 'Dispatched', 'Delivered', 'Rejected']),
  batchId: z.string().trim().max(40).optional().default(''),
  reason: z.string().trim().max(400).optional().default(''),
  note: z.string().trim().max(400).optional().default(''),
  idempotencyKey: z.string().trim().max(120).optional()
}).strict();

/* GET /api/requests/track — Public tracking by exact code + phone suffix/number */
router.get('/track', response.asyncHandler(async function (req, res) {
  var code = String(req.query.code || '').trim();
  var phone = String(req.query.phone || '').replace(/\D/g, '');
  if (!code || phone.length < 4) {
    return response.sendError(res, 404, 'REQUEST_NOT_FOUND', 'No request found');
  }

  var doc = await models.Request.findOne({ code: code }).populate('ngoId', 'name profile.city');
  if (!doc) {
    return response.sendError(res, 404, 'REQUEST_NOT_FOUND', 'No request found');
  }
  var docPhone = String(doc.phone || '').replace(/\D/g, '');
  var phoneMatch = docPhone && (docPhone === phone || docPhone.slice(-4) === phone.slice(-4));
  if (!phoneMatch) {
    return response.sendError(res, 404, 'REQUEST_NOT_FOUND', 'No request found');
  }

  return response.sendOk(res, {
    request: {
      id: doc.code,
      medicine: doc.medicine,
      qty: doc.qty,
      area: doc.area,
      urgency: doc.urgency,
      status: doc.status,
      ngoName: doc.ngoId ? doc.ngoId.name : '',
      date: doc.date,
      history: doc.history
    }
  });
}));

/* GET /api/requests/export.csv */
router.get('/export.csv', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var filter = {};
  var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, req.query.ngoId);
  if (ngoObjId === '__nonexistent__') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return res.send('Code,Medicine,Qty,Area,Urgency,Requester,Status,Date\n');
  }
  if (ngoObjId) filter.ngoId = ngoObjId;

  var rows = await models.Request.find(filter).sort({ createdAt: -1 }).limit(1000);
  function csvCell(v) {
    return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  }
  var lines = ['Code,Medicine,Qty,Area,Urgency,Requester,Status,Date'];
  rows.forEach(function (r) {
    var j = r.toJSON();
    lines.push([j.id, j.medicine, j.qty, j.area, j.urgency, j.requester, j.status, j.date || ''].map(csvCell).join(','));
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="meddonate-requests.csv"');
  return res.send(lines.join('\n'));
}));

/* GET /api/requests — Scoped list (Volunteer has read-only access) */
router.get('/', authMw.authenticate, authMw.requireRole('ngo', 'admin', 'volunteer'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var pg = validation.parsePagination(req.query);
  var filter = {};

  if (req.user.role === 'ngo') {
    var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user);
    if (!ngoObjId) return response.sendOk(res, { items: [], total: 0, page: pg.page, limit: pg.limit });
    filter.ngoId = ngoObjId;
  } else if (req.user.role === 'admin' && req.query.ngoId && req.query.ngoId !== 'all') {
    var targetId = await authMw.resolveTargetNgoObjectId(req.user, req.query.ngoId);
    if (targetId === '__nonexistent__') return response.sendOk(res, { items: [], total: 0, page: pg.page, limit: pg.limit });
    if (targetId) filter.ngoId = targetId;
  }

  if (req.query.status && req.query.status !== 'all') filter.status = req.query.status;
  if (req.query.urgency && req.query.urgency !== 'all') filter.urgency = req.query.urgency;
  if (req.query.q) {
    var safeQ = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { code: new RegExp(safeQ, 'i') },
      { medicine: new RegExp(safeQ, 'i') },
      { area: new RegExp(safeQ, 'i') },
      { requester: new RegExp(safeQ, 'i') }
    ];
  }

  var total = await models.Request.countDocuments(filter);
  var docs = await models.Request.find(filter)
    .populate('ngoId', 'legacyId name')
    .sort({ createdAt: -1 })
    .skip(pg.skip)
    .limit(pg.limit);

  return response.sendOk(res, { items: docs.map(function (d) { return d.toJSON(); }), total: total, page: pg.page, limit: pg.limit });
}));

/* POST /api/requests — Create new clinic request */
router.post('/', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, validation.validateBody(createRequestSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, b.ngoId);
  if (!ngoObjId || ngoObjId === '__nonexistent__') {
    var defNgo = await models.Ngo.findOne({ legacyId: 'ngo-demo-001' }) || await models.Ngo.findOne({ status: 'approved' });
    if (!defNgo) return response.sendError(res, 400, 'NGO_REQUIRED', 'No approved NGO specified');
    ngoObjId = defNgo._id;
  }

  var code = b.code || String(await validation.nextSequence('request_code', 9003));
  var today = new Date().toISOString().split('T')[0];

  var slaHours = b.urgency === 'Critical' ? 6 : (b.urgency === 'High' ? 24 : 72);
  var slaAt = new Date(Date.now() + slaHours * 3600000);

  var created = await models.Request.create({
    code: code,
    ngoId: ngoObjId,
    medicine: b.medicine,
    category: b.category,
    qty: b.qty,
    area: b.area,
    urgency: b.urgency,
    requester: b.requester,
    phone: b.phone.replace(/\D/g, ''),
    date: today,
    isoDate: today,
    status: 'Pending',
    slaAt: slaAt,
    history: [{ status: 'Pending', date: new Date().toISOString(), by: req.user.name, note: 'Request logged' }]
  });

  await audit.recordAudit({
    color: 'blue',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    ngoId: ngoObjId,
    action: 'request_created',
    text: 'Logged request ' + created.code + ' for ' + created.medicine + ' (' + created.qty + ' units)'
  });

  return response.sendOk(res, { request: created.toJSON() }, 201);
}));

/* POST /api/requests/:code/transition — Concurrency-safe pipeline step */
router.post('/:code/transition', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, validation.validateBody(transitionSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var reqDoc = await models.Request.findOne({ code: String(req.params.code) });
  if (!reqDoc) return response.sendError(res, 404, 'REQUEST_NOT_FOUND', 'Request not found');

  if (req.user.role === 'ngo') {
    var scopeNgo = await authMw.resolveTargetNgoObjectId(req.user);
    if (!scopeNgo || String(reqDoc.ngoId) !== String(scopeNgo)) {
      return response.sendError(res, 403, 'FORBIDDEN', 'Request belongs to another NGO');
    }
  }

  var prevStatus = reqDoc.status;
  if (!stateMachines.canTransition(stateMachines.REQUEST_TRANSITIONS, prevStatus, b.status)) {
    return response.sendError(res, 409, 'INVALID_TRANSITION', 'Illegal request transition: ' + prevStatus + ' -> ' + b.status);
  }

  var held = Number(reqDoc.reservedQty) || 0;
  var reqQty = Number(reqDoc.qty) || 0;
  var idemKey = b.idempotencyKey || ('req:' + reqDoc._id + ':' + prevStatus + '->' + b.status + ':' + crypto.randomUUID());

  // Determine stock movement needed BEFORE updating Request (write ledger first!)
  var movement = null;
  var nextReservedQty = held;

  if ((b.status === 'Approved' || b.status === 'Packed') && held === 0 && (prevStatus === 'Pending' || prevStatus === 'Rejected')) {
    movement = await stockLedger.applyStockMovement({
      ngoId: reqDoc.ngoId,
      medicineName: reqDoc.medicine,
      kind: 'reserve',
      qty: reqQty,
      idempotencyKey: idemKey,
      requestId: reqDoc._id,
      actorId: req.user._id,
      actorEmail: req.user.email,
      note: 'Reserved stock for request ' + reqDoc.code
    });
    if (movement && !movement.noCatalogItem) nextReservedQty = reqQty;
  } else if (b.status === 'Rejected' && held > 0) {
    movement = await stockLedger.applyStockMovement({
      ngoId: reqDoc.ngoId,
      medicineName: reqDoc.medicine,
      kind: 'release',
      qty: held,
      held: held,
      idempotencyKey: idemKey,
      requestId: reqDoc._id,
      actorId: req.user._id,
      actorEmail: req.user.email,
      note: 'Released stock on rejection of request ' + reqDoc.code
    });
    nextReservedQty = 0;
  } else if (b.status === 'Dispatched' && prevStatus !== 'Dispatched' && prevStatus !== 'Delivered') {
    movement = await stockLedger.applyStockMovement({
      ngoId: reqDoc.ngoId,
      medicineName: reqDoc.medicine,
      kind: 'dispatch',
      qty: reqQty,
      held: held,
      idempotencyKey: idemKey,
      requestId: reqDoc._id,
      actorId: req.user._id,
      actorEmail: req.user.email,
      note: 'Dispatched stock for request ' + reqDoc.code
    });
    nextReservedQty = 0;
  }

  // Update parent Request atomically expecting prevStatus so concurrent updates cannot both win
  var historyEntry = {
    status: b.status,
    date: new Date().toISOString(),
    by: req.user.name,
    note: b.note || (b.reason ? ('Reason: ' + b.reason) : ('Moved from ' + prevStatus + ' to ' + b.status))
  };

  var setFields = {
    status: b.status,
    reservedQty: nextReservedQty,
    reviewedBy: req.user.name,
    reviewedAt: new Date()
  };
  if (b.batchId) setFields.batchCode = b.batchId.toUpperCase();
  if (b.status === 'Rejected') {
    setFields.rejectReason = b.reason || reqDoc.rejectReason || '';
    setFields.reservedQty = 0;
  }

  var updatedReq;
  try {
    updatedReq = await models.Request.findOneAndUpdate(
      { _id: reqDoc._id, status: prevStatus },
      { $set: setFields, $push: { history: historyEntry } },
      { new: true }
    );
  } catch (err) {
    if (movement && typeof movement.rollback === 'function') {
      await movement.rollback('Rollback after Request update exception');
    }
    throw err;
  }

  if (!updatedReq) {
    // Another request won the race to transition this Request — compensate ledger cleanly!
    if (movement && typeof movement.rollback === 'function') {
      await movement.rollback('Compensating entry due to concurrent Request transition conflict');
    }
    return response.sendError(res, 409, 'CONCURRENT_CONFLICT', 'Request status changed concurrently; please refresh and retry');
  }

  await audit.recordAudit({
    color: b.status === 'Rejected' ? 'red' : 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    ngoId: reqDoc.ngoId,
    action: 'request_' + b.status.toLowerCase(),
    text: 'Request ' + reqDoc.code + ' moved ' + prevStatus + ' -> ' + b.status
  });

  return response.sendOk(res, { request: updatedReq.toJSON() });
}));

module.exports = router;
