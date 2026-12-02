/* =====================================================================
   INVENTORY ITEM MODEL (server/models/InventoryItem.js)
   Catalog items scoped per NGO. Stock quantities stay synchronized with
   append-only StockLedger entries.
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var inventoryItemSchema = new mongoose.Schema({
  legacyId: { type: String, required: true, unique: true, trim: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', required: true, index: true },
  name: { type: String, required: true, trim: true },
  nameLower: { type: String, required: true, lowercase: true, trim: true },
  category: { type: String, trim: true, default: 'General' },
  totalStock: { type: Number, default: 0, min: 0 },
  reservedStock: { type: Number, default: 0, min: 0 },
  reorderThreshold: { type: Number, default: 20, min: 1 },
  expiry: { type: String, trim: true, default: '' },
  unit: { type: String, trim: true, default: 'units' },
  retired: { type: Boolean, default: false }
}, {
  timestamps: true
});

inventoryItemSchema.index({ ngoId: 1, nameLower: 1 }, { unique: true });

inventoryItemSchema.pre('validate', function (next) {
  if (this.name) this.nameLower = String(this.name).trim().toLowerCase();
  next();
});

inventoryItemSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId;
    if (ret.ngoId && typeof ret.ngoId === 'object' && ret.ngoId.legacyId) ret.ngoId = ret.ngoId.legacyId;
    else if (ret.ngoId) ret.ngoId = String(ret.ngoId);
    delete ret.nameLower;
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

module.exports = mongoose.model('InventoryItem', inventoryItemSchema);
