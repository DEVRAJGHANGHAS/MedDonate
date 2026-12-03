#!/usr/bin/env node
/* =====================================================================
   MEDDONATE CLI INTEGRATION TEST RUNNER (tools/run-integration-tests.js)
   Uses Node.js built-ins only (fs, path, vm, crypto). Provides faithful
   in-memory WebStorage & IndexedDB ("MedDonateDocs") shims and executes
   tests/integration-tests.js against real data.js + js/auth.js.
   ===================================================================== */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');
var crypto = require('crypto');

var ROOT = path.resolve(__dirname, '..');

function createStorageMock(backing) {
  return {
    get length() { return Object.keys(backing).length; },
    key: function (i) { return Object.keys(backing)[i] || null; },
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(backing, k) ? backing[k] : null; },
    setItem: function (k, v) { backing[k] = String(v); },
    removeItem: function (k) { delete backing[k]; },
    clear: function () { Object.keys(backing).forEach(function (k) { delete backing[k]; }); }
  };
}

function cloneIdbRec(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  var out = {};
  Object.keys(obj).forEach(function (k) {
    var v = obj[k];
    if (v instanceof ArrayBuffer) {
      out[k] = v.slice(0);
    } else if (ArrayBuffer.isView(v)) {
      out[k] = v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
    } else if (v && typeof v === 'object') {
      out[k] = JSON.parse(JSON.stringify(v));
    } else {
      out[k] = v;
    }
  });
  return out;
}

function createIndexedDbMock() {
  var stores = {}; // dbName -> { storeName -> Map }
  function fireAsync(fn) { setImmediate(fn); }

  return {
    open: function (dbName) {
      var req = { onupgradeneeded: null, onsuccess: null, onerror: null };
      if (!stores[dbName]) stores[dbName] = {};
      var storeNames = {
        contains: function (name) { return !!stores[dbName][name]; }
      };
      var db = {
        objectStoreNames: storeNames,
        createObjectStore: function (name) {
          if (!stores[dbName][name]) stores[dbName][name] = {};
          return {};
        },
        transaction: function (name) {
          if (!stores[dbName][name]) stores[dbName][name] = {};
          var tx = { oncomplete: null, onerror: null };
          tx.objectStore = function (storeName) {
            var map = stores[dbName][storeName];
            return {
              put: function (obj) {
                var r = { onsuccess: null, onerror: null };
                map[obj.id] = cloneIdbRec(obj);
                fireAsync(function () { if (r.onsuccess) r.onsuccess(); if (tx.oncomplete) tx.oncomplete(); });
                return r;
              },
              get: function (id) {
                var r = { onsuccess: null, onerror: null, result: map[id] ? cloneIdbRec(map[id]) : undefined };
                fireAsync(function () { if (r.onsuccess) r.onsuccess(); });
                return r;
              },
              getAll: function () {
                var r = { onsuccess: null, onerror: null, result: Object.keys(map).map(function (k) { return cloneIdbRec(map[k]); }) };
                fireAsync(function () { if (r.onsuccess) r.onsuccess(); });
                return r;
              },
              delete: function (id) {
                var r = { onsuccess: null, onerror: null };
                delete map[id];
                fireAsync(function () { if (r.onsuccess) r.onsuccess(); if (tx.oncomplete) tx.oncomplete(); });
                return r;
              },
              clear: function () {
                Object.keys(map).forEach(function (k) { delete map[k]; });
                fireAsync(function () { if (tx.oncomplete) tx.oncomplete(); });
              }
            };
          };
          return tx;
        }
      };
      fireAsync(function () {
        if (!stores[dbName].documents && typeof req.onupgradeneeded === 'function') {
          req.onupgradeneeded({ target: { result: db } });
        }
        if (typeof req.onsuccess === 'function') {
          req.onsuccess({ target: { result: db } });
        }
      });
      return req;
    }
  };
}

(async function main() {
  var lsBacking = { meddonate_theme: 'light' };
  var ssBacking = {};

  function MockBlob(parts, opts) {
    this._buf = Buffer.concat((parts || []).map(function (p) { return Buffer.isBuffer(p) ? p : Buffer.from(String(p)); }));
    this.type = (opts && opts.type) || 'application/octet-stream';
    this.size = this._buf.length;
  }
  function MockFileReader() {
    this.onload = null;
    this.onerror = null;
  }
  MockFileReader.prototype.readAsArrayBuffer = function (blob) {
    var self = this;
    setImmediate(function () {
      var ab = blob && blob._buf ? blob._buf.buffer.slice(blob._buf.byteOffset, blob._buf.byteOffset + blob._buf.byteLength) : new ArrayBuffer(0);
      if (typeof self.onload === 'function') self.onload({ target: { result: ab } });
    });
  };

  var win = {
    localStorage: createStorageMock(lsBacking),
    sessionStorage: createStorageMock(ssBacking),
    indexedDB: createIndexedDbMock(),
    Blob: MockBlob,
    FileReader: MockFileReader,
    location: { pathname: '/index.html', href: 'http://127.0.0.1:8123/index.html', replace: function (u) { win._lastRedirect = u; } },
    crypto: crypto.webcrypto,
    TextEncoder: TextEncoder,
    TextDecoder: TextDecoder,
    Uint8Array: Uint8Array,
    btoa: function (s) { return Buffer.from(s, 'binary').toString('base64'); },
    atob: function (s) { return Buffer.from(s, 'base64').toString('binary'); },
    document: {
      documentElement: { classList: { add: function () {}, remove: function () {} }, setAttribute: function () {} },
      body: { classList: { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } } },
      getElementById: function () { return null; }
    },
    addEventListener: function () {},
    console: console
  };
  win.window = win;
  win.self = win;

  vm.createContext(win);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8'), win, { filename: 'data.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/auth.js'), 'utf8'), win, { filename: 'js/auth.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'tests/integration-tests.js'), 'utf8'), win, { filename: 'tests/integration-tests.js' });

  var results = await win.runMedDonateIntegrationTests();
  var failed = 0;
  console.log('=== MedDonate Cross-Feature Integration Tests ===');
  results.forEach(function (r, idx) {
    if (r.ok) {
      console.log('PASS [' + (idx + 1) + ']: ' + r.name);
    } else {
      failed++;
      console.error('FAIL [' + (idx + 1) + ']: ' + r.name + ' -> ' + r.error);
    }
  });
  console.log('Summary:', (results.length - failed) + '/' + results.length + ' passed.');
  if (failed > 0) process.exit(1);
})();
