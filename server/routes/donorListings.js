/* =====================================================================
   DONOR MEDICINE LISTINGS ROUTES (server/routes/donorListings.js)
   Strictly scoped to the authenticated Donor's own listings (Admin read-only).
   ===================================================================== */
'use strict';

var express = require('express');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var authMw = require('../middleware/auth');

var router = express.Router();

var listingSchema = z.object({
  id: z.string().trim().max(64).optional(),
  name: z.string().trim().min(1).max(160),
  medicineName: z.string().trim().max(160).optional(),
  category: z.string().trim().max(80).optional().default('General'),
  quantity: z.string().trim().min(1).max(80),
  batch: z.string().trim().max(60).optional().default(''),
  expiry: z.string().trim().min(4).max(30),
  condition: z.string().trim().max(100).optional().default(''),
  location: z.string().trim().min(1).max(180),
  phone: z.string().trim().max(20).optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
  frontPhoto: z.string().max(400000).optional().default(''),
  backPhoto: z.string().max(400000).optional().default('')
}).strict();

/* GET /api/donor-listings */
router.get('/', authMw.authenticate, authMw.requireRole('donor', 'admin'), response.asyncHandler(async function (req, res) {
  var filter = req.user.role === 'donor' ? { donorId: req.user._id } : {};
  var items = await models.DonorListing.find(filter).populate('donorId', 'legacyId name').sort({ createdAt: -1 }).limit(100);
  return response.sendOk(res, { items: items.map(function (i) { return i.toJSON(); }) });
}));

/* POST /api/donor-listings */
router.post('/', authMw.authenticate, authMw.requireRole('donor', 'admin'), function (req, res, next) {
  var parsed = listingSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return response.sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0].message);
  }
  req.validatedBody = parsed.data;
  next();
}, response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var created = await models.DonorListing.create({
    legacyId: b.id || ('med-' + Date.now().toString(36)),
    donorId: req.user._id,
    donorName: req.user.name,
    name: b.name,
    medicineName: b.medicineName || b.name,
    category: b.category,
    quantity: b.quantity,
    batch: b.batch || 'Not provided',
    expiry: b.expiry,
    condition: b.condition,
    location: b.location,
    phone: b.phone,
    notes: b.notes,
    frontPhoto: b.frontPhoto,
    backPhoto: b.backPhoto,
    status: 'pending',
    statusText: 'Pending NGO Review',
    listedDate: new Date().toISOString().split('T')[0]
  });

  await audit.recordAudit({
    color: 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'donor_listing_created',
    text: 'Listed medicine "' + created.name + '" (' + created.quantity + ')'
  });

  return response.sendOk(res, { listing: created.toJSON() }, 201);
}));

/* DELETE /api/donor-listings/:id */
router.delete('/:id', authMw.authenticate, authMw.requireRole('donor', 'admin'), response.asyncHandler(async function (req, res) {
  var filter = { legacyId: req.params.id };
  if (req.user.role === 'donor') filter.donorId = req.user._id;
  var deleted = await models.DonorListing.findOneAndDelete(filter);
  if (!deleted) return response.sendError(res, 404, 'LISTING_NOT_FOUND', 'Listing not found or unauthorized');
  return response.sendOk(res, { deletedId: deleted.legacyId });
}));

module.exports = router;
