/* =====================================================================
   SECURE FILE UPLOAD HANDLER (server/utils/uploads.js)
   - Uses Multer memory storage + magic-byte signature inspection so
     disguised executables/text files renamed to .png/.jpg/.pdf fail.
   - Persists verified buffers in MongoDB GridFS (works seamlessly on both
     local Node.js and read-only/ephemeral Vercel serverless deployments).
   ===================================================================== */
'use strict';

var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var multer = require('multer');
var mongoose = require('mongoose');

var config = require('../config');
var response = require('./response');

var ALLOWED = {
  'image/jpeg': { ext: '.jpg', check: function (buf) { return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff; } },
  'image/jpg':  { ext: '.jpg', check: function (buf) { return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff; } },
  'image/png':  { ext: '.png', check: function (buf) { return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a; } },
  'application/pdf': { ext: '.pdf', check: function (buf) { return buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46; } }
};

var ALLOWED_EXTS = { '.jpg': true, '.jpeg': true, '.png': true, '.pdf': true };

var uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxUploadBytes,
    files: 4
  }
});

function getGridFsBucket() {
  if (!mongoose.connection || !mongoose.connection.db) {
    throw new Error('MongoDB connection not ready for GridFS');
  }
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'ngoDocuments' });
}

function validateFileBuffer(file) {
  if (!file || !file.buffer) {
    throw response.AppError(400, 'INVALID_UPLOAD', 'Empty file upload');
  }
  var origName = String(file.originalname || 'file');
  var ext = path.extname(origName).toLowerCase();
  if (!ALLOWED_EXTS[ext]) {
    throw response.AppError(400, 'INVALID_FILE_TYPE', 'Only .jpg, .png, and .pdf files are accepted');
  }
  var mime = String(file.mimetype || '').toLowerCase();
  var rule = ALLOWED[mime];
  if (!rule) {
    throw response.AppError(400, 'INVALID_MIME_TYPE', 'Unsupported file MIME type: ' + mime);
  }
  var normalizedMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
  var expectedExt = rule.ext;
  if ((expectedExt === '.jpg' && ext !== '.jpg' && ext !== '.jpeg') || (expectedExt !== '.jpg' && ext !== expectedExt)) {
    throw response.AppError(400, 'EXTENSION_MIME_MISMATCH', 'File extension does not match declared MIME type');
  }
  if (!rule.check(file.buffer)) {
    throw response.AppError(400, 'MAGIC_BYTE_MISMATCH', 'File content does not match ' + normalizedMime + ' signature');
  }

  return {
    originalName: path.basename(origName).slice(0, 200),
    storedName: crypto.randomUUID() + expectedExt,
    mime: normalizedMime,
    size: file.buffer.length
  };
}

async function verifyAndPersistFile(file) {
  var meta = validateFileBuffer(file);
  var bucket = getGridFsBucket();

  var gridFsId = await new Promise(function (resolve, reject) {
    var uploadStream = bucket.openUploadStream(meta.storedName, {
      contentType: meta.mime,
      metadata: { originalName: meta.originalName }
    });
    uploadStream.on('error', reject);
    uploadStream.on('finish', function () {
      resolve(uploadStream.id);
    });
    uploadStream.end(file.buffer);
  });

  return {
    originalName: meta.originalName,
    storedName: meta.storedName,
    gridFsId: gridFsId,
    mime: meta.mime,
    size: meta.size
  };
}

async function removeStoredFiles(entries) {
  var bucket = null;
  try { bucket = getGridFsBucket(); } catch (e) {}

  var list = entries || [];
  for (var i = 0; i < list.length; i++) {
    var item = list[i];
    if (!item) continue;
    if (typeof item === 'string') {
      try {
        var safe = path.join(config.uploadDir, path.basename(item));
        if (fs.existsSync(safe)) fs.unlinkSync(safe);
      } catch (e) {}
      continue;
    }
    if (item.gridFsId && bucket) {
      try { await bucket.delete(item.gridFsId); } catch (e) {}
    }
    if (item.storedName) {
      try {
        var safeP = path.join(config.uploadDir, path.basename(item.storedName));
        if (fs.existsSync(safeP)) fs.unlinkSync(safeP);
      } catch (e) {}
    }
  }
}

module.exports = {
  uploadMiddleware: uploadMiddleware,
  getGridFsBucket: getGridFsBucket,
  verifyAndPersistFile: verifyAndPersistFile,
  removeStoredFiles: removeStoredFiles
};
