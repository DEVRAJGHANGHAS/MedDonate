/* =====================================================================
   RATE LIMITERS (server/middleware/rateLimit.js)
   Protects /api/auth/* and public request tracking endpoints.
   ===================================================================== */
'use strict';

var rateLimit = require('express-rate-limit');

function createAuthLimiter(maxReqs) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: maxReqs || 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many authentication requests from this IP. Please try again later.'
      }
    }
  });
}

function createPublicTrackLimiter(maxReqs) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: maxReqs || 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many tracking requests. Please wait a few minutes and try again.'
      }
    }
  });
}

module.exports = {
  createAuthLimiter: createAuthLimiter,
  createPublicTrackLimiter: createPublicTrackLimiter
};
