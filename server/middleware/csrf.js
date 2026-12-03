/* =====================================================================
   CSRF & ORIGIN PROTECTION MIDDLEWARE (server/middleware/csrf.js)
   For cookie-authenticated state-changing requests under /api:
   - Requires custom header X-Requested-With: fetch
   - Enforces same-origin Origin / Referer check when present
   - Requires application/json or multipart/form-data on upload routes
   ===================================================================== */
'use strict';

var response = require('../utils/response');

var SAFE_METHODS = { GET: true, HEAD: true, OPTIONS: true };

function extractOriginHost(rawHeader) {
  try {
    return new URL(String(rawHeader)).host.toLowerCase();
  } catch (e) {
    return '';
  }
}

function csrfProtect(req, res, next) {
  if (SAFE_METHODS[req.method]) return next();

  // Require custom non-simple header on all state-changing API calls
  var xrw = String(req.get('x-requested-with') || '').trim().toLowerCase();
  if (xrw !== 'fetch') {
    return response.sendError(res, 403, 'CSRF_HEADER_REQUIRED', 'Missing required X-Requested-With: fetch header');
  }

  // Verify Origin (or Referer fallback) matches the current server host when sent
  var reqHost = String(req.get('host') || '').trim().toLowerCase();
  var origin = req.get('origin');
  var referer = req.get('referer');

  if (origin) {
    var originHost = extractOriginHost(origin);
    if (!originHost || originHost !== reqHost) {
      return response.sendError(res, 403, 'CSRF_ORIGIN_MISMATCH', 'Cross-origin state-changing requests are rejected');
    }
  } else if (referer) {
    var refHost = extractOriginHost(referer);
    if (!refHost || refHost !== reqHost) {
      return response.sendError(res, 403, 'CSRF_ORIGIN_MISMATCH', 'Cross-origin referer rejected');
    }
  }

  // Enforce JSON Content-Type unless route is an explicit multipart file upload endpoint
  var ctype = String(req.get('content-type') || '').toLowerCase();
  var isMultipartAllowed = req.path === '/ngos/register';
  var isJson = ctype.indexOf('application/json') === 0;
  var isMultipart = isMultipartAllowed && ctype.indexOf('multipart/form-data') === 0;

  // Allow bodyless POST routes like /api/auth/logout only if JSON or explicit empty body with header?
  // Prompt rule: require JSON content type (or multipart on NGO register) on every state-changing request.
  if (!isJson && !isMultipart) {
    return response.sendError(res, 415, 'UNSUPPORTED_CONTENT_TYPE', 'Content-Type must be application/json');
  }

  return next();
}

module.exports = {
  csrfProtect: csrfProtect
};
