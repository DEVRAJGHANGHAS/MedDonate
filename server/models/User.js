/* =====================================================================
   USER MODEL (server/models/User.js)
   Accounts for all roles (donor, ngo, admin, volunteer).
   toJSON transform removes passwordHash, failedAttempts, lockUntil.
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var userSchema = new mongoose.Schema({
  legacyId: { type: String, trim: true, index: { unique: true, sparse: true } },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, trim: true, default: '' },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['donor', 'ngo', 'admin', 'volunteer'], default: 'donor', index: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', default: null, index: true },
  active: { type: Boolean, default: true },
  status: { type: String, enum: ['active', 'disabled'], default: 'active' },
  failedAttempts: { type: Number, default: 0, min: 0 },
  lockUntil: { type: Date, default: null },
  lastLoginAt: { type: Date, default: null },
  mustChangePassword: { type: Boolean, default: false },
  profile: {
    firstName: { type: String, trim: true, default: '' },
    lastName: { type: String, trim: true, default: '' },
    dob: { type: String, trim: true, default: '' },
    age: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    region: { type: String, trim: true, default: '' },
    pincode: { type: String, trim: true, default: '' },
    gender: { type: String, trim: true, default: '' },
    photo: { type: String, default: '' }
  }
}, {
  timestamps: true
});

userSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId || String(ret._id);
    delete ret._id;
    delete ret.__v;
    delete ret.passwordHash;
    delete ret.failedAttempts;
    delete ret.lockUntil;
    return ret;
  }
});

module.exports = mongoose.model('User', userSchema);
