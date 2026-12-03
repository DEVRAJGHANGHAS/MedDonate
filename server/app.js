/* =====================================================================
   EXPRESS APPLICATION (server/app.js)
   Configures Helmet security headers + CSP, Morgan request logs, cookies,
   JSON limits, blocked private folders, /api/health, API routes, 404,
   and centralized error handling.
   ===================================================================== */
'use strict';

var path = require('path');
var express = require('express');
var helmet = require('helmet');
var morgan = require('morgan');
var cookieParser = require('cookie-parser');

var config = require('./config');
var db = require('./db');
var response = require('./utils/response');
var csrf = require('./middleware/csrf');
var rateLimit = require('./middleware/rateLimit');

var FORBIDDEN_PREFIXES = [
  '/server',
  '/uploads',
  '/backups',
  '/node_modules',
  '/.git',
  '/.env',
  '/package.json',
  '/package-lock.json',
  '/tools',
  '/tests',
  '/docs',
  '/readme'
];

function createApp() {
  var app = express();
  app.set('trust proxy', 1);

  /* Security headers with CSP tailored for MedDonate's CDN scripts, Google Fonts,
     Leaflet map tiles, blob/data previews, and legacy inline scripts. */
  app.use(helmet({
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://cdn.jsdelivr.net',
          'https://cdnjs.cloudflare.com'
        ],
        /* Legacy admin-dashboard.html uses inline onclick/oninput attributes */
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://fonts.googleapis.com',
          'https://cdnjs.cloudflare.com'
        ],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://*.tile.openstreetmap.org',
          'https://*.basemaps.cartocdn.com',
          'https://cdnjs.cloudflare.com'
        ],
        connectSrc: ["'self'"],
        frameSrc: ["'self'", 'blob:', 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"]
      }
    }
  }));

  if (!config.isTest) {
    app.use(morgan(config.isProd ? 'combined' : 'dev'));
  }

  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  /* Health check endpoint (includes MongoDB status) */
  app.get('/api/health', function (req, res) {
    var health = db.getDbHealth();
    var status = health.dbConnected ? 200 : 503;
    return response.sendOk(res, {
      status: health.dbConnected ? 'ok' : 'degraded',
      dbConnected: health.dbConnected,
      dbState: health.dbState,
      dbName: health.dbName,
      mongoUriConfigured: health.mongoUriConfigured,
      dbError: health.dbError || undefined,
      environment: config.nodeEnv
    }, status);
  });

  /* Apply CSRF & rate limits on /api routes */
  app.use('/api', csrf.csrfProtect);
  app.use('/api/auth', rateLimit.createAuthLimiter(config.isTest ? 200 : 20));
  app.use('/api/requests/track', rateLimit.createPublicTrackLimiter(config.isTest ? 200 : 30));

  /* Static literal require() calls so serverless bundlers (Vercel @vercel/nft) trace every route module */
  var routeMounts = [
    ['/api/auth', require('./routes/auth')],
    ['/api/users', require('./routes/users')],
    ['/api/ngos', require('./routes/ngos')],
    ['/api/documents', require('./routes/documents')],
    ['/api/donations', require('./routes/donations')],
    ['/api/donor-listings', require('./routes/donorListings')],
    ['/api/ngo-listings', require('./routes/ngoListings')],
    ['/api/batches', require('./routes/batches')],
    ['/api/requests', require('./routes/requests')],
    ['/api/inventory', require('./routes/inventory')],
    ['/api/volunteer', require('./routes/volunteer')],
    ['/api', require('./routes/platform')]
  ];
  routeMounts.forEach(function (pair) {
    if (pair[1]) app.use(pair[0], pair[1]);
  });

  /* Unknown /api routes return JSON 404 */
  app.use('/api', function (req, res) {
    return response.sendError(res, 404, 'NOT_FOUND', 'API endpoint not found');
  });

  /* Protect server internals, .env, uploads, backups, node_modules, .git */
  app.use(function blockPrivatePaths(req, res, next) {
    var lower = String(req.path || '').toLowerCase();
    for (var i = 0; i < FORBIDDEN_PREFIXES.length; i++) {
      var prefix = FORBIDDEN_PREFIXES[i];
      if (lower === prefix || lower.startsWith(prefix + '/') || lower.startsWith(prefix + '.')) {
        return res.status(404).send('Not Found');
      }
    }
    if (lower.includes('/.')) {
      return res.status(404).send('Not Found');
    }
    return next();
  });

  /* Serve existing static frontend files cleanly from project root */
  app.use(express.static(config.projectRoot, {
    dotfiles: 'deny',
    index: 'index.html'
  }));

  /* Central error handler (never leaks stack traces in production) */
  app.use(function centralErrorHandler(err, req, res, next) {
    if (res.headersSent) return next(err);

    var status = err.status || 500;
    var code = err.code || 'INTERNAL_ERROR';
    var message = err.message || 'Internal server error';

    if (err.type === 'entity.too.large') {
      status = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Request payload exceeds 1 MB limit';
    } else if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      status = 400;
      code = 'INVALID_JSON';
      message = 'Malformed JSON body';
    } else if (err.name === 'MulterError') {
      status = 400;
      code = err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR';
      message = err.code === 'LIMIT_FILE_SIZE'
        ? ('Uploaded file exceeds maximum ' + config.maxUploadMb + ' MB limit')
        : (err.message || 'Invalid file upload');
    } else if (err.name === 'ValidationError') {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = Object.values(err.errors || {}).map(function (e) { return e.message; }).join('; ') || 'Validation failed';
    } else if (err.name === 'CastError') {
      status = 400;
      code = 'INVALID_ID';
      message = 'Invalid record identifier';
    } else if (err.code === 11000) {
      status = 409;
      code = 'DUPLICATE_KEY';
      var dupField = Object.keys(err.keyPattern || {})[0] || 'record';
      message = 'Duplicate value for ' + dupField;
    }

    if (!config.isTest && status >= 500) {
      console.error('[SERVER_ERROR]', err);
    }

    if (config.isProd && status >= 500) {
      message = 'An internal server error occurred';
    }

    if (req.path && req.path.startsWith('/api')) {
      var payload = { ok: false, error: { code: code, message: message } };
      if (!config.isProd && status >= 500 && err.stack) {
        payload.error.detail = err.stack.split('\n')[0];
      }
      return res.status(status).json(payload);
    }

    return res.status(status).type('text/plain').send(message);
  });

  return app;
}

module.exports = {
  createApp: createApp
};
