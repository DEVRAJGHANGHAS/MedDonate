/* =====================================================================
   PLATFORM ROUTES: SETTINGS, AUDIT LOG, NOTIFICATIONS, SSE, BACKUP & PUBLIC
   (server/routes/platform.js)
   ===================================================================== */
'use strict';

var express = require('express');
var { z } = require('zod');

var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var validation = require('../utils/validation');
var sse = require('../utils/sse');
var authMw = require('../middleware/auth');

var router = express.Router();

var settingsSchema = z.object({
  ngoName: z.string().trim().min(2).max(180).optional(),
  address: z.string().trim().max(300).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().max(160).optional(),
  registrationNo: z.string().trim().max(100).optional(),
  taxExemptionNo: z.string().trim().max(100).optional(),
  lowStockThreshold: z.number().int().min(1).max(10000).optional(),
  expiryWarningDays: z.number().int().min(1).max(365).optional(),
  receiptFooterNote: z.string().trim().max(400).optional()
}).strict();

var contactSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  subject: z.string().trim().max(160).optional().default(''),
  message: z.string().trim().min(5).max(2000)
}).strict();

var newsletterSchema = z.object({
  email: z.string().trim().email().max(160)
}).strict();

/* GET /api/settings — Everyone gets safe public subset; Admin gets full document */
router.get('/settings', authMw.optionalAuth, response.asyncHandler(async function (req, res) {
  var s = await models.Settings.findOne({ key: 'platform' });
  var data = s ? s.toJSON() : {
    ngoName: 'MedDonate Community Health Foundation',
    address: '42 Seva Marg, Green Park Extension, New Delhi - 110016',
    phone: '+91 11 2685 4100',
    email: 'receipts@meddonate.org',
    lowStockThreshold: 20,
    expiryWarningDays: 30,
    receiptFooterNote: 'Verified voluntary contribution for charitable community healthcare.'
  };

  if (req.user && req.user.role === 'admin') {
    return response.sendOk(res, { settings: data });
  }
  return response.sendOk(res, {
    settings: {
      ngoName: data.ngoName,
      email: data.email,
      lowStockThreshold: data.lowStockThreshold,
      expiryWarningDays: data.expiryWarningDays,
      receiptFooterNote: data.receiptFooterNote
    }
  });
}));

/* PUT /api/settings — Admin only */
router.put('/settings', authMw.authenticate, authMw.requireRole('admin'), validation.validateBody(settingsSchema), response.asyncHandler(async function (req, res) {
  var b = req.validatedBody;
  var updated = await models.Settings.findOneAndUpdate(
    { key: 'platform' },
    { $set: b },
    { upsert: true, new: true }
  );
  await audit.recordAudit({
    color: 'green',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: 'admin',
    action: 'settings_updated',
    text: 'Updated platform settings (Low stock threshold: ' + updated.lowStockThreshold + ', Expiry window: ' + updated.expiryWarningDays + ' days)'
  });
  return response.sendOk(res, { settings: updated.toJSON() });
}));

/* GET /api/audit — Append-only Audit Log (Admin only; no write/delete routes) */
router.get('/audit', authMw.authenticate, authMw.requireRole('admin'), response.asyncHandler(async function (req, res) {
  var pg = validation.parsePagination(req.query);
  var filter = {};
  if (req.query.action && req.query.action !== 'all') filter.action = req.query.action;
  if (req.query.q) {
    var safeQ = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { action: new RegExp(safeQ, 'i') },
      { actorEmail: new RegExp(safeQ, 'i') },
      { text: new RegExp(safeQ, 'i') }
    ];
  }
  var total = await models.AuditLog.countDocuments(filter);
  var rows = await models.AuditLog.find(filter).sort({ time: -1 }).skip(pg.skip).limit(pg.limit);
  return response.sendOk(res, { items: rows.map(function (r) { return r.toJSON(); }), total: total, page: pg.page, limit: pg.limit });
}));

/* GET /api/notifications — Per-user unread/recent alerts */
router.get('/notifications', authMw.authenticate, response.asyncHandler(async function (req, res) {
  var items = await models.Notification.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(30);
  return response.sendOk(res, { items: items.map(function (n) { return n.toJSON(); }) });
}));

router.post('/notifications/read', authMw.authenticate, response.asyncHandler(async function (req, res) {
  await models.Notification.updateMany({ userId: req.user._id, read: false }, { $set: { read: true } });
  return response.sendOk(res, { readAll: true });
}));

/* GET /api/events — Authenticated Server-Sent Events (SSE) stream */
router.get('/events', authMw.authenticate, function (req, res) {
  if (process.env.VERCEL === '1') {
    return response.sendError(res, 503, 'SSE_POLLING_FALLBACK', 'SSE disabled on serverless; client falls back to polling');
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  sse.addClient(req.user._id, res);
  sse.writeEvent(res, 'connected', { userId: req.user.legacyId || String(req.user._id), role: req.user.role });

  var heartbeat = setInterval(function () {
    try { res.write(':ping\n\n'); } catch (e) {}
  }, 25000);

  req.on('close', function () {
    clearInterval(heartbeat);
    sse.removeClient(req.user._id, res);
  });
});

/* GET /api/beneficiaries — Scoped read-only camp summary */
router.get('/beneficiaries', authMw.authenticate, authMw.requireRole('ngo', 'admin'), authMw.requireApprovedNgo, response.asyncHandler(async function (req, res) {
  var filter = {};
  var ngoObjId = await authMw.resolveTargetNgoObjectId(req.user, req.query.ngoId);
  if (ngoObjId === '__nonexistent__') return response.sendOk(res, { items: [] });
  if (ngoObjId) filter.ngoId = ngoObjId;
  var rows = await models.Beneficiary.find(filter).populate('ngoId', 'legacyId name');
  return response.sendOk(res, { items: rows.map(function (b) { return b.toJSON(); }) });
}));

/* GET /api/backup — Admin JSON export omitting passwordHash and uploaded documents */
router.get('/backup', authMw.authenticate, authMw.requireRole('admin'), response.asyncHandler(async function (req, res) {
  var ngos = await models.Ngo.find({});
  var users = await models.User.find({}).populate('ngoId', 'legacyId');
  var donations = await models.Donation.find({}).populate('ngoId', 'legacyId').populate('donorId', 'legacyId');
  var batches = await models.Batch.find({}).populate('ngoId', 'legacyId').populate('donorId', 'legacyId');
  var requests = await models.Request.find({}).populate('ngoId', 'legacyId');
  var inventory = await models.InventoryItem.find({}).populate('ngoId', 'legacyId');
  var settings = await models.Settings.findOne({ key: 'platform' });
  var auditLog = await models.AuditLog.find({}).sort({ time: -1 }).limit(250);

  await audit.recordAudit({
    color: 'blue',
    actorId: req.user._id,
    actorEmail: req.user.email,
    actorRole: 'admin',
    action: 'backup_exported',
    text: 'Admin exported sanitized platform JSON backup'
  });

  return response.sendOk(res, {
    exportedAt: new Date().toISOString(),
    schemaVersion: 2,
    data: {
      ngos: ngos.map(function (n) {
        var j = n.toJSON();
        j.documents = []; // exclude document references/files from backup export
        return j;
      }),
      users: users.map(function (u) {
        var j = u.toJSON(); // already strips passwordHash, failedAttempts, lockUntil
        if (u.ngoId && u.ngoId.legacyId) j.ngoId = u.ngoId.legacyId;
        return j;
      }),
      donations: donations.map(function (d) { return d.toJSON(); }),
      batches: batches.map(function (b) { return b.toJSON(); }),
      requests: requests.map(function (r) { return r.toJSON(); }),
      inventory: inventory.map(function (i) { return i.toJSON(); }),
      settings: settings ? settings.toJSON() : {},
      auditLog: auditLog.map(function (a) { return a.toJSON(); })
    }
  });
}));

/* Public engagement forms (get-involved.html) */
router.post('/public/contact', validation.validateBody(contactSchema), response.asyncHandler(async function (req, res) {
  var doc = await models.ContactMessage.create(req.validatedBody);
  return response.sendOk(res, { saved: true, id: String(doc._id) }, 201);
}));

router.post('/public/newsletter', validation.validateBody(newsletterSchema), response.asyncHandler(async function (req, res) {
  var email = req.validatedBody.email.toLowerCase();
  await models.NewsletterSubscriber.findOneAndUpdate({ email: email }, { $setOnInsert: { email: email } }, { upsert: true });
  return response.sendOk(res, { subscribed: true, email: email }, 201);
}));

module.exports = router;
