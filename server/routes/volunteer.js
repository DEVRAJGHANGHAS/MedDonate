/* =====================================================================
   VOLUNTEER SHIFTS & HOURS ROUTES (server/routes/volunteer.js)
   - GET  /api/volunteer/shifts         Shifts (Volunteer/Admin)
   - POST /api/volunteer/shifts/:id/toggle   Sign-up / cancel with capacity check
   - GET  /api/volunteer/hours          Logged hours (Volunteer own / Admin all)
   - POST /api/volunteer/hours          Log volunteer hours (Volunteer/Admin)
   - GET  /api/volunteer/roster         Volunteer roster (Admin/NGO)
   ===================================================================== */
'use strict';

var express = require('express');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var authMw = require('../middleware/auth');

var router = express.Router();

var hoursSchema = z.object({
  date: z.string().trim().min(4).max(30),
  activity: z.string().trim().min(2).max(160),
  hours: z.number().min(0.5).max(16),
  notes: z.string().trim().max(400).optional().default('')
}).strict();

router.get('/shifts', authMw.authenticate, authMw.requireRole('volunteer', 'admin'), response.asyncHandler(async function (_req, res) {
  var shifts = await models.VolunteerShift.find({}).populate('ngoId', 'legacyId name').sort({ date: 1 });
  return response.sendOk(res, { items: shifts.map(function (s) { return s.toJSON(); }) });
}));

router.post('/shifts/:id/toggle', authMw.authenticate, authMw.requireRole('volunteer', 'admin'), response.asyncHandler(async function (req, res) {
  var shift = await models.VolunteerShift.findOne({ legacyId: req.params.id });
  if (!shift) return response.sendError(res, 404, 'SHIFT_NOT_FOUND', 'Volunteer shift not found');

  var uid = req.user.legacyId || String(req.user._id);
  var already = (shift.signups || []).some(function (s) { return s.userId === uid; });

  if (already) {
    shift = await models.VolunteerShift.findOneAndUpdate(
      { _id: shift._id },
      { $pull: { signups: { userId: uid } } },
      { new: true }
    );
  } else {
    // Atomic capacity guard using $expr so concurrent signups cannot exceed maxSlots
    shift = await models.VolunteerShift.findOneAndUpdate(
      {
        _id: shift._id,
        'signups.userId': { $ne: uid },
        $expr: { $lt: [{ $size: '$signups' }, '$maxSlots'] }
      },
      { $push: { signups: { userId: uid, name: req.user.name, email: req.user.email } } },
      { new: true }
    );
    if (!shift) {
      return response.sendError(res, 409, 'SHIFT_FULL', 'No available slots left for this camp shift');
    }
  }

  await audit.recordAudit({
    color: already ? 'gold' : 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'volunteer_shift',
    text: req.user.name + (already ? ' cancelled shift ' : ' signed up for shift ') + shift.legacyId
  });

  return response.sendOk(res, { shift: shift.toJSON(), signedUp: !already });
}));

router.get('/hours', authMw.authenticate, authMw.requireRole('volunteer', 'admin'), response.asyncHandler(async function (req, res) {
  var filter = req.user.role === 'volunteer' ? { userId: req.user._id } : {};
  var list = await models.VolunteerHour.find(filter).sort({ date: -1, createdAt: -1 }).limit(100);
  return response.sendOk(res, { items: list.map(function (h) { return h.toJSON(); }) });
}));

router.post('/hours', authMw.authenticate, authMw.requireRole('volunteer', 'admin'), function (req, res, next) {
  var parsed = hoursSchema.safeParse(req.body || {});
  if (!parsed.success) return response.sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0].message);
  req.validatedBody = parsed.data;
  next();
}, response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var created = await models.VolunteerHour.create({
    legacyId: 'VH-' + Date.now().toString(36),
    userId: req.user._id,
    userLegacyId: req.user.legacyId || String(req.user._id),
    userName: req.user.name,
    date: b.date,
    activity: b.activity,
    hours: b.hours,
    notes: b.notes
  });

  await audit.recordAudit({
    color: 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'volunteer_hours',
    text: req.user.name + ' logged ' + b.hours + ' volunteer hrs (' + b.activity + ')'
  });

  return response.sendOk(res, { entry: created.toJSON() }, 201);
}));

router.get('/roster', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var filter = {};
  var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, req.query.ngoId);
  if (ngoObjId === '__nonexistent__') return response.sendOk(res, { items: [] });
  if (ngoObjId) filter.ngoId = ngoObjId;
  var docs = await models.VolunteerRecord.find(filter).populate('ngoId', 'legacyId name');
  return response.sendOk(res, { items: docs.map(function (v) { return v.toJSON(); }) });
}));

module.exports = router;
