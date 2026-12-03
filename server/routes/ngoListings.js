/* =====================================================================
   NGO INCOMING LISTINGS & CHAT ROUTES (server/routes/ngoListings.js)
   Scoped to approved NGO's ngoId or Admin filter.
   ===================================================================== */
'use strict';

var express = require('express');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var authMw = require('../middleware/auth');

var router = express.Router();

var statusActionSchema = z.object({
  status: z.enum(['accepted', 'rejected', 'pickedup']),
  reason: z.string().trim().max(300).optional().default('')
}).strict();

var chatMsgSchema = z.object({
  text: z.string().trim().min(1).max(600)
}).strict();

/* GET /api/ngo-listings */
router.get('/', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var filter = {};
  var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, req.query.ngoId);
  if (ngoObjId === '__nonexistent__') return response.sendOk(res, { items: [] });
  if (ngoObjId) filter.ngoId = ngoObjId;

  var docs = await models.NgoListing.find(filter).populate('ngoId', 'legacyId name').sort({ createdAt: -1 }).limit(100);
  return response.sendOk(res, { items: docs.map(function (d) { return d.toJSON(); }) });
}));

/* PATCH /api/ngo-listings/:id/status */
router.patch('/:id/status', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var parsed = statusActionSchema.safeParse(req.body || {});
  if (!parsed.success) return response.sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0].message);

  var filter = { legacyId: req.params.id };
  if (req.user.role === 'ngo') {
    filter.ngoId = await authMw.resolveTargetNgoObjectId(req.user);
  }

  var doc = await models.NgoListing.findOne(filter);
  if (!doc) return response.sendError(res, 404, 'LISTING_NOT_FOUND', 'Incoming listing not found');

  doc.status = parsed.data.status;
  if (parsed.data.reason) doc.rejectReason = parsed.data.reason;
  await doc.save();

  await audit.recordAudit({
    color: parsed.data.status === 'rejected' ? 'red' : 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    ngoId: doc.ngoId,
    action: 'listing_' + parsed.data.status,
    text: 'Listing ' + doc.legacyId + ' (' + doc.name + ') marked ' + parsed.data.status
  });

  return response.sendOk(res, { listing: doc.toJSON() });
}));

/* POST /api/ngo-listings/:id/chat */
router.post('/:id/chat', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var parsed = chatMsgSchema.safeParse(req.body || {});
  if (!parsed.success) return response.sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0].message);

  var filter = { legacyId: req.params.id };
  if (req.user.role === 'ngo') {
    filter.ngoId = await authMw.resolveTargetNgoObjectId(req.user);
  }

  var doc = await models.NgoListing.findOne(filter);
  if (!doc) return response.sendError(res, 404, 'LISTING_NOT_FOUND', 'Listing not found');

  doc.chat.push({
    sender: 'ngo',
    text: parsed.data.text,
    time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  });
  await doc.save();

  return response.sendOk(res, { listing: doc.toJSON() });
}));

module.exports = router;
