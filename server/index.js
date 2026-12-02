/* =====================================================================
   MEDDONATE SERVER ENTRYPOINT (server/index.js)
   Connects to local MongoDB first, then binds HTTP server on PORT.
   ===================================================================== */
'use strict';

var config = require('./config');
var db = require('./db');
var appFactory = require('./app');

async function start() {
  try {
    await db.connectDb();
    var app = appFactory.createApp();
    var server = app.listen(config.port, function () {
      console.log('MedDonate server listening at http://localhost:' + config.port + ' (' + config.nodeEnv + ')');
      console.log('MongoDB connected:', db.getDbHealth().dbName);
    });

    function shutdown(signal) {
      console.log('\nReceived ' + signal + ', shutting down...');
      server.close(function () {
        db.disconnectDb().finally(function () {
          process.exit(0);
        });
      });
    }
    process.on('SIGINT', function () { shutdown('SIGINT'); });
    process.on('SIGTERM', function () { shutdown('SIGTERM'); });
  } catch (err) {
    console.error('\n[STARTUP FAILED]\n' + (err && err.message ? err.message : err));
    process.exit(1);
  }
}

start();
