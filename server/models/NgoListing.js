/* =====================================================================
   NGO INCOMING LISTING MODEL (server/models/NgoListing.js)
   Mirrors meddonate_ngo_listings (scoped by ngoId, with pickup chat).
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var chatMsgSchema = new mongoose.Schema({
  sender: { type: String, required: true },
  text: { type: String, required: true },
  time: { type: String, required: true }
}, { _id: false });

var ngoListingSchema = new mongoose.Schema({
  legacyId: { type: String, required: true, trim: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', required: true, index: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, trim: true, default: 'General' },
  qty: { type: String, trim: true, default: '' },
  expiry: { type: String, trim: true, default: '' },
  donor: { type: String, trim: true, default: '' },
  phone: { type: String, trim: true, default: '' },
  city: { type: String, trim: true, default: '' },
  distance: { type: Number, default: 0 },
  frontImg: { type: String, default: '' },
  backImg: { type: String, default: '' },
  notes: { type: String, trim: true, default: '' },
  listedAt: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['new', 'accepted', 'rejected', 'pickedup'], default: 'new', index: true },
  rejectReason: { type: String, trim: true, default: '' },
  chat: { type: [chatMsgSchema], default: [] }
}, {
  timestamps: true
});

ngoListingSchema.index({ ngoId: 1, legacyId: 1 }, { unique: true });

ngoListingSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId || String(ret._id);
    if (ret.ngoId && typeof ret.ngoId === 'object' && ret.ngoId.legacyId) ret.ngoId = ret.ngoId.legacyId;
    else if (ret.ngoId) ret.ngoId = String(ret.ngoId);
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

module.exports = mongoose.model('NgoListing', ngoListingSchema);
