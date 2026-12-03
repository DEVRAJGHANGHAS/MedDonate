/* =====================================================================
   VOLUNTEER MODELS (server/models/Volunteer.js)
   Stores volunteers, camp shifts with capacity signups, and logged hours.
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');

var volunteerRecordSchema = new mongoose.Schema({
  legacyId: { type: String, required: true, unique: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', required: true, index: true },
  name: { type: String, required: true, trim: true },
  phone: { type: String, trim: true, default: '' },
  area: { type: String, trim: true, default: '' },
  role: { type: String, trim: true, default: 'Courier Volunteer' },
  active: { type: Boolean, default: true }
}, { timestamps: true });

volunteerRecordSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId;
    if (ret.ngoId && ret.ngoId.legacyId) ret.ngoId = ret.ngoId.legacyId;
    else if (ret.ngoId) ret.ngoId = String(ret.ngoId);
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

var signupSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  name: { type: String, required: true },
  email: { type: String, default: '' }
}, { _id: false });

var volunteerShiftSchema = new mongoose.Schema({
  legacyId: { type: String, required: true, unique: true },
  ngoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ngo', required: true, index: true },
  title: { type: String, required: true, trim: true },
  date: { type: String, required: true },
  time: { type: String, default: '' },
  location: { type: String, default: '' },
  roleNeeded: { type: String, default: '' },
  maxSlots: { type: Number, required: true, min: 1 },
  signups: { type: [signupSchema], default: [] }
}, { timestamps: true });

volunteerShiftSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId;
    if (ret.ngoId && ret.ngoId.legacyId) ret.ngoId = ret.ngoId.legacyId;
    else if (ret.ngoId) ret.ngoId = String(ret.ngoId);
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

var volunteerHourSchema = new mongoose.Schema({
  legacyId: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  userLegacyId: { type: String, default: '' },
  userName: { type: String, required: true },
  date: { type: String, required: true },
  activity: { type: String, required: true, trim: true },
  hours: { type: Number, required: true, min: 0.5, max: 24 },
  notes: { type: String, trim: true, default: '' }
}, { timestamps: true });

volunteerHourSchema.set('toJSON', {
  transform: function (_doc, ret) {
    ret.id = ret.legacyId;
    ret.userId = ret.userLegacyId || String(ret.userId);
    delete ret.userLegacyId;
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

module.exports = {
  VolunteerRecord: mongoose.model('VolunteerRecord', volunteerRecordSchema),
  VolunteerShift: mongoose.model('VolunteerShift', volunteerShiftSchema),
  VolunteerHour: mongoose.model('VolunteerHour', volunteerHourSchema)
};
