/* =====================================================================
   DONOR MEDICINE LISTING MODEL (server/models/DonorListing.js)
   Mirrors scoped donor cards (meddonate_donations).
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var donorListingSchema = new mongoose.Schema({
  legacyId: { type: String, required: true, unique: true, trim: true },
  donorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  donorName: { type: String, trim: true, default: '' },
  name: { type: String, required: true, trim: true },
  medicineName: { type: String, trim: true, default: '' },
  category: { type: String, trim: true, default: 'General' },
  quantity: { type: String, trim: true, default: '' },
  batch: { type: String, trim: true, default: '' },
  expiry: { type: String, trim: true, default: '' },
  condition: { type: String, trim: true, default: '' },
  location: { type: String, trim: true, default: '' },
  phone: { type: String, trim: true, default: '' },
  notes: { type: String, trim: true, default: '' },
  frontPhoto: { type: String, default: '' },
  backPhoto: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'accepted', 'completed', 'rejected'], default: 'pending' },
  statusText: { type: String, trim: true, default: 'Pending NGO Review' },
  acceptedBy: { type: mongoose.Schema.Types.Mixed, default: null },
  listedDate: { type: String, trim: true, default: 'Just now' }
}, {
  timestamps: true
});

donorListingSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId || String(ret._id);
    if (ret.donorId && typeof ret.donorId === 'object' && ret.donorId.legacyId) ret.donorId = ret.donorId.legacyId;
    else if (ret.donorId) ret.donorId = String(ret.donorId);
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

module.exports = mongoose.model('DonorListing', donorListingSchema);
