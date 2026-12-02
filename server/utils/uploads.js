/* =====================================================================
   SECURE FILE UPLOAD HANDLER (server/utils/uploads.js)
   - Uses Multer memory storage + magic-byte signature inspection so
     disguised executables/text files renamed to .png/.jpg/.pdf fail.
   - Writes random UUID filenames into UPLOAD_DIR outside static webroot.
   ===================================================================== */
'use strict';

var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var multer = require('multer');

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

function verifyAndPersistFile(file) {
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
  // Verify extension aligns with MIME & magic bytes match binary header
  var normalizedMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
  var expectedExt = rule.ext;
  if ((expectedExt === '.jpg' && ext !== '.jpg' && ext !== '.jpeg') || (expectedExt !== '.jpg' && ext !== expectedExt)) {
    throw response.AppError(400, 'EXTENSION_MIME_MISMATCH', 'File extension does not match declared MIME type');
  }
  if (!rule.check(file.buffer)) {
    throw response.AppError(400, 'MAGIC_BYTE_MISMATCH', 'File content does not match ' + normalizedMime + ' signature');
  }

  fs.mkdirSync(config.uploadDir, { recursive: true });
  var storedName = crypto.randomUUID() + expectedExt;
  var destPath = path.join(config.uploadDir, storedName);
  fs.writeFileSync(destPath, file.buffer);

  return {
    originalName: path.basename(origName).slice(0, 200),
    storedName: storedName,
    mime: normalizedMime,
    size: file.buffer.length
  };
}

function removeStoredFiles(names) {
  (names || []).forEach(function (n) {
    if (!n) return;
    try {
      var safe = path.join(config.uploadDir, path.basename(n));
      if (fs.existsSync(safe)) fs.unlinkSync(safe);
    } catch (e) {}
  });
}

module.exports = {
  uploadMiddleware: uploadMiddleware,
  verifyAndPersistFile: verifyAndPersistFile,
  removeStoredFiles: removeStoredFiles
};
