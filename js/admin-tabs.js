/* ============================================================
   MEDDONATE ADMIN TABS MODULE (js/admin-tabs.js)
   Implements the 5 Admin-only tabs in ngo-dashboard.html:
     1. NGO Applications (review, request info, approve, reject, doc preview)
     2. NGOs (directory, per-NGO metrics, Filter Dashboard, Open Workspace)
     3. Users (role assignment, Enable/Disable with mandatory reason)
     4. Audit Log (filterable platform event trail)
     5. Settings (platform receipt/alert config & JSON backup)
   ============================================================ */
(function (global) {
  'use strict';

  var DB = global.DB;
  var Auth = global.Auth;

  var appStatusFilter = 'all';
  var appSearchQuery = '';
  var ngoStatusFilter = 'all';
  var ngoSearchQuery = '';
  var userRoleFilter = 'all';
  var userSearchQuery = '';
  var auditActionFilter = 'all';
  var auditSearchQuery = '';

  var pendingReasonAction = null; // { type: 'ngo'|'user', id, action, title, hint, confirmLabel, tone }

  function esc(val) {
    if (DB && typeof DB.escapeHtml === 'function') return DB.escapeHtml(val);
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toast(msg, type) {
    if (global.MedDonateWorkspace && typeof global.MedDonateWorkspace.toast === 'function') {
      global.MedDonateWorkspace.toast(msg, type || 'info');
    }
  }

  function formatDateShort(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function formatBytes(bytes) {
    var b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function statusMeta(status) {
    var map = {
      pending:      { label: 'Pending Review', cls: 'st-pending' },
      under_review: { label: 'Under Review',   cls: 'st-review' },
      needs_info:   { label: 'Needs Info',     cls: 'st-info' },
      approved:     { label: 'Approved',       cls: 'st-approved' },
      rejected:     { label: 'Rejected',       cls: 'st-rejected' },
      suspended:    { label: 'Suspended',      cls: 'st-suspended' }
    };
    return map[status] || { label: String(status || 'Unknown'), cls: 'st-pending' };
  }

  function getActorInfo() {
    var sess = (Auth && Auth.getSession) ? Auth.getSession() : null;
    return {
      name: (sess && sess.name) || 'Platform Admin',
      email: (sess && sess.email) || 'admin@ngo.demo',
      role: (sess && sess.role) || 'admin',
      userId: (sess && sess.userId) || 'usr-demo-admin'
    };
  }

  /* ============================================================
     TAB BADGES
     ============================================================ */
  function updateAdminTabBadges() {
    if (!DB) return;
    var ngos = DB.getNgos();
    var needsReviewCount = ngos.filter(function (n) {
      return n && (n.status === 'pending' || n.status === 'under_review' || n.status === 'needs_info');
    }).length;
    var appBadge = document.getElementById('sbBadgeApps');
    if (appBadge) {
      appBadge.textContent = needsReviewCount;
      appBadge.style.display = needsReviewCount > 0 ? 'inline-flex' : 'none';
    }
    var ngoBadge = document.getElementById('sbBadgeNgos');
    if (ngoBadge) {
      ngoBadge.textContent = ngos.length;
      ngoBadge.style.display = ngos.length > 0 ? 'inline-flex' : 'none';
    }
  }

  /* ============================================================
     MODAL: REQUIRED REASON DIALOG (<dialog>)
     ============================================================ */
  function closeReasonDialog() {
    var dlg = document.getElementById('adminReasonDialog');
    pendingReasonAction = null;
    if (dlg && typeof dlg.close === 'function' && dlg.open) {
      dlg.close();
    } else if (dlg) {
      dlg.removeAttribute('open');
    }
  }

  function openReasonDialog(opts) {
    var dlg = document.getElementById('adminReasonDialog');
    if (!dlg) return;
    pendingReasonAction = opts;
    var titleEl = document.getElementById('adminReasonTitle');
    var hintEl = document.getElementById('adminReasonHint');
    var inputEl = document.getElementById('adminReasonInput');
    var errEl = document.getElementById('adminReasonError');
    var submitBtn = document.getElementById('adminReasonConfirmBtn');

    if (titleEl) titleEl.textContent = opts.title || 'Confirm Action';
    if (hintEl) hintEl.textContent = opts.hint || 'Please enter a reason for this decision.';
    if (inputEl) {
      inputEl.value = '';
      inputEl.setAttribute('aria-invalid', 'false');
    }
    if (errEl) errEl.textContent = '';
    if (submitBtn) {
      submitBtn.textContent = opts.confirmLabel || 'Confirm';
      submitBtn.className = 'btn ' + (opts.btnClass || 'btn-primary');
    }

    if (typeof dlg.showModal === 'function') {
      dlg.showModal();
    } else {
      dlg.setAttribute('open', 'open');
    }
    if (inputEl) inputEl.focus();
  }

  async function submitReasonDialog(e) {
    if (e) e.preventDefault();
    if (!pendingReasonAction) return;

    var inputEl = document.getElementById('adminReasonInput');
    var errEl = document.getElementById('adminReasonError');
    var reason = inputEl ? inputEl.value.trim() : '';

    if (reason.length < 3) {
      if (inputEl) inputEl.setAttribute('aria-invalid', 'true');
      if (errEl) errEl.textContent = 'Please enter a clear reason (at least 3 characters).';
      if (inputEl) inputEl.focus();
      return;
    }
    if (inputEl) inputEl.setAttribute('aria-invalid', 'false');
    if (errEl) errEl.textContent = '';

    var task = pendingReasonAction;
    if (task.type === 'ngo') {
      var ngoOk = await applyNgoDecision(task.id, task.action, reason);
      if (ngoOk !== false) closeReasonDialog();
    } else if (task.type === 'user') {
      var res = await applyUserActiveToggle(task.id, task.nextActive, reason);
      if (res && res.ok) {
        closeReasonDialog();
      } else if (errEl) {
        errEl.textContent = (res && res.error) ? res.error : 'Could not update user status.';
      }
    }
  }

  /* ============================================================
     MODAL: INDEXEDDB DOCUMENT PREVIEW (<dialog>)
     ============================================================ */
  var activeDocObjectUrl = null;

  function revokeActiveDocUrl() {
    if (activeDocObjectUrl && global.URL && typeof global.URL.revokeObjectURL === 'function') {
      try { global.URL.revokeObjectURL(activeDocObjectUrl); } catch (e) {}
    }
    activeDocObjectUrl = null;
  }

  function closeDocDialog() {
    var dlg = document.getElementById('adminDocModal');
    var body = document.getElementById('adminDocModalBody');
    revokeActiveDocUrl();
    if (body) body.innerHTML = '';
    if (dlg && typeof dlg.close === 'function' && dlg.open) {
      dlg.close();
    } else if (dlg) {
      dlg.removeAttribute('open');
    }
  }

  function resolveDocSourceUrl(doc) {
    if (!doc) return '';
    if (doc.dataUrl) return doc.dataUrl;
    if (doc.data && typeof global.Blob !== 'undefined' && global.URL && typeof global.URL.createObjectURL === 'function') {
      var blob = new global.Blob([doc.data], { type: doc.type || 'application/octet-stream' });
      activeDocObjectUrl = global.URL.createObjectURL(blob);
      return activeDocObjectUrl;
    }
    return '';
  }

  function openDocumentPreview(docId, ngoName) {
    var dlg = document.getElementById('adminDocModal');
    var titleEl = document.getElementById('adminDocModalTitle');
    var bodyEl = document.getElementById('adminDocModalBody');
    if (!dlg || !bodyEl || !DB) return;

    revokeActiveDocUrl();
    if (titleEl) titleEl.textContent = 'Document Preview' + (ngoName ? (' — ' + ngoName) : '');
    bodyEl.innerHTML = '<p style="color:var(--ink-soft);">Loading document…</p>';
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', 'open');

    if (DB.isBackendMode && DB.isBackendMode()) {
      fetch(global.API.buildUrl('/documents/' + encodeURIComponent(docId)), { credentials: 'same-origin' })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          var ctype = r.headers.get('content-type') || 'application/octet-stream';
          var disp = r.headers.get('content-disposition') || '';
          var mName = disp.match(/filename="([^"]+)"/i);
          var origName = mName ? decodeURIComponent(mName[1]) : docId;
          return r.blob().then(function (blob) { return { blob: blob, type: ctype, name: origName }; });
        })
        .then(function (info) {
          activeDocObjectUrl = global.URL.createObjectURL(info.blob);
          var isImageB = info.type.indexOf('image/') === 0;
          var isPdfB = info.type.indexOf('pdf') !== -1;
          var metaHtmlB = '<div class="adm-doc-meta"><strong>' + esc(info.name) + '</strong><span>' + esc(formatBytes(info.blob.size)) + '</span></div>';
          if (isImageB) {
            bodyEl.innerHTML = metaHtmlB + '<div class="adm-doc-preview-frame"><img src="' + esc(activeDocObjectUrl) + '" alt="' + esc(info.name) + '"></div>';
          } else if (isPdfB) {
            bodyEl.innerHTML = metaHtmlB + '<iframe class="adm-doc-pdf-frame" src="' + esc(activeDocObjectUrl) + '" title="' + esc(info.name) + '"></iframe>';
          } else {
            bodyEl.innerHTML = metaHtmlB + '<a class="btn btn-outline btn-sm" href="' + esc(activeDocObjectUrl) + '" download="' + esc(info.name) + '">Download File</a>';
          }
          renderAuditTab();
        })
        .catch(function () {
          bodyEl.innerHTML = '<p class="adm-empty-note">Unable to load this document from the server.</p>';
        });
      return;
    }

    DB.getDocument(docId).then(function (doc) {
      var srcUrl = resolveDocSourceUrl(doc);
      if (!doc || !srcUrl) {
        bodyEl.innerHTML = '<p class="adm-empty-note">Document could not be found in local IndexedDB storage (it may have been uploaded in another browser profile).</p>';
        return;
      }
      var isImage = String(doc.type || '').indexOf('image/') === 0 || String(srcUrl).indexOf('data:image/') === 0;
      var isPdf = String(doc.type || '').indexOf('pdf') !== -1 || String(srcUrl).indexOf('data:application/pdf') === 0;

      var metaHtml =
        '<div class="adm-doc-meta">' +
          '<strong>' + esc(doc.name || doc.slotLabel || doc.docType || doc.id) + '</strong>' +
          '<span>' + esc((doc.slotLabel || doc.docType || 'Attachment') + ' • ' + formatBytes(doc.size)) + '</span>' +
        '</div>';

      if (isImage) {
        bodyEl.innerHTML = metaHtml +
          '<div class="adm-doc-preview-frame">' +
            '<img src="' + esc(srcUrl) + '" alt="' + esc(doc.name || 'Uploaded NGO document') + '">' +
          '</div>';
      } else if (isPdf) {
        bodyEl.innerHTML = metaHtml +
          '<iframe class="adm-doc-pdf-frame" src="' + esc(srcUrl) + '" title="' + esc(doc.name || 'PDF document') + '"></iframe>' +
          '<div style="margin-top:10px;"><a class="btn btn-outline btn-sm" href="' + esc(srcUrl) + '" download="' + esc(doc.name || 'document.pdf') + '">Download PDF</a></div>';
      } else {
        bodyEl.innerHTML = metaHtml +
          '<p>File preview unavailable for this format.</p>' +
          '<a class="btn btn-outline btn-sm" href="' + esc(srcUrl) + '" download="' + esc(doc.name || 'document') + '">Download File</a>';
      }
    }).catch(function () {
      bodyEl.innerHTML = '<p class="adm-empty-note">Unable to load this document from storage.</p>';
    });
  }

  /* ============================================================
     1. NGO APPLICATIONS TAB
     ============================================================ */
  async function applyNgoDecision(ngoId, action, reason) {
    if (!DB) return false;
    var ngo = DB.getNgoById(ngoId);
    if (!ngo) {
      toast('NGO record not found.', 'warning');
      return false;
    }

    var actor = getActorInfo();
    var now = new Date().toISOString();
    var statusMap = {
      approve: 'approved',
      under_review: 'under_review',
      needs_info: 'needs_info',
      reject: 'rejected',
      suspend: 'suspended'
    };
    var actionLabels = {
      approve: 'Approved',
      under_review: 'Marked Under Review',
      needs_info: 'Requested More Info',
      reject: 'Rejected',
      suspend: 'Suspended'
    };
    var nextStatus = statusMap[action];
    if (!nextStatus) return false;

    if (DB.isBackendMode && DB.isBackendMode()) {
      var decRes = await DB.apiDecideNgo(ngoId, nextStatus, reason);
      if (!decRes.ok) {
        toast(decRes.error || 'Decision failed.', 'warning');
        return false;
      }
      await DB.hydrateScope({ ngoId: global.getActiveNgoScopeId ? (global.getActiveNgoScopeId() || 'all') : 'all' });
      toast(ngo.name + ': ' + (actionLabels[action] || action), action === 'approve' ? 'success' : 'info');
      if (global.MedDonateWorkspace) {
        global.MedDonateWorkspace.refreshAdminNgoDropdown();
        global.MedDonateWorkspace.reloadHeader();
      }
      renderApplicationsTab();
      renderNgosTab();
      renderAuditTab();
      return true;
    }

    ngo.status = nextStatus;
    if (action === 'approve' || action === 'reject' || action === 'suspend') {
      ngo.decidedAt = now;
    }
    if (action === 'approve' && ngo.verificationLevel !== 'trusted') {
      ngo.verificationLevel = 'verified';
    }
    if (action === 'reject' || action === 'suspend') {
      if (ngo.verificationLevel === 'verified') ngo.verificationLevel = 'basic';
    }

    if (!Array.isArray(ngo.reviewHistory)) ngo.reviewHistory = [];
    ngo.reviewHistory.unshift({
      date: now,
      by: actor.name + ' (Admin)',
      action: actionLabels[action] || action,
      reason: reason
    });

    if (!Array.isArray(ngo.messages)) ngo.messages = [];
    ngo.messages.unshift({
      date: now,
      from: actor.name + ' (Admin)',
      text: '[' + (actionLabels[action] || action) + '] ' + reason
    });

    DB.saveNgo(ngo);

    DB.addAuditEvent({
      color: action === 'approve' ? 'green' : (action === 'reject' || action === 'suspend' ? 'red' : 'blue'),
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'ngo_' + action,
      text: (actionLabels[action] || action) + ' NGO "' + ngo.name + '" — Reason: ' + reason
    });

    toast(ngo.name + ': ' + (actionLabels[action] || action), action === 'approve' ? 'success' : 'info');

    if (global.MedDonateWorkspace) {
      global.MedDonateWorkspace.refreshAdminNgoDropdown();
      global.MedDonateWorkspace.reloadHeader();
    }
    renderApplicationsTab();
    renderNgosTab();
    updateAdminTabBadges();
  }

  function renderApplicationsTab() {
    var host = document.getElementById('adminAppsList');
    if (!host || !DB) return;

    var ngos = DB.getNgos().slice().sort(function (a, b) {
      return String(b.submittedAt || '').localeCompare(String(a.submittedAt || ''));
    });

    var counts = { all: ngos.length, pending: 0, under_review: 0, needs_info: 0, approved: 0, rejected: 0, suspended: 0 };
    ngos.forEach(function (n) {
      if (counts.hasOwnProperty(n.status)) counts[n.status]++;
    });

    // Update pill counts
    document.querySelectorAll('#adminAppsFilterBar [data-app-status]').forEach(function (btn) {
      var k = btn.getAttribute('data-app-status');
      btn.classList.toggle('active', k === appStatusFilter);
      var cntEl = btn.querySelector('.pill-cnt');
      if (cntEl && counts.hasOwnProperty(k)) cntEl.textContent = counts[k];
    });

    var q = appSearchQuery.trim().toLowerCase();
    var filtered = ngos.filter(function (n) {
      if (appStatusFilter !== 'all' && n.status !== appStatusFilter) return false;
      if (!q) return true;
      var p = n.profile || {};
      var hay = [n.name, n.id, p.city, p.locState, p.state, p.regNumber, p.pan, p.contactName, p.email, p.contactEmail, p.category]
        .join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    if (!filtered.length) {
      host.innerHTML =
        '<div class="adm-empty-state">' +
          '<p>No NGO applications match the current filter.</p>' +
        '</div>';
      return;
    }

    host.innerHTML = filtered.map(function (ngo) {
      var p = ngo.profile || {};
      var st = statusMeta(ngo.status);
      var comp = DB.calcNgoCompleteness ? DB.calcNgoCompleteness(ngo) : { pct: 100, missing: [] };
      var flags = Array.isArray(ngo.riskFlags) ? ngo.riskFlags : [];
      var docs = Array.isArray(ngo.documents) ? ngo.documents : [];
      var history = Array.isArray(ngo.reviewHistory) ? ngo.reviewHistory : [];
      var latestDecision = history.length ? history[0] : null;

      var docButtons = docs.length
        ? docs.map(function (docId, idx) {
            return '<button type="button" class="btn btn-outline btn-xs" data-admin-act="preview-doc" data-doc-id="' + esc(docId) + '" data-ngo-name="' + esc(ngo.name) + '">' +
              '📄 Document ' + (idx + 1) +
            '</button>';
          }).join('')
        : '<span class="adm-muted-note">No uploaded documents</span>';

      var flagsHtml = flags.length
        ? '<div class="adm-flag-list">' + flags.map(function (f) {
            return '<span class="adm-risk-pill">⚠️ ' + esc(f.text || f.rule) + '</span>';
          }).join('') + '</div>'
        : '';

      var historyHtml = latestDecision
        ? '<div class="adm-latest-decision">Last decision: <strong>' + esc(latestDecision.action) + '</strong> by ' +
          esc(latestDecision.by) + ' on ' + esc(formatDateShort(latestDecision.date)) +
          (latestDecision.reason ? ' — “' + esc(latestDecision.reason) + '”' : '') + '</div>'
        : '';

      var actionsHtml = '';
      if (ngo.status !== 'approved') {
        actionsHtml += '<button type="button" class="btn btn-primary btn-sm" data-admin-act="ngo-approve" data-ngo-id="' + esc(ngo.id) + '">Approve</button>';
      }
      if (ngo.status === 'pending') {
        actionsHtml += '<button type="button" class="btn btn-outline btn-sm" data-admin-act="ngo-under_review" data-ngo-id="' + esc(ngo.id) + '">Mark Under Review</button>';
      }
      if (ngo.status !== 'needs_info' && ngo.status !== 'rejected') {
        actionsHtml += '<button type="button" class="btn btn-gold btn-sm" data-admin-act="ngo-needs_info" data-ngo-id="' + esc(ngo.id) + '">Request Info</button>';
      }
      if (ngo.status !== 'rejected') {
        actionsHtml += '<button type="button" class="btn btn-danger-outline btn-sm" data-admin-act="ngo-reject" data-ngo-id="' + esc(ngo.id) + '">Reject</button>';
      }
      if (ngo.status === 'approved') {
        actionsHtml += '<button type="button" class="btn btn-outline btn-sm" data-admin-act="ngo-suspend" data-ngo-id="' + esc(ngo.id) + '">Suspend</button>';
      }

      return (
        '<article class="adm-app-card">' +
          '<div class="adm-app-head">' +
            '<div>' +
              '<h3>' + esc(ngo.name) + '</h3>' +
              '<div class="adm-app-sub">' +
                esc(p.category || 'Healthcare NGO') + ' • ' +
                esc([p.city, p.locState || p.state].filter(Boolean).join(', ') || 'Location pending') + ' • ' +
                'Submitted ' + esc(formatDateShort(ngo.submittedAt)) +
              '</div>' +
            '</div>' +
            '<div class="adm-app-badges">' +
              '<span class="adm-status-pill ' + esc(st.cls) + '">' + esc(st.label) + '</span>' +
              '<span class="adm-completeness-pill">Completeness ' + esc(comp.pct) + '%</span>' +
            '</div>' +
          '</div>' +

          flagsHtml +

          '<div class="adm-app-grid">' +
            '<div><span class="adm-kv-lbl">Registration</span><span class="adm-kv-val">' + esc((p.regType || '—') + (p.regNumber ? ' • ' + p.regNumber : '')) + '</span></div>' +
            '<div><span class="adm-kv-lbl">PAN / 12A / 80G</span><span class="adm-kv-val">' + esc([p.pan || '—', p.reg12A, p.reg80G].filter(Boolean).join(' • ')) + '</span></div>' +
            '<div><span class="adm-kv-lbl">Contact</span><span class="adm-kv-val">' + esc([p.contactName, p.phone, p.email || p.contactEmail].filter(Boolean).join(' • ') || '—') + '</span></div>' +
            '<div><span class="adm-kv-lbl">UPI ID</span><span class="adm-kv-val">' + esc(p.upiId || '—') + '</span></div>' +
          '</div>' +

          (p.mission ? '<p class="adm-app-mission">' + esc(p.mission) + '</p>' : '') +

          '<div class="adm-doc-strip">' +
            '<span class="adm-kv-lbl">Documents (' + docs.length + '):</span>' +
            '<div class="adm-doc-btns">' + docButtons + '</div>' +
          '</div>' +

          historyHtml +

          '<div class="adm-app-actions">' + actionsHtml + '</div>' +
        '</article>'
      );
    }).join('');
  }

  /* ============================================================
     2. NGOs DIRECTORY TAB
     ============================================================ */
  function renderNgosTab() {
    var tbody = document.getElementById('adminNgosTableBody');
    if (!tbody || !DB) return;

    var ngos = DB.getNgos().slice();
    var q = ngoSearchQuery.trim().toLowerCase();
    var filtered = ngos.filter(function (n) {
      if (ngoStatusFilter !== 'all' && n.status !== ngoStatusFilter) return false;
      if (!q) return true;
      var p = n.profile || {};
      return [n.name, n.id, p.city, p.locState, p.state, p.category].join(' ').toLowerCase().indexOf(q) !== -1;
    });

    var ngoPortalAllowed = !Auth || Auth.NGO_LOGIN_ENABLED !== false;

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:20px;">No NGOs match your filter.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(function (ngo) {
      var p = ngo.profile || {};
      var st = statusMeta(ngo.status);
      var sdb = DB.forNgo(ngo.id);
      var reqCnt = sdb.getRequests().length;
      var batchCnt = sdb.getBatches().length;
      var donCnt = sdb.getDonations().length;
      var comp = DB.calcNgoCompleteness ? DB.calcNgoCompleteness(ngo) : { pct: 100 };

      var filterBtn = ngo.status === 'approved'
        ? '<button type="button" class="btn btn-outline btn-xs" data-admin-act="filter-ngo" data-ngo-id="' + esc(ngo.id) + '">Filter Dashboard</button>'
        : '<button type="button" class="btn btn-outline btn-xs" data-admin-act="goto-app" data-ngo-id="' + esc(ngo.id) + '">Review App</button>';

      var portalLink = (ngoPortalAllowed && ngo.status === 'approved')
        ? '<a class="btn btn-ghost btn-xs" href="ngo-portal.html?ngo=' + encodeURIComponent(ngo.id) + '">Open Workspace</a>'
        : '';

      return (
        '<tr>' +
          '<td><strong>' + esc(ngo.name) + '</strong><div class="adm-cell-sub">' + esc(p.category || 'Healthcare NGO') + '</div></td>' +
          '<td>' + esc([p.city, p.locState || p.state].filter(Boolean).join(', ') || '—') + '</td>' +
          '<td><span class="adm-status-pill ' + esc(st.cls) + '">' + esc(st.label) + '</span></td>' +
          '<td>' + esc(ngo.verificationLevel || 'none') + ' (' + esc(comp.pct) + '%)</td>' +
          '<td>' + reqCnt + ' reqs • ' + batchCnt + ' batches • ' + donCnt + ' donations</td>' +
          '<td>' + esc(formatDateShort(ngo.submittedAt)) + '</td>' +
          '<td><div class="adm-row-actions">' + filterBtn + portalLink + '</div></td>' +
        '</tr>'
      );
    }).join('');
  }

  /* ============================================================
     3. USERS TAB
     ============================================================ */
  var _cachedUsersList = [];

  async function applyUserActiveToggle(userId, nextActive, reason) {
    if (!Auth || typeof Auth.setUserActive !== 'function') {
      return { ok: false, error: 'Auth module unavailable.' };
    }
    var res = await Auth.setUserActive(userId, nextActive, reason);
    if (res && res.ok) {
      toast((nextActive ? 'Enabled' : 'Disabled') + ' account successfully.', nextActive ? 'success' : 'info');
      await renderUsersTab();
      if (DB && DB.isBackendMode && DB.isBackendMode()) await DB.hydrateScope();
      renderAuditTab();
    } else {
      toast((res && res.error) || 'Operation blocked.', 'warning');
    }
    return res;
  }

  async function renderUsersTab() {
    var tbody = document.getElementById('adminUsersTableBody');
    if (!tbody || !Auth) return;

    var users = [];
    try {
      users = await Auth.listUsers();
      _cachedUsersList = Array.isArray(users) ? users : [];
    } catch (e) {
      users = [];
    }
    var sess = Auth.getSession();
    var activeAdminsCount = users.filter(function (u) { return u && u.role === 'admin' && u.active !== false; }).length;
    var q = userSearchQuery.trim().toLowerCase();

    var filtered = users.filter(function (u) {
      if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
      if (!q) return true;
      var ngo = (u.ngoId && DB) ? DB.getNgoById(u.ngoId) : null;
      return [u.name, u.email, u.role, ngo ? ngo.name : ''].join(' ').toLowerCase().indexOf(q) !== -1;
    });

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:20px;">No accounts match your filter.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(function (u) {
      var isSelf = sess && sess.userId === u.id;
      var isLastAdmin = u.role === 'admin' && u.active !== false && activeAdminsCount <= 1;
      var ngo = (u.ngoId && DB) ? DB.getNgoById(u.ngoId) : null;
      var isActive = u.active !== false;

      var roleOptions = ['donor', 'ngo', 'volunteer', 'admin'].map(function (rKey) {
        var label = Auth.getRoleLabel ? Auth.getRoleLabel(rKey) : rKey;
        return '<option value="' + esc(rKey) + '"' + (u.role === rKey ? ' selected' : '') + '>' + esc(label) + '</option>';
      }).join('');

      var roleDisabledAttr = (isSelf || isLastAdmin) ? ' disabled title="Cannot change your own role or the last active Admin role"' : '';
      var toggleDisabledAttr = (isSelf || isLastAdmin) ? ' disabled title="' + (isSelf ? 'Cannot disable your own signed-in account' : 'Cannot disable the last active Admin account') + '"' : '';
      var toggleLabel = isActive ? 'Disable' : 'Enable';
      var toggleBtnCls = isActive ? 'btn-danger-outline' : 'btn-primary';

      return (
        '<tr>' +
          '<td><strong>' + esc(u.name || 'User') + '</strong>' + (isSelf ? ' <span class="adm-self-tag">You</span>' : '') + '</td>' +
          '<td>' + esc(u.email) + '</td>' +
          '<td>' +
            '<select class="adm-inline-select" aria-label="Role for ' + esc(u.name || u.email) + '" data-admin-role-user="' + esc(u.id) + '" data-prev-role="' + esc(u.role) + '"' + roleDisabledAttr + '>' +
              roleOptions +
            '</select>' +
          '</td>' +
          '<td>' + esc(ngo ? ngo.name : '—') + '</td>' +
          '<td><span class="adm-status-pill ' + (isActive ? 'st-approved' : 'st-rejected') + '">' + (isActive ? 'Active' : 'Disabled') + '</span></td>' +
          '<td>' +
            '<button type="button" class="btn ' + toggleBtnCls + ' btn-xs" data-admin-act="toggle-user" data-user-id="' + esc(u.id) + '" data-next-active="' + (isActive ? '0' : '1') + '"' + toggleDisabledAttr + '>' +
              toggleLabel +
            '</button>' +
          '</td>' +
        '</tr>'
      );
    }).join('');
  }

  /* ============================================================
     4. AUDIT LOG TAB
     ============================================================ */
  function renderAuditTab() {
    var tbody = document.getElementById('adminAuditTableBody');
    var selectEl = document.getElementById('adminAuditTypeFilter');
    if (!tbody || !DB) return;

    var logs = DB.getAuditLog();

    if (selectEl) {
      var cur = auditActionFilter;
      var actions = {};
      logs.forEach(function (entry) {
        if (entry && entry.action) actions[entry.action] = true;
      });
      var opts = ['all'].concat(Object.keys(actions).sort());
      selectEl.innerHTML = opts.map(function (k) {
        return '<option value="' + esc(k) + '">' + (k === 'all' ? 'All Events' : esc(k)) + '</option>';
      }).join('');
      selectEl.value = opts.indexOf(cur) !== -1 ? cur : 'all';
      auditActionFilter = selectEl.value;
    }

    var q = auditSearchQuery.trim().toLowerCase();
    var filtered = logs.filter(function (entry) {
      if (auditActionFilter !== 'all' && entry.action !== auditActionFilter) return false;
      if (!q) return true;
      return [entry.action, entry.actorEmail, entry.actorRole, entry.text].join(' ').toLowerCase().indexOf(q) !== -1;
    });

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--ink-soft);padding:20px;">No audit events recorded yet.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.slice(0, 100).map(function (entry) {
      return (
        '<tr>' +
          '<td style="white-space:nowrap;">' + esc(formatDateTime(entry.time)) + '</td>' +
          '<td><span class="adm-status-pill st-' + esc(entry.color || 'review') + '">' + esc(entry.action || 'event') + '</span></td>' +
          '<td>' + esc((entry.actorEmail || 'system') + (entry.actorRole ? ' (' + entry.actorRole + ')' : '')) + '</td>' +
          '<td>' + esc(entry.text || '') + '</td>' +
        '</tr>'
      );
    }).join('');
  }

  /* ============================================================
     5. SETTINGS TAB
     ============================================================ */
  function populateSettingsForm() {
    if (!DB) return;
    var s = DB.getSettings();
    var map = {
      admSetNgoName: s.ngoName || '',
      admSetEmail: s.email || '',
      admSetPhone: s.phone || '',
      admSetAddress: s.address || '',
      admSetLowStock: s.lowStockThreshold != null ? s.lowStockThreshold : 20,
      admSetExpiryDays: s.expiryWarningDays != null ? s.expiryWarningDays : 30,
      admSetFooterNote: s.receiptFooterNote || ''
    };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = map[id];
    });
  }

  async function saveSettingsForm(e) {
    if (e) e.preventDefault();
    if (!DB) return;

    var lowStock = parseInt((document.getElementById('admSetLowStock') || {}).value, 10);
    var expDays = parseInt((document.getElementById('admSetExpiryDays') || {}).value, 10);
    if (isNaN(lowStock) || lowStock < 1) lowStock = 20;
    if (isNaN(expDays) || expDays < 1) expDays = 30;

    var next = {
      ngoName: String((document.getElementById('admSetNgoName') || {}).value || '').trim() || 'MedDonate Platform',
      email: String((document.getElementById('admSetEmail') || {}).value || '').trim(),
      phone: String((document.getElementById('admSetPhone') || {}).value || '').trim(),
      address: String((document.getElementById('admSetAddress') || {}).value || '').trim(),
      lowStockThreshold: lowStock,
      expiryWarningDays: expDays,
      receiptFooterNote: String((document.getElementById('admSetFooterNote') || {}).value || '').trim()
    };

    var setSubBtn = (e && e.target) ? e.target.querySelector('button[type="submit"]') : null;
    if (global.API) global.API.setBusy(setSubBtn, true, 'Saving…');
    try {
      var res = await DB.saveSettings(next);
      if (res && res.ok === false) {
        toast(res.error || 'Failed to save settings.', 'warning');
        return;
      }
      if (!DB.isBackendMode || !DB.isBackendMode()) {
        var actor = getActorInfo();
        DB.addAuditEvent({
          color: 'green',
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'settings_updated',
          text: 'Updated platform settings (Low stock threshold: ' + lowStock + ', Expiry window: ' + expDays + ' days).'
        });
      } else {
        await DB.hydrateScope();
      }
      toast('Platform settings saved.', 'success');
      renderAuditTab();
    } finally {
      if (global.API) global.API.setBusy(setSubBtn, false);
    }
  }

  async function downloadBackupJson() {
    if (!DB || typeof DB.exportBackup !== 'function') return;
    var payload = await DB.exportBackup();
    if (payload && payload.error) {
      toast(payload.error, 'warning');
      return;
    }
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'meddonate-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('JSON backup downloaded.', 'success');
  }

  var _eventsBound = false;

  /* ============================================================
     EVENT WIRING & PUBLIC API
     ============================================================ */
  function bindEvents() {
    if (_eventsBound) return;
    _eventsBound = true;
    // Applications filter pills & search
    var appFilterBar = document.getElementById('adminAppsFilterBar');
    if (appFilterBar) {
      appFilterBar.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-app-status]');
        if (!btn) return;
        appStatusFilter = btn.getAttribute('data-app-status') || 'all';
        renderApplicationsTab();
      });
    }
    var appSearch = document.getElementById('adminAppsSearch');
    if (appSearch) {
      appSearch.addEventListener('input', function () {
        appSearchQuery = appSearch.value;
        renderApplicationsTab();
      });
    }

    // NGOs search & filter
    var ngoSearch = document.getElementById('adminNgosSearch');
    if (ngoSearch) {
      ngoSearch.addEventListener('input', function () {
        ngoSearchQuery = ngoSearch.value;
        renderNgosTab();
      });
    }
    var ngoStatusSel = document.getElementById('adminNgosStatusFilter');
    if (ngoStatusSel) {
      ngoStatusSel.addEventListener('change', function () {
        ngoStatusFilter = ngoStatusSel.value;
        renderNgosTab();
      });
    }

    // Users search & filter + role select change
    var userSearch = document.getElementById('adminUsersSearch');
    if (userSearch) {
      userSearch.addEventListener('input', function () {
        userSearchQuery = userSearch.value;
        renderUsersTab();
      });
    }
    var userRoleSel = document.getElementById('adminUsersRoleFilter');
    if (userRoleSel) {
      userRoleSel.addEventListener('change', function () {
        userRoleFilter = userRoleSel.value;
        renderUsersTab();
      });
    }
    var usersTable = document.getElementById('adminUsersTableBody');
    if (usersTable) {
      usersTable.addEventListener('change', async function (e) {
        var sel = e.target.closest('[data-admin-role-user]');
        if (!sel || !Auth) return;
        var uid = sel.getAttribute('data-admin-role-user');
        var prevRole = sel.getAttribute('data-prev-role');
        var nextRole = sel.value;
        var res = await Auth.setUserRole(uid, nextRole);
        if (!res || !res.ok) {
          sel.value = prevRole;
          toast((res && res.error) || 'Could not change role.', 'warning');
        } else {
          sel.setAttribute('data-prev-role', nextRole);
          toast('Updated account role to ' + (Auth.getRoleLabel ? Auth.getRoleLabel(nextRole) : nextRole) + '.', 'success');
          await renderUsersTab();
          if (DB && DB.isBackendMode && DB.isBackendMode()) await DB.hydrateScope();
          renderAuditTab();
        }
      });
    }

    // Audit search & type filter
    var auditSearch = document.getElementById('adminAuditSearch');
    if (auditSearch) {
      auditSearch.addEventListener('input', function () {
        auditSearchQuery = auditSearch.value;
        renderAuditTab();
      });
    }
    var auditTypeSel = document.getElementById('adminAuditTypeFilter');
    if (auditTypeSel) {
      auditTypeSel.addEventListener('change', function () {
        auditActionFilter = auditTypeSel.value;
        renderAuditTab();
      });
    }

    // Settings form & backup button
    var settingsForm = document.getElementById('adminSettingsForm');
    if (settingsForm) settingsForm.addEventListener('submit', saveSettingsForm);
    var backupBtn = document.getElementById('adminBackupBtn');
    if (backupBtn) backupBtn.addEventListener('click', downloadBackupJson);

    // Reason dialog & Doc modal controls
    var reasonForm = document.getElementById('adminReasonForm');
    if (reasonForm) reasonForm.addEventListener('submit', submitReasonDialog);
    var reasonCancel = document.getElementById('adminReasonCancelBtn');
    if (reasonCancel) reasonCancel.addEventListener('click', closeReasonDialog);
    var docClose = document.getElementById('adminDocCloseBtn');
    if (docClose) docClose.addEventListener('click', closeDocDialog);

    // Delegated button actions inside Admin panels
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-admin-act]');
      if (!btn) return;
      var act = btn.getAttribute('data-admin-act');
      var ngoId = btn.getAttribute('data-ngo-id');

      if (act === 'preview-doc') {
        openDocumentPreview(btn.getAttribute('data-doc-id'), btn.getAttribute('data-ngo-name'));
      } else if (act === 'ngo-approve') {
        var n1 = DB && DB.getNgoById(ngoId);
        openReasonDialog({
          type: 'ngo', id: ngoId, action: 'approve',
          title: 'Approve NGO: ' + (n1 ? n1.name : ngoId),
          hint: 'Enter an approval note to record in the NGO review history and audit log.',
          confirmLabel: 'Approve NGO', btnClass: 'btn-primary'
        });
      } else if (act === 'ngo-under_review') {
        var n2 = DB && DB.getNgoById(ngoId);
        openReasonDialog({
          type: 'ngo', id: ngoId, action: 'under_review',
          title: 'Mark Under Review: ' + (n2 ? n2.name : ngoId),
          hint: 'Record a status note for internal review tracking.',
          confirmLabel: 'Mark Under Review', btnClass: 'btn-outline'
        });
      } else if (act === 'ngo-needs_info') {
        var n3 = DB && DB.getNgoById(ngoId);
        openReasonDialog({
          type: 'ngo', id: ngoId, action: 'needs_info',
          title: 'Request Information: ' + (n3 ? n3.name : ngoId),
          hint: 'Tell the applicant what missing document or clarification is required.',
          confirmLabel: 'Send Info Request', btnClass: 'btn-gold'
        });
      } else if (act === 'ngo-reject') {
        var n4 = DB && DB.getNgoById(ngoId);
        openReasonDialog({
          type: 'ngo', id: ngoId, action: 'reject',
          title: 'Reject NGO Application: ' + (n4 ? n4.name : ngoId),
          hint: 'Provide a clear rejection reason for the applicant and audit log.',
          confirmLabel: 'Reject Application', btnClass: 'btn-danger-outline'
        });
      } else if (act === 'ngo-suspend') {
        var n5 = DB && DB.getNgoById(ngoId);
        openReasonDialog({
          type: 'ngo', id: ngoId, action: 'suspend',
          title: 'Suspend NGO: ' + (n5 ? n5.name : ngoId),
          hint: 'Explain why this NGO is being suspended. Its portal access will be blocked immediately.',
          confirmLabel: 'Suspend NGO', btnClass: 'btn-danger-outline'
        });
      } else if (act === 'filter-ngo') {
        var sel = document.getElementById('adminNgoFilter');
        if (sel) sel.value = ngoId;
        if (global.MedDonateWorkspace) {
          global.MedDonateWorkspace.setNgoFilter(ngoId);
          global.MedDonateWorkspace.switchTab('overview', { updateHash: true });
        }
      } else if (act === 'goto-app') {
        appStatusFilter = 'all';
        if (global.MedDonateWorkspace) {
          global.MedDonateWorkspace.switchTab('applications', { updateHash: true });
        }
      } else if (act === 'toggle-user') {
        var uid = btn.getAttribute('data-user-id');
        var nextActive = btn.getAttribute('data-next-active') === '1';
        var u = _cachedUsersList.find(function (x) { return x && x.id === uid; });
        openReasonDialog({
          type: 'user', id: uid, nextActive: nextActive,
          title: (nextActive ? 'Enable' : 'Disable') + ' User: ' + (u ? u.email : uid),
          hint: 'Provide a mandatory reason recorded in the platform audit log.',
          confirmLabel: nextActive ? 'Enable Account' : 'Disable Account',
          btnClass: nextActive ? 'btn-primary' : 'btn-danger-outline'
        });
      }
    });
  }

  function onTabActivated(tabId) {
    if (tabId === 'applications') renderApplicationsTab();
    else if (tabId === 'ngos') renderNgosTab();
    else if (tabId === 'users') renderUsersTab();
    else if (tabId === 'audit') renderAuditTab();
    else if (tabId === 'settings') populateSettingsForm();
  }

  async function init() {
    if (global.NGO_SESSION_PROMISE && typeof global.NGO_SESSION_PROMISE.then === 'function') {
      var s = await global.NGO_SESSION_PROMISE;
      if (!s) return;
    }
    if (DB && DB.isBackendMode && DB.isBackendMode()) {
      await DB.hydrateScope({ ngoId: global.getActiveNgoScopeId ? (global.getActiveNgoScopeId() || 'all') : 'all' });
    }
    bindEvents();
    renderApplicationsTab();
    renderNgosTab();
    await renderUsersTab();
    renderAuditTab();
    populateSettingsForm();
    updateAdminTabBadges();
  }

  function refreshAll() {
    renderApplicationsTab();
    renderNgosTab();
    renderUsersTab();
    renderAuditTab();
    populateSettingsForm();
    updateAdminTabBadges();
  }

  global.AdminTabs = {
    init: init,
    onTabActivated: onTabActivated,
    refreshAll: refreshAll
  };
})(window);
