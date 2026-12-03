/* =====================================================================
   BATCH MODEL (server/models/Batch.js)
   QR-tracked medicine batches with custody & status history arrays.
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var batchHistorySchema = new mongoose.Schema({
  status: { type: String, required: true, enum: ['Received', 'In Stock', 'Dispatched', 'Delivered'] },
  date: { type: String, required: true },
  by: { type: String, default: '' }
}, { _id: false });

var custodyEventSchema = new mongoose.Schema({
  status: { type: String, required: true },
  date: { type: String, required: true },
  by: { type: String, required: true },
  note: { type: String, default: '' }
}, { _id: false });

var batchSchema = new mongoose.Schema({
  batchCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', required: true, index: true },
  donationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Donation', default: null },
  medicine: { type: String, required: true, trim: true },
  category: { type: String, trim: true, default: 'General' },
  quantity: { type: Number, required: true, min: 0 },
  donor: { type: String, required: true, trim: true },
  donorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  dateReceived: { type: String, required: true },
  expiry: { type: String, trim: true, default: '' },
  camp: { type: String, trim: true, default: '' },
  status: {
    type: String,
    enum: ['Received', 'In Stock', 'Dispatched', 'Delivered'],
    default: 'Received',
    index: true
  },
  history: { type: [batchHistorySchema], default: [] },
  custody: { type: [custodyEventSchema], default: [] }
}, {
  timestamps: true
});

batchSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.batchCode;
    if (ret.ngoId && typeof ret.ngoId === 'object' && ret.ngoId.legacyId) ret.ngoId = ret.ngoId.legacyId;
    else if (ret.ngoId) ret.ngoId = String(ret.ngoId);
    if (ret.donorId && typeof ret.donorId === 'object' && ret.donorId.legacyId) ret.donorId = ret.donorId.legacyId;
    else if (ret.donorId) ret.donorId = String(ret.donorId);
    delete ret.batchCode;
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

module.exports = mongoose.model('Batch', batchSchema);
