/* =====================================================================
   SERVER CONFIGURATION (server/config.js)
   Reads environment variables via dotenv with safe development defaults
   and validates critical settings (PORT, MONGODB_URI, JWT_SECRET).
   ===================================================================== */
'use strict';

var path = require('path');
var dotenv = require('dotenv');

var PROJECT_ROOT = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });

function parsePositiveInt(raw, fallback) {
  var n = parseInt(String(raw || ''), 10);
  return (!isNaN(n) && n > 0) ? n : fallback;
}

var nodeEnv = String(process.env.NODE_ENV || 'development').trim().toLowerCase();
var isProd = nodeEnv === 'production';
var isTest = nodeEnv === 'test';

var jwtSecret = String(process.env.JWT_SECRET || '').trim();
if (!jwtSecret || jwtSecret === 'change-me') {
  if (isProd) {
    throw new Error('FATAL: JWT_SECRET must be set to a strong random secret in production.');
  }
  jwtSecret = isTest ? 'test-only-ephemeral-jwt-secret-meddonate' : 'dev-fallback-secret-change-in-env';
}

var mongoUri = String(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/meddonate').trim();
if (!mongoUri.startsWith('mongodb://') && !mongoUri.startsWith('mongodb+srv://')) {
  throw new Error('FATAL: MONGODB_URI must start with mongodb:// or mongodb+srv://');
}

var uploadDirRel = String(process.env.UPLOAD_DIR || 'uploads').trim() || 'uploads';
var uploadDirAbs = path.resolve(PROJECT_ROOT, uploadDirRel);
var maxUploadMb = parsePositiveInt(process.env.MAX_UPLOAD_MB, 2);

var config = {
  projectRoot: PROJECT_ROOT,
  nodeEnv: nodeEnv,
  isProd: isProd,
  isTest: isTest,
  port: parsePositiveInt(process.env.PORT, 3000),
  mongoUri: mongoUri,
  jwtSecret: jwtSecret,
  jwtExpiresIn: String(process.env.JWT_EXPIRES_IN || '7d').trim(),
  cookieName: 'meddonate_token',
  seedDemo: String(process.env.SEED_DEMO || 'true').trim().toLowerCase() === 'true',
  uploadDir: uploadDirAbs,
  maxUploadMb: maxUploadMb,
  maxUploadBytes: maxUploadMb * 1024 * 1024,
  /* Session timeout rules aligned with existing js/auth.js behavior */
  rememberTtlMs: 7 * 24 * 60 * 60 * 1000,   // 7 days
  sessionTtlMs: 8 * 60 * 60 * 1000,         // 8 hours
  idleAdminMs: 30 * 60 * 1000,              // 30 minutes for Admin
  idleOtherMs: 60 * 60 * 1000,              // 60 minutes for donor/ngo/volunteer
  maxLoginAttempts: 5,
  lockoutMs: 5 * 60 * 1000                  // 5 minutes
};

module.exports = config;
