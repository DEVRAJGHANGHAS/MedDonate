/* =====================================================================
   MEDDONATE HTTP & SSE API CLIENT (js/api.js)
   - Wraps fetch() with same-origin cookies + X-Requested-With: fetch CSRF header.
   - Standardizes { ok, data, error } responses & friendly error messages.
   - Manages SSE /api/events subscription + 20s polling fallback.
   - Provides button loading/disable helpers & toast fallbacks.
   ===================================================================== */
(function (global) {
  'use strict';

  var _eventSource = null;
  var _pollTimer = null;
  var _listeners = {};

  function getConfig() {
    return global.MEDDONATE_CONFIG || { BACKEND_MODE: true, API_BASE: '/api', SSE_ENABLED: true, POLL_INTERVAL_MS: 20000 };
  }

  function isBackendMode() {
    return Boolean(getConfig().BACKEND_MODE);
  }

  function buildUrl(path, query) {
    var base = String(getConfig().API_BASE || '/api').replace(/\/$/, '');
    var p = String(path || '');
    if (p.indexOf('/') !== 0) p = '/' + p;
    var url = base + p;
    if (query && typeof query === 'object') {
      var params = new URLSearchParams();
      Object.keys(query).forEach(function (k) {
        if (query[k] !== undefined && query[k] !== null && query[k] !== '') {
          params.set(k, String(query[k]));
        }
      });
      var qs = params.toString();
      if (qs) url += (url.indexOf('?') === -1 ? '?' : '&') + qs;
    }
    return url;
  }

  function currentPageFile() {
    try {
      var p = (global.location && global.location.pathname) || '';
      return (p.split('/').pop() || 'index.html').toLowerCase();
    } catch (e) {
      return 'index.html';
    }
  }

  function handleUnauthorizedRedirect() {
    var file = currentPageFile();
    var protectedPages = ['donor-dashboard.html', 'ngo-portal.html', 'ngo-dashboard.html', 'admin-dashboard.html', 'volunteer.html', 'pending-approval.html'];
    if (protectedPages.indexOf(file) !== -1) {
      try {
        var next = encodeURIComponent(file + (global.location.search || ''));
        global.location.href = 'login.html?next=' + next + '&reason=expired';
      } catch (e) {}
    }
  }

  async function request(path, options) {
    var opts = options || {};
    var headers = Object.assign({ 'X-Requested-With': 'fetch' }, opts.headers || {});
    var body = opts.body;

    var isForm = (typeof FormData !== 'undefined') && (body instanceof FormData);
    var methodUpper = String(opts.method || 'GET').toUpperCase();
    if (!isForm && methodUpper !== 'GET' && methodUpper !== 'HEAD' && methodUpper !== 'OPTIONS') {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      if (body !== undefined && body !== null && typeof body !== 'string') {
        body = JSON.stringify(body);
      }
    } else if (body !== undefined && body !== null && !isForm && typeof body !== 'string') {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      body = JSON.stringify(body);
    }

    var url = buildUrl(path, opts.query);
    try {
      var res = await global.fetch(url, {
        method: opts.method || 'GET',
        credentials: 'same-origin',
        headers: headers,
        body: body,
        signal: opts.signal
      });

      if (opts.rawResponse) {
        return { ok: res.ok, status: res.status, response: res };
      }

      var ct = (res.headers.get('content-type') || '').toLowerCase();
      var payload = ct.indexOf('application/json') !== -1 ? await res.json() : await res.text();

      if (res.status === 401 && opts.redirectOn401 !== false && path !== '/auth/me' && path !== '/auth/login') {
        handleUnauthorizedRedirect();
      }

      if (typeof payload === 'object' && payload !== null && typeof payload.ok === 'boolean') {
        return {
          ok: payload.ok,
          status: res.status,
          data: payload.data || null,
          error: payload.error || null
        };
      }

      if (res.ok) {
        return { ok: true, status: res.status, data: payload, error: null };
      }
      if (res.status === 405) {
        var curPort = (global.location && global.location.port) ? (':' + global.location.port) : '';
        return {
          ok: false,
          status: 405,
          data: null,
          error: {
            code: 'STATIC_SERVER_405',
            message: 'You opened this page on a static server (' + (global.location ? global.location.origin : curPort) + ') instead of the Node backend. Start the server ("npm run dev") and open http://localhost:3000/' + currentPageFile()
          }
        };
      }
      return {
        ok: false,
        status: res.status,
        data: null,
        error: { code: 'HTTP_' + res.status, message: (typeof payload === 'string' && payload) || res.statusText || 'Request failed' }
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        data: null,
        error: {
          code: 'NETWORK_ERROR',
          message: (err && err.name === 'AbortError')
            ? 'Request cancelled.'
            : 'Unable to reach the MedDonate server. Please make sure the server is running.'
        }
      };
    }
  }

  function get(path, opts) {
    return request(path, Object.assign({}, opts || {}, { method: 'GET' }));
  }
  function post(path, body, opts) {
    return request(path, Object.assign({}, opts || {}, { method: 'POST', body: body === undefined ? {} : body }));
  }
  function put(path, body, opts) {
    return request(path, Object.assign({}, opts || {}, { method: 'PUT', body: body === undefined ? {} : body }));
  }
  function patch(path, body, opts) {
    return request(path, Object.assign({}, opts || {}, { method: 'PATCH', body: body === undefined ? {} : body }));
  }
  function del(path, opts) {
    return request(path, Object.assign({}, opts || {}, { method: 'DELETE' }));
  }
  function upload(path, formData, opts) {
    return request(path, Object.assign({}, opts || {}, { method: 'POST', body: formData }));
  }

  function setBusy(btn, busy, busyLabel) {
    if (!btn) return;
    if (busy) {
      if (btn.dataset && !btn.dataset.origLabel) {
        btn.dataset.origLabel = btn.textContent;
      }
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      if (busyLabel) btn.textContent = busyLabel;
    } else {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (btn.dataset && btn.dataset.origLabel) {
        btn.textContent = btn.dataset.origLabel;
      }
    }
  }

  function emitLocal(eventName, data) {
    var list = _listeners[eventName] || [];
    list.forEach(function (fn) {
      try { fn(data); } catch (e) {}
    });
    var allList = _listeners['*'] || [];
    allList.forEach(function (fn) {
      try { fn(eventName, data); } catch (e) {}
    });
  }

  function startPollFallback() {
    if (_pollTimer) return;
    var interval = getConfig().POLL_INTERVAL_MS || 20000;
    _pollTimer = global.setInterval(function () {
      if (!isBackendMode()) return;
      get('/notifications', { redirectOn401: false }).then(function (res) {
        if (res.ok && res.data) emitLocal('poll_notifications', res.data);
      });
    }, interval);
  }

  function subscribeEvents(eventName, handler) {
    if (typeof eventName === 'function') {
      handler = eventName;
      eventName = '*';
    }
    if (typeof handler === 'function') {
      if (!_listeners[eventName]) _listeners[eventName] = [];
      _listeners[eventName].push(handler);
    }

    if (!isBackendMode() || !getConfig().SSE_ENABLED || typeof EventSource === 'undefined') {
      return function () {};
    }

    if (!_eventSource) {
      try {
        _eventSource = new EventSource(buildUrl('/events'), { withCredentials: true });
        ['connected', 'ngo_status', 'donation_verified', 'batch_updated', 'request_updated', 'notification'].forEach(function (evName) {
          _eventSource.addEventListener(evName, function (ev) {
            var parsed = null;
            try { parsed = JSON.parse(ev.data || 'null'); } catch (e) { parsed = ev.data; }
            emitLocal(evName, parsed);
          });
        });
        _eventSource.onerror = function () {
          if (_eventSource) {
            _eventSource.close();
            _eventSource = null;
          }
          startPollFallback();
        };
      } catch (e) {
        startPollFallback();
      }
    }

    return function unsubscribe() {
      var arr = _listeners[eventName] || [];
      var idx = arr.indexOf(handler);
      if (idx !== -1) arr.splice(idx, 1);
    };
  }

  function stopEvents() {
    if (_eventSource) {
      try { _eventSource.close(); } catch (e) {}
      _eventSource = null;
    }
    if (_pollTimer) {
      global.clearInterval(_pollTimer);
      _pollTimer = null;
    }
    _listeners = {};
  }

  /* Warn immediately when opened on VS Code Live Server / file:// while BACKEND_MODE is true */
  function warnIfStaticServerOrigin() {
    try {
      if (!isBackendMode() || !global.document || !global.location) return;
      var proto = String(global.location.protocol || '');
      var port = String(global.location.port || '');
      var isStaticPort = proto === 'file:' || port === '5500' || port === '5501' || port === '5502' || port === '8123';
      if (!isStaticPort) return;

      var renderNotice = function () {
        if (!global.document.body || global.document.getElementById('meddonateBackendPortNotice')) return;
        var file = currentPageFile() + (global.location.search || '') + (global.location.hash || '');
        var targetUrl = 'http://localhost:3000/' + file;
        var bar = global.document.createElement('div');
        bar.id = 'meddonateBackendPortNotice';
        bar.setAttribute('role', 'alert');
        bar.style.cssText = 'position:sticky;top:0;z-index:99999;background:#B3452F;color:#fff;padding:10px 16px;font-family:sans-serif;font-size:0.9rem;display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;box-shadow:0 4px 12px rgba(0,0,0,0.18);';
        var txt = global.document.createElement('span');
        txt.textContent = 'Notice: You are viewing MedDonate via VS Code Live Server (' + (proto === 'file:' ? 'file://' : ':' + port) + '), which cannot process API requests.';
        var link = global.document.createElement('a');
        link.href = targetUrl;
        link.textContent = 'Open on Backend Server (http://localhost:3000)';
        link.style.cssText = 'background:#fff;color:#1F5C4E;font-weight:700;padding:5px 12px;border-radius:6px;text-decoration:none;';
        bar.appendChild(txt);
        bar.appendChild(link);
        global.document.body.insertBefore(bar, global.document.body.firstChild);
      };

      if (global.document.readyState === 'loading') {
        global.document.addEventListener('DOMContentLoaded', renderNotice);
      } else {
        renderNotice();
      }
    } catch (e) {}
  }

  warnIfStaticServerOrigin();

  global.API = {
    isBackendMode: isBackendMode,
    buildUrl: buildUrl,
    request: request,
    get: get,
    post: post,
    put: put,
    patch: patch,
    del: del,
    upload: upload,
    setBusy: setBusy,
    subscribeEvents: subscribeEvents,
    stopEvents: stopEvents
  };
})(window);
