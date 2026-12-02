/* =====================================================================
   AUDIT HELPER (server/utils/audit.js)
   Appends immutable AuditLog records cleanly across routes.
   ===================================================================== */
'use strict';

var models = require('../models');

async function recordAudit(entry) {
  try {
    await models.AuditLog.create({
      legacyId: entry.legacyId || ('AUD-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100)),
      time: entry.time ? new Date(entry.time) : new Date(),
      color: entry.color || 'blue',
      actorId: entry.actorId || null,
      actorEmail: entry.actorEmail || '',
      actorRole: entry.actorRole || '',
      ngoId: entry.ngoId || null,
      action: entry.action || 'event',
      text: entry.text || ''
    });
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[AUDIT_WARN]', err && err.message);
    }
  }
}

module.exports = {
  recordAudit: recordAudit
};
