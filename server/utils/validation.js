/* =====================================================================
   VALIDATION & ATOMIC COUNTERS (server/utils/validation.js)
   Zod strict body validation middleware + atomic Counter helper.
   ===================================================================== */
'use strict';

var response = require('./response');
var models = require('../models');

function validateBody(schema) {
  return function zodBodyMiddleware(req, res, next) {
    var result = schema.safeParse(req.body || {});
    if (!result.success) {
      var first = result.error.issues && result.error.issues[0];
      var msg = first
        ? ((first.path && first.path.length ? first.path.join('.') + ': ' : '') + first.message)
        : 'Invalid request body';
      return response.sendError(res, 400, 'VALIDATION_ERROR', msg);
    }
    req.validatedBody = result.data;
    return next();
  };
}

function validatePasswordComplexity(pwd) {
  var s = String(pwd || '');
  return s.length >= 8 && /[a-zA-Z]/.test(s) && /\d/.test(s);
}

/* Atomically increment named counter in MongoDB (never count documents). */
async function nextSequence(counterId, startFloor) {
  var floor = Number(startFloor) || 0;
  if (floor > 0) {
    await models.Counter.findOneAndUpdate(
      { _id: counterId },
      { $setOnInsert: { seq: floor } },
      { upsert: true }
    );
  }
  var doc = await models.Counter.findOneAndUpdate(
    { _id: counterId },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return doc.seq;
}

function parsePagination(query) {
  var page = Math.max(1, parseInt(String((query && query.page) || '1'), 10) || 1);
  var rawLimit = parseInt(String((query && query.limit) || '50'), 10) || 50;
  var limit = Math.min(100, Math.max(1, rawLimit));
  return { page: page, limit: limit, skip: (page - 1) * limit };
}

module.exports = {
  validateBody: validateBody,
  validatePasswordComplexity: validatePasswordComplexity,
  nextSequence: nextSequence,
  parsePagination: parsePagination
};
