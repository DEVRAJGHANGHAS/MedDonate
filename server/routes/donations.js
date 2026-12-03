/* =====================================================================
   DONATIONS & RECEIPTS ROUTES (server/routes/donations.js)
   Scoped by role:
   - Donor: reads/creates ONLY own donations
   - NGO (approved): reads/manages ONLY own ngoId donations
   - Admin: reads/filters across NGOs, verifies donations, CSV export
   ===================================================================== */
'use strict';

var express = require('express');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var validation = require('../utils/validation');
var stateMachines = require('../utils/stateMachines');
var sse = require('../utils/sse');
var authMw = require('../middleware/auth');

var router = express.Router();

var createDonationSchema = z.object({
  id: z.string().trim().max(64).optional(),
  ngoId: z.string().trim().max(64).optional(),
  donorName: z.string().trim().min(1).max(120).optional(),
  type: z.enum(['Medicine']).optional().default('Medicine'),
  medicine: z.string().trim().min(1, 'Medicine name is required').max(180),
  quantity: z.union([z.string(), z.number()]).transform(function (v) { return String(v).trim(); }),
  units: z.number().int().min(1).max(100000).optional(),
  expiry: z.string().trim().max(30).optional().default(''),
  campaign: z.string().trim().max(120).optional().default('Rural Clinic Support'),
  date: z.string().trim().max(30).optional(),
  batchId: z.string().trim().max(40).optional().default(''),
  reference: z.string().trim().max(100).optional().default('')
}).strict();

function parseUnits(qtyStr, explicit) {
  if (typeof explicit === 'number' && !isNaN(explicit) && explicit > 0) return explicit;
  var m = String(qtyStr || '').match(/(\d+)/);
  return m ? Math.max(1, parseInt(m[1], 10)) : 10;
}

/* GET /api/donations */
router.get('/', authMw.authenticate, authMw.requireRole('donor', 'ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var pg = validation.parsePagination(req.query);
  var filter = {};

  if (req.user.role === 'donor') {
    filter.donorId = req.user._id;
  } else {
    var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, req.query.ngoId);
    if (ngoObjId === '__nonexistent__') {
      return response.sendOk(res, { items: [], total: 0, page: pg.page, limit: pg.limit });
    }
    if (ngoObjId) filter.ngoId = ngoObjId;
  }

  if (req.query.status && req.query.status !== 'all') filter.status = req.query.status;
  if (req.query.campaign && req.query.campaign !== 'all') filter.campaign = req.query.campaign;
  if (req.query.q) {
    var safeQ = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { legacyId: new RegExp(safeQ, 'i') },
      { donorName: new RegExp(safeQ, 'i') },
      { medicine: new RegExp(safeQ, 'i') },
      { receiptNo: new RegExp(safeQ, 'i') }
    ];
  }

  var total = await models.Donation.countDocuments(filter);
  var docs = await models.Donation.find(filter)
    .populate('ngoId', 'legacyId name')
    .populate('donorId', 'legacyId name')
    .sort({ createdAt: -1 })
    .skip(pg.skip)
    .limit(pg.limit);

  return response.sendOk(res, {
    items: docs.map(function (d) { return d.toJSON(); }),
    total: total,
    page: pg.page,
    limit: pg.limit
  });
}));

/* GET /api/donations/export.csv */
router.get('/export.csv', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var filter = {};
  var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, req.query.ngoId);
  if (ngoObjId === '__nonexistent__') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return res.send('ID,Date,Donor,Medicine,Units,Campaign,Status,ReceiptNo\n');
  }
  if (ngoObjId) filter.ngoId = ngoObjId;

  var rows = await models.Donation.find(filter).sort({ createdAt: -1 }).limit(1000);
  function csvCell(v) {
    var s = String(v == null ? '' : v).replace(/"/g, '""');
    return '"' + s + '"';
  }
  var lines = ['ID,Date,Donor,Medicine,Units,Campaign,Status,ReceiptNo'];
  rows.forEach(function (r) {
    var j = r.toJSON();
    lines.push([j.id, j.date, j.donorName, j.medicine, j.units, j.campaign, j.status, j.receiptNo || ''].map(csvCell).join(','));
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="meddonate-donations.csv"');
  return res.send(lines.join('\n'));
}));

/* POST /api/donations — Create medicine pledge/donation */
router.post('/', authMw.authenticate, authMw.requireRole('donor', 'ngo', 'admin'), authMw.requireApprovedNgo, validation.validateBody(createDonationSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var ngoObj = null;

  if (req.user.role === 'ngo') {
    ngoObj = await models.Ngo.findById(req.user.ngoId || (await models.Ngo.findOne({ ownerUserId: req.user._id }))._id);
  } else if (b.ngoId) {
    ngoObj = await models.Ngo.findOne({
      $or: [
        { legacyId: b.ngoId },
        (/^[a-f0-9]{24}$/i.test(b.ngoId) ? { _id: b.ngoId } : { _id: null })
      ],
      status: 'approved'
    });
  }
  if (!ngoObj) {
    ngoObj = await models.Ngo.findOne({ legacyId: 'ngo-demo-001', status: 'approved' }) ||
             await models.Ngo.findOne({ status: 'approved' });
  }
  if (!ngoObj) {
    return response.sendError(res, 400, 'NO_APPROVED_NGO', 'No approved NGO is available to assign this donation');
  }

  var donorId = req.user.role === 'donor' ? req.user._id : null;
  var donorName = req.user.role === 'donor' ? req.user.name : (b.donorName || 'Walk-in Donor');
  var legacyId = b.id || ('DON-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 900 + 100));

  var docPayload = {
    legacyId: legacyId,
    ngoId: ngoObj._id,
    donorId: donorId,
    donorName: donorName,
    type: 'Medicine',
    medicine: b.medicine,
    quantity: b.quantity,
    units: parseUnits(b.quantity, b.units),
    expiry: b.expiry,
    campaign: b.campaign,
    date: b.date || new Date().toISOString().split('T')[0],
    status: 'Received',
    batchCode: b.batchId || ''
  };
  if (b.reference) docPayload.reference = b.reference;

  var created = await models.Donation.create(docPayload);

  await audit.recordAudit({
    color: 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    ngoId: ngoObj._id,
    action: 'donation_created',
    text: 'Donation ' + created.legacyId + ': ' + created.medicine + ' (' + created.units + ' units)'
  });

  return response.sendOk(res, { donation: created.toJSON() }, 201);
}));

/* POST /api/donations/:id/verify — Verify receipt + atomic NGO-YYYY-NNNN number */
router.post('/:id/verify', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var idParam = req.params.id;
  var cond = /^[a-f0-9]{24}$/i.test(idParam)
    ? { $or: [{ _id: idParam }, { legacyId: idParam }] }
    : { legacyId: idParam };
  var d = await models.Donation.findOne(cond);
  if (!d) return response.sendError(res, 404, 'DONATION_NOT_FOUND', 'Donation not found');

  if (req.user.role === 'ngo') {
    var scopeNgoId = await authMw.resolveTargetNgoObjectId(req.user);
    if (!scopeNgoId || String(d.ngoId) !== String(scopeNgoId)) {
      return response.sendError(res, 403, 'FORBIDDEN', 'Cannot verify donations outside your NGO');
    }
  }

  var targetStatus = (d.type === 'Medicine' && d.batchCode) ? 'In Stock' : 'Verified';
  if (d.status === 'Received' && !stateMachines.canTransition(stateMachines.DONATION_TRANSITIONS, d.status, targetStatus)) {
    return response.sendError(res, 409, 'INVALID_TRANSITION', 'Cannot verify donation from status ' + d.status);
  }
  if (d.status === 'Received') d.status = targetStatus;

  if (!d.receiptNo) {
    var yr = (d.date && /^\d{4}/.test(d.date)) ? d.date.slice(0, 4) : String(new Date().getFullYear());
    var seq = await validation.nextSequence('receipt_' + yr, 0);
    d.receiptNo = 'NGO-' + yr + '-' + String(seq).padStart(4, '0');
  }
  d.verifiedBy = req.user.name + ' (' + (req.user.role === 'admin' ? 'Admin' : 'NGO') + ')';
  d.verifiedAt = new Date();
  await d.save();

  // Mirror linked batch Received -> In Stock if linked
  if (d.batchCode) {
    var batch = await models.Batch.findOne({ batchCode: d.batchCode.toUpperCase(), ngoId: d.ngoId });
    if (batch && batch.status === 'Received') {
      batch.status = 'In Stock';
      var today = new Date().toISOString().split('T')[0];
      batch.history.push({ status: 'In Stock', date: today, by: req.user.name });
      batch.custody.push({ status: 'In Stock', date: today, by: req.user.name, note: 'Verified linked donation ' + d.legacyId });
      await batch.save();
    }
  }

  if (d.donorId) {
    var notif = await models.Notification.create({
      userId: d.donorId,
      ngoId: d.ngoId,
      type: 'success',
      title: 'Donation Verified',
      message: 'Receipt ' + d.receiptNo + ' issued for ' + d.medicine
    });
    sse.publishToUser(d.donorId, 'donation_verified', { donationId: d.legacyId, receiptNo: d.receiptNo, notification: notif.toJSON() });
  }

  await audit.recordAudit({
    color: 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    ngoId: d.ngoId,
    action: 'donation_verified',
    text: 'Verified donation ' + d.legacyId + ' with receipt ' + d.receiptNo
  });

  return response.sendOk(res, { donation: d.toJSON(), receiptNo: d.receiptNo });
}));

module.exports = router;
