/* ============================================================
   MEDDONATE WORKSPACE CORE MODULE (js/operator-core.js)
   Tabular Operations (Medicine-Only Donations — zero monetary/₹):
   1. Overview (medicine KPIs, drive progress, monthly & category charts, Attention table)
   2. Requests Table (filters, bulk approve/reject, FEFO batch match, history timeline)
   3. Medicine Inventory Catalog (available vs reserved + restock alert + WhatsApp copy)
   4. Batches A4 QR Print Sheet & Inventory sync
   5. Medicine Donations Verification, jsPDF Receipts & Category Distribution
   ============================================================ */
(function (global) {
  'use strict';

  var PIPELINE_STAGES = ['Pending', 'Approved', 'Packed', 'Dispatched', 'Delivered'];
  var DRIVE_GOALS = [
    { name: 'Rural Clinic Support', icon: '🏥', area: '6 Rural Clinics · Primary Care', goalUnits: 500 },
    { name: 'Monsoon Medical Aid', icon: '🌧️', area: 'Flood Relief · Antibiotics & ORS', goalUnits: 350 },
    { name: 'Senior Care Fund', icon: '🩺', area: 'Chronic Care Refills · Diabetes & Heart', goalUnits: 300 },
    { name: 'Emergency Relief Drive', icon: '🚑', area: 'Urgent First-Aid & Dispatch Kits', goalUnits: 400 },
    { name: 'Mobile Health Camp — Rohini', icon: '⛺', area: 'Rohini Sector-14 Field Camp', goalUnits: 250 }
  ];

  var selectedRequestIds = new Set();
  var pendingRejectIds = [];
  var activeDistBucketId = null;

  var overviewWhereChartInstance = null;
  var distBreakdownChartInstance = null;

  function esc(s) {
    return (global.DB && typeof global.DB.escapeHtml === 'function')
      ? global.DB.escapeHtml(s)
      : String(s == null ? '' : s);
  }

  function formatIndian(n) {
    return (global.DB && typeof global.DB.formatIndian === 'function')
      ? global.DB.formatIndian(n)
      : String(Math.round(Number(n) || 0));
  }

  function parseUnits(d) {
    if (!d) return 0;
    if (d.units !== undefined && d.units !== null && !isNaN(Number(d.units))) {
      return Math.max(0, Math.round(Number(d.units)));
    }
    var m = String(d.quantity || '').match(/(\d+)/);
    return m ? Math.max(0, parseInt(m[1], 10)) : 0;
  }

  function getActiveNgoScopeId() {
    if (typeof global.getActiveNgoScopeId === 'function') {
      return global.getActiveNgoScopeId();
    }
    return null;
  }

  function getSDB() {
    if (global.DB && typeof global.DB.forNgo === 'function') {
      return global.DB.forNgo(getActiveNgoScopeId());
    }
    return global.DB;
  }

  function isReadOnlyMode() {
    return !!global.WORKSPACE_READONLY;
  }

  function toast(msg, type) {
    if (global._opBridge && typeof global._opBridge.toast === 'function') {
      global._opBridge.toast(msg, type);
    }
  }

  function actorInfo() {
    var sess = global.Auth ? global.Auth.getSession() : null;
    var role = (sess && sess.role) || 'admin';
    var fallbackLabel = (global.Auth && global.Auth.getRoleLabel) ? global.Auth.getRoleLabel(role) : 'Admin';
    return {
      email: (sess && sess.email) || 'admin@ngo.demo',
      role: role,
      name: (sess && sess.name) || fallbackLabel
    };
  }

  function auditLog(action, text, color) {
    if (!global.DB || typeof global.DB.addAuditEvent !== 'function') return;
    var a = actorInfo();
    global.DB.addAuditEvent({
      color: color || 'green',
      actorEmail: a.email,
      actorRole: a.role,
      action: action,
      text: text
    });
  }

  function formatDisplayDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null;
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var target = new Date(dateStr);
    if (isNaN(target.getTime())) return null;
    target.setHours(0, 0, 0, 0);
    return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  }

  function setStatValue(id, target, opts) {
    var el = document.getElementById(id);
    if (!el) return;
    opts = opts || {};
    var prefix = opts.prefix || '';
    var suffix = opts.suffix || '';
    var endVal = Math.max(0, Math.round(Number(target) || 0));

    if (typeof requestAnimationFrame === 'undefined' || opts.immediate) {
      el.textContent = prefix + formatIndian(endVal) + suffix;
      return;
    }

    var current = Number(el.getAttribute('data-curr') || 0);
    el.setAttribute('data-curr', String(endVal));
    if (current === endVal && el.textContent && el.textContent !== '0') {
      el.textContent = prefix + formatIndian(endVal) + suffix;
      return;
    }

    var start = null;
    var duration = 600;
    function step(ts) {
      if (!start) start = ts;
      var p = Math.min((ts - start) / duration, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      var val = Math.round(current + (endVal - current) * eased);
      el.textContent = prefix + formatIndian(val) + suffix;
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  /* ============================================================
     1. OVERVIEW (Medicine KPIs, Drives, Charts, Attention Table)
     ============================================================ */
  function refreshOverview() {
    if (!global.DB) return;
    var sdb = getSDB();
    var scopeId = getActiveNgoScopeId();
    var isSingleNgo = Boolean(scopeId && scopeId !== 'all');

    var donations = sdb.getDonations().filter(function (d) { return d && d.type !== 'Money'; });
    var requests = sdb.getRequests();
    var batches = sdb.getBatches();
    var inventory = sdb.getInventory();
    var settings = global.DB.getSettings();
    var users = global.DB.getUsers();
    var volunteers = global.DB.getVolunteers();
    var beneficiaries = sdb.getBeneficiaries();

    var totalUnitsDonated = 0;
    var donorSet = new Set();
    donations.forEach(function (d) {
      if (d.status !== 'Rejected') {
        totalUnitsDonated += parseUnits(d);
      }
      if (d.donorId || d.donorName) {
        donorSet.add(d.donorId || d.donorName);
      }
    });
    if (!isSingleNgo) {
      users.forEach(function (u) {
        if (u && u.role === 'donor') donorSet.add(u.id || u.email);
      });
    }

    var volSet = new Set();
    users.forEach(function (u) {
      if (u && u.role === 'volunteer' && (!isSingleNgo || u.ngoId === scopeId)) volSet.add(u.email || u.id);
    });
    volunteers.forEach(function (v) {
      if (v && (!isSingleNgo || v.ngoId === scopeId)) volSet.add(v.email || v.phone || v.name);
    });
    var volunteerCount = volSet.size;

    var deliveredCount = donations.filter(function (d) { return d && d.status === 'Delivered'; }).length;
    var benHelped = beneficiaries.length
      ? beneficiaries.length
      : (deliveredCount > 0 ? deliveredCount * 85 + 240 : 0);

    var activeDrivesCount = DRIVE_GOALS.length;
    var pendingRequestsCount = requests.filter(function (r) {
      return r && (r.status === 'Pending' || r.status === 'Approved' || r.status === 'Packed');
    }).length;

    setStatValue('oStat0', totalUnitsDonated);
    setStatValue('oStat4', donorSet.size);
    setStatValue('oStat1', volunteerCount);
    setStatValue('oStat2', benHelped);
    setStatValue('oStat3', activeDrivesCount);
    setStatValue('oStat5', pendingRequestsCount);

    var subEl = document.getElementById('oStat0Sub');
    if (subEl) subEl.textContent = donations.length + ' medicine pledges';

    renderDriveProgressTable(donations);
    renderAttentionTable(donations, requests, batches, inventory, settings);
    updateOverviewCharts(donations);

    if (global._opBridge && typeof global._opBridge.updateTabBadges === 'function') {
      global._opBridge.updateTabBadges();
    }
  }

  function renderDriveProgressTable(donations) {
    var host = document.getElementById('opCampaignList');
    if (!host) return;

    var unitsByDrive = {};
    donations.forEach(function (d) {
      if (!d || d.status === 'Rejected') return;
      var key = d.campaign || 'Rural Clinic Support';
      unitsByDrive[key] = (unitsByDrive[key] || 0) + parseUnits(d);
    });

    host.innerHTML = DRIVE_GOALS.slice(0, 4).map(function (c) {
      var collected = unitsByDrive[c.name] || 0;
      var pct = Math.min(100, Math.round((collected / c.goalUnits) * 100));
      var badgeTxt = pct >= 100 ? 'Goal Reached' : (pct >= 75 ? 'Near Goal' : 'Active');
      var badgeCls = pct >= 100 ? 'op-st-delivered' : (pct >= 75 ? 'op-urg-medium' : 'op-st-instock');
      var stateCls = pct >= 100 ? ' is-done' : (pct >= 75 ? ' is-near' : '');
      return '<div class="op-camp-item' + stateCls + '" data-drive="' + esc(c.name) + '" role="button" tabindex="0" title="Click to view donations for ' + esc(c.name) + '">' +
        '<div class="op-camp-top">' +
          '<span>' + (c.icon || '💊') + ' ' + esc(c.name) + '</span>' +
          '<span class="op-badge ' + badgeCls + '">' + esc(badgeTxt) + '</span>' +
        '</div>' +
        '<div class="op-camp-sub">' + esc(c.area || 'Active medicine collection drive') + '</div>' +
        '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%;"></div></div>' +
        '<div class="op-camp-nums">' +
          '<span><strong>' + formatIndian(collected) + '</strong> units donated</span>' +
          '<span>' + pct + '% of ' + formatIndian(c.goalUnits) + ' goal</span>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  /* Tabular Action Queue on Overview */
  function renderAttentionTable(donations, requests, batches, inventory, settings) {
    var tbody = document.getElementById('opActionInboxBody');
    if (!tbody) return;

    var warnDays = Number(settings.expiryWarningDays || 30);
    var pendingReqs = requests.filter(function (r) { return !r.status || r.status === 'Pending'; }).length;
    var expiringBatches = batches.filter(function (b) {
      if (!b || b.status === 'Delivered') return false;
      var d = daysUntil(b.expiry);
      return d !== null && d >= 0 && d <= warnDays;
    }).length;
    var lowStockItems = inventory.filter(function (item) {
      if (!item || item.retired) return false;
      var avail = Math.max(0, (Number(item.totalStock) || 0) - (Number(item.reservedStock) || 0));
      return avail <= (Number(item.reorderThreshold) || settings.lowStockThreshold || 20);
    }).length;
    var unverifiedDonations = donations.filter(function (d) { return d && d.status === 'Received'; }).length;

    var rows = [
      { area: 'Pending Medicine Requests', detail: 'Review urgency & reserve stock', count: pendingReqs, cls: pendingReqs > 0 ? 'op-urg-high' : 'op-st-instock', section: 'requests', btn: 'Open Requests' },
      { area: 'Batches Expiring <= ' + warnDays + ' Days', detail: 'Prioritize FEFO dispatch & QR print', count: expiringBatches, cls: expiringBatches > 0 ? 'op-st-out' : 'op-st-instock', section: 'batches', btn: 'Open Batches' },
      { area: 'Low / Out-of-Stock Catalog', detail: 'Generate WhatsApp replenishment alert', count: lowStockItems, cls: lowStockItems > 0 ? 'op-urg-high' : 'op-st-instock', section: 'inventory', btn: 'Open Inventory' },
      { area: 'Unverified Medicine Pledges', detail: 'Verify receipt & generate NGO receipt ID', count: unverifiedDonations, cls: unverifiedDonations > 0 ? 'op-urg-high' : 'op-st-instock', section: 'donations', btn: 'Open Donations' }
    ];

    tbody.innerHTML = rows.map(function (r) {
      return '<tr>' +
        '<td><strong>' + esc(r.area) + '</strong><div style="font-size:0.74rem;color:var(--ink-soft);">' + esc(r.detail) + '</div></td>' +
        '<td><span class="op-badge ' + r.cls + '">' + r.count + '</span></td>' +
        '<td><button type="button" class="btn-action-sm btn-action-primary act-jump-section" data-jump="' + r.section + '">' + esc(r.btn) + ' &rarr;</button></td>' +
      '</tr>';
    }).join('');
  }

  function updateOverviewCharts(donations) {
    if (typeof global.Chart === 'undefined') return;

    var monthlyChart = global._opBridge && global._opBridge.getDonationsChart();
    if (monthlyChart) {
      var labels = [];
      var keys = [];
      var now = new Date();
      for (var i = 5; i >= 0; i--) {
        var dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
        var ym = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0');
        keys.push(ym);
        labels.push(dt.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }));
      }
      var unitSums = {};
      donations.forEach(function (d) {
        if (!d || d.status === 'Rejected' || !d.date) return;
        var k = String(d.date).slice(0, 7);
        unitSums[k] = (unitSums[k] || 0) + parseUnits(d);
      });
      monthlyChart.data.labels = labels;
      monthlyChart.data.datasets[0].label = 'Medicine Units Donated';
      monthlyChart.data.datasets[0].data = keys.map(function (k) { return unitSums[k] || 0; });
      monthlyChart.update();
    }

    var dist = getSDB().getMedicineDistribution();
    var whereEl = document.getElementById('overviewWhereChart');
    if (whereEl) {
      var wLabels = dist.buckets.map(function (b) { return b.label; });
      var wData = dist.buckets.map(function (b) { return b.units; });
      var wColors = dist.buckets.map(function (b) { return b.color; });
      if (overviewWhereChartInstance) {
        overviewWhereChartInstance.data.labels = wLabels;
        overviewWhereChartInstance.data.datasets[0].data = wData;
        overviewWhereChartInstance.update();
      } else {
        overviewWhereChartInstance = new global.Chart(whereEl, {
          type: 'doughnut',
          data: {
            labels: wLabels,
            datasets: [{ data: wData, backgroundColor: wColors, borderWidth: 1 }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '62%',
            plugins: {
              legend: { position: 'right', labels: { boxWidth: 11, font: { size: 11 } } }
            }
          }
        });
      }
    }
  }

  /* ============================================================
     2. REQUESTS TABLE PIPELINE (FEFO batch match + Bulk + Timeline)
     ============================================================ */
  function getFilteredPipelineRequests() {
    var list = global.DB ? getSDB().getRequests() : [];
    var search = (document.getElementById('reqPipeSearch') && document.getElementById('reqPipeSearch').value || '').trim().toLowerCase();
    var st = document.getElementById('reqPipeStatusFilter') ? document.getElementById('reqPipeStatusFilter').value : 'all';
    var urg = document.getElementById('reqPipeUrgencyFilter') ? document.getElementById('reqPipeUrgencyFilter').value : 'all';
    var area = document.getElementById('reqPipeAreaFilter') ? document.getElementById('reqPipeAreaFilter').value : 'all';
    var fromD = document.getElementById('reqPipeDateFrom') ? document.getElementById('reqPipeDateFrom').value : '';
    var toD = document.getElementById('reqPipeDateTo') ? document.getElementById('reqPipeDateTo').value : '';

    return list.filter(function (r) {
      if (!r) return false;
      var status = r.status || 'Pending';
      if (st !== 'all' && status !== st) return false;
      if (urg !== 'all' && (r.urgency || 'Medium') !== urg) return false;
      if (area !== 'all' && r.area !== area) return false;
      var dStr = r.isoDate || r.date || '';
      if (fromD && dStr && dStr < fromD) return false;
      if (toD && dStr && dStr > toD) return false;
      if (search) {
        var hay = [r.id, r.medicine, r.requester, r.area, r.phone, r.category].join(' ').toLowerCase();
        if (hay.indexOf(search) === -1) return false;
      }
      return true;
    }).slice().reverse();
  }

  function statusBadgeClass(status) {
    var k = String(status || 'Pending').toLowerCase().replace(/\s+/g, '');
    return 'op-st-' + k;
  }

  function urgencyBadgeClass(urg) {
    var k = String(urg || 'Medium').toLowerCase();
    return 'op-urg-' + k;
  }

  function buildSuggestedBatchHtml(req) {
    var sug = getSDB().suggestBatchForRequest(req);
    if (!sug) {
      return '<span class="op-batch-chip is-none">No stock batch</span>';
    }
    var b = sug.batch;
    var cls = sug.coversFull ? '' : ' is-short';
    var txt = esc(b.id) + ' (' + b.quantity + 'u · Exp ' + esc(b.expiry) + ')';
    if (!sug.coversFull) txt += ' ⚠ Partial';
    return '<span class="op-batch-chip' + cls + '" title="Suggested by Earliest-Expiry-First (FEFO)">' + txt + '</span>';
  }

  function getNextPipelineStage(status) {
    var idx = PIPELINE_STAGES.indexOf(status || 'Pending');
    if (idx >= 0 && idx < PIPELINE_STAGES.length - 1) return PIPELINE_STAGES[idx + 1];
    return null;
  }

  function syncAreaDropdownOptions() {
    var areaSet = new Set(['Rohini', 'Lajpat Nagar', 'Najafgarh', 'Dwarka', 'Saket', 'Okhla', 'Shahdara', 'Karol Bagh']);
    (getSDB().getRequests() || []).forEach(function (r) { if (r && r.area) areaSet.add(r.area); });

    ['reqPipeAreaFilter', 'npReqArea'].forEach(function (elId) {
      var sel = document.getElementById(elId);
      if (!sel) return;
      var cur = sel.value;
      var prefix = elId === 'reqPipeAreaFilter' ? '<option value="all">All Areas</option>' : '';
      sel.innerHTML = prefix + Array.from(areaSet).sort().map(function (a) {
        return '<option value="' + esc(a) + '">' + esc(a) + '</option>';
      }).join('');
      if (cur && (cur === 'all' || areaSet.has(cur))) sel.value = cur;
    });
  }

  function updateRequestBulkBar() {
    var bar = document.getElementById('reqBulkBar');
    var cnt = document.getElementById('reqBulkCount');
    if (!bar || !cnt) return;
    if (selectedRequestIds.size > 0) {
      cnt.textContent = selectedRequestIds.size + ' request' + (selectedRequestIds.size === 1 ? '' : 's') + ' selected';
      bar.classList.add('visible');
    } else {
      bar.classList.remove('visible');
    }
  }

  function renderRequestsPipeline() {
    if (!global.DB) return;
    syncAreaDropdownOptions();
    var filtered = getFilteredPipelineRequests();
    var all = getSDB().getRequests();
    var pCount = document.getElementById('reqPipeTotalCount');
    if (pCount) pCount.textContent = filtered.length + ' of ' + all.length + ' requests';

    renderRequestsTable(filtered);
    updateRequestBulkBar();
  }

  function renderRequestsTable(list) {
    var tbody = document.getElementById('reqPipelineBody');
    if (!tbody) return;
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:30px;color:var(--ink-soft);">No medicine requests match your filters. Try adjusting filters or click <strong>+ New Request</strong>.</td></tr>';
      return;
    }

    tbody.innerHTML = list.map(function (r) {
      var idStr = String(r.id);
      var checked = selectedRequestIds.has(idStr) ? ' checked' : '';
      var st = r.status || 'Pending';
      var nextStage = getNextPipelineStage(st);
      var canReject = st !== 'Rejected' && st !== 'Delivered';

      return '<tr data-req-id="' + esc(idStr) + '">' +
        '<td><input type="checkbox" class="req-row-chk" data-id="' + esc(idStr) + '" aria-label="Select request ' + esc(idStr) + '"' + checked + '></td>' +
        '<td><strong>#' + esc(idStr) + '</strong><div style="font-size:0.74rem;color:var(--ink-soft);">' + esc(formatDisplayDate(r.isoDate || r.date)) + '</div></td>' +
        '<td><strong>' + esc(r.medicine) + '</strong><div style="font-size:0.74rem;color:var(--ink-soft);">' + esc(r.category || 'General') + '</div></td>' +
        '<td><strong>' + esc(r.qty) + '</strong></td>' +
        '<td>' + buildSuggestedBatchHtml(r) + '</td>' +
        '<td>' + esc(r.requester) + '<div style="font-size:0.74rem;color:var(--ink-soft);">📍 ' + esc(r.area) + ' · 📞 ' + esc(r.phone || '—') + '</div></td>' +
        '<td><span class="op-badge ' + urgencyBadgeClass(r.urgency) + '">' + esc(r.urgency || 'Medium') + '</span></td>' +
        '<td><span class="op-badge ' + statusBadgeClass(st) + '">' + esc(st) + '</span>' +
          (r.rejectReason ? '<div style="font-size:0.72rem;color:var(--red-600);margin-top:3px;">Reason: ' + esc(r.rejectReason) + '</div>' : '') +
        '</td>' +
        '<td>' +
          '<div style="display:flex;gap:5px;flex-wrap:wrap;">' +
            (nextStage ? '<button type="button" class="btn-action-sm btn-action-primary act-req-stage" data-id="' + esc(idStr) + '" data-next="' + esc(nextStage) + '">→ ' + esc(nextStage === 'Approved' ? 'Approve' : nextStage) + '</button>' : '') +
            (canReject ? '<button type="button" class="btn-action-sm act-req-reject" data-id="' + esc(idStr) + '" style="color:var(--red-600);">✕ Reject</button>' : '') +
            '<button type="button" class="btn-action-sm act-req-history" data-id="' + esc(idStr) + '" title="View status timeline">🕒 Log</button>' +
          '</div>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  async function handleRequestStageChange(reqId, targetStage, opts) {
    if (isReadOnlyMode()) { toast('Read-only preview: changes disabled.', 'error'); return false; }
    opts = opts || {};
    var a = actorInfo();
    var res = await getSDB().transitionRequestStatus(reqId, targetStage, {
      actorName: a.name,
      batchId: opts.batchId,
      reason: opts.reason,
      note: opts.note
    });
    if (!res || !res.ok) {
      toast((res && res.error) || 'Could not update request.', 'error');
      return false;
    }

    var req = res.request;
    if (res.changed) {
      var detail = 'Request #' + req.id + ' (' + req.medicine + ' × ' + req.qty + ') → ' + targetStage;
      if (opts.reason) detail += ' — Reason: ' + opts.reason;
      auditLog('request_' + targetStage.toLowerCase(), detail, targetStage === 'Rejected' ? 'red' : 'green');
      if (!opts.silent) {
        toast('✓ Request #' + req.id + ' moved to ' + targetStage, targetStage === 'Rejected' ? 'info' : 'success');
      }
    }

    if (global._opBridge && typeof global._opBridge.reloadRequests === 'function') {
      global._opBridge.reloadRequests();
    }
    renderRequestsPipeline();
    renderInventory();
    refreshOverview();
    return true;
  }

  function openRejectPipelineModal(ids) {
    pendingRejectIds = Array.isArray(ids) ? ids : [ids];
    var modal = document.getElementById('rejectPipelineReqModal');
    var info = document.getElementById('rejectPipeTargetLabel');
    var reasonInput = document.getElementById('rejectPipeReasonInput');
    if (info) {
      info.textContent = pendingRejectIds.length > 1
        ? 'Rejecting ' + pendingRejectIds.length + ' selected requests (any reserved stock will be released).'
        : 'Rejecting Request #' + pendingRejectIds[0] + ' (any reserved stock will be released).';
    }
    if (reasonInput) reasonInput.value = '';
    if (modal) modal.classList.add('open');
  }

  function openRequestHistoryModal(reqId) {
    var list = getSDB().getRequests();
    var req = list.find(function (r) { return String(r.id) === String(reqId); });
    if (!req) return;
    var modal = document.getElementById('reqHistoryModal');
    var metaEl = document.getElementById('reqHistoryMeta');
    var listEl = document.getElementById('reqHistoryTimeline');

    if (metaEl) {
      metaEl.innerHTML =
        '<div><strong>Request #' + esc(req.id) + '</strong> &middot; ' + esc(req.medicine) + ' (' + esc(req.qty) + ' units)</div>' +
        '<div style="font-size:0.82rem;color:var(--ink-soft);margin-top:4px;">' +
          'Requester: <strong>' + esc(req.requester) + '</strong> (' + esc(req.phone || '—') + ') · Area: <strong>' + esc(req.area) + '</strong>' +
        '</div>' +
        '<div style="margin-top:8px;">Suggested Best Batch: ' + buildSuggestedBatchHtml(req) + '</div>';
    }

    var history = Array.isArray(req.history) && req.history.length
      ? req.history
      : [{ status: req.status || 'Pending', date: req.isoDate || req.date || '', by: req.requester || 'System', note: 'Request logged' }];

    if (listEl) {
      listEl.innerHTML = history.slice().reverse().map(function (h) {
        return '<li>' +
          '<div><strong>' + esc(h.status) + '</strong> <span style="font-size:0.75rem;color:var(--ink-soft);">· ' + esc(formatDisplayDate(h.date)) + ' by ' + esc(h.by || 'System') + '</span></div>' +
          (h.note ? '<div style="font-size:0.78rem;color:var(--ink-soft);">' + esc(h.note) + '</div>' : '') +
        '</li>';
      }).join('');
    }
    if (modal) modal.classList.add('open');
  }

  /* ============================================================
     3. INVENTORY CATALOG & RESTOCK ALERTS
     ============================================================ */
  function getInventoryComputedRows() {
    var settings = global.DB.getSettings();
    var warnDays = Number(settings.expiryWarningDays || 30);
    return getSDB().getInventory().map(function (item) {
      var total = Math.max(0, Number(item.totalStock) || 0);
      var reserved = Math.min(total, Math.max(0, Number(item.reservedStock) || 0));
      var avail = Math.max(0, total - reserved);
      var thresh = Math.max(1, Number(item.reorderThreshold) || settings.lowStockThreshold || 20);
      var dLeft = daysUntil(item.expiry);

      var stockState = 'instock';
      if (item.retired) stockState = 'retired';
      else if (avail <= 0) stockState = 'out';
      else if (avail <= thresh) stockState = 'low';

      var expState = 'ok';
      if (dLeft !== null) {
        if (dLeft < 0) expState = 'expired';
        else if (dLeft <= warnDays) expState = 'soon';
      }

      return Object.assign({}, item, {
        total: total,
        reserved: reserved,
        available: avail,
        threshold: thresh,
        daysLeft: dLeft,
        stockState: stockState,
        expState: expState
      });
    });
  }

  function renderInventory() {
    if (!global.DB) return;
    var rows = getInventoryComputedRows();

    var activeRows = rows.filter(function (r) { return !r.retired; });
    var totalAvail = activeRows.reduce(function (acc, r) { return acc + r.available; }, 0);
    var lowCount = activeRows.filter(function (r) { return r.stockState === 'low' || r.stockState === 'out'; }).length;
    var expCount = activeRows.filter(function (r) { return r.expState === 'soon' || r.expState === 'expired'; }).length;

    setStatValue('invStatTotal', activeRows.length, { immediate: true });
    setStatValue('invStatAvailable', totalAvail, { immediate: true });
    setStatValue('invStatLow', lowCount, { immediate: true });
    setStatValue('invStatExpiring', expCount, { immediate: true });

    var catSel = document.getElementById('invCategoryFilter');
    if (catSel) {
      var curCat = catSel.value || 'all';
      var cats = Array.from(new Set(rows.map(function (r) { return r.category || 'General'; }))).sort();
      catSel.innerHTML = '<option value="all">All Categories</option>' + cats.map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
      }).join('');
      if (curCat === 'all' || cats.indexOf(curCat) !== -1) catSel.value = curCat;
    }

    var search = (document.getElementById('invSearchInput') && document.getElementById('invSearchInput').value || '').trim().toLowerCase();
    var catFilter = catSel ? catSel.value : 'all';
    var stFilter = document.getElementById('invStatusFilter') ? document.getElementById('invStatusFilter').value : 'all';
    var sortBy = document.getElementById('invSortSelect') ? document.getElementById('invSortSelect').value : 'expiry_asc';

    var filtered = rows.filter(function (r) {
      if (catFilter !== 'all' && r.category !== catFilter) return false;
      if (stFilter === 'expiring') {
        if (r.expState !== 'soon' && r.expState !== 'expired') return false;
      } else if (stFilter === 'retired') {
        if (!r.retired) return false;
      } else if (stFilter !== 'all') {
        if (r.stockState !== stFilter) return false;
      } else {
        if (r.retired) return false;
      }
      if (search) {
        var hay = [r.id, r.name, r.category, r.unit].join(' ').toLowerCase();
        if (hay.indexOf(search) === -1) return false;
      }
      return true;
    });

    filtered.sort(function (a, b) {
      if (sortBy === 'expiry_asc') return (a.expiry || '9999-12-31').localeCompare(b.expiry || '9999-12-31');
      if (sortBy === 'expiry_desc') return (b.expiry || '').localeCompare(a.expiry || '');
      if (sortBy === 'stock_asc') return a.available - b.available;
      if (sortBy === 'stock_desc') return b.available - a.available;
      return (a.name || '').localeCompare(b.name || '');
    });

    var tbody = document.getElementById('invTableBody');
    if (tbody) {
      if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:28px;color:var(--ink-soft);">No medicines match your filters. Click <strong>+ Add Medicine</strong> to add catalog items.</td></tr>';
      } else {
        tbody.innerHTML = filtered.map(function (r) {
          var badgeHtml = '<span class="op-badge op-st-instock">In Stock</span>';
          if (r.stockState === 'low') badgeHtml = '<span class="op-badge op-urg-high">Low</span>';
          else if (r.stockState === 'out') badgeHtml = '<span class="op-badge op-st-out">Out</span>';
          else if (r.stockState === 'retired') badgeHtml = '<span class="op-badge op-st-retired">Retired</span>';

          var expHtml = '<span class="expiry-normal">' + esc(r.expiry || '—') + '</span>';
          if (r.expState === 'expired') expHtml = '<span class="expiry-expired">Expired (' + esc(r.expiry) + ')</span>';
          else if (r.expState === 'soon') expHtml = '<span class="expiry-soon">Expires in ' + r.daysLeft + ' day' + (r.daysLeft === 1 ? '' : 's') + '</span>';

          return '<tr>' +
            '<td><strong>' + esc(r.name) + '</strong><div style="font-size:0.74rem;color:var(--ink-soft);">' + esc(r.id) + ' · ' + esc(r.unit || 'units') + '</div></td>' +
            '<td>' + esc(r.category) + '</td>' +
            '<td>' + formatIndian(r.total) + '</td>' +
            '<td>' + formatIndian(r.reserved) + '</td>' +
            '<td><strong>' + formatIndian(r.available) + '</strong></td>' +
            '<td>' + formatIndian(r.threshold) + '</td>' +
            '<td>' + badgeHtml + '</td>' +
            '<td>' + expHtml + '</td>' +
            '<td>' +
              '<div style="display:flex;gap:5px;">' +
                '<button type="button" class="btn-action-sm act-inv-edit" data-id="' + esc(r.id) + '">✏️ Edit</button>' +
                '<button type="button" class="btn-action-sm act-inv-retire" data-id="' + esc(r.id) + '">' + (r.retired ? '↺ Restore' : 'Retire') + '</button>' +
              '</div>' +
            '</td>' +
          '</tr>';
        }).join('');
      }
    }

    renderLowStockPanel(activeRows);
  }

  function renderLowStockPanel(activeRows) {
    var tbody = document.getElementById('invLowStockBody');
    if (!tbody) return;

    var lowList = activeRows.filter(function (r) {
      return r.stockState === 'low' || r.stockState === 'out';
    });

    if (!lowList.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:16px;color:var(--green-700);font-weight:600;">✅ All active catalog medicines are above their reorder threshold.</td></tr>';
      return;
    }

    tbody.innerHTML = lowList.map(function (r) {
      var suggested = Math.max(r.threshold * 2 - r.available, r.threshold);
      return '<tr>' +
        '<td><strong>' + esc(r.name) + '</strong></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td><span class="op-badge ' + (r.available <= 0 ? 'op-st-out' : 'op-urg-high') + '">' + r.available + ' ' + esc(r.unit || 'units') + '</span></td>' +
        '<td>' + r.threshold + ' ' + esc(r.unit || 'units') + '</td>' +
        '<td><strong>+' + suggested + ' ' + esc(r.unit || 'units') + '</strong></td>' +
      '</tr>';
    }).join('');
  }

  function copyLowStockWhatsApp() {
    var rows = getInventoryComputedRows().filter(function (r) {
      return !r.retired && (r.stockState === 'low' || r.stockState === 'out');
    });
    if (!rows.length) {
      toast('All medicines are sufficiently stocked!', 'info');
      return;
    }
    var settings = global.DB.getSettings();
    var lines = [
      '*URGENT MEDICINE REPLENISHMENT NEEDED — ' + settings.ngoName + '*',
      'Please donate sealed, unexpired packs of:'
    ];
    rows.forEach(function (r, idx) {
      var suggest = Math.max(r.threshold * 2 - r.available, r.threshold);
      lines.push((idx + 1) + '. ' + r.name + ' — Need ~' + suggest + ' ' + (r.unit || 'units') + ' (Current avail: ' + r.available + ')');
    });
    lines.push('Submit online via MedDonate or call ' + settings.phone + '. Thank you!');
    var text = lines.join('\n');

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast('📋 Low-stock WhatsApp message copied to clipboard!', 'success');
      }).catch(function () {
        toast('Copy failed; check browser clipboard permissions.', 'error');
      });
    } else {
      toast('Clipboard unavailable in this browser.', 'error');
    }
  }

  function openInvModal(editId) {
    var modal = document.getElementById('invEditModal');
    var titleEl = document.getElementById('invModalTitle');
    var form = document.getElementById('invEditForm');
    if (!modal || !form) return;

    form.reset();
    document.getElementById('invFormId').value = editId || '';
    if (editId) {
      var existing = getSDB().getInventory().find(function (x) { return x && x.id === editId; });
      if (existing) {
        if (titleEl) titleEl.textContent = 'Edit Medicine (' + existing.id + ')';
        document.getElementById('invFormName').value = existing.name || '';
        document.getElementById('invFormCategory').value = existing.category || 'Pain Relief';
        document.getElementById('invFormTotal').value = existing.totalStock || 0;
        document.getElementById('invFormReserved').value = existing.reservedStock || 0;
        document.getElementById('invFormThreshold').value = existing.reorderThreshold || 20;
        document.getElementById('invFormUnit').value = existing.unit || 'strips';
        document.getElementById('invFormExpiry').value = existing.expiry || '';
      }
    } else {
      if (titleEl) titleEl.textContent = 'Add Medicine to Inventory';
      document.getElementById('invFormThreshold').value = global.DB.getSettings().lowStockThreshold || 20;
    }
    modal.classList.add('open');
  }

  /* ============================================================
     4. BATCHES A4 PRINT SHEET & DONOR SUGGESTIONS
     ============================================================ */
  function populateBatchDonorSuggestions() {
    var dl = document.getElementById('rbDonorList');
    if (!dl || !global.DB) return;
    var names = new Set();
    getSDB().getDonations().forEach(function (d) { if (d && d.donorName) names.add(d.donorName); });
    if (!global.DB.isBackendMode || !global.DB.isBackendMode()) {
      global.DB.getUsers().forEach(function (u) { if (u && u.role === 'donor' && u.name) names.add(u.name); });
    }
    dl.innerHTML = Array.from(names).sort().map(function (n) {
      return '<option value="' + esc(n) + '">';
    }).join('');
  }

  function printSelectedBatchLabelsA4() {
    var selectedIds = Array.prototype.slice.call(document.querySelectorAll('.batch-row-chk:checked')).map(function (el) {
      return el.getAttribute('data-id');
    });
    var allBatches = getSDB().getBatches();
    var targets = selectedIds.length
      ? allBatches.filter(function (b) { return selectedIds.indexOf(b.id) !== -1; })
      : allBatches.slice(0, 6);

    if (!targets.length) {
      toast('No batches selected or available to print.', 'error');
      return;
    }

    var sheet = document.getElementById('batchSheetPrintArea');
    var genCanvas = global._opBridge && global._opBridge.generateBatchLabelCanvas;
    if (!sheet || typeof genCanvas !== 'function') {
      toast('QR label generator unavailable.', 'error');
      return;
    }

    sheet.innerHTML = '';
    var done = 0;
    var canvases = new Array(targets.length);
    targets.forEach(function (b, idx) {
      genCanvas(b, function (canvas) {
        canvases[idx] = canvas.toDataURL('image/png');
        done++;
        if (done === targets.length) {
          sheet.innerHTML = canvases.map(function (src) {
            return '<img src="' + src + '" alt="Batch QR Label">';
          }).join('');
          document.body.classList.add('printing-qr-sheet');
          var cleanup = function () { document.body.classList.remove('printing-qr-sheet'); };
          global.addEventListener('afterprint', cleanup, { once: true });
          setTimeout(cleanup, 3000);
          global.print();
        }
      });
    });
  }

  /* ============================================================
     5. MEDICINE DONATIONS VERIFICATION, RECEIPTS (jsPDF) & BREAKDOWN
     ============================================================ */
  function getFilteredDonations() {
    var list = (global.DB ? getSDB().getDonations() : []).filter(function (d) { return d && d.type !== 'Money'; });
    var q = (document.getElementById('donSearchInput') && document.getElementById('donSearchInput').value || '').trim().toLowerCase();
    var st = document.getElementById('donStatusFilter') ? document.getElementById('donStatusFilter').value : 'all';
    var camp = document.getElementById('donCampaignFilter') ? document.getElementById('donCampaignFilter').value : 'all';

    return list.filter(function (d) {
      if (st !== 'all' && d.status !== st) return false;
      if (camp !== 'all' && d.campaign !== camp) return false;
      if (q) {
        var hay = [d.id, d.donorName, d.medicine, d.campaign, d.receiptNo, d.reference, d.batchId].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderDonationsPanel() {
    if (!global.DB) return;
    var all = getSDB().getDonations().filter(function (d) { return d && d.type !== 'Money'; });

    var campSel = document.getElementById('donCampaignFilter');
    if (campSel) {
      var cur = campSel.value || 'all';
      var camps = Array.from(new Set(all.map(function (d) { return d && d.campaign; }).filter(Boolean))).sort();
      campSel.innerHTML = '<option value="all">All Drives</option>' + camps.map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
      }).join('');
      if (cur === 'all' || camps.indexOf(cur) !== -1) campSel.value = cur;
    }

    var totalUnits = all.filter(function (d) { return d.status !== 'Rejected'; })
      .reduce(function (s, d) { return s + parseUnits(d); }, 0);
    var medCount = all.length;
    var pendingVerify = all.filter(function (d) { return d.status === 'Received'; }).length;
    var receiptsCount = all.filter(function (d) { return !!d.receiptNo; }).length;

    setStatValue('donStatUnits', totalUnits, { immediate: true });
    setStatValue('donStatMedicine', medCount, { immediate: true });
    setStatValue('donStatPending', pendingVerify, { immediate: true });
    setStatValue('donStatReceipts', receiptsCount, { immediate: true });

    var rows = getFilteredDonations();
    var tbody = document.getElementById('donationsTableBody');
    if (tbody) {
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:28px;color:var(--ink-soft);">No medicine donations match these filters.</td></tr>';
      } else {
        tbody.innerHTML = rows.map(function (d) {
          var canVerify = d.status === 'Received';
          var isEligibleReceipt = d.status && d.status !== 'Received' && d.status !== 'Rejected';

          return '<tr>' +
            '<td><strong>' + esc(d.id) + '</strong><div style="font-size:0.74rem;color:var(--ink-soft);">' + esc(formatDisplayDate(d.date)) + '</div></td>' +
            '<td>' + esc(d.donorName || 'Anonymous Donor') + '</td>' +
            '<td><strong>' + esc(d.medicine || 'Medicine') + '</strong><div style="font-size:0.74rem;color:var(--ink-soft);">Ref: ' + esc(d.reference || 'Drop-off') + '</div></td>' +
            '<td><strong>' + esc(d.quantity || (parseUnits(d) + ' units')) + '</strong>' + (d.batchId ? '<div style="font-size:0.74rem;color:var(--ink-soft);">Batch: ' + esc(d.batchId) + '</div>' : '') + '</td>' +
            '<td>' + esc(d.expiry || '—') + '</td>' +
            '<td>' + esc(d.campaign || 'General Drive') + '</td>' +
            '<td>' + (d.receiptNo ? '<code>' + esc(d.receiptNo) + '</code>' : '<span style="color:var(--ink-soft);font-size:0.76rem;">On verify</span>') + '</td>' +
            '<td><span class="op-badge ' + statusBadgeClass(d.status) + '">' + esc(d.status || 'Received') + '</span></td>' +
            '<td>' +
              '<div style="display:flex;gap:5px;flex-wrap:wrap;">' +
                (canVerify ? '<button type="button" class="btn-action-sm btn-action-primary act-don-verify" data-id="' + esc(d.id) + '">✓ Verify</button>' : '') +
                '<button type="button" class="btn-action-sm act-don-receipt" data-id="' + esc(d.id) + '" ' + (isEligibleReceipt ? '' : 'disabled title="Verify donation first"') + '>🧾 Receipt</button>' +
              '</div>' +
            '</td>' +
          '</tr>';
        }).join('');
      }
    }

    renderMedicineDistribution();
  }

  function downloadOperatorReceiptPdf(donationId) {
    if (!global.jspdf || !global.jspdf.jsPDF) {
      toast('PDF library is still loading. Please try again.', 'error');
      return;
    }
    var donations = getSDB().getDonations();
    var d = donations.find(function (x) { return x && x.id === donationId; });
    if (!d) return;

    var receiptNo = getSDB().ensureReceiptNo(d.id);
    var cfg = global.DB.getSettings();
    var jsPDF = global.jspdf.jsPDF;
    var doc = new jsPDF({ unit: 'mm', format: 'a4' });

    doc.setFillColor(31, 92, 78);
    doc.rect(0, 0, 210, 42, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.text(cfg.ngoName || 'MedDonate', 16, 17);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text(cfg.address || '', 16, 24);
    doc.text('Phone: ' + (cfg.phone || '') + '  |  Email: ' + (cfg.email || ''), 16, 30);

    var optParts = [];
    if (cfg.registrationNo && String(cfg.registrationNo).trim()) {
      optParts.push('Reg. No: ' + String(cfg.registrationNo).trim());
    }
    if (cfg.taxExemptionNo && String(cfg.taxExemptionNo).trim()) {
      optParts.push('Tax Exemption: ' + String(cfg.taxExemptionNo).trim());
    }
    if (optParts.length) {
      doc.text(optParts.join('  |  '), 16, 36);
    }

    doc.setTextColor(27, 35, 30);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('OFFICIAL MEDICINE DONATION RECEIPT', 16, 56);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text('Receipt No: ' + receiptNo, 140, 52);
    doc.text('Date: ' + formatDisplayDate(d.date), 140, 58);

    doc.setDrawColor(211, 219, 204);
    doc.line(16, 63, 194, 63);

    doc.setFillColor(247, 249, 244);
    doc.roundedRect(16, 69, 178, 28, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(31, 92, 78);
    doc.text('RECEIVED WITH GRATITUDE FROM', 22, 77);
    doc.setTextColor(27, 35, 30);
    doc.setFontSize(11);
    doc.text(d.donorName || 'Valued Donor', 22, 85);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text('Donation ID: ' + d.id + '  |  Reference: ' + (d.reference || 'N/A'), 22, 92);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(31, 92, 78);
    doc.roundedRect(16, 104, 178, 66, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('MEDICINE CONTRIBUTION DETAILS', 22, 114);

    doc.setFont('helvetica', 'normal');
    doc.text('Donation Type:', 22, 125);
    doc.text('In-Kind Medicine Donation (Non-Monetary)', 66, 125);

    doc.text('Medicine:', 22, 134);
    doc.text((d.medicine || 'Medicine') + ' (' + (d.quantity || (parseUnits(d) + ' units')) + ')', 66, 134);

    doc.text('Medicine Drive:', 22, 143);
    doc.text(d.campaign || 'General Relief Drive', 66, 143);

    doc.text('Expiry / Batch:', 22, 152);
    doc.text((d.expiry || 'Verified') + (d.batchId ? '  |  Batch ' + d.batchId : ''), 66, 152);

    doc.text('Status:', 22, 161);
    doc.text(d.status || 'Verified', 66, 161);

    doc.setFontSize(9);
    doc.setTextColor(90, 102, 94);
    doc.text(cfg.receiptFooterNote || 'Verified non-resaleable charitable medicine contribution.', 16, 186);

    doc.save('Receipt-' + receiptNo + '.pdf');
    auditLog('receipt_downloaded', 'Downloaded receipt PDF ' + receiptNo + ' for ' + d.id, 'blue');
    toast('🧾 Receipt ' + receiptNo + ' downloaded!', 'success');
    renderDonationsPanel();
  }

  function renderMedicineDistribution() {
    var dist = getSDB().getMedicineDistribution();
    if (!activeDistBucketId && dist.buckets.length) {
      activeDistBucketId = dist.buckets[0].id;
    }

    var canvas = document.getElementById('fundUtilizationChart');
    if (canvas && typeof global.Chart !== 'undefined') {
      var labels = dist.buckets.map(function (b) { return b.label; });
      var data = dist.buckets.map(function (b) { return b.units; });
      var colors = dist.buckets.map(function (b) { return b.color; });

      if (distBreakdownChartInstance) {
        distBreakdownChartInstance.data.labels = labels;
        distBreakdownChartInstance.data.datasets[0].data = data;
        distBreakdownChartInstance.update();
      } else {
        distBreakdownChartInstance = new global.Chart(canvas, {
          type: 'doughnut',
          data: {
            labels: labels,
            datasets: [{ data: data, backgroundColor: colors, borderWidth: 1 }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '64%',
            plugins: { legend: { display: false } }
          }
        });
      }
    }

    var bucketsEl = document.getElementById('fundBucketsWrap');
    var drillEl = document.getElementById('fundDrillWrap');
    if (bucketsEl) {
      bucketsEl.innerHTML = dist.buckets.map(function (b) {
        var isAct = b.id === activeDistBucketId;
        return '<div class="op-fund-bucket' + (isAct ? ' active' : '') + '" data-bucket="' + esc(b.id) + '" role="button" tabindex="0">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
            '<strong style="font-size:0.84rem;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:' + esc(b.color) + ';margin-right:6px;"></span>' + esc(b.label) + '</strong>' +
            '<span style="font-size:0.78rem;font-weight:700;">' + b.pct + '%</span>' +
          '</div>' +
          '<div style="font-size:0.96rem;font-weight:700;margin-top:4px;color:var(--green-700);">' + formatIndian(b.units) + ' units</div>' +
        '</div>';
      }).join('');
    }

    if (drillEl) {
      var selectedBucket = dist.buckets.find(function (b) { return b.id === activeDistBucketId; }) || dist.buckets[0];
      if (selectedBucket) {
        drillEl.innerHTML =
          '<div style="font-weight:700;margin-bottom:6px;">Category Breakdown: ' + esc(selectedBucket.label) + '</div>' +
          (selectedBucket.items.length
            ? selectedBucket.items.map(function (it) {
                return '<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px dashed var(--line);">' +
                  '<span>' + esc(it.title) + ' <span style="color:var(--ink-soft);font-size:0.75rem;">(' + esc(formatDisplayDate(it.date)) + ')</span></span>' +
                  '<strong>' + formatIndian(it.units) + ' units · ' + esc(it.status) + '</strong>' +
                '</div>';
              }).join('')
            : '<div style="color:var(--ink-soft);">No entries yet in this category.</div>');
      }
    }
  }

  /* ============================================================
     INITIALIZATION & EVENT WIRING
     ============================================================ */
  function bindEvents() {
    // Overview Attention Table jump buttons
    var inboxBody = document.getElementById('opActionInboxBody');
    if (inboxBody) {
      inboxBody.addEventListener('click', function (e) {
        var btn = e.target.closest('.act-jump-section[data-jump]');
        if (!btn) return;
        var target = btn.getAttribute('data-jump');
        if (target && global._opBridge && typeof global._opBridge.switchTab === 'function') {
          global._opBridge.switchTab(target, { updateHash: true });
        }
      });
    }

    // Active Medicine Drive card click -> filter Donations to that drive
    var campListEl = document.getElementById('opCampaignList');
    if (campListEl) {
      campListEl.addEventListener('click', function (e) {
        var card = e.target.closest('.op-camp-item[data-drive]');
        if (!card) return;
        var drive = card.getAttribute('data-drive');
        var donSel = document.getElementById('donCampaignFilter');
        if (donSel && drive) donSel.value = drive;
        if (global._opBridge && typeof global._opBridge.switchTab === 'function') {
          global._opBridge.switchTab('donations', { updateHash: true });
        }
        renderDonationsPanel();
      });
    }

    // Requests sub-tab toggle (Requests Table vs Incoming Donor Pickups)
    var subPipelineBtn = document.getElementById('reqSubTabPipeline');
    var subIncomingBtn = document.getElementById('reqSubTabIncoming');
    var pipelineSub = document.getElementById('reqPipelineSubpanel');
    var incomingSub = document.getElementById('incomingListingsSubpanel');
    function setReqSubTab(mode) {
      var isPipe = mode === 'pipeline';
      if (subPipelineBtn) subPipelineBtn.classList.toggle('active', isPipe);
      if (subIncomingBtn) subIncomingBtn.classList.toggle('active', !isPipe);
      if (pipelineSub) pipelineSub.style.display = isPipe ? '' : 'none';
      if (incomingSub) incomingSub.style.display = isPipe ? 'none' : '';
    }
    if (subPipelineBtn) subPipelineBtn.addEventListener('click', function () { setReqSubTab('pipeline'); });
    if (subIncomingBtn) subIncomingBtn.addEventListener('click', function () { setReqSubTab('incoming'); });

    // Stock & Batches sub-tab toggle (Batches & QR vs Medicine Inventory)
    var subBatchesBtn = document.getElementById('stockSubTabBatches');
    var subInvBtn = document.getElementById('stockSubTabInventory');
    if (subBatchesBtn) subBatchesBtn.addEventListener('click', function () { setStockSubTab('batches'); });
    if (subInvBtn) subInvBtn.addEventListener('click', function () { setStockSubTab('inventory'); });

    // Request Pipeline Filters
    ['reqPipeSearch', 'reqPipeStatusFilter', 'reqPipeUrgencyFilter', 'reqPipeAreaFilter', 'reqPipeDateFrom', 'reqPipeDateTo'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener(el.tagName === 'INPUT' && el.type !== 'date' ? 'input' : 'change', renderRequestsPipeline);
    });
    var clearReqFilterBtn = document.getElementById('reqPipeResetBtn');
    if (clearReqFilterBtn) {
      clearReqFilterBtn.addEventListener('click', function () {
        ['reqPipeSearch', 'reqPipeDateFrom', 'reqPipeDateTo'].forEach(function (id) {
          var el = document.getElementById(id); if (el) el.value = '';
        });
        ['reqPipeStatusFilter', 'reqPipeUrgencyFilter', 'reqPipeAreaFilter'].forEach(function (id) {
          var el = document.getElementById(id); if (el) el.value = 'all';
        });
        renderRequestsPipeline();
      });
    }

    // Table checkboxes & row actions
    var pipeSubpanel = document.getElementById('reqPipelineSubpanel');
    if (pipeSubpanel) {
      pipeSubpanel.addEventListener('change', function (e) {
        if (e.target.id === 'reqSelectAll') {
          var checked = e.target.checked;
          document.querySelectorAll('.req-row-chk').forEach(function (chk) {
            chk.checked = checked;
            var id = chk.getAttribute('data-id');
            if (checked) selectedRequestIds.add(id);
            else selectedRequestIds.delete(id);
          });
          updateRequestBulkBar();
        } else if (e.target.classList.contains('req-row-chk')) {
          var id = e.target.getAttribute('data-id');
          if (e.target.checked) selectedRequestIds.add(id);
          else selectedRequestIds.delete(id);
          updateRequestBulkBar();
        }
      });

      pipeSubpanel.addEventListener('click', async function (e) {
        var stageBtn = e.target.closest('.act-req-stage');
        var rejectBtn = e.target.closest('.act-req-reject');
        var histBtn = e.target.closest('.act-req-history');

        if (stageBtn) {
          if (global.API) global.API.setBusy(stageBtn, true, 'Saving…');
          try {
            await handleRequestStageChange(stageBtn.getAttribute('data-id'), stageBtn.getAttribute('data-next'));
          } finally {
            if (global.API) global.API.setBusy(stageBtn, false);
          }
          return;
        }
        if (rejectBtn) {
          openRejectPipelineModal([rejectBtn.getAttribute('data-id')]);
          return;
        }
        if (histBtn) {
          openRequestHistoryModal(histBtn.getAttribute('data-id'));
          return;
        }
      });
    }

    // Bulk approve / reject / clear
    var bulkApproveBtn = document.getElementById('reqBulkApproveBtn');
    var bulkRejectBtn = document.getElementById('reqBulkRejectBtn');
    var bulkClearBtn = document.getElementById('reqBulkClearBtn');
    if (bulkApproveBtn) {
      bulkApproveBtn.addEventListener('click', async function () {
        var count = 0;
        var ids = Array.from(selectedRequestIds);
        for (var i = 0; i < ids.length; i++) {
          if (await handleRequestStageChange(ids[i], 'Approved', { silent: true })) count++;
        }
        selectedRequestIds.clear();
        updateRequestBulkBar();
        toast('✓ Bulk approved ' + count + ' request(s).', 'success');
      });
    }
    if (bulkRejectBtn) {
      bulkRejectBtn.addEventListener('click', function () {
        if (selectedRequestIds.size) openRejectPipelineModal(Array.from(selectedRequestIds));
      });
    }
    if (bulkClearBtn) {
      bulkClearBtn.addEventListener('click', function () {
        selectedRequestIds.clear();
        renderRequestsPipeline();
      });
    }

    // Reject modal submit
    var rejectForm = document.getElementById('rejectPipelineReqForm');
    var closeRejPipe = document.getElementById('closeRejectPipeModal');
    var cancelRejPipe = document.getElementById('cancelRejectPipeBtn');
    var rejPipeModal = document.getElementById('rejectPipelineReqModal');
    function closeRejPipeModal() { if (rejPipeModal) rejPipeModal.classList.remove('open'); }
    if (closeRejPipe) closeRejPipe.addEventListener('click', closeRejPipeModal);
    if (cancelRejPipe) cancelRejPipe.addEventListener('click', closeRejPipeModal);
    if (rejectForm) {
      rejectForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var reason = (document.getElementById('rejectPipeReasonInput').value || '').trim();
        if (!reason) { toast('Please provide a reason for rejection.', 'error'); return; }
        for (var ri = 0; ri < pendingRejectIds.length; ri++) {
          var rejId = pendingRejectIds[ri];
          await handleRequestStageChange(rejId, 'Rejected', { reason: reason, silent: true });
          selectedRequestIds.delete(String(rejId));
        }
        toast('Rejected ' + pendingRejectIds.length + ' request(s) and released reserved stock.', 'info');
        pendingRejectIds = [];
        closeRejPipeModal();
        renderRequestsPipeline();
      });
    }

    // History modal close
    var closeHistBtn = document.getElementById('closeReqHistoryModal');
    var histModal = document.getElementById('reqHistoryModal');
    if (closeHistBtn && histModal) {
      closeHistBtn.addEventListener('click', function () { histModal.classList.remove('open'); });
      histModal.addEventListener('click', function (e) { if (e.target === histModal) histModal.classList.remove('open'); });
    }

    // New Request modal
    var openNpBtn = document.getElementById('openNewRequestPipelineBtn');
    var npModal = document.getElementById('newPipelineReqModal');
    var closeNpBtn = document.getElementById('closeNewPipelineReqModal');
    var cancelNpBtn = document.getElementById('cancelNewPipelineReqBtn');
    var npForm = document.getElementById('newPipelineReqForm');
    if (openNpBtn && npModal) {
      openNpBtn.addEventListener('click', function () {
        syncAreaDropdownOptions();
        if (npForm) npForm.reset();
        npModal.classList.add('open');
      });
    }
    if (closeNpBtn && npModal) closeNpBtn.addEventListener('click', function () { npModal.classList.remove('open'); });
    if (cancelNpBtn && npModal) cancelNpBtn.addEventListener('click', function () { npModal.classList.remove('open'); });
    if (npForm) {
      npForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var med = document.getElementById('npReqMedicine').value.trim();
        var cat = document.getElementById('npReqCategory').value;
        var qty = parseInt(document.getElementById('npReqQty').value, 10);
        var urg = document.getElementById('npReqUrgency').value;
        var area = document.getElementById('npReqArea').value;
        var requester = document.getElementById('npReqRequester').value.trim();
        var phone = document.getElementById('npReqPhone').value.trim();

        if (!med || !requester || !qty || qty < 1 || !/^\d{10}$/.test(phone)) {
          toast('Enter valid medicine, requester, qty (>=1), and 10-digit phone.', 'error');
          return;
        }

        if (isReadOnlyMode()) { toast('Read-only preview: changes disabled.', 'error'); return; }
        var todayIso = new Date().toISOString().split('T')[0];
        var sdb = getSDB();
        if (global.DB.isBackendMode && global.DB.isBackendMode()) {
          var reqSubBtn = npForm.querySelector('button[type="submit"]');
          if (global.API) global.API.setBusy(reqSubBtn, true, 'Creating…');
          try {
            var cRes = await global.DB.apiCreateRequest({
              ngoId: sdb.ngoId !== 'all' ? sdb.ngoId : undefined,
              medicine: med,
              category: cat,
              qty: qty,
              area: area,
              urgency: urg,
              requester: requester,
              phone: phone
            });
            if (!cRes.ok) {
              toast(cRes.error || 'Could not create request.', 'error');
              return;
            }
          } finally {
            if (global.API) global.API.setBusy(reqSubBtn, false);
          }
        } else {
          var reqList = sdb.getRequests();
          var newReq = {
            id: Date.now(),
            medicine: med,
            category: cat,
            qty: qty,
            area: area,
            urgency: urg,
            date: todayIso,
            isoDate: todayIso,
            requester: requester,
            phone: phone,
            status: 'Pending',
            reservedQty: 0,
            history: [{ status: 'Pending', date: new Date().toISOString(), by: actorInfo().name, note: 'Created by ' + ((global.Auth && global.Auth.getRoleLabel) ? global.Auth.getRoleLabel(actorInfo().role) : 'Admin') }]
          };
          reqList.push(newReq);
          sdb.saveRequests(reqList);
          auditLog('request_created', 'Created request for ' + med + ' (' + qty + ' units) in ' + area, 'blue');
        }

        npModal.classList.remove('open');
        if (global._opBridge && typeof global._opBridge.reloadRequests === 'function') {
          global._opBridge.reloadRequests();
        }
        renderRequestsPipeline();
        refreshOverview();
        toast('✓ Request created for ' + med + '.', 'success');
      });
    }

    // Inventory controls
    ['invSearchInput', 'invCategoryFilter', 'invStatusFilter', 'invSortSelect'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', renderInventory);
    });
    var addInvBtn = document.getElementById('openAddInvBtn');
    if (addInvBtn) addInvBtn.addEventListener('click', function () { openInvModal(null); });
    var copyWaBtn = document.getElementById('copyLowStockWaBtn');
    if (copyWaBtn) copyWaBtn.addEventListener('click', copyLowStockWhatsApp);

    var invTableBody = document.getElementById('invTableBody');
    if (invTableBody) {
      invTableBody.addEventListener('click', async function (e) {
        var editBtn = e.target.closest('.act-inv-edit');
        var retBtn = e.target.closest('.act-inv-retire');
        if (editBtn) openInvModal(editBtn.getAttribute('data-id'));
        else if (retBtn) {
          if (isReadOnlyMode()) { toast('Read-only preview: changes disabled.', 'error'); return; }
          var item = await getSDB().retireInventoryItem(retBtn.getAttribute('data-id'));
          if (item) {
            auditLog('inventory_' + (item.retired ? 'retired' : 'restored'), (item.retired ? 'Retired ' : 'Restored ') + item.name, 'gold');
            renderInventory();
            refreshOverview();
            toast((item.retired ? 'Retired ' : 'Restored ') + item.name, 'info');
          } else {
            toast('Could not update inventory status.', 'error');
          }
        }
      });
    }

    var invModal = document.getElementById('invEditModal');
    var closeInvModalBtn = document.getElementById('closeInvModal');
    var cancelInvModalBtn = document.getElementById('cancelInvModalBtn');
    var invForm = document.getElementById('invEditForm');
    if (closeInvModalBtn && invModal) closeInvModalBtn.addEventListener('click', function () { invModal.classList.remove('open'); });
    if (cancelInvModalBtn && invModal) cancelInvModalBtn.addEventListener('click', function () { invModal.classList.remove('open'); });
    if (invForm) {
      invForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var id = document.getElementById('invFormId').value.trim();
        var name = document.getElementById('invFormName').value.trim();
        var cat = document.getElementById('invFormCategory').value;
        var total = parseInt(document.getElementById('invFormTotal').value, 10);
        var reserved = parseInt(document.getElementById('invFormReserved').value, 10) || 0;
        var thresh = parseInt(document.getElementById('invFormThreshold').value, 10) || 20;
        var unit = document.getElementById('invFormUnit').value.trim() || 'strips';
        var expiry = document.getElementById('invFormExpiry').value;

        if (!name || isNaN(total) || total < 0 || reserved < 0 || reserved > total) {
          toast('Invalid inventory values (reserved cannot exceed total stock).', 'error');
          return;
        }
        if (isReadOnlyMode()) { toast('Read-only preview: changes disabled.', 'error'); return; }
        var invSubBtn = invForm.querySelector('button[type="submit"]');
        if (global.API) global.API.setBusy(invSubBtn, true, 'Saving…');
        try {
          var saved = await getSDB().upsertInventoryItem({
            id: id || undefined,
            name: name,
            category: cat,
            totalStock: total,
            reservedStock: reserved,
            reorderThreshold: thresh,
            unit: unit,
            expiry: expiry
          });
          if (!saved) {
            toast('Could not save inventory item.', 'error');
            return;
          }
          auditLog(id ? 'inventory_updated' : 'inventory_added', (id ? 'Updated ' : 'Added ') + saved.name + ' (total ' + saved.totalStock + ')', 'green');
          invModal.classList.remove('open');
          renderInventory();
          refreshOverview();
          toast('✓ Inventory saved: ' + saved.name, 'success');
        } finally {
          if (global.API) global.API.setBusy(invSubBtn, false);
        }
      });
    }

    // Batches Select All & A4 Print Sheet
    var batchSelAll = document.getElementById('batchSelectAll');
    if (batchSelAll) {
      batchSelAll.addEventListener('change', function () {
        document.querySelectorAll('.batch-row-chk').forEach(function (chk) { chk.checked = batchSelAll.checked; });
      });
    }
    var printSheetBtn = document.getElementById('printSelectedQrBtn');
    if (printSheetBtn) printSheetBtn.addEventListener('click', printSelectedBatchLabelsA4);

    // Donations filters & actions
    ['donSearchInput', 'donStatusFilter', 'donCampaignFilter'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', renderDonationsPanel);
    });

    var donBody = document.getElementById('donationsTableBody');
    if (donBody) {
      donBody.addEventListener('click', async function (e) {
        var verBtn = e.target.closest('.act-don-verify');
        var recBtn = e.target.closest('.act-don-receipt');
        if (verBtn) {
          if (isReadOnlyMode()) { toast('Read-only preview: changes disabled.', 'error'); return; }
          var id = verBtn.getAttribute('data-id');
          if (global.API) global.API.setBusy(verBtn, true, 'Verifying…');
          try {
            var res = await getSDB().verifyDonation(id, actorInfo().name);
            if (res && res.ok) {
              auditLog('donation_verified', 'Verified medicine donation ' + id + ' (Receipt ' + res.receiptNo + ')', 'green');
              toast('✓ Medicine donation ' + id + ' verified (Receipt ' + res.receiptNo + ')', 'success');
              renderDonationsPanel();
              if (global._opBridge && typeof global._opBridge.reloadBatches === 'function') {
                global._opBridge.reloadBatches();
              }
              refreshOverview();
            } else {
              toast((res && res.error) || 'Could not verify donation.', 'error');
            }
          } finally {
            if (global.API) global.API.setBusy(verBtn, false);
          }
        } else if (recBtn) {
          downloadOperatorReceiptPdf(recBtn.getAttribute('data-id'));
        }
      });
    }

    // Record Medicine Donation Modal (Strictly Medicine Only)
    var openRecDonBtn = document.getElementById('openRecordDonationBtn');
    var recDonModal = document.getElementById('recordDonationModal');
    var closeRecDon = document.getElementById('closeRecordDonModal');
    var cancelRecDon = document.getElementById('cancelRecordDonBtn');
    var recDonForm = document.getElementById('recordDonationForm');

    if (openRecDonBtn && recDonModal) {
      openRecDonBtn.addEventListener('click', function () {
        if (recDonForm) recDonForm.reset();
        recDonModal.classList.add('open');
      });
    }
    if (closeRecDon && recDonModal) closeRecDon.addEventListener('click', function () { recDonModal.classList.remove('open'); });
    if (cancelRecDon && recDonModal) cancelRecDon.addEventListener('click', function () { recDonModal.classList.remove('open'); });
    if (recDonForm) {
      recDonForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var donorName = document.getElementById('recDonDonor').value.trim();
        var campaign = document.getElementById('recDonCampaign').value;
        var med = document.getElementById('recDonMedicine').value.trim();
        var units = parseInt(document.getElementById('recDonUnits').value, 10);
        var qtyLabel = document.getElementById('recDonUnitType').value;
        var expiry = document.getElementById('recDonExpiry').value;
        var ref = document.getElementById('recDonRef').value.trim();

        if (!donorName || !med || !units || units < 1) {
          toast('Donor name, medicine name, and valid unit quantity (>=1) are required.', 'error');
          return;
        }

        var newId = 'DON-' + Date.now().toString().slice(-4);
        var rec = {
          id: newId,
          donorId: 'walkin-' + donorName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          donorName: donorName,
          type: 'Medicine',
          medicine: med,
          quantity: units + ' ' + qtyLabel,
          units: units,
          expiry: expiry,
          campaign: campaign,
          date: new Date().toISOString().split('T')[0],
          status: 'Received',
          batchId: '',
          receiptNo: '',
          reference: ref || ('DROP-' + newId),
          thanked: false
        };
        if (isReadOnlyMode()) { toast('Read-only preview: changes disabled.', 'error'); return; }
        var rdBtn = recDonForm.querySelector('button[type="submit"]');
        if (global.API) global.API.setBusy(rdBtn, true, 'Saving…');
        try {
          var addRes = await getSDB().addDonation(rec);
          if (addRes && addRes.ok === false) {
            toast(addRes.error || 'Could not record donation.', 'error');
            return;
          }
          auditLog('donation_recorded', 'Recorded medicine donation ' + newId + ' (' + med + ' × ' + units + ') from ' + donorName, 'blue');
          recDonModal.classList.remove('open');
          renderDonationsPanel();
          refreshOverview();
          toast('✓ Recorded medicine donation ' + (addRes && addRes.id ? addRes.id : newId) + '.', 'success');
        } finally {
          if (global.API) global.API.setBusy(rdBtn, false);
        }
      });
    }

    // Category distribution bucket click
    var bucketsEl = document.getElementById('fundBucketsWrap');
    if (bucketsEl) {
      bucketsEl.addEventListener('click', function (e) {
        var card = e.target.closest('.op-fund-bucket[data-bucket]');
        if (!card) return;
        activeDistBucketId = card.getAttribute('data-bucket');
        renderMedicineDistribution();
      });
    }

    // Live cross-tab sync
    global.addEventListener('storage', function (e) {
      if (global.DB.isBackendMode && global.DB.isBackendMode()) return;
      if (!e || e.key === global.DB.KEYS.DONATIONS || e.key === global.DB.KEYS.INVENTORY || e.key === global.DB.KEYS.REQUESTS || e.key === global.DB.KEYS.BATCHES || e.key === null) {
        refreshOverview();
        renderRequestsPipeline();
        renderInventory();
        renderDonationsPanel();
      }
    });
  }

  function resizeChartsForSection(sectionId) {
    if (sectionId === 'overview' && overviewWhereChartInstance) {
      requestAnimationFrame(function () {
        overviewWhereChartInstance.resize();
        overviewWhereChartInstance.update();
      });
    } else if (sectionId === 'donations' && distBreakdownChartInstance) {
      requestAnimationFrame(function () {
        distBreakdownChartInstance.resize();
        distBreakdownChartInstance.update();
      });
    }
  }

  async function onBatchRegisteredHook(batch) {
    if (!batch || !global.DB) return;
    var sdb = getSDB();
    auditLog('batch_registered', 'Registered batch ' + batch.id + ' (' + batch.medicine + ' × ' + batch.quantity + ')', 'green');
    var existing = sdb.findInventoryByMedicineName(batch.medicine);
    if (global.DB.isBackendMode && global.DB.isBackendMode()) {
      await sdb.upsertInventoryItem({
        id: existing ? existing.id : undefined,
        name: existing ? existing.name : batch.medicine,
        category: existing ? existing.category : (batch.category || 'General'),
        totalStock: (existing ? Number(existing.totalStock || 0) : 0) + (Number(batch.quantity) || 0),
        reorderThreshold: (existing && existing.reorderThreshold) || global.DB.getSettings().lowStockThreshold || 20,
        expiry: batch.expiry || (existing && existing.expiry) || '',
        unit: (existing && existing.unit) || 'units',
        note: 'Intake from batch ' + batch.id
      });
    } else if (existing) {
      sdb.adjustInventoryStock(batch.medicine, { addQty: batch.quantity, expiry: batch.expiry });
    } else {
      sdb.upsertInventoryItem({
        name: batch.medicine,
        category: 'General',
        totalStock: Number(batch.quantity) || 0,
        reservedStock: 0,
        reorderThreshold: global.DB.getSettings().lowStockThreshold || 20,
        expiry: batch.expiry,
        unit: 'units'
      });
    }
    renderInventory();
    refreshOverview();
  }

  function refreshAll() {
    populateBatchDonorSuggestions();
    refreshOverview();
    renderRequestsPipeline();
    renderInventory();
    renderDonationsPanel();
  }

  function setStockSubTab(mode) {
    var isBatches = mode !== 'inventory';
    var subBatchesBtn = document.getElementById('stockSubTabBatches');
    var subInvBtn = document.getElementById('stockSubTabInventory');
    var batchesSub = document.getElementById('batchesSubpanel');
    var invSub = document.getElementById('inventorySubpanel');
    var addInvBtn = document.getElementById('openAddInvBtn');
    if (subBatchesBtn) subBatchesBtn.classList.toggle('active', isBatches);
    if (subInvBtn) subInvBtn.classList.toggle('active', !isBatches);
    if (batchesSub) batchesSub.style.display = isBatches ? '' : 'none';
    if (invSub) invSub.style.display = isBatches ? 'none' : '';
    if (addInvBtn) addInvBtn.style.display = isBatches ? 'none' : '';
  }

  function init() {
    populateBatchDonorSuggestions();
    refreshOverview();
    renderRequestsPipeline();
    renderInventory();
    renderDonationsPanel();
    bindEvents();
  }

  global.OpCore = {
    init: init,
    refreshAll: refreshAll,
    setStockSubTab: setStockSubTab,
    refreshOverview: refreshOverview,
    renderRequestsPipeline: renderRequestsPipeline,
    renderInventory: renderInventory,
    renderDonationsPanel: renderDonationsPanel,
    resizeChartsForSection: resizeChartsForSection,
    onBatchRegisteredHook: onBatchRegisteredHook,
    downloadOperatorReceiptPdf: downloadOperatorReceiptPdf
  };
})(window);
