/* ============================================================
   MEDDONATE WORKSPACE ENGINE (js/workspace-core.js)
   Shared across Admin Dashboard (ngo-dashboard.html) and
   Approved NGO Portal (ngo-portal.html).
   All data flows through DB.forNgo(scopeId) so NGO accounts
   strictly see only their own ngoId records, while Admins can
   switch between "All NGOs" or any approved NGO.
   ============================================================ */
(function (global) {
  'use strict';

  var cfg = global.WORKSPACE_CONFIG || { mode: 'admin', ngoId: null, readonly: false };
  var activeNgoScopeId = cfg.ngoId || null; // null / 'all' -> All NGOs (Admin only)

  function isAdminMode() {
    return cfg.mode === 'admin';
  }

  function isReadOnly() {
    return !!cfg.readonly;
  }

  global.getActiveNgoScopeId = function () {
    if (!isAdminMode()) return activeNgoScopeId;
    return activeNgoScopeId && activeNgoScopeId !== 'all' ? activeNgoScopeId : null;
  };

  global.WORKSPACE_READONLY = isReadOnly();

  function getSDB() {
    if (global.DB && typeof global.DB.forNgo === 'function') {
      return global.DB.forNgo(global.getActiveNgoScopeId());
    }
    return global.DB;
  }

  /* ============================================================
     HEATMAP & CITY CONFIGURATION
     ============================================================ */
  var HEATMAP_CONFIG = {
    CITY_NAME: 'Delhi NCR',
    CITY_CENTER: [28.6139, 77.2090],
    DEFAULT_ZOOM: 11,
    AREAS: [
      { name: 'Connaught Place', lat: 28.6315, lng: 77.2167 },
      { name: 'Rohini',          lat: 28.7325, lng: 77.1190 },
      { name: 'Dwarka',          lat: 28.5921, lng: 77.0460 },
      { name: 'Lajpat Nagar',    lat: 28.5677, lng: 77.2433 },
      { name: 'Shahdara',        lat: 28.6731, lng: 77.2896 },
      { name: 'Karol Bagh',      lat: 28.6514, lng: 77.1907 },
      { name: 'Saket',           lat: 28.5245, lng: 77.2066 },
      { name: 'Janakpuri',       lat: 28.6219, lng: 77.0878 },
      { name: 'Pitampura',       lat: 28.7033, lng: 77.1323 },
      { name: 'Mayur Vihar',     lat: 28.6047, lng: 77.2950 },
      { name: 'Okhla',           lat: 28.5355, lng: 77.2732 },
      { name: 'Najafgarh',       lat: 28.6092, lng: 76.9798 }
    ],
    DEFAULT_CAMP_RADIUS_KM: 3,
    EXISTING_CAMPS: [
      { name: 'Central Relief Camp (CP)',      lat: 28.6315, lng: 77.2167, radiusKm: 3 },
      { name: 'South Delhi Camp (Lajpat Ngr)', lat: 28.5677, lng: 77.2433, radiusKm: 3 },
      { name: 'West Delhi Camp (Janakpuri)',   lat: 28.6219, lng: 77.0878, radiusKm: 3 }
    ]
  };

  /* ============================================================
     DATA & STATE
     ============================================================ */
  var ngoData = null;
  var currentRange = 10;
  var currentFilter = 'all';
  var listings = [];
  var batches = [];
  var medicineRequests = [];
  var MEDICINE_STOCK = {};
  var activeChatId = null;
  var rejectTargetId = null;
  var selectedRejectReason = '';
  var requestTargetId = null;
  var callTimer = null;
  var liveInterval = null;
  var lastLiveCheck = Date.now();

  function futureDateStr(months) {
    var d = new Date();
    d.setMonth(d.getMonth() + months);
    return d.toISOString().split('T')[0];
  }
  function pastDateStr(hours) {
    var d = new Date(Date.now() - hours * 3600000);
    return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) + ' today';
  }

  var DEFAULT_SAMPLE_STOCK = {
    d1:    { qty: 14,  expiry: futureDateStr(4)  },
    d2:    { qty: 30,  expiry: futureDateStr(10) },
    d3:    { qty: 20,  expiry: futureDateStr(8)  },
    d4:    { qty: 5,   expiry: futureDateStr(1.5)},
    d5:    { qty: 0,   expiry: futureDateStr(14) },
    d6:    { qty: 28,  expiry: futureDateStr(22) },
    live1: { qty: 6,   expiry: futureDateStr(6)  },
    live2: { qty: 10,  expiry: futureDateStr(18) },
    live3: { qty: 4,   expiry: futureDateStr(20) }
  };

  function buildOrgIdentity(targetNgoId) {
    var scoped = targetNgoId && global.DB ? global.DB.getNgoById(targetNgoId) : null;
    if (scoped) {
      var p = scoped.profile || {};
      return {
        id: scoped.id,
        status: scoped.status || 'approved',
        verificationLevel: scoped.verificationLevel || 'basic',
        phone: p.phone || '',
        email: p.email || '',
        org: {
          name: scoped.name || p.name || 'NGO Partner',
          category: p.category || 'Medicine donation',
          regNumber: p.regNumber || '',
          address: p.address || '',
          city: p.city || '',
          state: p.locState || p.state || '',
          pincode: p.pin || '',
          timings: 'Mon-Sat: 09:00 AM - 07:00 PM',
          contactName: p.contactName || scoped.name || 'NGO Representative',
          designation: 'NGO Coordinator',
          contactPhone: p.phone || '',
          adminStatus: scoped.status || 'approved',
          appId: scoped.id
        }
      };
    }

    var settings = global.DB ? global.DB.getSettings() : {};
    return {
      id: 'all',
      status: 'admin',
      verificationLevel: 'admin',
      phone: settings.phone || '',
      email: settings.email || 'admin@ngo.demo',
      org: {
        name: isAdminMode() ? 'Admin' : 'NGO Partner',
        category: 'Platform Administration',
        regNumber: 'PLATFORM-ADMIN',
        address: settings.address || '',
        city: 'All Regions',
        state: 'Platform-Wide',
        pincode: '',
        timings: '24x7 Oversight',
        contactName: 'Platform Admin',
        designation: 'Admin',
        contactPhone: settings.phone || '',
        adminStatus: 'approved',
        appId: 'MED-ADMIN'
      }
    };
  }

  function loadScopedCollections() {
    var sdb = getSDB();
    var scopeId = global.getActiveNgoScopeId();
    ngoData = buildOrgIdentity(scopeId);
    medicineRequests = sdb.getRequests();
    batches = sdb.getBatches();
    listings = sdb.getNgoListings();

    var storedStock = sdb.getStockMap();
    MEDICINE_STOCK = (!scopeId || scopeId === global.DB.SAMPLE_NGO_ID)
      ? Object.assign({}, DEFAULT_SAMPLE_STOCK, storedStock)
      : Object.assign({}, storedStock);
  }

  function saveRequests() {
    getSDB().saveRequests(medicineRequests);
  }
  function saveStock() {
    getSDB().saveStockMap(MEDICINE_STOCK);
  }
  function saveListings() {
    getSDB().saveNgoListings(listings);
  }
  function saveBatches() {
    getSDB().saveBatches(batches);
  }

  var DEMO_POOL = [
    {
      id: 'd1', name: 'Amoxicillin 500mg', category: 'Antibiotic',
      qty: '14 tablets', expiry: futureDateStr(4),
      donor: 'Rahul Sharma', phone: '9821111111', city: 'New Delhi',
      distance: 2.4, frontImg: '', backImg: '',
      notes: 'Unopened strip, purchased last month.',
      listedAt: pastDateStr(0.5), status: 'new'
    },
    {
      id: 'd2', name: 'Metformin 500mg', category: 'Diabetes',
      qty: '30 tablets', expiry: futureDateStr(10),
      donor: 'Priya Mehta', phone: '9832222222', city: 'New Delhi',
      distance: 6.7, frontImg: '', backImg: '',
      notes: 'Doctor switched my medication. Fully sealed box.',
      listedAt: pastDateStr(1.2), status: 'new'
    },
    {
      id: 'd3', name: 'Omeprazole 20mg', category: 'Gastric',
      qty: '2 strips × 10 caps', expiry: futureDateStr(8),
      donor: 'Arun Gupta', phone: '9843333333', city: 'New Delhi',
      distance: 3.1, frontImg: '', backImg: '',
      notes: 'No longer needed after treatment.',
      listedAt: pastDateStr(2), status: 'new'
    },
    {
      id: 'd4', name: 'Cetirizine 10mg', category: 'Antihistamine',
      qty: '20 tablets', expiry: futureDateStr(1.5),
      donor: 'Ananya Bose', phone: '9854444444', city: 'New Delhi',
      distance: 9.2, frontImg: '', backImg: '',
      notes: 'Season over, tablets left unused.',
      listedAt: pastDateStr(3), status: 'new'
    },
    {
      id: 'd5', name: 'Paracetamol 650mg', category: 'Analgesic',
      qty: '1 strip × 15 tabs', expiry: futureDateStr(14),
      donor: 'Vikram Singh', phone: '9865555555', city: 'New Delhi',
      distance: 18, frontImg: '', backImg: '',
      notes: 'Bought extra during travel, surplus.',
      listedAt: pastDateStr(0.3), status: 'new'
    },
    {
      id: 'd6', name: 'Atorvastatin 10mg', category: 'Cardiac',
      qty: '28 tablets', expiry: futureDateStr(22),
      donor: 'Kavita Nair', phone: '9876666666', city: 'New Delhi',
      distance: 4.5, frontImg: '', backImg: '',
      notes: 'Dosage changed by cardiologist.',
      listedAt: pastDateStr(4), status: 'new'
    }
  ];

  /* ============================================================
     UTILITIES
     ============================================================ */
  function toast(msg, type) {
    var container = document.getElementById('toastContainer');
    if (!container) return;
    var t = document.createElement('div');
    t.className = 'toast-item toast-' + (type === 'error' ? 'error' : 'success');
    t.textContent = msg;
    container.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('toast-show'); });
    setTimeout(function () {
      t.classList.remove('toast-show');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 350);
    }, 3000);
  }

  function esc(s) {
    return (global.DB && typeof global.DB.escapeHtml === 'function')
      ? global.DB.escapeHtml(s)
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
          return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
  }
  var escapeHtml = esc;

  function expiryDaysLeft(dateStr) {
    if (!dateStr) return 999;
    var exp = new Date(dateStr);
    var nowDate = new Date();
    exp.setHours(23, 59, 59);
    return Math.round((exp - nowDate) / 86400000);
  }

  function formatDate(dateStr) {
    if (!dateStr) return '';
    var d = new Date(dateStr);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function formatIndian(n) {
    return (global.DB && typeof global.DB.formatIndian === 'function')
      ? global.DB.formatIndian(n)
      : String(Math.round(Number(n) || 0));
  }

  function getStock(id) {
    return MEDICINE_STOCK[id] || { qty: 0, expiry: '' };
  }

  function stockBadgeHTML(qty) {
    if (qty === 0) return '<span class="badge badge-rejected">Out of Stock</span>';
    if (qty < 20)  return '<span class="badge badge-pending">Low Stock (' + qty + ')</span>';
    return '<span class="badge badge-accepted">In Stock (' + qty + ')</span>';
  }

  function expiryBadgeHTML(expiry) {
    var days = expiryDaysLeft(expiry);
    if (days < 0) return '<span class="badge badge-rejected">Expired</span>';
    if (days < 30) return '<span class="expiry-badge-warn">Expires in ' + days + ' day' + (days !== 1 ? 's' : '') + '</span>';
    return '';
  }

  function todayStr() {
    return new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function getActiveOrgPrintName() {
    if (isAdminMode() && !global.getActiveNgoScopeId()) {
      return 'MedDonate Platform Admin';
    }
    return (ngoData && ngoData.org && ngoData.org.name) ? ngoData.org.name : 'MedDonate';
  }

  /* ============================================================
     HEADER & HERO BANNER
     ============================================================ */
  function initHeader() {
    var approvedNgos = (global.DB && global.DB.getNgos)
      ? global.DB.getNgos().filter(function (n) { return n && n.status === 'approved'; })
      : [];

    if (isAdminMode()) {
      var scopeId = global.getActiveNgoScopeId();
      var selectedNgo = scopeId ? global.DB.getNgoById(scopeId) : null;
      var avatarEl = document.getElementById('ngoAvatar');
      var nameEl = document.getElementById('ngoNameDisplay');
      var heroTitleEl = document.getElementById('heroTitle');
      var heroSubEl = document.getElementById('heroSubtitle');
      var scopeChip = document.getElementById('heroOrgBadge');
      var countChip = document.getElementById('heroCategory');
      var roleChip = document.getElementById('heroRoleBadge');

      if (avatarEl) avatarEl.textContent = 'A';
      if (nameEl) nameEl.textContent = 'Admin';
      if (heroTitleEl) heroTitleEl.textContent = 'Welcome, Admin';
      if (heroSubEl) {
        heroSubEl.textContent = 'Approve NGOs and oversee requests, stock, donations and the demand map across the platform.';
      }
      if (roleChip) roleChip.textContent = '🛡️ Admin';
      if (scopeChip) {
        scopeChip.textContent = selectedNgo ? ('🏥 ' + selectedNgo.name) : '🏢 All NGOs';
      }
      if (countChip) {
        countChip.textContent = '✅ ' + approvedNgos.length + ' Approved NGO' + (approvedNgos.length === 1 ? '' : 's');
      }
      populateAdminNgoFilterDropdown(approvedNgos);
    } else {
      var org = ngoData.org;
      var initials = (org.name || 'NG').split(' ').slice(0, 2).map(function (w) { return w[0] || ''; }).join('').toUpperCase() || 'N';
      var avatarEl2 = document.getElementById('ngoAvatar');
      var nameEl2 = document.getElementById('ngoNameDisplay');
      var heroTitleEl2 = document.getElementById('heroTitle');
      var heroSubEl2 = document.getElementById('heroSubtitle');
      var orgBadge2 = document.getElementById('heroOrgBadge');
      var catBadge2 = document.getElementById('heroCategory');
      var stBadge2 = document.getElementById('heroStatusBadge');

      if (avatarEl2) avatarEl2.textContent = initials;
      if (nameEl2) nameEl2.textContent = org.name.split(' ').slice(0, 3).join(' ');
      if (heroTitleEl2) heroTitleEl2.textContent = 'Welcome, ' + org.name;
      if (heroSubEl2) {
        heroSubEl2.textContent = 'Accept nearby donor medicine listings, coordinate pickups, track batches, and respond to clinic supply needs.';
      }
      if (stBadge2) stBadge2.textContent = '✓ ' + (ngoData.status === 'approved' ? 'Approved' : ngoData.status);
      if (orgBadge2) {
        var locTxt = [org.city, org.state].filter(Boolean).join(', ') || 'Location pending';
        orgBadge2.textContent = '📍 ' + locTxt;
      }
      if (catBadge2) {
        var lvl = (ngoData.verificationLevel || 'basic');
        catBadge2.textContent = '🛡️ Verification: ' + lvl.charAt(0).toUpperCase() + lvl.slice(1);
      }
    }
  }

  function populateAdminNgoFilterDropdown(approvedList) {
    var sel = document.getElementById('adminNgoFilter');
    if (!sel) return;
    var cur = sel.value || 'all';
    var ngos = approvedList || (global.DB ? global.DB.getNgos().filter(function (n) { return n && n.status === 'approved'; }) : []);
    ngos = ngos.slice().sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    sel.innerHTML = '<option value="all">All NGOs</option>' + ngos.map(function (n) {
      return '<option value="' + esc(n.id) + '">' + esc(n.name) + '</option>';
    }).join('');
    if (cur === 'all' || ngos.some(function (n) { return n.id === cur; })) {
      sel.value = cur;
    } else {
      sel.value = 'all';
      activeNgoScopeId = null;
    }
  }

  /* ============================================================
     INCOMING LISTINGS / PICKUPS
     ============================================================ */
  function updateStats() {
    var newCount = listings.filter(function (l) { return l.status === 'new'; }).length;
    var accCount = listings.filter(function (l) { return l.status === 'accepted'; }).length;
    var rejCount = listings.filter(function (l) { return l.status === 'rejected'; }).length;
    var pickCount = listings.filter(function (l) { return l.status === 'pickedup'; }).length;

    animateVal('statNew', newCount);
    animateVal('statAccepted', accCount);
    animateVal('statRejected', rejCount);
    animateVal('statPickedUp', pickCount);

    var chgEl = document.getElementById('statNewChange');
    if (chgEl) chgEl.textContent = newCount > 0 ? ('+' + newCount + ' awaiting review') : '';

    var unread = 0;
    listings.forEach(function (l) {
      if (l.status === 'accepted' && l.chat && l.chat.length > 0) {
        var lastMsg = l.chat[l.chat.length - 1];
        if (lastMsg.from === 'donor') unread++;
      }
    });
    var badge = document.getElementById('unreadBadge');
    if (badge) {
      if (unread > 0) {
        badge.textContent = unread;
        badge.style.display = 'inline-flex';
      } else {
        badge.style.display = 'none';
      }
    }
  }

  var _animVals = {};
  function animateVal(id, target) {
    var el = document.getElementById(id);
    if (!el) return;
    var current = _animVals[id] || 0;
    var step = (target - current) / 12;
    if (Math.abs(target - current) < 1) { el.textContent = target; _animVals[id] = target; return; }
    var raf;
    function tick() {
      current += step;
      if ((step > 0 && current >= target) || (step < 0 && current <= target)) current = target;
      el.textContent = Math.round(current);
      _animVals[id] = Math.round(current);
      if (current !== target) raf = requestAnimationFrame(tick);
    }
    cancelAnimationFrame(raf);
    tick();
  }

  function filteredListings() {
    var result = listings.filter(function (l) {
      if (currentFilter === 'all') return true;
      return l.status === currentFilter;
    });
    result = result.filter(function (l) {
      if (l.status !== 'new') return true;
      return l.distance <= currentRange;
    });
    result.sort(function (a, b) {
      if (a.status === 'new' && b.status !== 'new') return -1;
      if (a.status !== 'new' && b.status === 'new') return 1;
      return a.distance - b.distance;
    });
    return result;
  }

  function renderListings() {
    var container = document.getElementById('listingsContainer');
    if (!container) return;

    var items = filteredListings();
    var countEl = document.getElementById('listingCount');
    if (countEl) countEl.textContent = '(' + items.length + ')';

    if (items.length === 0) {
      var showDemoHint = !!(global.Auth && global.Auth.DEMO_MODE && !isReadOnly());
      container.innerHTML = '<div class="empty-state">' +
        '<div class="empty-icon">📦</div>' +
        '<h3>No listings in this view</h3>' +
        '<p>New incoming donations matching your service range will appear here.' +
        (showDemoHint ? '<br>Use the "Demo: simulate listings" button to load demo data.' : '') +
        '</p></div>';
      updateStats();
      updateTabBadges();
      return;
    }

    container.innerHTML = items.map(function (l) { return buildCard(l); }).join('');
    updateStats();
    updateTabBadges();
    applyNgoRolePermissions();
  }

  function buildCard(l) {
    var daysLeft = expiryDaysLeft(l.expiry);
    var isUrgent = daysLeft <= 30;

    var imagePart = '';
    if (l.frontImg || l.backImg) {
      if (l.frontImg && l.backImg) {
        imagePart = '<div class="card-images"><img src="' + l.frontImg + '" alt="Front packaging"><img src="' + l.backImg + '" alt="Back packaging"></div>';
      } else {
        imagePart = '<div class="card-images single"><img src="' + (l.frontImg || l.backImg) + '" alt="Medicine photo"></div>';
      }
    } else {
      imagePart = '<div class="card-image-placeholder">' +
        '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" opacity="0.3"><path d="M4 9h16v11H4V9z"/><path d="M12 9v11M4 9V6a2 2 0 012-2h1a3 3 0 013 3v2M12 9V7a3 3 0 013-3h1a2 2 0 012 2v3"/></svg>' +
        '<span style="font-size:0.75rem; margin-top:6px;">No photo uploaded</span></div>';
    }

    var statusBadge = '';
    if (l.status === 'new') statusBadge = '<span class="badge badge-new"><span class="live-dot" style="width:6px;height:6px;"></span> New</span>';
    else if (l.status === 'accepted') statusBadge = '<span class="badge badge-accepted">✓ Accepted</span>';
    else if (l.status === 'rejected') statusBadge = '<span class="badge badge-rejected">✕ Declined</span>';
    else if (l.status === 'pickedup') statusBadge = '<span class="badge badge-completed">✓ Picked Up</span>';

    var urgencyWarning = isUrgent && l.status === 'new'
      ? '<div class="expiry-warning">⚠️ Expires in ' + daysLeft + ' day' + (daysLeft !== 1 ? 's' : '') + ' — urgent!</div>'
      : '';

    var rejectionBox = l.status === 'rejected' && l.rejectReason
      ? '<div class="rejection-reason-box"><strong>Reason shared with donor:</strong> ' + esc(l.rejectReason) +
        (l.rejectNote ? '<br><span style="color:var(--ink-soft); font-size:0.78rem;">' + esc(l.rejectNote) + '</span>' : '') +
        '</div>'
      : '';

    var cardActions = '';
    if (l.status === 'new') {
      cardActions = '<div class="card-actions">' +
        '<button class="btn btn-primary btn-sm" data-action="accept" data-id="' + esc(l.id) + '">✓ Accept Donation</button>' +
        '<button class="btn btn-danger btn-sm" data-action="reject" data-id="' + esc(l.id) + '">✕ Decline</button>' +
        '</div>';
    } else if (l.status === 'accepted') {
      var hasUnread = l.chat && l.chat.length > 0 && l.chat[l.chat.length - 1].from === 'donor';
      cardActions = '<div class="card-actions">' +
        '<button class="btn btn-primary btn-sm" data-action="open-chat" data-id="' + esc(l.id) + '">💬 Chat with Donor' +
        (hasUnread ? ' <span class="badge badge-new" style="padding:1px 5px; font-size:0.68rem;">New</span>' : '') +
        '</button>' +
        '<button class="btn btn-call btn-sm" data-action="call-donor" data-id="' + esc(l.id) + '">📞 Call Donor</button>' +
        '<button class="btn btn-ghost btn-sm" data-action="mark-pickedup" data-id="' + esc(l.id) + '">Mark Picked Up</button>' +
        '</div>';
    } else if (l.status === 'pickedup') {
      cardActions = '<div class="card-actions"><span style="font-size:0.82rem; color:var(--green-700); font-weight:600;">✓ Medicine successfully received</span></div>';
    }

    var stock = getStock(l.id);
    var isExpired = expiryDaysLeft(stock.expiry) < 0;
    var isOutOfStock = stock.qty === 0;
    var requestDisabled = (isExpired || isOutOfStock) ? ' disabled' : '';
    var stockBadge = stockBadgeHTML(stock.qty);
    var expBadge = expiryBadgeHTML(stock.expiry);
    var expiredClass = isExpired ? ' card-expired' : '';

    var requestBtn = '<button class="btn btn-gold btn-sm"' + requestDisabled +
      ' data-action="open-request" data-id="' + esc(l.id) + '"' +
      ' title="' + (isExpired ? 'Medicine expired' : isOutOfStock ? 'Out of stock' : 'Request this medicine') + '">📋 Request</button>';

    var initials = String(l.donor || 'D').split(' ').map(function (w) { return w[0] || ''; }).join('').toUpperCase().slice(0, 2);

    return '<div class="listing-card ' + esc(l.status) + expiredClass + (l._justArrived ? ' new-incoming' : '') + '" id="card-' + esc(l.id) + '">' +
      imagePart +
      '<div class="card-body">' +
        '<div class="card-top"><h3 class="med-name">' + esc(l.name) + '</h3>' + statusBadge + '</div>' +
        '<div class="med-meta">' +
          '<span class="meta-pill">💊 ' + esc(l.category) + '</span>' +
          '<span class="meta-pill">📦 ' + esc(l.qty) + '</span>' +
          '<span class="meta-pill ' + (isUrgent ? 'text-red' : '') + '">⏳ Exp: ' + formatDate(l.expiry) + '</span>' +
        '</div>' +
        '<div class="stock-badges">' + stockBadge + expBadge + '</div>' +
        (l.notes ? '<p style="font-size:0.8rem; color:var(--ink-soft); margin:0;">' + esc(l.notes) + '</p>' : '') +
        urgencyWarning +
        rejectionBox +
        '<div class="donor-row">' +
          '<div class="donor-avatar">' + esc(initials) + '</div>' +
          '<span>' + esc(l.donor) + '</span><span style="color:var(--line);">·</span><span>' + esc(l.city) + '</span>' +
          '<span style="color:var(--line);">·</span><span style="font-size:0.75rem; color:var(--ink-soft);">Listed ' + esc(l.listedAt) + '</span>' +
          '<span class="distance-badge">📍 ' + l.distance + ' km</span>' +
        '</div>' +
      '</div>' +
      (cardActions ? cardActions.replace('</div>', requestBtn + '</div>') : '<div class="card-actions">' + requestBtn + '</div>') +
    '</div>';
  }

  function getDemoMedSvg(name, side) {
    var colors = { front: ['#DCEAE3', '#1F5C4E'], back: ['#FBEBD2', '#C8862A'] };
    var c = colors[side];
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120">' +
      '<rect width="200" height="120" fill="' + c[0] + '" rx="6"/>' +
      '<rect x="10" y="10" width="180" height="100" fill="none" stroke="' + c[1] + '" stroke-width="1.5" rx="4"/>' +
      '<text x="100" y="42" fill="' + c[1] + '" font-family="sans-serif" font-size="12" font-weight="700" text-anchor="middle">' + name.replace(/[<>&'"]/g, '') + '</text>' +
      '<text x="100" y="62" fill="#566259" font-family="sans-serif" font-size="9" text-anchor="middle">' + side.toUpperCase() + ' PACKAGING</text>' +
      '<rect x="30" y="72" width="140" height="20" fill="' + c[1] + '" opacity="0.12" rx="3"/>' +
      '<text x="100" y="86" fill="' + c[1] + '" font-family="monospace" font-size="8" text-anchor="middle">■■ ■■■■ ■■ ■■■■■■ ■</text>' +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function simulateDemoListings() {
    if (!global.Auth || !global.Auth.DEMO_MODE || isReadOnly() || (global.DB && global.DB.isBackendMode && global.DB.isBackendMode())) return;
    var added = 0;
    var targetNgo = global.getActiveNgoScopeId() || global.DB.SAMPLE_NGO_ID;
    DEMO_POOL.forEach(function (pool) {
      var listId = targetNgo === global.DB.SAMPLE_NGO_ID ? pool.id : (pool.id + '-' + targetNgo);
      var already = listings.find(function (l) { return l.id === listId || l.id === pool.id; });
      if (!already) {
        var listing = Object.assign({}, pool, {
          id: listId,
          ngoId: targetNgo,
          chat: [],
          _justArrived: true,
          frontImg: getDemoMedSvg(pool.name, 'front'),
          backImg: getDemoMedSvg(pool.name, 'back')
        });
        listings.push(listing);
        if (!MEDICINE_STOCK[listId] && DEFAULT_SAMPLE_STOCK[pool.id]) {
          MEDICINE_STOCK[listId] = Object.assign({}, DEFAULT_SAMPLE_STOCK[pool.id]);
        }
        added++;
      }
    });
    if (added > 0) {
      saveListings();
      saveStock();
      renderListings();
      toast('⚡ ' + added + ' demo donor listings loaded!');
    } else {
      toast('All demo listings are already loaded.');
    }
  }

  async function acceptListing(id) {
    if (isReadOnly()) { toast('Read-only preview: changes disabled.', 'error'); return; }
    var l = listings.find(function (x) { return x.id === id; });
    if (!l) return;
    if (global.DB && global.DB.isBackendMode && global.DB.isBackendMode()) {
      var res = await global.DB.apiUpdateNgoListingStatus(id, 'accepted', '');
      if (!res.ok) { toast(res.error || 'Could not accept listing.', 'error'); return; }
      listings = getSDB().getNgoListings();
      renderListings();
      toast('✓ Donation accepted! Coordinate pickup cleanly.');
      openChat(id);
      return;
    }
    l.status = 'accepted';
    l._justArrived = false;
    if (!l.chat) l.chat = [];
    l.chat.push({
      from: 'system',
      text: 'Donation accepted by ' + getActiveOrgPrintName() + '. You can now coordinate pickup via chat.',
      time: now()
    });
    saveListings();
    renderListings();
    toast('✓ Donation accepted! Donor has been notified. Start chatting to arrange pickup.');
    openChat(id);
  }

  function openRejectModal(id) {
    if (isReadOnly()) { toast('Read-only preview: changes disabled.', 'error'); return; }
    rejectTargetId = id;
    selectedRejectReason = '';
    document.querySelectorAll('.radio-option').forEach(function (opt) {
      opt.classList.remove('selected');
      var inp = opt.querySelector('input');
      if (inp) inp.checked = false;
    });
    var noteField = document.getElementById('rejectNoteField');
    if (noteField) noteField.value = '';
    var modal = document.getElementById('rejectModal');
    if (modal) modal.classList.add('open');
  }

  async function confirmReject() {
    if (isReadOnly()) return;
    if (!selectedRejectReason) { toast('Please select a reason for declining.'); return; }
    var l = listings.find(function (x) { return x.id === rejectTargetId; });
    if (!l) return;
    var noteVal = document.getElementById('rejectNoteField').value.trim();
    if (global.DB && global.DB.isBackendMode && global.DB.isBackendMode()) {
      var rRes = await global.DB.apiUpdateNgoListingStatus(rejectTargetId, 'rejected', selectedRejectReason + (noteVal ? ' — ' + noteVal : ''));
      if (!rRes.ok) { toast(rRes.error || 'Could not decline listing.', 'error'); return; }
      listings = getSDB().getNgoListings();
      closeRejectModal();
      renderListings();
      toast('Donation declined.');
      return;
    }
    l.status = 'rejected';
    l._justArrived = false;
    l.rejectReason = selectedRejectReason;
    l.rejectNote = noteVal;
    saveListings();
    closeRejectModal();
    renderListings();
    toast('Donation declined. Reason shared with donor.');
  }

  function closeRejectModal() {
    var modal = document.getElementById('rejectModal');
    if (modal) modal.classList.remove('open');
    rejectTargetId = null;
  }

  async function markPickedUp(id) {
    if (isReadOnly()) { toast('Read-only preview: changes disabled.', 'error'); return; }
    var l = listings.find(function (x) { return x.id === id; });
    if (!l) return;
    if (global.DB && global.DB.isBackendMode && global.DB.isBackendMode()) {
      var pRes = await global.DB.apiUpdateNgoListingStatus(id, 'pickedup', '');
      if (!pRes.ok) { toast(pRes.error || 'Could not mark picked up.', 'error'); return; }
      listings = getSDB().getNgoListings();
      renderListings();
      toast('✓ Marked as picked up!');
      return;
    }
    l.status = 'pickedup';
    if (l.chat) {
      l.chat.push({
        from: 'system',
        text: '✓ Medicine marked as picked up by the NGO. Donation complete! Thank you.',
        time: now()
      });
    }
    saveListings();
    renderListings();
    toast('✓ Marked as picked up! Thank you for making a difference.');
  }

  /* ============================================================
     CHAT & CALL
     ============================================================ */
  var NGO_QUICK_REPLIES = [
    'We have accepted your donation. Thank you! 🙏',
    'Can you please confirm your pickup address?',
    'We will send our volunteer for pickup tomorrow between 10–11 AM.',
    'Is the medicine in its original sealed packaging?',
    'Pickup confirmed for today. Our volunteer will call before arriving.',
    'Thank you so much for your generous donation!'
  ];

  var DONOR_AUTO_REPLIES = [
    'Sure, I will keep it ready. Thank you!',
    'Yes it is sealed and in original packaging.',
    'Great! The address is Plot 14, Sector 5, Near Main Market.',
    'Perfect. I will be home all day.',
    'Happy to help 😊',
    'Thank you for reaching out!'
  ];

  function now() {
    return new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }

  function openChat(id) {
    var l = listings.find(function (x) { return x.id === id; });
    if (!l) return;
    activeChatId = id;
    var dn = document.getElementById('chatDonorName');
    var mn = document.getElementById('chatMedName');
    if (dn) dn.textContent = l.donor;
    if (mn) mn.textContent = l.name + ' · ' + l.distance + ' km · ' + l.city;
    renderChatMessages(l);
    renderQuickReplies();
    var ov = document.getElementById('chatOverlay');
    var dr = document.getElementById('chatDrawer');
    if (ov) ov.classList.add('open');
    if (dr) dr.classList.add('open');
    setTimeout(function () {
      var msgs = document.getElementById('chatMessages');
      if (msgs) msgs.scrollTop = msgs.scrollHeight;
    }, 80);
  }

  function renderChatMessages(l) {
    var container = document.getElementById('chatMessages');
    if (!container) return;
    var html = '';
    (l.chat || []).forEach(function (msg) {
      var role = msg.sender || msg.from;
      if (role === 'system') {
        html += '<div class="chat-system-msg">' + esc(msg.text) + '</div>';
      } else {
        var cls = role === 'ngo' ? 'from-ngo' : 'from-donor';
        html += '<div class="msg ' + cls + '"><div class="msg-bubble">' + esc(msg.text) + '</div><div class="msg-time">' + esc(msg.time) + '</div></div>';
      }
    });
    if (!l.chat || l.chat.length === 0) {
      html = '<div class="chat-system-msg">Start chatting to arrange the medicine pickup 📦</div>';
    }
    container.innerHTML = html;
    container.scrollTop = container.scrollHeight;
  }

  function renderQuickReplies() {
    var container = document.getElementById('quickReplies');
    if (!container) return;
    container.innerHTML = NGO_QUICK_REPLIES.map(function (r) {
      return '<button class="quick-reply" data-action="quick-reply" data-text="' + esc(r) + '">' + esc(r.length > 38 ? r.substring(0, 38) + '…' : r) + '</button>';
    }).join('');
  }

  async function sendNgoMessage(text) {
    if (isReadOnly()) { toast('Read-only preview: chat send disabled.', 'error'); return; }
    if (!activeChatId || !text.trim()) return;
    var l = listings.find(function (x) { return x.id === activeChatId; });
    if (!l) return;
    if (global.DB && global.DB.isBackendMode && global.DB.isBackendMode()) {
      var mRes = await global.DB.apiSendNgoListingChat(activeChatId, text.trim());
      if (!mRes.ok) { toast(mRes.error || 'Could not send message.', 'error'); return; }
      listings = getSDB().getNgoListings();
      var updatedL = listings.find(function (x) { return x.id === activeChatId; }) || mRes.listing;
      renderChatMessages(updatedL);
      var inpB = document.getElementById('chatInput');
      if (inpB) inpB.value = '';
      updateStats();
      return;
    }
    if (!l.chat) l.chat = [];
    l.chat.push({ from: 'ngo', text: text.trim(), time: now() });
    renderChatMessages(l);
    saveListings();
    var inp = document.getElementById('chatInput');
    if (inp) inp.value = '';
    setTimeout(function () {
      if (activeChatId !== l.id) return;
      var reply = DONOR_AUTO_REPLIES[Math.floor(Math.random() * DONOR_AUTO_REPLIES.length)];
      l.chat.push({ from: 'donor', text: reply, time: now() });
      renderChatMessages(l);
      saveListings();
      updateStats();
    }, 2200);
  }

  function closeChat() {
    var ov = document.getElementById('chatOverlay');
    var dr = document.getElementById('chatDrawer');
    if (ov) ov.classList.remove('open');
    if (dr) dr.classList.remove('open');
    activeChatId = null;
  }

  function startCall(id) {
    var l = listings.find(function (x) { return x.id === id; });
    if (!l) return;
    var popup = document.getElementById('callPopup');
    if (!popup) return;
    var initials = String(l.donor || 'D').split(' ').map(function (w) { return w[0] || ''; }).join('').toUpperCase().slice(0, 2);
    document.getElementById('callAvatarLg').textContent = initials;
    document.getElementById('callNameLg').textContent = l.donor;
    document.getElementById('callStatusTxt').textContent = 'Calling…';
    popup.classList.add('open');
    clearTimeout(callTimer);
    callTimer = setTimeout(function () {
      document.getElementById('callStatusTxt').textContent = 'Connected — 0:00';
      var sec = 0;
      callTimer = setInterval(function () {
        sec++;
        var m = Math.floor(sec / 60);
        var s = sec % 60;
        var el = document.getElementById('callStatusTxt');
        if (el) el.textContent = 'Connected — ' + m + ':' + (s < 10 ? '0' : '') + s;
      }, 1000);
    }, 1800);
  }

  function endCall() {
    clearInterval(callTimer);
    clearTimeout(callTimer);
    var popup = document.getElementById('callPopup');
    if (popup) popup.classList.remove('open');
    toast('Call ended.');
  }

  /* ============================================================
     PROFILE PANEL DRAWER (Header chip shortcut)
     ============================================================ */
  function openProfilePanel() {
    if (!isAdminMode()) {
      switchTab('profile', { updateHash: true });
      return;
    }
    var panel = document.getElementById('ngoProfilePanel');
    var overlay = document.getElementById('panelOverlay');
    var body = document.getElementById('profilePanelBody');
    if (!panel || !body) return;
    var sess = global.Auth ? global.Auth.getSession() : null;
    var ngos = global.DB ? global.DB.getNgos() : [];
    var approvedCount = ngos.filter(function (n) { return n.status === 'approved'; }).length;
    var pendingCount = ngos.filter(function (n) { return n.status === 'pending' || n.status === 'under_review' || n.status === 'needs_info'; }).length;

    body.innerHTML =
      '<div class="profile-section">' +
        '<h4>Platform Administrator</h4>' +
        '<div class="profile-row"><span>Name</span><span>' + esc((sess && sess.name) || 'Admin') + '</span></div>' +
        '<div class="profile-row"><span>Email</span><span>' + esc((sess && sess.email) || 'admin@ngo.demo') + '</span></div>' +
        '<div class="profile-row"><span>Role</span><span>🛡️ Admin</span></div>' +
      '</div>' +
      '<div class="profile-section">' +
        '<h4>Platform Directory</h4>' +
        '<div class="profile-row"><span>Approved NGOs</span><span>' + approvedCount + '</span></div>' +
        '<div class="profile-row"><span>Pending Review</span><span>' + pendingCount + '</span></div>' +
      '</div>' +
      '<hr class="divider">' +
      '<button type="button" class="btn btn-primary btn-block" id="jumpAppsFromChip" style="margin-bottom:10px;">📋 Review NGO Applications</button>' +
      '<button type="button" class="btn btn-ghost btn-block" id="jumpSettingsFromChip" style="margin-bottom:10px;">⚙️ Platform Settings</button>' +
      '<button type="button" class="btn btn-danger btn-block" id="logoutNgoBtn">Sign Out</button>';

    if (overlay) overlay.classList.add('open');
    panel.classList.add('open');

    var appsBtn = document.getElementById('jumpAppsFromChip');
    if (appsBtn) appsBtn.addEventListener('click', function () { closeProfilePanel(); switchTab('applications', { updateHash: true }); });
    var setBtn = document.getElementById('jumpSettingsFromChip');
    if (setBtn) setBtn.addEventListener('click', function () { closeProfilePanel(); switchTab('settings', { updateHash: true }); });
    var outBtn = document.getElementById('logoutNgoBtn');
    if (outBtn) {
      outBtn.addEventListener('click', function () {
        if (confirm('Sign out of MedDonate?') && global.Auth) global.Auth.logout();
      });
    }
  }

  function closeProfilePanel() {
    var ov = document.getElementById('panelOverlay');
    var p = document.getElementById('ngoProfilePanel');
    if (ov) ov.classList.remove('open');
    if (p) p.classList.remove('open');
  }

  /* ============================================================
     REQUEST MODAL & MY REQUESTS TABLE
     ============================================================ */
  function openRequestModal(id) {
    if (isReadOnly()) { toast('Read-only preview: changes disabled.', 'error'); return; }
    var l = listings.find(function (x) { return x.id === id; });
    var stock = getStock(id);
    if (!l) return;
    requestTargetId = id;
    document.getElementById('requestModalSubtitle').textContent = l.name + ' — ' + stock.qty + ' unit(s) available';
    document.getElementById('reqQtyHint').textContent = 'Max available: ' + stock.qty;
    document.getElementById('reqQty').max = stock.qty;
    if (!document.getElementById('reqName').value) document.getElementById('reqName').value = ngoData.org.contactName || '';
    if (!document.getElementById('reqPhone').value) document.getElementById('reqPhone').value = ngoData.org.contactPhone || ngoData.phone || '';
    document.getElementById('requestModal').classList.add('open');
  }

  function closeRequestModal() {
    var modal = document.getElementById('requestModal');
    if (modal) modal.classList.remove('open');
    requestTargetId = null;
  }

  function submitRequest() {
    if (isReadOnly()) return;
    var name = document.getElementById('reqName').value.trim();
    var phone = document.getElementById('reqPhone').value.trim();
    var qty = parseInt(document.getElementById('reqQty').value, 10);
    var stock = getStock(requestTargetId);
    if (!name) { toast('Please enter a requester name.', 'error'); return; }
    if (!/^\d{10}$/.test(phone)) { toast('Phone must be exactly 10 digits.', 'error'); return; }
    if (!qty || qty < 1) { toast('Quantity must be at least 1.', 'error'); return; }
    if (qty > stock.qty) { toast('Quantity exceeds available stock (' + stock.qty + ').', 'error'); return; }
    var l = listings.find(function (x) { return x.id === requestTargetId; });
    if (!l) return;
    var reqAreaEl = document.getElementById('reqArea');
    var selectedArea = (reqAreaEl && reqAreaEl.value) ? reqAreaEl.value : HEATMAP_CONFIG.AREAS[0].name;

    medicineRequests.push({
      id: Date.now(),
      ngoId: global.getActiveNgoScopeId() || global.DB.SAMPLE_NGO_ID,
      medId: requestTargetId,
      medicine: l.name,
      category: mapListingToHeatmapCategory(l.category),
      qty: qty,
      area: selectedArea,
      urgency: qty >= 20 ? 'High' : 'Medium',
      date: todayStr(),
      isoDate: new Date().toISOString().split('T')[0],
      requester: name,
      phone: phone,
      status: 'Pending'
    });
    saveRequests();

    if (!MEDICINE_STOCK[requestTargetId]) MEDICINE_STOCK[requestTargetId] = { qty: 0, expiry: stock.expiry };
    MEDICINE_STOCK[requestTargetId].qty = Math.max(0, stock.qty - qty);
    saveStock();

    closeRequestModal();
    renderListings();
    renderMyRequests();
    if (global.OpCore) {
      global.OpCore.renderRequestsPipeline();
      global.OpCore.refreshOverview();
    }
    refreshHeatmapData();
    toast('✓ Request submitted for ' + l.name + '!', 'success');
  }

  function renderMyRequests() {
    var section = document.getElementById('myRequestsSection');
    var tbody = document.getElementById('myRequestsBody');
    if (!section || !tbody) return;
    if (medicineRequests.length === 0) {
      section.style.display = 'none';
      return;
    }
    section.style.display = '';
    tbody.innerHTML = medicineRequests.slice().reverse().map(function (r) {
      return '<tr><td>' + esc(r.medicine) + '</td><td>' + r.qty + '</td><td>' + esc(r.date) + '</td><td>' + esc(r.requester) + '</td><td><span class="badge badge-pending">' + esc(r.status || 'Pending') + '</span></td></tr>';
    }).join('');
    updateTabBadges();
  }

  /* ============================================================
     CHARTS & TIMELINE ("OUR JOURNEY")
     ============================================================ */
  var donationsChartInstance = null;

  function renderMilestones() {
    var container = document.getElementById('timelineContainer');
    if (!container) return;
    var milestones = isAdminMode()
      ? [
          { year: '2021', title: 'MedDonate Network Launched', description: 'Started connecting verified community pharmacies and clinics with surplus donors using dual-side verification.', icon: '🌱' },
          { year: '2022', title: 'City-Wide Pickup Network', description: 'Scaled doorstep collection routes across NCR to keep safe unopened medicines out of waste streams.', icon: '📦' },
          { year: '2024', title: 'QR Custody & Camp Advisor', description: 'Introduced printable A4 batch QR labels and geospatial Haversine demand heatmaps for mobile clinics.', icon: '🗺️' },
          { year: '2026', title: 'Multi-NGO Platform Governance', description: 'Expanded into multi-NGO verification, isolated organization workspaces, and Admin oversight.', icon: '🛡️' }
        ]
      : [
          { year: 'Step 1', title: 'NGO Verified on MedDonate', description: ngoData.org.name + ' completed platform verification and joined the trusted partner network.', icon: '✅' },
          { year: 'Step 2', title: 'Listing & Pickup Intake', description: 'Review nearby donor pledges, message donors for sealed packaging checks, and schedule collection.', icon: '📦' },
          { year: 'Step 3', title: 'FEFO Batch & QR Custody', description: 'Log verified supplies into batch QR tracking and match urgent community requests.', icon: '🏥' }
        ];

    container.innerHTML = '';
    milestones.forEach(function (m, idx) {
      var isLatest = idx === milestones.length - 1;
      var item = document.createElement('div');
      item.className = 'timeline-item ' + ((idx % 2 === 0) ? 'timeline-left' : 'timeline-right') + (isLatest ? ' is-latest' : '');
      var marker = document.createElement('div');
      marker.className = 'timeline-marker';
      marker.setAttribute('aria-hidden', 'true');
      marker.textContent = m.icon || '📍';
      var card = document.createElement('div');
      card.className = 'timeline-card';
      card.innerHTML = '<div class="timeline-card-header"><span class="timeline-year">' + esc(m.year) + '</span>' +
        (isLatest ? '<span class="status-badge badge-latest">Latest</span>' : '') + '</div>' +
        '<h3 class="timeline-title">' + esc(m.title) + '</h3>' +
        '<p class="timeline-desc">' + esc(m.description) + '</p>';
      item.appendChild(marker);
      item.appendChild(card);
      container.appendChild(item);
      requestAnimationFrame(function () { item.classList.add('is-visible'); });
    });
  }

  /* ============================================================
     QR CODE MEDICINE BATCH TRACKING
     ============================================================ */
  var STORAGE_KEY_BATCHES = 'meddonate_batches';
  var STATUS_STAGES = ['Received', 'In Stock', 'Dispatched', 'Delivered'];
  var activeModalBatch = null;

  function calcDaysFromToday(days) {
    var d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().split('T')[0];
  }

  function getNextBatchId() {
    var maxNum = 1000;
    var allBatches = global.DB.getBatches(null, { rawAll: true });
    allBatches.forEach(function (b) {
      if (b && b.id && typeof b.id === 'string') {
        var m = b.id.match(/^B-(\d+)$/i);
        if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10) || maxNum);
      }
    });
    return 'B-' + (maxNum + 1);
  }

  function getBatchExpiryInfo(expiryDateStr) {
    if (!expiryDateStr) return { status: 'none', text: 'N/A', className: 'expiry-normal', days: 999 };
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var exp = new Date(expiryDateStr);
    exp.setHours(0, 0, 0, 0);
    var diffDays = Math.ceil((exp.getTime() - today.getTime()) / 86400000);
    if (diffDays < 0) return { status: 'expired', text: 'Expired', className: 'expiry-expired', days: diffDays };
    if (diffDays <= 30) return { status: 'warning', text: 'Expires in ' + diffDays + ' day' + (diffDays === 1 ? '' : 's'), className: 'expiry-soon', days: diffDays };
    return { status: 'ok', text: expiryDateStr, className: 'expiry-normal', days: diffDays };
  }

  function getStatusBadgeHtml(status) {
    var s = (status || 'Received').trim();
    var cls = 'badge-received';
    if (s === 'In Stock') cls = 'badge-instock';
    else if (s === 'Dispatched') cls = 'badge-dispatched';
    else if (s === 'Delivered') cls = 'badge-delivered';
    return '<span class="status-badge ' + cls + '">' + esc(s) + '</span>';
  }

  function utf8ToBase64(str) {
    return btoa(encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, function (match, p1) {
      return String.fromCharCode('0x' + p1);
    }));
  }

  function base64ToUtf8(b64) {
    return decodeURIComponent(atob(b64).split('').map(function (c) {
      return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(''));
  }

  function getBatchTrackingUrl(batch) {
    var payload = {
      id: batch.id,
      n: batch.medicine,
      q: batch.quantity,
      d: batch.donor,
      r: batch.dateReceived,
      e: batch.expiry,
      s: batch.status,
      h: (batch.history || []).map(function (item) { return { s: item.status, d: item.date }; })
    };
    return global.location.href.split('#')[0] + '#batch=' + encodeURIComponent(utf8ToBase64(JSON.stringify(payload)));
  }

  function decodeBatchFromHash(hashStr) {
    try {
      if (!hashStr) return null;
      var raw = hashStr.replace(/^#?batch=/, '');
      if (!raw) return null;
      var data = JSON.parse(base64ToUtf8(decodeURIComponent(raw)));
      return {
        id: data.id || 'Unknown',
        medicine: data.n || data.medicine || 'Unknown Medicine',
        quantity: data.q || data.quantity || 0,
        donor: data.d || data.donor || 'Anonymous',
        dateReceived: data.r || data.dateReceived || '',
        expiry: data.e || data.expiry || '',
        status: data.s || data.status || 'Received',
        history: (data.h || data.history || []).map(function (item) {
          return { status: item.s || item.status || 'Received', date: item.d || item.date || '' };
        })
      };
    } catch (e) {
      return null;
    }
  }

  function updateBatchStats() {
    var total = batches.length;
    var expiring = 0;
    var delivered = 0;
    batches.forEach(function (b) {
      if (getBatchExpiryInfo(b.expiry).status === 'warning') expiring++;
      if (b.status === 'Delivered') delivered++;
    });
    var elTotal = document.getElementById('bStatTotal');
    var elExp = document.getElementById('bStatExpiring');
    var elDel = document.getElementById('bStatDelivered');
    if (elTotal) elTotal.textContent = total;
    if (elExp) elExp.textContent = expiring;
    if (elDel) elDel.textContent = delivered;
    updateTabBadges();
  }

  function renderBatchTable() {
    var tbody = document.getElementById('batchTableBody');
    if (!tbody) return;
    var filterStatus = document.getElementById('batchStatusFilter') ? document.getElementById('batchStatusFilter').value : 'all';
    var searchTerm = document.getElementById('batchSearchInput') ? document.getElementById('batchSearchInput').value.trim().toLowerCase() : '';

    var filtered = batches.filter(function (b) {
      var matchStatus = (filterStatus === 'all') || (b.status === filterStatus);
      var matchSearch = true;
      if (searchTerm) {
        matchSearch = [b.id, b.medicine, b.donor].join(' ').toLowerCase().indexOf(searchTerm) !== -1;
      }
      return matchStatus && matchSearch;
    });

    tbody.innerHTML = '';
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:32px; color:var(--ink-soft); font-size:0.9rem;">' +
        'No matching medicine batches found.' + (isReadOnly() ? '' : ' Click <strong>"+ Register Batch"</strong> to add one.') + '</td></tr>';
      updateBatchStats();
      return;
    }

    var selAllEl = document.getElementById('batchSelectAll');
    if (selAllEl) selAllEl.checked = false;

    filtered.forEach(function (b) {
      var tr = document.createElement('tr');
      var expInfo = getBatchExpiryInfo(b.expiry);
      var url = getBatchTrackingUrl(b);
      var isDelivered = b.status === 'Delivered';

      tr.innerHTML =
        '<td><input type="checkbox" class="batch-row-chk" data-id="' + esc(b.id) + '" aria-label="Select batch ' + esc(b.id) + '"></td>' +
        '<td><div class="batch-qr-thumb" id="qrThumb_' + esc(b.id) + '" title="Click to view large QR"></div></td>' +
        '<td><span class="batch-id-tag">' + esc(b.id) + '</span></td>' +
        '<td><strong>' + esc(b.medicine) + '</strong></td>' +
        '<td>' + esc(String(b.quantity)) + '</td>' +
        '<td>' + esc(b.donor) + '</td>' +
        '<td><span class="' + expInfo.className + '">' + esc(expInfo.text) + '</span></td>' +
        '<td>' + getStatusBadgeHtml(b.status) + '</td>' +
        '<td><div class="batch-actions">' +
          '<button type="button" class="btn-action-sm btn-action-primary act-update-status" data-id="' + esc(b.id) + '" ' + (isDelivered ? 'disabled' : '') + '>' + (isDelivered ? 'Delivered ✓' : 'Update Status &rarr;') + '</button>' +
          '<button type="button" class="btn-action-sm act-view-qr" data-id="' + esc(b.id) + '">View QR</button>' +
          '<button type="button" class="btn-action-sm act-download-label" data-id="' + esc(b.id) + '">Download Label</button>' +
        '</div></td>';
      tbody.appendChild(tr);

      var thumbContainer = document.getElementById('qrThumb_' + b.id);
      if (thumbContainer && typeof global.QRCode !== 'undefined') {
        new global.QRCode(thumbContainer, { text: url, width: 36, height: 36, correctLevel: global.QRCode.CorrectLevel.M });
      }
    });

    updateBatchStats();
    applyNgoRolePermissions();
  }

  async function advanceBatchStatus(batchId) {
    if (isReadOnly()) { toast('Read-only preview: changes disabled.', 'error'); return; }
    var batch = batches.find(function (b) { return b.id === batchId; });
    if (!batch) return;
    var curIdx = STATUS_STAGES.indexOf(batch.status);
    if (curIdx < 0) curIdx = 0;
    if (curIdx >= STATUS_STAGES.length - 1) {
      toast('Batch ' + batch.id + ' has already been Delivered.', 'info');
      return;
    }
    var nextStatus = STATUS_STAGES[curIdx + 1];
    var updRes = await getSDB().updateBatchStatus(batchId, nextStatus);
    if (updRes && updRes.ok === false) {
      toast(updRes.error || 'Could not update batch status.', 'error');
      return;
    }
    batches = getSDB().getBatches();
    var sess = global.Auth ? global.Auth.getSession() : null;
    global.DB.addAuditEvent({
      color: 'green',
      actorEmail: sess ? sess.email : 'ngo',
      actorRole: sess ? sess.role : 'admin',
      action: 'batch_updated',
      text: 'Batch ' + batchId + ' updated to ' + nextStatus
    });
    renderBatchTable();
    if (global.OpCore) {
      global.OpCore.renderDonationsPanel();
      global.OpCore.refreshOverview();
    }
    toast('Batch ' + batch.id + ' status updated to ' + nextStatus + '!', 'success');
  }

  function generateBatchLabelCanvas(batch, callback) {
    var canvas = document.createElement('canvas');
    canvas.width = 540;
    canvas.height = 300;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#1F5C4E';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, canvas.width - 12, canvas.height - 12);
    ctx.strokeStyle = '#D3DBCC';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);
    ctx.setLineDash([]);
    ctx.fillStyle = '#1F5C4E';
    ctx.fillRect(16, 16, canvas.width - 32, 38);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px "Work Sans", Arial, sans-serif';
    ctx.fillText('MEDDONATE • VERIFIED MEDICINE BATCH LABEL', 28, 41);

    var qrTemp = document.createElement('div');
    qrTemp.style.display = 'none';
    document.body.appendChild(qrTemp);
    new global.QRCode(qrTemp, { text: getBatchTrackingUrl(batch), width: 170, height: 170, correctLevel: global.QRCode.CorrectLevel.M });

    setTimeout(function () {
      var qrCanvas = qrTemp.querySelector('canvas');
      var qrImg = qrTemp.querySelector('img');
      if (qrCanvas) ctx.drawImage(qrCanvas, 24, 68, 170, 170);
      else if (qrImg && qrImg.src) ctx.drawImage(qrImg, 24, 68, 170, 170);
      qrTemp.remove();

      ctx.fillStyle = '#566259';
      ctx.font = 'bold 10px monospace';
      ctx.fillText('SCAN FOR LIVE CUSTODY', 36, 252);
      var xText = 212;
      ctx.fillStyle = '#DCEAE3';
      ctx.fillRect(xText, 68, 110, 26);
      ctx.fillStyle = '#1F5C4E';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(batch.id, xText + 12, 86);
      ctx.fillStyle = '#E7ECE2';
      ctx.fillRect(xText + 120, 68, 130, 26);
      ctx.fillStyle = '#1B231E';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText('STATUS: ' + (batch.status || 'Received').toUpperCase(), xText + 128, 85);
      ctx.fillStyle = '#1B231E';
      ctx.font = 'bold 19px "Work Sans", Arial, sans-serif';
      var medName = String(batch.medicine || '');
      if (medName.length > 25) medName = medName.substring(0, 23) + '...';
      ctx.fillText(medName, xText, 122);
      ctx.fillStyle = '#566259';
      ctx.font = '13px "Work Sans", Arial, sans-serif';
      ctx.fillText('Quantity: ' + batch.quantity + ' units', xText, 146);
      var donorStr = 'Donor: ' + batch.donor;
      if (donorStr.length > 32) donorStr = donorStr.substring(0, 30) + '...';
      ctx.fillText(donorStr, xText, 168);
      ctx.fillText('Date Received: ' + batch.dateReceived, xText, 190);
      var expInfo = getBatchExpiryInfo(batch.expiry);
      ctx.fillStyle = (expInfo.status === 'warning' || expInfo.status === 'expired') ? '#B3452F' : '#1F5C4E';
      ctx.font = 'bold 14px "Work Sans", Arial, sans-serif';
      ctx.fillText('EXPIRY: ' + batch.expiry + ' (' + expInfo.text + ')', xText, 216);
      ctx.fillStyle = '#8F9B91';
      ctx.font = '10px "Work Sans", Arial, sans-serif';
      ctx.fillText('Verified NGO Supply Chain • Non-Resaleable • For Charitable Use Only', xText, 248);
      callback(canvas);
    }, 50);
  }

  function downloadBatchLabel(batchId) {
    var batch = batches.find(function (b) { return b.id === batchId; });
    if (!batch) return;
    generateBatchLabelCanvas(batch, function (canvas) {
      var a = document.createElement('a');
      a.download = 'Batch-Label-' + batch.id + '.png';
      a.href = canvas.toDataURL('image/png');
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('Label downloaded for batch ' + batch.id, 'success');
    });
  }

  function printBatchLabel(batchId) {
    var batch = batches.find(function (b) { return b.id === batchId; });
    if (!batch) return;
    generateBatchLabelCanvas(batch, function (canvas) {
      var printArea = document.getElementById('batchPrintArea');
      if (!printArea) return;
      var img = document.createElement('img');
      img.src = canvas.toDataURL('image/png');
      printArea.innerHTML = '';
      printArea.appendChild(img);
      global.print();
    });
  }

  function openQrModal(batchId) {
    var batch = batches.find(function (b) { return b.id === batchId; });
    if (!batch) return;
    activeModalBatch = batch;
    var modal = document.getElementById('qrViewModal');
    var qrContainer = document.getElementById('qrLargeDisplay');
    document.getElementById('qrModalTitle').textContent = 'Batch QR: ' + batch.id;
    document.getElementById('qrModalSubtitle').textContent = batch.medicine + ' • ' + batch.quantity + ' units';
    var trackingUrl = getBatchTrackingUrl(batch);
    document.getElementById('qrModalUrlInput').value = trackingUrl;
    var expInfo = getBatchExpiryInfo(batch.expiry);
    document.getElementById('qrModalDetails').innerHTML =
      '<div style="display:flex; justify-content:space-between; margin-bottom:6px;"><span>Donor: <strong>' + esc(batch.donor) + '</strong></span><span>Status: ' + getStatusBadgeHtml(batch.status) + '</span></div>' +
      '<div style="display:flex; justify-content:space-between;"><span>Received: <strong>' + esc(batch.dateReceived) + '</strong></span><span class="' + expInfo.className + '">Expiry: <strong>' + esc(batch.expiry) + '</strong></span></div>';
    qrContainer.innerHTML = '';
    if (typeof global.QRCode !== 'undefined') {
      new global.QRCode(qrContainer, { text: trackingUrl, width: 180, height: 180, correctLevel: global.QRCode.CorrectLevel.M });
    }
    modal.classList.add('open');
  }

  function checkUrlHash() {
    var hash = global.location.hash || '';
    var shell = document.getElementById('shell');
    var scanView = document.getElementById('batchScanView');
    var scanContent = document.getElementById('scanCardContent');
    if (!scanView || !shell || !scanContent) return;

    if (hash.startsWith('#batch=')) {
      shell.style.display = 'none';
      scanView.style.display = 'block';
      global.scrollTo(0, 0);
      var decoded = decodeBatchFromHash(hash);
      if (!decoded) {
        scanContent.innerHTML = '<div style="text-align:center; padding:30px 10px;"><div style="font-size:3rem; margin-bottom:12px;">⚠️</div><h2 style="font-size:1.3rem; margin-bottom:8px; color:var(--red-600);">Invalid QR Code</h2><p style="color:var(--ink-soft); font-size:0.9rem; margin-bottom:20px;">The medicine batch QR code payload could not be verified.</p><button type="button" class="btn btn-primary" id="scanErrBackBtn">Return to Dashboard</button></div>';
        var errBtn = document.getElementById('scanErrBackBtn');
        if (errBtn) errBtn.addEventListener('click', function () { global.location.hash = ''; });
        return;
      }
      var expInfo = getBatchExpiryInfo(decoded.expiry);
      var curIdx = Math.max(0, STATUS_STAGES.indexOf(decoded.status));
      var historyMap = {};
      (decoded.history || []).forEach(function (h) { historyMap[h.status] = h.date; });
      var timelineHtml = STATUS_STAGES.map(function (st, idx) {
        var stepClass = idx > curIdx ? 'pending' : (idx === curIdx ? 'active' : 'completed');
        return '<div class="scan-step ' + stepClass + '"><div class="scan-step-dot">' + (idx <= curIdx ? '✓' : (idx + 1)) + '</div><div class="scan-step-content"><div class="scan-step-title">' + esc(st) + '</div><div class="scan-step-date">' + esc(historyMap[st] || (idx <= curIdx ? decoded.dateReceived : 'Pending')) + '</div></div></div>';
      }).join('');
      scanContent.innerHTML =
        '<div class="scan-header"><div><span class="batch-id-tag" style="font-size:1rem; padding:4px 10px; margin-bottom:6px;">' + esc(decoded.id) + '</span><h2 class="scan-title">' + esc(decoded.medicine) + '</h2></div><div>' + getStatusBadgeHtml(decoded.status) + '</div></div>' +
        '<div class="scan-meta-grid"><div class="scan-meta-item"><div class="lbl">Quantity</div><div class="val">' + esc(String(decoded.quantity)) + ' units</div></div><div class="scan-meta-item"><div class="lbl">Donor Source</div><div class="val">' + esc(decoded.donor) + '</div></div><div class="scan-meta-item"><div class="lbl">Date Received</div><div class="val">' + esc(decoded.dateReceived) + '</div></div><div class="scan-meta-item"><div class="lbl">Expiry Date</div><div class="val ' + expInfo.className + '">' + esc(decoded.expiry) + ' (' + esc(expInfo.text) + ')</div></div></div>' +
        '<div class="scan-timeline-wrap"><h4>Supply Chain Custody &amp; Status History</h4><div class="scan-timeline">' + timelineHtml + '</div></div>' +
        '<div class="scan-footer-stamp">🔒 Encoded in QR • ' + esc(getActiveOrgPrintName()) + '</div>';
    } else {
      shell.style.display = '';
      scanView.style.display = 'none';
      onTabActivated(activeTabId);
    }
  }

  /* ============================================================
     DEMAND HEATMAP & CAMP LOCATION ADVISOR
     ============================================================ */
  var demandMap = null;
  var lightTileLayer = null;
  var darkTileLayer = null;
  var heatLayer = null;
  var areaMarkersLayer = null;
  var campsLayer = null;
  var advisorLayer = null;
  var areaMarkersByName = {};
  var allHeatmapRequests = [];
  var advisorMode = 'none';
  var isTestSpotPicking = false;
  var customSpotLatLng = null;
  var customSpotMarker = null;
  var customSpotCircle = null;
  var lastRecommendation = null;
  var lastBestBounds = null;
  var URGENCY_WEIGHTS = { Low: 0.25, Medium: 0.5, High: 0.8, Critical: 1.0 };
  var URGENCY_ORDER = { Low: 1, Medium: 2, High: 3, Critical: 4 };
  var HEATMAP_CATEGORIES = ['Pain Relief', 'Antibiotics', 'Vitamins', 'Chronic Care', 'First Aid'];
  var CATEGORY_MEDICINES = {
    'Pain Relief': ['Paracetamol 650mg', 'Ibuprofen 400mg', 'Diclofenac Gel'],
    'Antibiotics': ['Amoxicillin 500mg', 'Azithromycin 250mg', 'Ciprofloxacin 500mg'],
    'Vitamins':    ['Vitamin D3 60K IU', 'B-Complex Syrup', 'Iron + Folic Acid'],
    'Chronic Care':['Metformin 500mg', 'Atorvastatin 10mg', 'Amlodipine 5mg'],
    'First Aid':   ['ORS Electrolyte Pack', 'Povidone Iodine Sol', 'Sterile Gauze Roll']
  };

  function mapListingToHeatmapCategory(cat) {
    var c = (cat || '').toLowerCase();
    if (c.indexOf('antibiotic') !== -1) return 'Antibiotics';
    if (c.indexOf('analgesic') !== -1 || c.indexOf('pain') !== -1) return 'Pain Relief';
    if (c.indexOf('supplement') !== -1 || c.indexOf('vitamin') !== -1) return 'Vitamins';
    if (c.indexOf('diabetes') !== -1 || c.indexOf('cardiac') !== -1 || c.indexOf('gastric') !== -1) return 'Chronic Care';
    return 'First Aid';
  }

  function populateRequestAreaSelect() {
    var sel = document.getElementById('reqArea');
    if (!sel) return;
    sel.innerHTML = HEATMAP_CONFIG.AREAS.map(function (a) {
      return '<option value="' + esc(a.name) + '">' + esc(a.name) + '</option>';
    }).join('');
  }

  function createSeededRng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function generateSampleRequests() {
    var rng = createSeededRng(20261127);
    var areaProfiles = {
      'Rohini':          { weight: 28, criticalBias: 0.34, preferredCat: 'Chronic Care' },
      'Shahdara':        { weight: 25, criticalBias: 0.38, preferredCat: 'Antibiotics' },
      'Okhla':           { weight: 24, criticalBias: 0.36, preferredCat: 'Chronic Care' },
      'Najafgarh':       { weight: 21, criticalBias: 0.32, preferredCat: 'First Aid' },
      'Dwarka':          { weight: 10, criticalBias: 0.22, preferredCat: 'Pain Relief' },
      'Karol Bagh':      { weight: 10, criticalBias: 0.20, preferredCat: 'Vitamins' },
      'Mayur Vihar':     { weight: 9,  criticalBias: 0.20, preferredCat: 'Pain Relief' },
      'Janakpuri':       { weight: 9,  criticalBias: 0.18, preferredCat: 'Antibiotics' },
      'Connaught Place': { weight: 4,  criticalBias: 0.12, preferredCat: 'Vitamins' },
      'Lajpat Nagar':    { weight: 4,  criticalBias: 0.15, preferredCat: 'Pain Relief' },
      'Saket':           { weight: 3,  criticalBias: 0.10, preferredCat: 'Vitamins' },
      'Pitampura':       { weight: 3,  criticalBias: 0.12, preferredCat: 'First Aid' }
    };
    var queue = [];
    HEATMAP_CONFIG.AREAS.forEach(function (aObj) {
      var prof = areaProfiles[aObj.name] || { weight: 5, criticalBias: 0.2, preferredCat: 'Pain Relief' };
      for (var k = 0; k < prof.weight; k++) queue.push({ areaObj: aObj, prof: prof });
    });
    return queue.map(function (entry, i) {
      var cat = rng() < 0.55 ? entry.prof.preferredCat : HEATMAP_CATEGORIES[Math.floor(rng() * HEATMAP_CATEGORIES.length)];
      var meds = CATEGORY_MEDICINES[cat];
      var uRoll = rng();
      var urgency = uRoll < entry.prof.criticalBias ? 'Critical' : uRoll < entry.prof.criticalBias + 0.30 ? 'High' : uRoll < entry.prof.criticalBias + 0.58 ? 'Medium' : 'Low';
      return {
        id: 'REQ-' + (1001 + i),
        ngoId: global.DB.SAMPLE_NGO_ID,
        area: entry.areaObj.name,
        medicine: meds[Math.floor(rng() * meds.length)],
        category: cat,
        quantity: 5 + Math.floor(rng() * 50),
        urgency: urgency,
        date: calcDaysFromToday(-Math.floor(rng() * 90)),
        lat: entry.areaObj.lat + (rng() - 0.5) * 0.022,
        lng: entry.areaObj.lng + (rng() - 0.5) * 0.022,
        isUserSubmitted: false
      };
    });
  }

  function loadCombinedHeatmapRequests() {
    var scopeId = global.getActiveNgoScopeId();
    // Sample heatmap dataset belongs strictly to SAMPLE_NGO_ID (and Admin All-NGOs view)
    var includeSampleBase = !scopeId || scopeId === global.DB.SAMPLE_NGO_ID;
    var merged = includeSampleBase ? generateSampleRequests() : [];

    var areaLookup = {};
    HEATMAP_CONFIG.AREAS.forEach(function (a) { areaLookup[a.name] = a; });
    if (Array.isArray(medicineRequests)) {
      medicineRequests.forEach(function (r, idx) {
        if (!r || !r.area) return;
        var aObj = areaLookup[r.area] || HEATMAP_CONFIG.AREAS[0];
        var jLat = ((idx % 5) - 2) * 0.002;
        var jLng = (((idx * 3) % 5) - 2) * 0.002;
        merged.push({
          id: 'USER-' + (r.id || idx),
          area: r.area,
          medicine: r.medicine || 'Medicine Request',
          category: r.category || 'First Aid',
          quantity: parseInt(r.qty || r.quantity || 10, 10) || 10,
          urgency: r.urgency || 'Medium',
          date: r.isoDate || new Date().toISOString().split('T')[0],
          lat: aObj.lat + jLat,
          lng: aObj.lng + jLng,
          isUserSubmitted: true
        });
      });
    }
    allHeatmapRequests = merged;
  }

  function getRequestWeight(req) {
    var uWeight = URGENCY_WEIGHTS[req.urgency] || 0.5;
    var qtyFactor = Math.min(1.0, 0.4 + ((req.quantity || 1) / 50) * 0.6);
    return uWeight * qtyFactor;
  }

  function buildHeatPoints(requests) {
    return (requests || []).map(function (r) { return [r.lat, r.lng, getRequestWeight(r)]; });
  }

  function getFilteredRequests() {
    var timeVal = document.getElementById('hmTimeFilter') ? document.getElementById('hmTimeFilter').value : 'all';
    var catVal = document.getElementById('hmCategoryFilter') ? document.getElementById('hmCategoryFilter').value : 'all';
    var urgVal = document.getElementById('hmUrgencyFilter') ? document.getElementById('hmUrgencyFilter').value : 'all';
    var cutoffDateStr = null;
    if (timeVal !== 'all') {
      var days = parseInt(timeVal, 10);
      if (!isNaN(days)) cutoffDateStr = calcDaysFromToday(-days);
    }
    var minRank = urgVal === 'all' ? 0 : (URGENCY_ORDER[urgVal] || 0);
    return allHeatmapRequests.filter(function (r) {
      if (cutoffDateStr && r.date < cutoffDateStr) return false;
      if (catVal !== 'all' && r.category !== catVal) return false;
      if (minRank > 0 && (URGENCY_ORDER[r.urgency] || 0) < minRank) return false;
      return true;
    });
  }

  function refreshHeatmapData() {
    loadCombinedHeatmapRequests();
    renderHeatmapScene();
  }

  function rankAreas(requests) {
    var byArea = {};
    HEATMAP_CONFIG.AREAS.forEach(function (a) {
      byArea[a.name] = { area: a.name, lat: a.lat, lng: a.lng, count: 0, criticalCount: 0, rawScore: 0, score: 0, catCounts: {}, medCounts: {} };
    });
    requests.forEach(function (r) {
      var b = byArea[r.area];
      if (!b) return;
      b.count += 1;
      if (r.urgency === 'Critical') b.criticalCount += 1;
      b.rawScore += getRequestWeight(r);
      b.catCounts[r.category] = (b.catCounts[r.category] || 0) + 1;
      b.medCounts[r.medicine] = (b.medCounts[r.medicine] || 0) + 1;
    });
    var list = Object.keys(byArea).map(function (k) {
      var item = byArea[k];
      var topCat = 'General', topCatN = 0, topMed = 'N/A', topMedN = 0;
      Object.keys(item.catCounts).forEach(function (c) { if (item.catCounts[c] > topCatN) { topCatN = item.catCounts[c]; topCat = c; } });
      Object.keys(item.medCounts).forEach(function (m) { if (item.medCounts[m] > topMedN) { topMedN = item.medCounts[m]; topMed = m; } });
      item.topCategory = topCat;
      item.topMedicine = topMed;
      return item;
    });
    list.sort(function (a, b) { return b.rawScore !== a.rawScore ? b.rawScore - a.rawScore : b.count - a.count; });
    var maxScore = list.length ? list[0].rawScore : 0;
    list.forEach(function (item) { item.score = maxScore > 0 ? Math.round((item.rawScore / maxScore) * 100) : 0; });
    return list;
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    var R = 6371, toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }

  function getActiveCampsList() {
    var scopeId = global.getActiveNgoScopeId();
    if (!scopeId || scopeId === global.DB.SAMPLE_NGO_ID) return HEATMAP_CONFIG.EXISTING_CAMPS;
    var ngoObj = global.DB.getNgoById(scopeId);
    if (ngoObj && ngoObj.profile && ngoObj.profile.lat != null && ngoObj.profile.lng != null) {
      return [{ name: ngoObj.name + ' Center', lat: Number(ngoObj.profile.lat), lng: Number(ngoObj.profile.lng), radiusKm: 3 }];
    }
    return [];
  }

  function computeCoverage(requests, extraCamp) {
    var camps = getActiveCampsList().slice();
    if (extraCamp) camps.push(extraCamp);
    var totalWeight = 0, coveredWeight = 0, coveredCount = 0, uncoveredByArea = {}, totalByArea = {}, uncoveredRequests = [];
    requests.forEach(function (r) {
      var w = getRequestWeight(r);
      totalWeight += w;
      totalByArea[r.area] = (totalByArea[r.area] || 0) + w;
      var ok = camps.some(function (camp) { return haversineKm(r.lat, r.lng, camp.lat, camp.lng) <= (camp.radiusKm || 3); });
      if (ok) { coveredCount++; coveredWeight += w; }
      else { uncoveredRequests.push(r); uncoveredByArea[r.area] = (uncoveredByArea[r.area] || 0) + w; }
    });
    var coveredPct = totalWeight > 0 ? Math.round((coveredWeight / totalWeight) * 100) : 0;
    return {
      total: requests.length, coveredCount: coveredCount, uncoveredCount: requests.length - coveredCount,
      coveredPct: coveredPct, uncoveredPct: requests.length > 0 ? (100 - coveredPct) : 0,
      uncoveredRequests: uncoveredRequests, uncoveredByArea: uncoveredByArea, totalByArea: totalByArea
    };
  }

  function evaluateSpotCoverage(name, lat, lng, requests, baseCoverage) {
    var radiusKm = HEATMAP_CONFIG.DEFAULT_CAMP_RADIUS_KM || 3;
    var capturedUncovered = [], allInRadius = [], medCounts = {}, uncoveredScore = 0;
    requests.forEach(function (r) {
      if (haversineKm(r.lat, r.lng, lat, lng) <= radiusKm) {
        allInRadius.push(r);
        medCounts[r.medicine] = (medCounts[r.medicine] || 0) + 1;
      }
    });
    (baseCoverage.uncoveredRequests || []).forEach(function (r) {
      if (haversineKm(r.lat, r.lng, lat, lng) <= radiusKm) {
        capturedUncovered.push(r);
        uncoveredScore += (URGENCY_WEIGHTS[r.urgency] || 0.5);
      }
    });
    var nearestDist = Infinity;
    getActiveCampsList().forEach(function (c) {
      var d = haversineKm(lat, lng, c.lat, c.lng);
      if (d < nearestDist) nearestDist = d;
    });
    var overlapPenalty = nearestDist < radiusKm * 2 ? ((radiusKm * 2 - nearestDist) / (radiusKm * 2)) * 4.0 : 0;
    var withCand = computeCoverage(requests, { name: name, lat: lat, lng: lng, radiusKm: radiusKm });
    var topMeds = Object.keys(medCounts).map(function (m) { return { name: m, count: medCounts[m] }; }).sort(function (a, b) { return b.count - a.count; }).slice(0, 3);
    return {
      name: name, lat: lat, lng: lng, uncoveredCapturedCount: capturedUncovered.length,
      totalInRadiusCount: allInRadius.length, nearestCampKm: nearestDist,
      score: Math.max(0, uncoveredScore - overlapPenalty), newCoveredPct: withCand.coveredPct,
      gainPct: Math.max(0, withCand.coveredPct - baseCoverage.coveredPct), topMeds: topMeds
    };
  }

  function recommendCamp(requests) {
    var base = computeCoverage(requests);
    var cands = HEATMAP_CONFIG.AREAS.map(function (a) { return evaluateSpotCoverage(a.name, a.lat, a.lng, requests, base); });
    cands.sort(function (a, b) { return b.score !== a.score ? b.score - a.score : b.uncoveredCapturedCount - a.uncoveredCapturedCount; });
    return { baseCoverage: base, best: cands[0] || null, runnerUp: cands[1] || null };
  }

  function renderTopMedsHtml(topMeds) {
    if (!topMeds || !topMeds.length) return '<span style="color:var(--ink-soft);">None in range</span>';
    return topMeds.map(function (m) { return '<span class="hm-stock-pill">' + esc(m.name) + ' (' + m.count + ')</span>'; }).join(' ');
  }

  function renderHeatmapSummary(filtered, ranked) {
    var elTotal = document.getElementById('hmStatTotal');
    var elHot = document.getElementById('hmStatHottest');
    var elCrit = document.getElementById('hmStatCritical');
    var elInsight = document.getElementById('hmInsightText');
    var topArea = ranked && ranked[0] && ranked[0].count > 0 ? ranked[0] : null;
    if (elTotal) elTotal.textContent = formatIndian(filtered.length);
    if (elCrit) elCrit.textContent = formatIndian(filtered.filter(function (r) { return r.urgency === 'Critical'; }).length);
    if (elHot) elHot.textContent = topArea ? topArea.area : '—';
    if (elInsight) {
      if (!topArea || filtered.length === 0) {
        elInsight.textContent = 'No medicine requests recorded in this NGO scope / filter range yet.';
      } else {
        var activeAreas = ranked.filter(function (a) { return a.count > 0; }).length || 1;
        var ratio = ((topArea.count / (filtered.length / activeAreas)) || 1).toFixed(1);
        var critPct = Math.round((topArea.criticalCount / topArea.count) * 100);
        elInsight.textContent = 'Demand in ' + topArea.area + ' is ' + ratio + 'x the average. ' + critPct + '% critical, mostly ' + topArea.topCategory + '.';
      }
    }
  }

  function renderCoverageSummary(cov) {
    var elCov = document.getElementById('hmCoverageDisplay');
    var elSub = document.getElementById('hmCoverageSub');
    if (elCov) elCov.textContent = 'Demand covered: ' + cov.coveredPct + '% | Uncovered: ' + cov.uncoveredPct + '%';
    if (elSub) elSub.textContent = cov.coveredCount + ' of ' + cov.total + ' requests inside 3 km camp radius';
  }

  function renderTopAreasTable(ranked, cov) {
    var tbody = document.getElementById('hmTopAreasBody');
    if (!tbody) return;
    var top5 = ranked.filter(function (a) { return a.count > 0; }).slice(0, 5);
    if (!top5.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:24px; color:var(--ink-soft);">No matching area data</td></tr>';
      return;
    }
    tbody.innerHTML = top5.map(function (a, idx) {
      var barColor = a.score >= 80 ? '#B3452F' : (a.score >= 50 ? '#E3A23F' : '#1F5C4E');
      var uRatio = (cov.totalByArea[a.area] || 0) > 0 ? ((cov.uncoveredByArea[a.area] || 0) / cov.totalByArea[a.area]) : 0;
      return '<tr class="hm-rank-row" data-area="' + esc(a.area) + '">' +
        '<td><strong>#' + (idx + 1) + '</strong></td>' +
        '<td><strong>' + esc(a.area) + '</strong>' + (uRatio >= 0.5 ? ' <span class="hm-badge-underserved">Underserved</span>' : '') + '</td>' +
        '<td>' + a.count + '</td>' +
        '<td><span class="text-red" style="font-weight:600;">' + a.criticalCount + '</span></td>' +
        '<td><div class="hm-score-cell"><span class="hm-score-num">' + a.score + '</span><div class="hm-score-track"><div class="hm-score-fill" style="width:' + a.score + '%; background:' + barColor + ';"></div></div></div></td>' +
      '</tr>';
    }).join('');
  }

  function renderExistingCamps() {
    if (!demandMap || !campsLayer) return;
    campsLayer.clearLayers();
    var chk = document.getElementById('hmToggleCamps');
    if (chk && !chk.checked) return;
    getActiveCampsList().forEach(function (camp) {
      L.circle([camp.lat, camp.lng], { radius: (camp.radiusKm || 3) * 1000, color: '#2C6E91', weight: 1.5, dashArray: '5, 5', fillColor: '#2C6E91', fillOpacity: 0.14 }).addTo(campsLayer);
      var icon = L.divIcon({ className: 'hm-camp-div-icon', html: '<div class="hm-camp-pin">⛺</div>', iconSize: [28, 28], iconAnchor: [14, 14] });
      L.marker([camp.lat, camp.lng], { icon: icon }).bindPopup('<div class="hm-popup"><h4>' + esc(camp.name) + '</h4><div class="hm-popup-row"><span>Coverage Radius</span><strong>' + (camp.radiusKm || 3) + ' km</strong></div></div>').addTo(campsLayer);
    });
  }

  function renderAreaMarkers(filtered) {
    if (!demandMap || !areaMarkersLayer) return;
    areaMarkersLayer.clearLayers();
    areaMarkersByName = {};
    var statsByArea = {};
    HEATMAP_CONFIG.AREAS.forEach(function (a) { statsByArea[a.name] = { count: 0, totalQty: 0, criticalCount: 0, medCounts: {} }; });
    filtered.forEach(function (r) {
      var b = statsByArea[r.area];
      if (!b) return;
      b.count++; b.totalQty += r.quantity; if (r.urgency === 'Critical') b.criticalCount++;
      b.medCounts[r.medicine] = (b.medCounts[r.medicine] || 0) + 1;
    });
    HEATMAP_CONFIG.AREAS.forEach(function (a) {
      var st = statsByArea[a.name];
      var topMed = 'None', topN = 0;
      Object.keys(st.medCounts).forEach(function (m) { if (st.medCounts[m] > topN) { topN = st.medCounts[m]; topMed = m; } });
      var critShare = st.count > 0 ? Math.round((st.criticalCount / st.count) * 100) : 0;
      var marker = L.circleMarker([a.lat, a.lng], {
        radius: st.count === 0 ? 5 : Math.min(14, 6 + Math.round(st.count / 4)),
        color: '#fff', weight: 2,
        fillColor: critShare >= 30 ? '#B3452F' : (st.count >= 12 ? '#E3A23F' : '#1F5C4E'), fillOpacity: 0.9
      }).bindPopup('<div class="hm-popup"><h4>' + esc(a.name) + '</h4><div class="hm-popup-row"><span>Total Requests</span><strong>' + st.count + '</strong></div><div class="hm-popup-row"><span>Total Quantity</span><strong>' + formatIndian(st.totalQty) + ' units</strong></div><div class="hm-popup-row"><span>Most Requested</span><strong>' + esc(topMed) + '</strong></div></div>').addTo(areaMarkersLayer);
      areaMarkersByName[a.name] = marker;
    });
  }

  function isHeatmapVisible() {
    var mapEl = document.getElementById('demandMap');
    if (!demandMap || !mapEl) return false;
    var sz = demandMap.getSize();
    return mapEl.offsetWidth > 0 && mapEl.offsetHeight > 0 && sz && sz.x > 0 && sz.y > 0;
  }

  function syncHeatLayerPoints(points) {
    if (!heatLayer || !demandMap || !isHeatmapVisible()) return;
    try {
      if (!demandMap.hasLayer(heatLayer)) heatLayer.addTo(demandMap);
      heatLayer.setLatLngs(points);
      if (typeof heatLayer.redraw === 'function') heatLayer.redraw();
    } catch (e) {}
  }

  function invalidateHeatmapSize() {
    if (demandMap) setTimeout(function () { demandMap.invalidateSize(); }, 120);
  }

  function updateHeatmapTiles() {
    if (!demandMap || !lightTileLayer || !darkTileLayer) return;
    var isDark = document.body.classList.contains('dark-mode');
    if (isDark) {
      if (demandMap.hasLayer(lightTileLayer)) demandMap.removeLayer(lightTileLayer);
      if (!demandMap.hasLayer(darkTileLayer)) darkTileLayer.addTo(demandMap);
    } else {
      if (demandMap.hasLayer(darkTileLayer)) demandMap.removeLayer(darkTileLayer);
      if (!demandMap.hasLayer(lightTileLayer)) lightTileLayer.addTo(demandMap);
    }
  }

  function renderRecommendation(filtered) {
    if (!demandMap || !advisorLayer) return;
    advisorLayer.clearLayers();
    var resEl = document.getElementById('hmAdvisorResult');
    var clearBtn = document.getElementById('hmClearAdvisorBtn');
    if (clearBtn) clearBtn.style.display = 'inline-flex';
    if (!filtered.length) {
      if (resEl) { resEl.style.display = 'block'; resEl.innerHTML = '<div style="color:var(--ink-soft);">No requests available to recommend a camp location.</div>'; }
      return;
    }
    var rec = recommendCamp(filtered);
    lastRecommendation = rec;
    var best = rec.best;
    if (!best || best.uncoveredCapturedCount === 0) {
      if (resEl) { resEl.style.display = 'block'; resEl.innerHTML = '<div style="color:var(--green-700);font-weight:600;">All filtered requests are covered.</div>'; }
      return;
    }
    var circle = L.circle([best.lat, best.lng], { radius: 3000, color: '#1F5C4E', weight: 2, fillColor: '#2A7663', fillOpacity: 0.18 }).addTo(advisorLayer);
    var pulseIcon = L.divIcon({ className: 'hm-pulse-icon-wrap', html: '<div class="hm-pulse-marker"><span>★</span></div>', iconSize: [34, 34], iconAnchor: [17, 17] });
    L.marker([best.lat, best.lng], { icon: pulseIcon }).bindPopup('<h4>★ ' + esc(best.name) + '</h4>').addTo(advisorLayer);
    lastBestBounds = circle.getBounds();
    demandMap.fitBounds(lastBestBounds, { padding: [45, 45], maxZoom: 13 });
    if (resEl) {
      resEl.style.display = 'block';
      resEl.innerHTML = '<div class="hm-rec-header"><div><span class="badge badge-accepted">★ Top Recommendation</span><h4>' + esc(best.name) + '</h4></div><div class="hm-rec-gain">+' + best.gainPct + '% Coverage</div></div><div class="hm-rec-meds"><strong>Top Medicines:</strong> ' + renderTopMedsHtml(best.topMeds) + '</div>';
    }
  }

  function placeCustomSpot(lat, lng) {
    if (!demandMap || !advisorLayer) return;
    advisorLayer.clearLayers();
    advisorMode = 'custom';
    customSpotLatLng = { lat: lat, lng: lng };
    customSpotCircle = L.circle([lat, lng], { radius: 3000, color: '#C8862A', weight: 2, dashArray: '4,4', fillColor: '#E3A23F', fillOpacity: 0.2 }).addTo(advisorLayer);
    var icon = L.divIcon({ className: 'hm-drag-icon-wrap', html: '<div class="hm-drag-marker">📍</div>', iconSize: [34, 34], iconAnchor: [17, 17] });
    customSpotMarker = L.marker([lat, lng], { icon: icon, draggable: true }).addTo(advisorLayer);
    var stats = evaluateSpotCoverage('Custom Spot', lat, lng, getFilteredRequests(), computeCoverage(getFilteredRequests()));
    var resEl = document.getElementById('hmAdvisorResult');
    if (resEl) {
      resEl.style.display = 'block';
      resEl.innerHTML = '<div class="hm-rec-header"><div><span class="badge badge-new">📍 Custom Location</span><h4>Lat ' + lat.toFixed(4) + ', Lng ' + lng.toFixed(4) + '</h4></div><div class="hm-rec-gain">+' + stats.gainPct + '% Coverage</div></div>';
    }
    var clearBtn = document.getElementById('hmClearAdvisorBtn');
    if (clearBtn) clearBtn.style.display = 'inline-flex';
  }

  function clearAdvisor() {
    advisorMode = 'none';
    isTestSpotPicking = false;
    customSpotLatLng = null;
    if (advisorLayer) advisorLayer.clearLayers();
    var rEl = document.getElementById('hmAdvisorResult');
    if (rEl) { rEl.style.display = 'none'; rEl.innerHTML = ''; }
    var cEl = document.getElementById('hmClearAdvisorBtn');
    if (cEl) cEl.style.display = 'none';
  }

  function renderHeatmapScene() {
    if (!demandMap) return;
    var filtered = getFilteredRequests();
    var emptyOv = document.getElementById('heatmapEmptyOverlay');
    var showingEl = document.getElementById('hmShowingCount');
    if (showingEl) showingEl.textContent = 'Showing ' + filtered.length + ' request' + (filtered.length === 1 ? '' : 's');
    if (emptyOv) emptyOv.style.display = filtered.length === 0 ? 'flex' : 'none';
    syncHeatLayerPoints(buildHeatPoints(filtered));
    renderAreaMarkers(filtered);
    renderExistingCamps();
    var ranked = rankAreas(filtered);
    var cov = computeCoverage(filtered);
    renderHeatmapSummary(filtered, ranked);
    renderCoverageSummary(cov);
    renderTopAreasTable(ranked, cov);
    if (advisorMode === 'suggest') renderRecommendation(filtered);
  }

  function initDemandHeatmap() {
    populateRequestAreaSelect();
    var mapEl = document.getElementById('demandMap');
    if (!mapEl || typeof L === 'undefined') return;
    demandMap = L.map('demandMap', { center: HEATMAP_CONFIG.CITY_CENTER, zoom: HEATMAP_CONFIG.DEFAULT_ZOOM, scrollWheelZoom: false });
    lightTileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' });
    darkTileLayer = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_matter/{z}/{x}/{y}{r}.png', { maxZoom: 18, subdomains: 'abcd', attribution: '&copy; OpenStreetMap &copy; CARTO' });
    updateHeatmapTiles();
    if (typeof L.heatLayer === 'function') {
      heatLayer = L.heatLayer([], { radius: 28, blur: 20, maxZoom: 15, max: 1.0 });
      if (isHeatmapVisible()) heatLayer.addTo(demandMap);
    }
    areaMarkersLayer = L.layerGroup().addTo(demandMap);
    campsLayer = L.layerGroup().addTo(demandMap);
    advisorLayer = L.layerGroup().addTo(demandMap);
    loadCombinedHeatmapRequests();
    renderHeatmapScene();

    var suggestBtn = document.getElementById('hmSuggestCampBtn');
    var testBtn = document.getElementById('hmTestSpotBtn');
    var clearBtn = document.getElementById('hmClearAdvisorBtn');
    if (suggestBtn) suggestBtn.addEventListener('click', function () { advisorMode = 'suggest'; renderRecommendation(getFilteredRequests()); });
    if (testBtn) testBtn.addEventListener('click', function () {
      isTestSpotPicking = !isTestSpotPicking;
      testBtn.classList.toggle('active-pick', isTestSpotPicking);
      var hint = document.getElementById('hmTestSpotHint');
      if (hint) hint.style.display = isTestSpotPicking ? 'block' : 'none';
    });
    if (clearBtn) clearBtn.addEventListener('click', clearAdvisor);
    demandMap.on('click', function (e) {
      if (!isTestSpotPicking) return;
      isTestSpotPicking = false;
      if (testBtn) testBtn.classList.remove('active-pick');
      var hint = document.getElementById('hmTestSpotHint');
      if (hint) hint.style.display = 'none';
      placeCustomSpot(e.latlng.lat, e.latlng.lng);
    });
    var toggleCamps = document.getElementById('hmToggleCamps');
    if (toggleCamps) toggleCamps.addEventListener('change', renderExistingCamps);
    ['hmTimeFilter', 'hmCategoryFilter', 'hmUrgencyFilter'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('change', renderHeatmapScene);
    });
    var resetBtn = document.getElementById('hmResetFiltersBtn');
    if (resetBtn) resetBtn.addEventListener('click', function () {
      document.getElementById('hmTimeFilter').value = '90';
      document.getElementById('hmCategoryFilter').value = 'all';
      document.getElementById('hmUrgencyFilter').value = 'all';
      renderHeatmapScene();
    });
    var topBody = document.getElementById('hmTopAreasBody');
    if (topBody) topBody.addEventListener('click', function (e) {
      var row = e.target.closest('.hm-rank-row');
      if (!row || !demandMap) return;
      var aObj = HEATMAP_CONFIG.AREAS.find(function (a) { return a.name === row.getAttribute('data-area'); });
      if (aObj) demandMap.flyTo([aObj.lat, aObj.lng], 13, { duration: 0.7 });
    });
    var csvBtn = document.getElementById('hmDownloadCsvBtn');
    if (csvBtn) csvBtn.addEventListener('click', function () {
      var filtered = getFilteredRequests();
      if (!filtered.length) { toast('No filtered requests to export.', 'error'); return; }
      var lines = ['ID,Area,Medicine,Category,Quantity,Urgency,Date'].concat(filtered.map(function (r) {
        return [r.id, r.area, r.medicine, r.category, r.quantity, r.urgency, r.date].map(function (v) { return '"' + String(v || '').replace(/"/g, '""') + '"'; }).join(',');
      }));
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' }));
      a.download = 'meddonate-demand-requests.csv';
      document.body.appendChild(a); a.click(); a.remove();
    });
    var repBtn = document.getElementById('hmDownloadReportBtn');
    if (repBtn) repBtn.addEventListener('click', function () {
      var filtered = getFilteredRequests();
      var reportEl = document.getElementById('heatmapPrintReport');
      if (!reportEl) return;
      reportEl.innerHTML = '<div class="hm-print-doc"><h1>MedDonate — Demand Report</h1><p>' + esc(getActiveOrgPrintName()) + ' · ' + filtered.length + ' requests</p></div>';
      document.body.classList.add('printing-heatmap-report');
      setTimeout(function () { document.body.classList.remove('printing-heatmap-report'); }, 2500);
      global.print();
    });
    if (typeof MutationObserver !== 'undefined') {
      new MutationObserver(updateHeatmapTiles).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    invalidateHeatmapSize();
  }

  /* ============================================================
     TABS NAVIGATION & SHELL
     ============================================================ */
  var STORAGE_KEY_ACTIVE_TAB = 'meddonate_ngo_active_tab';
  var SECTION_ALIASES = { medicines: 'requests', inventory: 'batches', impact: 'heatmap', journey: 'overview' };
  var TAB_PANEL_IDS = Object.assign({
    overview: 'tabPanelOverview',
    requests: 'tabPanelMedicines',
    batches: 'tabPanelBatches',
    donations: 'tabPanelDonations',
    heatmap: 'tabPanelImpact'
  }, cfg.extraTabs || {});
  var activeTabId = 'overview';
  var tabsReady = false;

  function normalizeSectionId(raw) {
    var k = String(raw || '').trim().toLowerCase();
    if (SECTION_ALIASES[k]) k = SECTION_ALIASES[k];
    return TAB_PANEL_IDS.hasOwnProperty(k) ? k : null;
  }

  function getTabFromHash() {
    var hash = global.location.hash || '';
    if (hash.startsWith('#batch=')) return null;
    if (hash.startsWith('#section=')) return hash.slice(9).trim().toLowerCase();
    if (hash.startsWith('#tab=')) return hash.slice(5).trim().toLowerCase();
    return null;
  }

  function onTabActivated(tabId) {
    if (!tabsReady || !tabId) return;
    if (tabId === 'overview' && donationsChartInstance) {
      requestAnimationFrame(function () { donationsChartInstance.resize(); donationsChartInstance.update(); });
    } else if (tabId === 'heatmap' && demandMap) {
      setTimeout(function () {
        demandMap.invalidateSize();
        syncHeatLayerPoints(buildHeatPoints(getFilteredRequests()));
      }, 60);
    }
    if (global.OpCore && typeof global.OpCore.resizeChartsForSection === 'function') {
      global.OpCore.resizeChartsForSection(tabId);
    }
    if (typeof cfg.onTabActivated === 'function') {
      cfg.onTabActivated(tabId);
    }
  }

  function switchTab(rawTarget, options) {
    var rawLower = String(rawTarget || '').trim().toLowerCase();
    var tabId = normalizeSectionId(rawLower) || 'overview';
    options = options || {};
    activeTabId = tabId;

    document.querySelectorAll('#dashTabBar .dash-tab').forEach(function (btn) {
      var isMatch = (btn.getAttribute('data-section') || btn.getAttribute('data-tab')) === tabId;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      btn.setAttribute('tabindex', isMatch ? '0' : '-1');
      if (isMatch && typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
    });

    Object.keys(TAB_PANEL_IDS).forEach(function (key) {
      var panel = document.getElementById(TAB_PANEL_IDS[key]);
      if (!panel) return;
      if (key === tabId) { panel.removeAttribute('hidden'); panel.classList.add('active'); }
      else { panel.setAttribute('hidden', 'hidden'); panel.classList.remove('active'); }
    });

    if ((rawLower === 'inventory' || rawLower === 'batches') && global.OpCore && typeof global.OpCore.setStockSubTab === 'function') {
      global.OpCore.setStockSubTab(rawLower === 'inventory' ? 'inventory' : 'batches');
    }

    global.DB.setPref(STORAGE_KEY_ACTIVE_TAB, tabId);
    var curHash = global.location.hash || '';
    if (options.updateHash !== false && !curHash.startsWith('#batch=')) {
      var nextHash = '#section=' + tabId;
      if (curHash !== nextHash && global.history && global.history.replaceState) {
        global.history.replaceState(null, '', nextHash);
      }
    }
    onTabActivated(tabId);
  }

  function updateTabBadges() {
    var pendingReqs = (medicineRequests || []).filter(function (r) { return !r.status || String(r.status).toLowerCase() === 'pending'; }).length;
    var incomingNew = (listings || []).filter(function (l) { return l.status === 'new'; }).length;
    var reqTotal = pendingReqs + incomingNew;
    var reqBadge = document.getElementById('sbBadgeRequests');
    if (reqBadge) { reqBadge.textContent = reqTotal; reqBadge.style.display = reqTotal > 0 ? 'inline-flex' : 'none'; }

    var settings = global.DB.getSettings();
    var invList = getSDB().getInventory();
    var lowStockCount = invList.filter(function (item) {
      if (!item || item.retired) return false;
      var avail = Math.max(0, (Number(item.totalStock) || 0) - (Number(item.reservedStock) || 0));
      return avail <= (Number(item.reorderThreshold) || settings.lowStockThreshold || 20);
    }).length;
    var expiringSoon = (batches || []).filter(function (b) { return b && b.status !== 'Delivered' && getBatchExpiryInfo(b.expiry).status === 'warning'; }).length;
    var batchBadge = document.getElementById('sbBadgeBatches');
    if (batchBadge) { batchBadge.textContent = expiringSoon + lowStockCount; batchBadge.style.display = (expiringSoon + lowStockCount) > 0 ? 'inline-flex' : 'none'; }

    var totalAlerts = reqTotal + lowStockCount + expiringSoon;
    var notifBadge = document.getElementById('opNotifBadge');
    var notifSum = document.getElementById('opNotifSummary');
    if (notifBadge) { notifBadge.textContent = totalAlerts; notifBadge.style.display = totalAlerts > 0 ? 'inline-flex' : 'none'; }
    if (notifSum) notifSum.textContent = totalAlerts + ' active items: ' + reqTotal + ' pending requests/pickups, ' + expiringSoon + ' expiring batches, ' + lowStockCount + ' low-stock items.';
  }

  function applyNgoRolePermissions() {
    if (!global.Auth) return;
    var ro = isReadOnly();
    var canDonations = !ro && global.Auth.can('manage_donations');
    var canBatches = !ro && global.Auth.can('manage_batches');
    var canRequests = !ro && global.Auth.can('manage_requests');

    var simBtn = document.getElementById('simulateDemoBtn');
    if (simBtn) {
      if (!global.Auth.DEMO_MODE || !canDonations) {
        simBtn.style.display = 'none';
      } else {
        simBtn.style.display = 'inline-flex';
      }
    }

    ['openRegisterBatchBtn', 'openAddInvBtn', 'openNewRequestPipelineBtn', 'openRecordDonationBtn'].forEach(function (btnId) {
      var el = document.getElementById(btnId);
      if (!el) return;
      if (ro) el.style.display = 'none';
    });

    if (!canDonations) {
      document.querySelectorAll('[data-action="accept"], [data-action="reject"], [data-action="mark-pickedup"], .act-don-verify').forEach(function (el) {
        el.disabled = true; el.style.display = 'none';
      });
    }
    if (!canRequests) {
      document.querySelectorAll('[data-action="open-request"], .act-req-stage, .act-req-reject').forEach(function (el) {
        el.disabled = true; el.style.display = 'none';
      });
    }
    if (!canBatches) {
      document.querySelectorAll('.act-update-status, .act-inv-edit, .act-inv-retire').forEach(function (el) {
        el.disabled = true; el.style.display = 'none';
      });
    }
  }
  global.applyNgoRolePermissions = applyNgoRolePermissions;

  async function setNgoFilter(ngoId) {
    if (!isAdminMode()) return;
    activeNgoScopeId = (!ngoId || ngoId === 'all') ? null : String(ngoId);
    if (global.DB && global.DB.isBackendMode && global.DB.isBackendMode()) {
      await global.DB.hydrateScope({ ngoId: activeNgoScopeId || 'all' });
    }
    loadScopedCollections();
    initHeader();
    renderListings();
    renderMyRequests();
    renderBatchTable();
    renderMilestones();
    refreshHeatmapData();
    if (global.OpCore && typeof global.OpCore.refreshAll === 'function') {
      global.OpCore.refreshAll();
    }
    updateTabBadges();
  }

  async function init() {
    if (global._ngoPortalReady && typeof global._ngoPortalReady.then === 'function') {
      await global._ngoPortalReady;
    }
    if (global.NGO_SESSION_PROMISE && typeof global.NGO_SESSION_PROMISE.then === 'function') {
      var resolvedSess = await global.NGO_SESSION_PROMISE;
      if (!resolvedSess) return;
      global.NGO_SESSION = resolvedSess;
    }
    cfg = global.WORKSPACE_CONFIG || cfg;
    activeNgoScopeId = cfg.ngoId || null;
    global.WORKSPACE_READONLY = isReadOnly();

    if (global.DB && global.DB.isBackendMode && global.DB.isBackendMode()) {
      await global.DB.hydrateScope({ ngoId: global.getActiveNgoScopeId() || undefined });
    }
    loadScopedCollections();

    // Dark mode button
    var darkToggleBtn = document.getElementById('darkModeToggle');
    if (darkToggleBtn) {
      if (global.DB.getTheme() === 'dark') {
        document.body.classList.add('dark-mode');
        document.documentElement.setAttribute('data-theme', 'dark');
        darkToggleBtn.textContent = '☀️ Light';
      }
      darkToggleBtn.addEventListener('click', function () {
        document.body.classList.toggle('dark-mode');
        var isDark = document.body.classList.contains('dark-mode');
        document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
        global.DB.setTheme(isDark ? 'dark' : 'light');
        this.textContent = isDark ? '☀️ Light' : '🌙 Dark';
        toast(isDark ? '🌙 Dark mode enabled' : '☀️ Light mode enabled', 'success');
      });
    }

    // Monthly bar chart
    var ctx = document.getElementById('donationsChart');
    if (ctx && typeof global.Chart !== 'undefined') {
      donationsChartInstance = new global.Chart(ctx, {
        type: 'bar',
        data: { labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'], datasets: [{ label: 'Medicine Units Donated', data: [0, 0, 0, 0, 0, 0], backgroundColor: '#1F5C4E', borderRadius: 4 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
      });
    }

    // NGO filter dropdown (Admin mode)
    var ngoSel = document.getElementById('adminNgoFilter');
    if (ngoSel && isAdminMode()) {
      ngoSel.addEventListener('change', function () {
        setNgoFilter(ngoSel.value);
      });
    }

    initHeader();
    renderListings();
    renderMyRequests();
    renderMilestones();

    // Auto-seed sample listings ONLY when DEMO_MODE is true, NOT in backend mode, and NGO_LISTINGS hasn't been initialized yet
    if ((!global.DB.isBackendMode || !global.DB.isBackendMode()) && global.Auth && global.Auth.DEMO_MODE && !global.DB.get(global.DB.KEYS.NGO_LISTINGS, null)) {
      var prevScope = activeNgoScopeId;
      activeNgoScopeId = global.DB.SAMPLE_NGO_ID;
      loadScopedCollections();
      simulateDemoListings();
      activeNgoScopeId = prevScope;
      loadScopedCollections();
      renderListings();
    }

    // Hero banner collapse toggle
    var banner = document.getElementById('heroBanner');
    var toggleBtn = document.getElementById('heroToggleBtn');
    if (banner && toggleBtn) {
      var expanded = global.DB.getPref('meddonate_ngo_hero_expanded', '0') === '1';
      var syncBanner = function () {
        banner.classList.toggle('hero-collapsed', !expanded);
        toggleBtn.textContent = expanded ? 'Hide banner' : 'Show banner';
        toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      };
      syncBanner();
      toggleBtn.addEventListener('click', function () {
        expanded = !expanded;
        global.DB.setPref('meddonate_ngo_hero_expanded', expanded ? '1' : '0');
        syncBanner();
      });
    }

    // Wire events (listings, modals, batch form, notifications, search, tabs)
    var searchInp = document.getElementById('searchInput');
    if (searchInp) searchInp.addEventListener('input', function (e) {
      var term = e.target.value.toLowerCase();
      document.querySelectorAll('#listingsContainer .listing-card').forEach(function (c) {
        c.style.display = c.textContent.toLowerCase().indexOf(term) !== -1 ? '' : 'none';
      });
    });

    document.addEventListener('click', function (e) {
      var rangePill = e.target.closest('.range-pill');
      if (rangePill) {
        document.querySelectorAll('.range-pill').forEach(function (p) { p.classList.remove('active'); });
        rangePill.classList.add('active');
        currentRange = parseInt(rangePill.getAttribute('data-range'), 10);
        renderListings();
        return;
      }
      var filterBtn = e.target.closest('.filter-btn');
      if (filterBtn) {
        document.querySelectorAll('.filter-btn').forEach(function (b) { b.classList.remove('active'); });
        filterBtn.classList.add('active');
        currentFilter = filterBtn.getAttribute('data-filter');
        renderListings();
        return;
      }
      var actionEl = e.target.closest('[data-action]');
      if (!actionEl) return;
      var act = actionEl.getAttribute('data-action');
      var id = actionEl.getAttribute('data-id');
      if (act === 'accept') acceptListing(id);
      else if (act === 'reject') openRejectModal(id);
      else if (act === 'open-chat') openChat(id);
      else if (act === 'call-donor') startCall(id);
      else if (act === 'open-request') openRequestModal(id);
      else if (act === 'mark-pickedup' && confirm('Mark this medicine as picked up?')) markPickedUp(id);
      else if (act === 'quick-reply') sendNgoMessage(actionEl.getAttribute('data-text'));
    });

    var rejGrp = document.getElementById('rejectReasonGroup');
    if (rejGrp) rejGrp.addEventListener('click', function (e) {
      var opt = e.target.closest('.radio-option');
      if (!opt) return;
      document.querySelectorAll('.radio-option').forEach(function (o) { o.classList.remove('selected'); var i = o.querySelector('input'); if (i) i.checked = false; });
      opt.classList.add('selected');
      var inp = opt.querySelector('input'); if (inp) inp.checked = true;
      selectedRejectReason = opt.getAttribute('data-val');
    });
    var bindClick = function (id, fn) { var el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    bindClick('confirmRejectBtn', confirmReject);
    bindClick('cancelRejectBtn', closeRejectModal);
    bindClick('closeRejectModal', closeRejectModal);
    bindClick('chatOverlay', closeChat);
    bindClick('closeChatDrawer', closeChat);
    bindClick('sendChatBtn', function () { sendNgoMessage(document.getElementById('chatInput').value); });
    bindClick('callDonorBtn', function () { if (activeChatId) startCall(activeChatId); });
    bindClick('callEndBtn', endCall);
    bindClick('ngoProfileChip', openProfilePanel);
    bindClick('panelOverlay', closeProfilePanel);
    bindClick('closePanelBtn', closeProfilePanel);
    bindClick('simulateDemoBtn', simulateDemoListings);
    bindClick('openChatListBtn', function () {
      var accepted = listings.filter(function (l) { return l.status === 'accepted'; });
      if (!accepted.length) { toast('No active chats yet.'); return; }
      openChat(accepted[0].id);
    });
    bindClick('closeRequestModal', closeRequestModal);
    bindClick('cancelRequestBtn', closeRequestModal);
    bindClick('confirmRequestBtn', submitRequest);

    // Batch modals & table events
    renderBatchTable();
    var rbDateRec = document.getElementById('rbDateReceived');
    if (rbDateRec) rbDateRec.value = new Date().toISOString().split('T')[0];
    var regModal = document.getElementById('registerBatchModal');
    var regForm = document.getElementById('registerBatchForm');
    bindClick('openRegisterBatchBtn', function () {
      if (isReadOnly()) return;
      if (regForm) regForm.reset();
      if (rbDateRec) rbDateRec.value = new Date().toISOString().split('T')[0];
      if (regModal) regModal.classList.add('open');
    });
    bindClick('closeRegisterBatchModal', function () { if (regModal) regModal.classList.remove('open'); });
    bindClick('cancelRegisterBatchBtn', function () { if (regModal) regModal.classList.remove('open'); });
    if (regForm) {
      regForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (isReadOnly()) return;
        var alertEl = document.getElementById('batchFormAlert');
        if (alertEl) alertEl.style.display = 'none';
        var med = document.getElementById('rbMedicine').value.trim();
        var qty = parseInt(document.getElementById('rbQuantity').value, 10);
        var donor = document.getElementById('rbDonor').value.trim();
        var dRec = document.getElementById('rbDateReceived').value;
        var exp = document.getElementById('rbExpiry').value;
        if (!med || !donor || !dRec || !exp || isNaN(qty) || qty <= 0 || new Date(exp) <= new Date(dRec)) {
          if (alertEl) { alertEl.textContent = 'Enter valid medicine, donor, positive quantity, and expiry after received date.'; alertEl.style.display = 'block'; }
          return;
        }
        var newBatch = null;
        if (global.DB && global.DB.isBackendMode && global.DB.isBackendMode()) {
          var subBBtn = regForm.querySelector('button[type="submit"]');
          if (global.API) global.API.setBusy(subBBtn, true, 'Creating…');
          try {
            var bRes = await global.DB.apiCreateBatch({
              ngoId: global.getActiveNgoScopeId() || undefined,
              medicine: med,
              quantity: qty,
              donor: donor,
              dateReceived: dRec,
              expiry: exp
            });
            if (!bRes.ok) {
              if (alertEl) { alertEl.textContent = bRes.error || 'Could not create batch.'; alertEl.style.display = 'block'; }
              return;
            }
            newBatch = bRes.batch;
            batches = getSDB().getBatches();
          } finally {
            if (global.API) global.API.setBusy(subBBtn, false);
          }
        } else {
          newBatch = {
            id: getNextBatchId(),
            ngoId: global.getActiveNgoScopeId() || global.DB.SAMPLE_NGO_ID,
            medicine: med, quantity: qty, donor: donor, dateReceived: dRec, expiry: exp, status: 'Received',
            history: [{ status: 'Received', date: dRec }]
          };
          batches.unshift(newBatch);
          saveBatches();
        }
        renderBatchTable();
        if (global.OpCore && typeof global.OpCore.onBatchRegisteredHook === 'function') global.OpCore.onBatchRegisteredHook(newBatch);
        if (regModal) regModal.classList.remove('open');
        toast('Batch ' + newBatch.id + ' registered with QR code!', 'success');
      });
    }
    var bSearch = document.getElementById('batchSearchInput');
    var bStatus = document.getElementById('batchStatusFilter');
    if (bSearch) bSearch.addEventListener('input', renderBatchTable);
    if (bStatus) bStatus.addEventListener('change', renderBatchTable);
    var bBody = document.getElementById('batchTableBody');
    if (bBody) bBody.addEventListener('click', function (e) {
      var up = e.target.closest('.act-update-status');
      var vw = e.target.closest('.act-view-qr');
      var dl = e.target.closest('.act-download-label');
      var th = e.target.closest('.batch-qr-thumb');
      if (up) advanceBatchStatus(up.getAttribute('data-id'));
      else if (vw) openQrModal(vw.getAttribute('data-id'));
      else if (dl) downloadBatchLabel(dl.getAttribute('data-id'));
      else if (th) openQrModal(th.id.replace('qrThumb_', ''));
    });
    bindClick('closeQrModalBtn', function () { document.getElementById('qrViewModal').classList.remove('open'); });
    bindClick('qrModalDownloadBtn', function () { if (activeModalBatch) downloadBatchLabel(activeModalBatch.id); });
    bindClick('qrModalPrintBtn', function () { if (activeModalBatch) printBatchLabel(activeModalBatch.id); });
    bindClick('qrModalCopyBtn', function () {
      var inp = document.getElementById('qrModalUrlInput');
      if (inp && navigator.clipboard) navigator.clipboard.writeText(inp.value).then(function () { toast('Tracking link copied!', 'success'); });
    });
    bindClick('scanBackBtn', function () { global.location.hash = ''; });
    global.addEventListener('hashchange', checkUrlHash);
    checkUrlHash();

    // Header search & notifications
    var notifBtn = document.getElementById('opNotifBtn');
    var notifDrop = document.getElementById('opNotifDropdown');
    if (notifBtn && notifDrop) {
      notifBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var open = notifDrop.classList.toggle('open');
        notifBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      document.addEventListener('click', function (e) {
        if (!notifDrop.contains(e.target) && e.target !== notifBtn) { notifDrop.classList.remove('open'); notifBtn.setAttribute('aria-expanded', 'false'); }
      });
    }

    var gSearch = document.getElementById('opGlobalSearch');
    if (gSearch) {
      gSearch.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        var q = gSearch.value.trim().toLowerCase();
        if (!q) return;
        e.preventDefault();
        if (batches.some(function (b) { return [b.id, b.medicine, b.donor].join(' ').toLowerCase().indexOf(q) !== -1; })) {
          var bInp = document.getElementById('batchSearchInput');
          if (bInp) bInp.value = gSearch.value.trim();
          switchTab('batches', { updateHash: true });
          renderBatchTable();
          return;
        }
        if (medicineRequests.some(function (r) { return [r.id, r.medicine, r.requester, r.area].join(' ').toLowerCase().indexOf(q) !== -1; })) {
          var rInp = document.getElementById('reqPipeSearch');
          if (rInp) rInp.value = gSearch.value.trim();
          switchTab('requests', { updateHash: true });
          if (global.OpCore) global.OpCore.renderRequestsPipeline();
          return;
        }
        toast('No matching batch or request for "' + gSearch.value.trim() + '".', 'info');
      });
    }

    // Tabs init
    var tabBar = document.getElementById('dashTabBar');
    if (tabBar) {
      tabsReady = true;
      tabBar.addEventListener('click', function (e) {
        var btn = e.target.closest('.dash-tab');
        if (btn) switchTab(btn.getAttribute('data-section') || btn.getAttribute('data-tab'), { updateHash: true });
      });
      tabBar.addEventListener('keydown', function (e) {
        var btn = e.target.closest('.dash-tab');
        if (!btn) return;
        var btns = Array.prototype.slice.call(tabBar.querySelectorAll('.dash-tab'));
        var idx = btns.indexOf(btn);
        var nextIdx = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? (idx + 1) % btns.length
          : (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? (idx - 1 + btns.length) % btns.length : -1;
        if (nextIdx >= 0) { e.preventDefault(); btns[nextIdx].focus(); switchTab(btns[nextIdx].getAttribute('data-section'), { updateHash: true }); }
      });
      var hTab = getTabFromHash();
      var sTab = global.DB.getPref(STORAGE_KEY_ACTIVE_TAB, 'overview');
      switchTab(hTab || sTab, { updateHash: !!hTab });
    }

    if (global.MedDonateSite && global.MedDonateSite.mountPortalUserMenu) {
      global.MedDonateSite.mountPortalUserMenu('.nav-right');
    }

    try { initDemandHeatmap(); } catch (err) { console.error('Heatmap init:', err); }
    if (global.OpCore && typeof global.OpCore.init === 'function') {
      global.OpCore.init();
    }
    applyNgoRolePermissions();
    updateTabBadges();

    if (global.DB && global.DB.isBackendMode && global.DB.isBackendMode() && global.API && global.API.subscribeEvents) {
      var refreshWsLive = function () {
        global.DB.hydrateScope({ ngoId: global.getActiveNgoScopeId() || undefined }).then(function () {
          loadScopedCollections();
          initHeader();
          renderBatchTable();
          renderMyRequests();
          renderListings();
          refreshHeatmapData();
          if (global.OpCore && typeof global.OpCore.refreshAll === 'function') global.OpCore.refreshAll();
          if (global.AdminTabs && typeof global.AdminTabs.refreshAll === 'function') global.AdminTabs.refreshAll();
          updateTabBadges();
        });
      };
      ['ngo_status', 'donation_verified', 'batch_updated', 'request_updated', 'notification'].forEach(function (evName) {
        global.API.subscribeEvents(evName, refreshWsLive);
      });
    }

    global.addEventListener('storage', function () {
      if (global.DB && global.DB.isBackendMode && global.DB.isBackendMode()) return;
      loadScopedCollections();
      renderBatchTable();
      renderMyRequests();
      renderListings();
      refreshHeatmapData();
    });
  }

  global._opBridge = {
    toast: toast,
    switchTab: switchTab,
    updateTabBadges: updateTabBadges,
    getDonationsChart: function () { return donationsChartInstance; },
    generateBatchLabelCanvas: generateBatchLabelCanvas,
    reloadBatches: function () { batches = getSDB().getBatches(); renderBatchTable(); },
    reloadRequests: function () { medicineRequests = getSDB().getRequests(); renderMyRequests(); refreshHeatmapData(); }
  };

  global.MedDonateWorkspace = {
    init: init,
    setNgoFilter: setNgoFilter,
    reloadHeader: initHeader,
    switchTab: switchTab,
    toast: toast,
    refreshAdminNgoDropdown: function () { populateAdminNgoFilterDropdown(); }
  };
})(window);
