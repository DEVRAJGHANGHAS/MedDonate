/* =====================================================================
   DONATION & LISTING MODELS
   Donation (server/models/Donation.js): Verified medicine pledges & receipts.
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var donationHistorySchema = new mongoose.Schema({
  status: { type: String, required: true },
  date: { type: String, required: true },
  by: { type: String, default: '' },
  note: { type: String, default: '' }
}, { _id: false });

var donationSchema = new mongoose.Schema({
  legacyId: { type: String, required: true, unique: true, trim: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', required: true, index: true },
  donorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  donorName: { type: String, required: true, trim: true },
  type: { type: String, enum: ['Medicine'], default: 'Medicine' },
  medicine: { type: String, required: true, trim: true },
  quantity: { type: mongoose.Schema.Types.Mixed, default: 0 },
  units: { type: Number, default: 0, min: 0 },
  expiry: { type: String, trim: true, default: '' },
  campaign: { type: String, trim: true, default: 'General Drive' },
  date: { type: String, trim: true, default: '' },
  status: {
    type: String,
    enum: ['Received', 'Verified', 'In Stock', 'Dispatched', 'Delivered', 'Rejected'],
    default: 'Received',
    index: true
  },
  batchCode: { type: String, trim: true, default: '' },
  batchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Batch', default: null },
  receiptNo: { type: String, trim: true, index: { unique: true, sparse: true } },
  reference: { type: String, trim: true, index: { unique: true, sparse: true } },
  verifiedBy: { type: String, trim: true, default: '' },
  verifiedAt: { type: Date, default: null },
  thanked: { type: Boolean, default: false },
  history: { type: [donationHistorySchema], default: [] }
}, {
  timestamps: true
});

donationSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId || String(ret._id);
    ret.batchId = ret.batchCode || '';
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

module.exports = mongoose.model('Donation', donationSchema);
