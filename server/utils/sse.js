/* =====================================================================
   SERVER-SENT EVENTS (SSE) HUB (server/utils/sse.js)
   Maintains per-user authenticated event streams (replacing browser-only
   window.storage events) so notification and status changes push live.
   ===================================================================== */
'use strict';

// Map<userIdString, Set<Response>>
var clientsByUser = new Map();

function addClient(userId, res) {
  var key = String(userId);
  if (!clientsByUser.has(key)) clientsByUser.set(key, new Set());
  clientsByUser.get(key).add(res);
}

function removeClient(userId, res) {
  var key = String(userId);
  var set = clientsByUser.get(key);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) clientsByUser.delete(key);
}

function writeEvent(res, eventName, dataObj) {
  try {
    res.write('event: ' + eventName + '\n');
    res.write('data: ' + JSON.stringify(dataObj || {}) + '\n\n');
  } catch (e) { /* connection dropped cleanly */ }
}

function publishToUser(userId, eventName, dataObj) {
  var set = clientsByUser.get(String(userId));
  if (!set) return;
  set.forEach(function (res) {
    writeEvent(res, eventName, dataObj);
  });
}

function publishToAll(eventName, dataObj) {
  clientsByUser.forEach(function (set) {
    set.forEach(function (res) {
      writeEvent(res, eventName, dataObj);
    });
  });
}

module.exports = {
  addClient: addClient,
  removeClient: removeClient,
  writeEvent: writeEvent,
  publishToUser: publishToUser,
  publishToAll: publishToAll
};
