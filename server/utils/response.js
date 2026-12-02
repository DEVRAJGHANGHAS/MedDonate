/* =====================================================================
   RESPONSE & ERROR HELPERS (server/utils/response.js)
   Standardized API envelope: { ok: true, data } or
   { ok: false, error: { code, message } }
   ===================================================================== */
'use strict';

function AppError(status, code, message) {
  var err = new Error(message || 'Request failed');
  err.status = status || 400;
  err.code = code || 'BAD_REQUEST';
  return err;
}

function sendOk(res, data, status) {
  return res.status(status || 200).json({ ok: true, data: data === undefined ? null : data });
}

function sendError(res, status, code, message) {
  return res.status(status || 400).json({
    ok: false,
    error: {
      code: code || 'ERROR',
      message: message || 'Something went wrong'
    }
  });
}

/* Async route wrapper forwarding rejected promises to the central error handler */
function asyncHandler(fn) {
  return function wrappedRoute(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = {
  AppError: AppError,
  sendOk: sendOk,
  sendError: sendError,
  asyncHandler: asyncHandler
};
