/* =====================================================================
   REQUEST MODEL (server/models/Request.js)
   Clinic medicine supply requests with reservation, SLA date & history.
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var reqHistorySchema = new mongoose.Schema({
  status: { type: String, required: true },
  date: { type: String, required: true },
  by: { type: String, default: '' },
  note: { type: String, default: '' }
}, { _id: false });

var requestSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, trim: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', required: true, index: true },
  medicine: { type: String, required: true, trim: true },
  category: { type: String, trim: true, default: 'General' },
  qty: { type: Number, required: true, min: 1 },
  area: { type: String, trim: true, default: '' },
  urgency: { type: String, enum: ['Critical', 'High', 'Medium', 'Low'], default: 'Medium' },
  requester: { type: String, required: true, trim: true },
  phone: { type: String, trim: true, default: '' },
  date: { type: String, trim: true, default: '' },
  isoDate: { type: String, trim: true, default: '' },
  status: {
    type: String,
    enum: ['Pending', 'Approved', 'Packed', 'Dispatched', 'Delivered', 'Rejected'],
    default: 'Pending',
    index: true
  },
  reservedQty: { type: Number, default: 0, min: 0 },
  reservedBatchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Batch', default: null },
  batchCode: { type: String, trim: true, default: '' },
  rejectReason: { type: String, trim: true, default: '' },
  reviewedBy: { type: String, trim: true, default: '' },
  reviewedAt: { type: Date, default: null },
  slaAt: { type: Date, default: null },
  history: { type: [reqHistorySchema], default: [] }
}, {
  timestamps: true
});

requestSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = isNaN(Number(ret.code)) ? ret.code : Number(ret.code);
    ret.batchId = ret.batchCode || '';
    if (ret.ngoId && typeof ret.ngoId === 'object' && ret.ngoId.legacyId) ret.ngoId = ret.ngoId.legacyId;
    else if (ret.ngoId) ret.ngoId = String(ret.ngoId);
    delete ret.code;
    delete ret.batchCode;
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

module.exports = mongoose.model('Request', requestSchema);
