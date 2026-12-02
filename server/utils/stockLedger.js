/* =====================================================================
   CONCURRENCY-SAFE STOCK LEDGER ENGINE (server/utils/stockLedger.js)
   Why no multi-document MongoDB transactions here?
   A standalone local MongoDB server does not support multi-document
   ACID transactions (those require a replica set — a single-node
   replica set can be enabled later if desired).
   Instead, every stock mutation stays race-safe and never goes negative
   using:
     1. Idempotency key uniqueness on append-only StockLedger.
     2. Conditional atomic findOneAndUpdate guards on InventoryItem
        ($expr checks totalStock - reservedStock >= qty).
     3. Writing the StockLedger entry BEFORE mutating the parent Request;
        if updating Request fails (e.g., concurrent status jump), we
        atomically reverse InventoryItem and append a compensating
        StockLedger entry so the ledger remains strictly append-only.
   ===================================================================== */
'use strict';

var crypto = require('crypto');
var models = require('../models');
var response = require('./response');

function cleanKey(str) {
  return String(str || '').trim().toLowerCase();
}

/* Adjust stock + append immutable StockLedger row atomically. */
async function applyStockMovement(opts) {
  var ngoObjId = opts.ngoId;
  var medicineName = String(opts.medicineName || '').trim();
  var nameLower = cleanKey(medicineName);
  var kind = opts.kind; // 'reserve' | 'release' | 'dispatch' | 'restock' | 'adjust'
  var qty = Math.max(0, Number(opts.qty) || 0);
  var held = Math.max(0, Number(opts.held) || 0);
  var idemKey = opts.idempotencyKey || ('op:' + kind + ':' + crypto.randomUUID());

  // 1. Check idempotency key first (safe retries without double-mutating)
  var existingLedger = await models.StockLedger.findOne({ idempotencyKey: idemKey });
  if (existingLedger) {
    var existingItem = await models.InventoryItem.findById(existingLedger.inventoryItemId);
    return { item: existingItem, ledger: existingLedger, duplicateRetry: true };
  }

  // Locate matching inventory catalog item in NGO scope
  var item = await models.InventoryItem.findOne({ ngoId: ngoObjId, nameLower: nameLower, retired: false });
  if (!item) {
    // Allow partial medicine match only if exact absent
    var candidates = await models.InventoryItem.find({ ngoId: ngoObjId, retired: false });
    item = candidates.find(function (c) {
      return c.nameLower.indexOf(nameLower) !== -1 || nameLower.indexOf(c.nameLower) !== -1;
    }) || null;
  }

  if (!item) {
    return { item: null, ledger: null, applied: 0, noCatalogItem: true };
  }

  var filter = { _id: item._id };
  var update = null;
  var deltaTotal = 0;
  var deltaReserved = 0;

  if (kind === 'reserve') {
    if (qty <= 0) return { item: item, ledger: null, applied: 0 };
    // Atomic condition: totalStock - reservedStock >= qty
    filter.$expr = { $gte: [{ $subtract: ['$totalStock', '$reservedStock'] }, qty] };
    update = { $inc: { reservedStock: qty } };
    deltaReserved = qty;
  } else if (kind === 'release') {
    var relAmt = Math.min(qty, held || qty);
    if (relAmt <= 0) return { item: item, ledger: null, applied: 0 };
    filter.reservedStock = { $gte: relAmt };
    update = { $inc: { reservedStock: -relAmt } };
    deltaReserved = -relAmt;
  } else if (kind === 'dispatch') {
    if (qty <= 0) return { item: item, ledger: null, applied: 0 };
    var releaseHeld = Math.min(held, qty);
    filter.totalStock = { $gte: qty };
    if (releaseHeld > 0) filter.reservedStock = { $gte: releaseHeld };
    // Also ensure post-dispatch totalStock - reservedStock never goes negative
    filter.$expr = {
      $gte: [
        { $subtract: ['$totalStock', qty] },
        { $subtract: ['$reservedStock', releaseHeld] }
      ]
    };
    update = { $inc: { totalStock: -qty, reservedStock: -releaseHeld } };
    deltaTotal = -qty;
    deltaReserved = -releaseHeld;
  } else if (kind === 'restock') {
    if (qty <= 0) return { item: item, ledger: null, applied: 0 };
    update = { $inc: { totalStock: qty } };
    deltaTotal = qty;
  } else if (kind === 'adjust') {
    var dTot = Number(opts.deltaTotal) || 0;
    if (dTot < 0) {
      filter.$expr = { $gte: [{ $subtract: [{ $add: ['$totalStock', dTot] }, '$reservedStock'] }, 0] };
    }
    update = { $inc: { totalStock: dTot } };
    deltaTotal = dTot;
  } else {
    throw response.AppError(400, 'INVALID_LEDGER_KIND', 'Unsupported ledger movement kind');
  }

  var updatedItem = await models.InventoryItem.findOneAndUpdate(filter, update, { new: true });
  if (!updatedItem) {
    throw response.AppError(409, 'INSUFFICIENT_STOCK', 'Insufficient available stock for ' + item.name + ' (possible concurrent update)');
  }

  // Write append-only StockLedger entry BEFORE committing parent document change
  var ledgerDoc = await models.StockLedger.create({
    idempotencyKey: idemKey,
    ngoId: ngoObjId,
    inventoryItemId: updatedItem._id,
    medicineName: updatedItem.name,
    kind: kind,
    deltaTotal: deltaTotal,
    deltaReserved: deltaReserved,
    balanceTotalAfter: updatedItem.totalStock,
    balanceReservedAfter: updatedItem.reservedStock,
    requestId: opts.requestId || null,
    batchId: opts.batchId || null,
    actorId: opts.actorId || null,
    actorEmail: opts.actorEmail || 'system',
    note: opts.note || ''
  });

  return {
    item: updatedItem,
    ledger: ledgerDoc,
    applied: Math.abs(deltaReserved || deltaTotal),
    rollback: async function compensate(reasonNote) {
      await models.InventoryItem.findOneAndUpdate(
        { _id: updatedItem._id },
        { $inc: { totalStock: -deltaTotal, reservedStock: -deltaReserved } },
        { new: true }
      );
      var afterItem = await models.InventoryItem.findById(updatedItem._id);
      await models.StockLedger.create({
        idempotencyKey: idemKey + ':comp:' + crypto.randomUUID(),
        ngoId: ngoObjId,
        inventoryItemId: updatedItem._id,
        medicineName: updatedItem.name,
        kind: 'compensate',
        deltaTotal: -deltaTotal,
        deltaReserved: -deltaReserved,
        balanceTotalAfter: afterItem ? afterItem.totalStock : 0,
        balanceReservedAfter: afterItem ? afterItem.reservedStock : 0,
        requestId: opts.requestId || null,
        actorId: opts.actorId || null,
        actorEmail: opts.actorEmail || 'system',
        note: reasonNote || 'Compensating entry after parent update conflict'
      });
    }
  };
}

module.exports = {
  applyStockMovement: applyStockMovement
};
