/* =====================================================================
   MONGODB CONNECTION MANAGER (server/db.js)
   Connects Mongoose to local MongoDB (MONGODB_URI, default meddonate),
   retries briefly on startup, and gives clear troubleshooting instructions
   if the local MongoDB daemon is not running.
   ===================================================================== */
'use strict';

var mongoose = require('mongoose');
var config = require('./config');

var READY_STATE_LABELS = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting'
};

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function getDbNameFromUri(uri) {
  try {
    var clean = String(uri || '').split('?')[0];
    var parts = clean.split('/');
    return parts[parts.length - 1] || 'meddonate';
  } catch (e) {
    return 'meddonate';
  }
}

function redactUri(uri) {
  return String(uri || '').replace(/:\/\/([^:@]+):([^@]+)@/g, '://$1:***@');
}

var _connectPromise = null;
var _lastDbError = null;

async function connectDb(customUri, retries) {
  var uri = customUri || config.mongoUri;
  var isVercel = process.env.VERCEL === '1';
  var maxAttempts = typeof retries === 'number' ? retries : (isVercel ? 1 : 3);
  var selectionTimeout = isVercel ? 5000 : 8000;

  if (mongoose.connection.readyState === 1) {
    _lastDbError = null;
    return mongoose.connection;
  }
  if (_connectPromise) {
    return _connectPromise;
  }

  _connectPromise = (async function () {
    try {
      for (var attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          await mongoose.connect(uri, {
            serverSelectionTimeoutMS: selectionTimeout
          });
          _lastDbError = null;
          return mongoose.connection;
        } catch (err) {
          var rawMsg = err && err.message ? err.message : String(err);
          _lastDbError = redactUri(rawMsg);
          if (attempt >= maxAttempts) {
            var dbName = getDbNameFromUri(uri);
            var helpMsg = [
              'Unable to connect to MongoDB at ' + redactUri(uri) + '.',
              'Please make sure your MongoDB server / Atlas URI is reachable, then verify.',
              'Underlying error (' + dbName + '): ' + _lastDbError
            ].join('\n');
            var wrapped = new Error(helpMsg);
            wrapped.cause = err;
            throw wrapped;
          }
          if (!config.isTest) {
            console.warn('[DB] Connection attempt ' + attempt + ' failed; retrying in 1.5s...');
          }
          await sleep(1500);
        }
      }
      return mongoose.connection;
    } finally {
      _connectPromise = null;
    }
  })();

  return _connectPromise;
}

async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

function getDbHealth() {
  var state = mongoose.connection.readyState;
  return {
    dbConnected: state === 1,
    dbState: READY_STATE_LABELS[state] || 'unknown',
    dbName: (mongoose.connection.db && mongoose.connection.db.databaseName) || getDbNameFromUri(config.mongoUri),
    dbError: state === 1 ? null : _lastDbError,
    mongoUriConfigured: Boolean(process.env.MONGODB_URI)
  };
}

module.exports = {
  connectDb: connectDb,
  disconnectDb: disconnectDb,
  getDbHealth: getDbHealth,
  getDbNameFromUri: getDbNameFromUri
};
