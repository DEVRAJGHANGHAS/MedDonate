/* =====================================================================
   INVENTORY CATALOG & READ-ONLY STOCK LEDGER ROUTES (server/routes/inventory.js)
   StockLedger is strictly append-only (no PUT/PATCH/DELETE routes).
   ===================================================================== */
'use strict';

var crypto = require('crypto');
var express = require('express');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var validation = require('../utils/validation');
var stockLedger = require('../utils/stockLedger');
var authMw = require('../middleware/auth');

var router = express.Router();

var upsertInvSchema = z.object({
  id: z.string().trim().max(40).optional(),
  ngoId: z.string().trim().max(64).optional(),
  name: z.string().trim().min(1).max(160),
  category: z.string().trim().max(80).optional().default('General'),
  totalStock: z.number().int().min(0).max(500000),
  reorderThreshold: z.number().int().min(1).max(100000).optional().default(20),
  expiry: z.string().trim().max(30).optional().default(''),
  unit: z.string().trim().max(40).optional().default('units')
}).strict();

/* GET /api/inventory */
router.get('/', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var pg = validation.parsePagination(req.query);
  var filter = {};
  var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, req.query.ngoId);
  if (ngoObjId === '__nonexistent__') return response.sendOk(res, { items: [], total: 0, page: pg.page, limit: pg.limit });
  if (ngoObjId) filter.ngoId = ngoObjId;

  var total = await models.InventoryItem.countDocuments(filter);
  var docs = await models.InventoryItem.find(filter)
    .populate('ngoId', 'legacyId name')
    .sort({ name: 1 })
    .skip(pg.skip)
    .limit(pg.limit);

  return response.sendOk(res, { items: docs.map(function (d) { return d.toJSON(); }), total: total, page: pg.page, limit: pg.limit });
}));

/* POST /api/inventory — Create or restock/edit inventory catalog item + StockLedger row */
router.post('/', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, validation.validateBody(upsertInvSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, b.ngoId);
  if (!ngoObjId || ngoObjId === '__nonexistent__') {
    var defNgo = await models.Ngo.findOne({ legacyId: 'ngo-demo-001' }) || await models.Ngo.findOne({ status: 'approved' });
    if (!defNgo) return response.sendError(res, 400, 'NGO_REQUIRED', 'No approved NGO found');
    ngoObjId = defNgo._id;
  }

  var existing = b.id
    ? await models.InventoryItem.findOne({ legacyId: b.id, ngoId: ngoObjId })
    : await models.InventoryItem.findOne({ ngoId: ngoObjId, nameLower: b.name.toLowerCase() });

  if (!existing) {
    var codeNum = await validation.nextSequence('inv_code', 105);
    var created = await models.InventoryItem.create({
      legacyId: b.id || ('INV-' + codeNum),
      ngoId: ngoObjId,
      name: b.name,
      category: b.category,
      totalStock: b.totalStock,
      reservedStock: 0,
      reorderThreshold: b.reorderThreshold,
      expiry: b.expiry,
      unit: b.unit
    });
    if (created.totalStock > 0) {
      await models.StockLedger.create({
        idempotencyKey: 'create:' + created._id + ':' + crypto.randomUUID(),
        ngoId: ngoObjId,
        inventoryItemId: created._id,
        medicineName: created.name,
        kind: 'restock',
        deltaTotal: created.totalStock,
        deltaReserved: 0,
        balanceTotalAfter: created.totalStock,
        balanceReservedAfter: 0,
        actorId: req.user._id,
        actorEmail: req.user.email,
        note: 'Added new catalog item'
      });
    }
    return response.sendOk(res, { item: created.toJSON() }, 201);
  }

  if (b.totalStock < existing.reservedStock) {
    return response.sendError(res, 409, 'BELOW_RESERVED', 'Total stock cannot be lower than reserved stock (' + existing.reservedStock + ')');
  }

  var deltaTotal = b.totalStock - existing.totalStock;
  if (deltaTotal !== 0) {
    await stockLedger.applyStockMovement({
      ngoId: ngoObjId,
      medicineName: existing.name,
      kind: 'adjust',
      deltaTotal: deltaTotal,
      idempotencyKey: 'adj:' + existing._id + ':' + crypto.randomUUID(),
      actorId: req.user._id,
      actorEmail: req.user.email,
      note: 'Manual catalog adjustment'
    });
  }

  existing = await models.InventoryItem.findByIdAndUpdate(
    existing._id,
    { $set: { category: b.category, reorderThreshold: b.reorderThreshold, expiry: b.expiry, unit: b.unit } },
    { new: true }
  );

  await audit.recordAudit({
    color: 'blue',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    ngoId: ngoObjId,
    action: 'inventory_updated',
    text: 'Updated inventory item ' + existing.name + ' (total: ' + existing.totalStock + ')'
  });

  return response.sendOk(res, { item: existing.toJSON() });
}));

/* PATCH /api/inventory/:id/retire */
router.patch('/:id/retire', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var filter = { legacyId: req.params.id };
  if (req.user.role === 'ngo') filter.ngoId = await authMw.resolveTargetNgoObjectId(req.user);

  var item = await models.InventoryItem.findOne(filter);
  if (!item) return response.sendError(res, 404, 'ITEM_NOT_FOUND', 'Inventory item not found');
  if (item.reservedStock > 0) {
    return response.sendError(res, 409, 'HAS_RESERVED_STOCK', 'Cannot retire item with reserved stock (' + item.reservedStock + ')');
  }

  item.retired = !item.retired;
  await item.save();

  await models.StockLedger.create({
    idempotencyKey: 'retire:' + item._id + ':' + crypto.randomUUID(),
    ngoId: item.ngoId,
    inventoryItemId: item._id,
    medicineName: item.name,
    kind: 'retire',
    deltaTotal: 0,
    deltaReserved: 0,
    balanceTotalAfter: item.totalStock,
    balanceReservedAfter: item.reservedStock,
    actorId: req.user._id,
    actorEmail: req.user.email,
    note: item.retired ? 'Retired catalog item' : 'Restored catalog item'
  });

  return response.sendOk(res, { item: item.toJSON() });
}));

/* GET /api/inventory/:id/ledger — Read-only append-only ledger history */
router.get('/:id/ledger', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var filter = { legacyId: req.params.id };
  if (req.user.role === 'ngo') filter.ngoId = await authMw.resolveTargetNgoObjectId(req.user);
  var item = await models.InventoryItem.findOne(filter);
  if (!item) return response.sendError(res, 404, 'ITEM_NOT_FOUND', 'Inventory item not found');

  var entries = await models.StockLedger.find({ inventoryItemId: item._id }).sort({ createdAt: -1 }).limit(100);
  return response.sendOk(res, { items: entries.map(function (e) { return e.toJSON(); }) });
}));

module.exports = router;
