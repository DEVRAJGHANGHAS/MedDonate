/* =====================================================================
   NGO ORGANIZATION MODEL (server/models/Ngo.js)
   Multi-tenant NGO records matching existing frontend "ngos" shape.
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var reviewHistorySchema = new mongoose.Schema({
  date: { type: String, required: true },
  by: { type: String, required: true, trim: true },
  action: { type: String, required: true, trim: true },
  reason: { type: String, default: '', trim: true }
}, { _id: false });

var messageSchema = new mongoose.Schema({
  date: { type: String, required: true },
  from: { type: String, required: true, trim: true },
  text: { type: String, required: true, trim: true }
}, { _id: false });

var riskFlagSchema = new mongoose.Schema({
  rule: { type: String, required: true },
  text: { type: String, required: true }
}, { _id: false });

var ngoSchema = new mongoose.Schema({
  legacyId: { type: String, trim: true, index: { unique: true, sparse: true } },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 180 },
  status: {
    type: String,
    enum: ['pending', 'under_review', 'needs_info', 'approved', 'rejected', 'suspended'],
    default: 'pending',
    index: true
  },
  submittedAt: { type: Date, default: Date.now },
  decidedAt: { type: Date, default: null },
  ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  profile: {
    name: { type: String, trim: true, default: '' },
    category: { type: String, trim: true, default: 'Medicine donation' },
    yearFounded: { type: String, trim: true, default: '' },
    mission: { type: String, trim: true, default: '' },
    website: { type: String, trim: true, default: '' },
    regType: { type: String, trim: true, default: '' },
    regNumber: { type: String, trim: true, default: '' },
    regYear: { type: String, trim: true, default: '' },
    state: { type: String, trim: true, default: '' },
    pan: { type: String, trim: true, uppercase: true, default: '' },
    reg12A: { type: String, trim: true, default: '' },
    reg80G: { type: String, trim: true, default: '' },
    fcra: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    locState: { type: String, trim: true, default: '' },
    address: { type: String, trim: true, default: '' },
    pin: { type: String, trim: true, default: '' },
    contactName: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    upiId: { type: String, trim: true, default: '' },
    upiPayee: { type: String, trim: true, default: '' },
    lat: { type: Number, default: null },
    lng: { type: Number, default: null }
  },
  documents: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Document' }],
  checklist: { type: mongoose.Schema.Types.Mixed, default: {} },
  riskFlags: { type: [riskFlagSchema], default: [] },
  reviewHistory: { type: [reviewHistorySchema], default: [] },
  messages: { type: [messageSchema], default: [] },
  verificationLevel: {
    type: String,
    enum: ['none', 'basic', 'verified', 'trusted'],
    default: 'none'
  }
}, {
  timestamps: true
});

ngoSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId || String(ret._id);
    if (ret.ownerUserId && typeof ret.ownerUserId === 'object' && ret.ownerUserId.legacyId) {
      ret.ownerUserId = ret.ownerUserId.legacyId;
    } else if (ret.ownerUserId) {
      ret.ownerUserId = String(ret.ownerUserId);
    }
    if (Array.isArray(ret.documents)) {
      var populatedMeta = [];
      ret.documents = ret.documents.map(function (d) {
        if (d && typeof d === 'object' && d.legacyId) {
          if (d.slot) {
            populatedMeta.push({
              id: d.legacyId,
              slot: d.slot,
              slotLabel: d.slotLabel || d.slot,
              originalName: d.originalName || '',
              mimeType: d.mime || d.mimeType || '',
              sizeBytes: d.size || d.sizeBytes || 0
            });
          }
          return d.legacyId;
        }
        return String(d);
      });
      if (populatedMeta.length) ret.documentMeta = populatedMeta;
    }
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

module.exports = mongoose.model('Ngo', ngoSchema);
