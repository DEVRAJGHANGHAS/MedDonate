/* =====================================================================
   DOCUMENT METADATA MODEL (server/models/Document.js)
   Stores uploaded NGO verification document metadata (binary file stored
   on disk in UPLOAD_DIR outside public static folders).
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var documentSchema = new mongoose.Schema({
  legacyId: { type: String, trim: true, index: { unique: true, sparse: true } },
  ownerNgoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', default: null, index: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  slot: { type: String, required: true, trim: true },
  slotLabel: { type: String, trim: true, default: '' },
  originalName: { type: String, required: true, trim: true, maxlength: 255 },
  storedName: { type: String, required: true, unique: true },
  gridFsId: { type: mongoose.Schema.Types.ObjectId, default: null },
  mime: { type: String, required: true, enum: ['image/jpeg', 'image/png', 'application/pdf'] },
  size: { type: Number, required: true, min: 1 },
  uploadedAt: { type: Date, default: Date.now }
}, {
  timestamps: true
});

documentSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId || String(ret._id);
    ret.name = ret.originalName;
    ret.type = ret.mime;
    delete ret._id;
    delete ret.__v;
    delete ret.storedName; // never expose server filesystem file path/name
    return ret;
  }
});

module.exports = mongoose.model('Document', documentSchema);
