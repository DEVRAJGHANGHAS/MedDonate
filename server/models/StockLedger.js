/* =====================================================================
   APPEND-ONLY STOCK LEDGER MODEL (server/models/StockLedger.js)
   Immutable inventory movements. Updates and deletes are blocked at the
   model layer so balance history can always be audited and replayed.
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var stockLedgerSchema = new mongoose.Schema({
  idempotencyKey: { type: String, required: true, unique: true, trim: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', required: true, index: true },
  inventoryItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryItem', required: true, index: true },
  medicineName: { type: String, required: true, trim: true },
  kind: {
    type: String,
    required: true,
    enum: ['seed', 'restock', 'reserve', 'release', 'dispatch', 'retire', 'compensate', 'adjust']
  },
  deltaTotal: { type: Number, default: 0 },
  deltaReserved: { type: Number, default: 0 },
  balanceTotalAfter: { type: Number, required: true, min: 0 },
  balanceReservedAfter: { type: Number, required: true, min: 0 },
  requestId: { type: mongoose.Schema.Types.ObjectId, ref: 'Request', default: null },
  batchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Batch', default: null },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actorEmail: { type: String, trim: true, default: 'system' },
  note: { type: String, trim: true, default: '' }
}, {
  timestamps: { createdAt: true, updatedAt: false }
});

/* Enforce append-only semantics at Mongoose middleware level */
function rejectMutation() {
  throw new Error('StockLedger is append-only and cannot be updated or deleted');
}
['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete'].forEach(function (hook) {
  stockLedgerSchema.pre(hook, rejectMutation);
});

stockLedgerSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

module.exports = mongoose.model('StockLedger', stockLedgerSchema);
