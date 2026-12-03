/* =====================================================================
   MEDDONATE CLIENT CONFIGURATION (js/config.js)
   Toggle BACKEND_MODE: true (Express + MongoDB API) vs false (localStorage).
   Must be loaded before js/api.js, data.js, and js/auth.js.
   ===================================================================== */
(function (global) {
  'use strict';

  var existing = global.MEDDONATE_CONFIG || {};
  global.MEDDONATE_CONFIG = {
    BACKEND_MODE: typeof existing.BACKEND_MODE === 'boolean' ? existing.BACKEND_MODE : true,
    API_BASE: existing.API_BASE || '/api',
    SSE_ENABLED: typeof existing.SSE_ENABLED === 'boolean' ? existing.SSE_ENABLED : true,
    POLL_INTERVAL_MS: typeof existing.POLL_INTERVAL_MS === 'number' ? existing.POLL_INTERVAL_MS : 20000
  };
})(window);
