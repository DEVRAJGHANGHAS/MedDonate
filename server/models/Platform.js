/* =====================================================================
   AUDIT LOG (append-only), NOTIFICATIONS, SETTINGS & COUNTERS
   (server/models/Platform.js)
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

/* 1. Append-only Audit Log */
var auditLogSchema = new mongoose.Schema({
  legacyId: { type: String, trim: true, index: { unique: true, sparse: true } },
  time: { type: Date, default: Date.now, index: true },
  color: { type: String, enum: ['blue', 'green', 'red', 'gold', 'amber'], default: 'blue' },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actorEmail: { type: String, trim: true, default: '' },
  actorRole: { type: String, trim: true, default: '' },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', default: null, index: true },
  action: { type: String, required: true, trim: true, index: true },
  text: { type: String, trim: true, default: '' }
}, {
  timestamps: { createdAt: true, updatedAt: false }
});

function rejectAuditMutation() {
  throw new Error('AuditLog is append-only and cannot be updated or deleted');
}
['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete'].forEach(function (hook) {
  auditLogSchema.pre(hook, rejectAuditMutation);
});

auditLogSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId || String(ret._id);
    if (ret.time instanceof Date) ret.time = ret.time.toISOString();
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

/* 2. Per-user Notifications */
var notificationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', default: null },
  type: { type: String, trim: true, default: 'info' },
  title: { type: String, required: true, trim: true },
  message: { type: String, required: true, trim: true },
  read: { type: Boolean, default: false }
}, { timestamps: true });

notificationSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

/* 3. Single Platform Settings document */
var settingsSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'platform' },
  ngoName: { type: String, trim: true, default: 'MedDonate Community Health Foundation' },
  address: { type: String, trim: true, default: '42 Seva Marg, Green Park Extension, New Delhi - 110016' },
  phone: { type: String, trim: true, default: '+91 11 2685 4100' },
  email: { type: String, trim: true, default: 'receipts@meddonate.org' },
  registrationNo: { type: String, trim: true, default: '' },
  taxExemptionNo: { type: String, trim: true, default: '' },
  lowStockThreshold: { type: Number, default: 20, min: 1 },
  expiryWarningDays: { type: Number, default: 30, min: 1 },
  receiptFooterNote: { type: String, trim: true, default: 'Verified voluntary contribution for charitable community healthcare.' }
}, { timestamps: true });

settingsSchema.set('toJSON', {
  transform: function (_doc, ret) {
    delete ret.key;
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

/* 4. Atomic Sequence Counter for receipts & codes */
var counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 }
});

/* 5. Existing supporting collections: Beneficiaries, Contact Messages, Newsletter */
var beneficiarySchema = new mongoose.Schema({
  legacyId: { type: String, required: true, unique: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', required: true, index: true },
  campName: { type: String, required: true, trim: true },
  area: { type: String, trim: true, default: '' },
  peopleServed: { type: Number, default: 0, min: 0 },
  medicineType: { type: String, trim: true, default: '' },
  date: { type: String, trim: true, default: '' }
}, { timestamps: true });

beneficiarySchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId;
    if (ret.ngoId && ret.ngoId.legacyId) ret.ngoId = ret.ngoId.legacyId;
    else if (ret.ngoId) ret.ngoId = String(ret.ngoId);
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

var contactMsgSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, trim: true, lowercase: true },
  subject: { type: String, trim: true, default: '' },
  message: { type: String, required: true, trim: true }
}, { timestamps: true });

var newsletterSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, trim: true, lowercase: true }
}, { timestamps: true });

module.exports = {
  AuditLog: mongoose.model('AuditLog', auditLogSchema),
  Notification: mongoose.model('Notification', notificationSchema),
  Settings: mongoose.model('Settings', settingsSchema),
  Counter: mongoose.model('Counter', counterSchema),
  Beneficiary: mongoose.model('Beneficiary', beneficiarySchema),
  ContactMessage: mongoose.model('ContactMessage', contactMsgSchema),
  NewsletterSubscriber: mongoose.model('NewsletterSubscriber', newsletterSchema)
};
