/* =====================================================================
   AUTHENTICATED DOCUMENT STREAM ROUTE (server/routes/documents.js)
   Serves uploaded NGO documents strictly to owning NGO users or Admin.
   Never exposes files via static directory URLs; logs Admin access.
   ===================================================================== */
'use strict';

var fs = require('fs');
var path = require('path');
var express = require('express');

var config = require('../config');
var models = require('../models');
var response = require('../utils/response');
var audit = require('../utils/audit');
var uploads = require('../utils/uploads');
var authMw = require('../middleware/auth');

var router = express.Router();

router.get('/:id', authMw.authenticate, authMw.requireRole('admin', 'ngo'), response.asyncHandler(async function (req, res) {
  var idParam = req.params.id;
  var cond = /^[a-f0-9]{24}$/i.test(idParam)
    ? { $or: [{ _id: idParam }, { legacyId: idParam }] }
    : { legacyId: idParam };

  var doc = await models.Document.findOne(cond);
  if (!doc) return response.sendError(res, 404, 'DOCUMENT_NOT_FOUND', 'Document not found');

  if (req.user.role === 'ngo') {
    var ownsByNgo = req.user.ngoId && doc.ownerNgoId && String(req.user.ngoId) === String(doc.ownerNgoId);
    var ownsByUploader = doc.uploadedBy && String(doc.uploadedBy) === String(req.user._id);
    if (!ownsByNgo && !ownsByUploader) {
      return response.sendError(res, 403, 'FORBIDDEN', 'You do not have access to this document');
    }
  } else if (req.user.role === 'admin') {
    await audit.recordAudit({
      color: 'blue',
      actorId: req.user._id,
      actorEmail: req.user.email,
      actorRole: 'admin',
      ngoId: doc.ownerNgoId || null,
      action: 'document_viewed',
      text: 'Admin ' + req.user.email + ' viewed verification document ' + (doc.legacyId || doc._id)
    });
  }

  res.setHeader('Content-Type', doc.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', 'inline; filename="' + encodeURIComponent(path.basename(doc.originalName)) + '"');

  if (doc.gridFsId) {
    var bucket = uploads.getGridFsBucket();
    var downloadStream = bucket.openDownloadStream(doc.gridFsId);
    downloadStream.on('error', function () {
      if (!res.headersSent) {
        return response.sendError(res, 404, 'FILE_MISSING', 'Uploaded file missing in storage');
      }
      res.end();
    });
    return downloadStream.pipe(res);
  }

  var safeFile = path.join(config.uploadDir, path.basename(doc.storedName));
  if (!fs.existsSync(safeFile)) {
    return response.sendError(res, 404, 'FILE_MISSING', 'Uploaded file missing on disk');
  }

  return fs.createReadStream(safeFile).pipe(res);
}));

module.exports = router;
