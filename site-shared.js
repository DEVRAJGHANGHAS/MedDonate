/* ============================================================
   MEDDONATE SHARED SITE SHELL (site-shared.js)
   Single place to edit sticky navbar, footer, user auth menu,
   change-password modal, and dark mode across public & portal pages.
   Uses DB (data.js) and Auth (js/auth.js) — no direct localStorage access.
   ============================================================ */
(function (global) {
  'use strict';

  function esc(s) {
    if (global.DB && typeof global.DB.escapeHtml === 'function') {
      return global.DB.escapeHtml(s);
    }
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function getCurrentPage() {
    var path = (global.location.pathname || '').split('/').pop().toLowerCase();
    return path || 'index.html';
  }

  function getActiveSession() {
    if (global.Auth && typeof global.Auth.getSession === 'function') {
      return global.Auth.getSession();
    }
    return null;
  }

  function canRole(action) {
    if (global.Auth && typeof global.Auth.can === 'function') {
      return global.Auth.can(action);
    }
    return false;
  }

  function getMyPortalUrl(sess) {
    if (!sess) return 'login.html';
    /* For NGO accounts, check their NGO approval status */
    if (sess.role === 'ngo' && global.Auth && typeof global.Auth.getPortalForOperator === 'function') {
      return global.Auth.getPortalForOperator(sess);
    }
    if (global.Auth && typeof global.Auth.getPortalForRole === 'function') {
      return global.Auth.getPortalForRole(sess.role);
    }
    return 'login.html';
  }

  function applyTheme(theme) {
    var isDark = theme === 'dark';
    document.body.classList.toggle('dark-mode', isDark);
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');

    var btn = document.getElementById('siteThemeToggle');
    if (btn) {
      btn.textContent = isDark ? '☀️ Light' : '🌙 Dark';
      btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    }

    try {
      global.dispatchEvent(new CustomEvent('meddonate:themechange', { detail: { isDark: isDark } }));
    } catch (e) {}
  }

  function initTheme() {
    var saved = global.DB ? global.DB.getTheme() : '';
    if (!saved && global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches) {
      saved = 'dark';
    }
    applyTheme(saved === 'dark' ? 'dark' : 'light');
  }

  function toggleTheme() {
    var isDark = document.body.classList.contains('dark-mode');
    var next = isDark ? 'light' : 'dark';
    if (global.DB) global.DB.setTheme(next);
    applyTheme(next);
    siteToast(next === 'dark' ? '🌙 Dark mode enabled' : '☀️ Light mode enabled');
  }

  function roleBadgeLabel(role) {
    if (global.Auth && typeof global.Auth.getRoleLabel === 'function') {
      return global.Auth.getRoleLabel(role);
    }
    if (role === 'admin') return 'Admin';
    if (role === 'ngo') return 'NGO';
    if (role === 'volunteer') return 'Volunteer';
    return 'Donor';
  }

  function isNgoLoginEnabled() {
    return !global.Auth || global.Auth.NGO_LOGIN_ENABLED !== false;
  }

  function getPermittedNavItems(sess) {
    /* Public navbar shows exploration pages; "For NGOs" only appears when logged out. */
    var items = [
      { label: 'Home',      href: 'index.html',        key: 'index.html' },
      { label: 'About Us',  href: 'about.html',        key: 'about.html' },
      { label: 'Campaigns', href: 'get-involved.html', key: 'get-involved.html' }
    ];
    if (!sess) {
      var ngoChildren = [
        { label: 'Register your NGO', href: 'register-ngo.html', key: 'register-ngo.html' }
      ];
      if (isNgoLoginEnabled()) {
        ngoChildren.push({ label: 'NGO Login', href: 'login.html?role=ngo', key: 'login.html' });
      }
      items.push({
        label: 'For NGOs',
        key: 'for-ngos',
        children: ngoChildren
      });
    }
    return items;
  }

  function buildAuthActionsHtml(sess, forMobile) {
    if (!sess) {
      return '' +
        '<a href="login.html" class="btn btn-ghost btn-sm">Login</a>' +
        '<a href="register.html" class="btn btn-primary btn-sm">Register</a>';
    }
    var portalHref = getMyPortalUrl(sess);
    var portalLabel = 'My Portal';
    var initials = String(sess.name || 'U').trim().split(/\s+/).slice(0, 2).map(function (w) {
      return w.charAt(0).toUpperCase();
    }).join('') || 'U';
    var roleCls = 'role-' + esc(sess.role || 'donor');

    if (forMobile) {
      return '' +
        '<div class="site-user-pill" style="margin-top:8px; justify-content:space-between;">' +
          '<span style="display:inline-flex;align-items:center;gap:6px;">' +
            '<span class="site-user-avatar">' + esc(initials) + '</span>' +
            '<span>' + esc(sess.name) + '</span>' +
          '</span>' +
          '<span class="site-role-badge ' + roleCls + '">' + esc(roleBadgeLabel(sess.role)) + '</span>' +
        '</div>' +
        '<a href="' + portalHref + '" class="btn btn-primary btn-sm" style="margin-top:6px;">' + portalLabel + '</a>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-site-logout="1" style="margin-top:6px;">Logout</button>';
    }

    return '' +
      '<div class="site-user-menu">' +
        '<span class="site-user-pill" title="' + esc(sess.email) + '">' +
          '<span class="site-user-avatar">' + esc(initials) + '</span>' +
          '<span>' + esc(sess.name) + '</span>' +
          '<span class="site-role-badge ' + roleCls + '">' + esc(roleBadgeLabel(sess.role)) + '</span>' +
        '</span>' +
        '<a href="' + portalHref + '" class="btn btn-primary btn-sm">' + portalLabel + '</a>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-site-logout="1">Logout</button>' +
      '</div>';
  }

  function renderNavbar() {
    var mount = document.getElementById('siteHeader');
    if (!mount) return;

    var cur = getCurrentPage();
    var sess = getActiveSession();
    var navItems = getPermittedNavItems(sess);

    var desktopLinks = navItems.map(function (item) {
      if (item.children) {
        var childActive = item.children.some(function (c) { return cur === c.key; });
        return '' +
          '<div class="site-nav-dropdown">' +
            '<button type="button" class="site-nav-link site-nav-dropdown-btn' + (childActive ? ' active' : '') + '" aria-expanded="false" aria-controls="siteNgoDropdownList">' +
              esc(item.label) + ' <span aria-hidden="true">▾</span>' +
            '</button>' +
            '<ul id="siteNgoDropdownList" class="site-nav-dropdown-menu" hidden>' +
              item.children.map(function (c) {
                var cAct = cur === c.key ? ' class="is-active"' : '';
                return '<li><a href="' + c.href + '"' + cAct + '>' + esc(c.label) + '</a></li>';
              }).join('') +
            '</ul>' +
          '</div>';
      }
      var isActive = cur === item.key ? ' active' : '';
      return '<a href="' + item.href + '" class="site-nav-link' + isActive + '">' + esc(item.label) + '</a>';
    }).join('');

    var mobileLinks = navItems.map(function (item) {
      if (item.children) {
        return '' +
          '<div class="site-mobile-group">' +
            '<div class="site-mobile-group-label">' + esc(item.label) + '</div>' +
            item.children.map(function (c) {
              var cAct = cur === c.key ? ' active' : '';
              return '<a href="' + c.href + '" class="site-nav-link site-nav-sublink' + cAct + '">' + esc(c.label) + '</a>';
            }).join('') +
          '</div>';
      }
      var isActive = cur === item.key ? ' active' : '';
      return '<a href="' + item.href + '" class="site-nav-link' + isActive + '">' + esc(item.label) + '</a>';
    }).join('');

    mount.className = 'site-navbar';
    mount.innerHTML =
      '<div class="site-nav-inner">' +
        '<a href="index.html" class="brand" title="MedDonate Homepage">' +
          '<span class="mark" aria-hidden="true">' +
            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none">' +
              '<path d="M7 17L17 7M9.5 4.5L4.5 9.5C2.7 11.3 2.7 14.2 4.5 16C6.3 17.8 9.2 17.8 11 16L16 11C17.8 9.2 17.8 6.3 16 4.5C14.2 2.7 11.3 2.7 9.5 4.5Z" stroke="white" stroke-width="1.8" stroke-linecap="round"/>' +
            '</svg>' +
          '</span>' +
          '<span>MedDonate</span>' +
        '</a>' +

        '<nav class="site-nav-links" aria-label="Primary navigation">' +
          desktopLinks +
        '</nav>' +

        '<div class="site-nav-actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" id="siteThemeToggle" aria-label="Toggle dark mode">🌙 Dark</button>' +
          buildAuthActionsHtml(sess, false) +
          '<button type="button" class="site-burger" id="siteNavBurger" aria-expanded="false" aria-label="Toggle navigation menu">☰</button>' +
        '</div>' +
      '</div>' +
      '<nav class="site-mobile-menu" id="siteMobileMenu" aria-label="Mobile navigation">' +
        mobileLinks +
        buildAuthActionsHtml(sess, true) +
      '</nav>';

    var themeBtn = document.getElementById('siteThemeToggle');
    if (themeBtn) themeBtn.addEventListener('click', toggleTheme);

    mount.querySelectorAll('[data-site-logout="1"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (global.Auth) global.Auth.logout();
      });
    });

    var burgerBtn = document.getElementById('siteNavBurger');
    var mobMenu = document.getElementById('siteMobileMenu');
    if (burgerBtn && mobMenu) {
      burgerBtn.addEventListener('click', function () {
        var open = mobMenu.classList.toggle('open');
        burgerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        burgerBtn.textContent = open ? '✕' : '☰';
      });
    }

    // Accessible "For NGOs" navigation dropdown
    mount.querySelectorAll('.site-nav-dropdown').forEach(function (wrap) {
      var trigger = wrap.querySelector('.site-nav-dropdown-btn');
      var list = wrap.querySelector('.site-nav-dropdown-menu');
      if (!trigger || !list) return;

      function setOpen(open, restoreFocus) {
        trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
        list.hidden = !open;
        wrap.classList.toggle('is-open', open);
        if (!open && restoreFocus) trigger.focus();
      }

      trigger.addEventListener('click', function (e) {
        e.stopPropagation();
        setOpen(list.hidden, false);
      });

      wrap.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !list.hidden) {
          e.preventDefault();
          setOpen(false, true);
        }
      });

      wrap.addEventListener('focusout', function (e) {
        if (e.relatedTarget && !wrap.contains(e.relatedTarget)) {
          setOpen(false, false);
        }
      });

      document.addEventListener('click', function (e) {
        if (!wrap.contains(e.target) && !list.hidden) {
          setOpen(false, false);
        }
      });
    });
  }

  function renderFooter() {
    var mount = document.getElementById('siteFooter');
    if (!mount) return;
    var sess = getActiveSession();

    var portalLinksHtml = '';
    var rightColTitle = 'For NGOs';
    var rightColLinksHtml = '';

    if (!sess) {
      portalLinksHtml =
        '<li><a href="login.html">Sign In</a></li>' +
        '<li><a href="register.html">Register as Donor</a></li>' +
        '<li><a href="register-ngo.html">Register your NGO</a></li>';
      rightColLinksHtml =
        '<li><a href="register-ngo.html">Register your NGO</a></li>' +
        (isNgoLoginEnabled() ? '<li><a href="login.html?role=ngo">NGO Login</a></li>' : '') +
        '<li><a href="pending-approval.html">Check application status</a></li>';
    } else if (sess.role === 'admin') {
      portalLinksHtml = '<li><a href="ngo-dashboard.html">Admin Dashboard</a></li>';
      if (isNgoLoginEnabled()) {
        portalLinksHtml += '<li><a href="ngo-portal.html">Approved NGO Workspace</a></li>';
      }
      rightColTitle = 'Admin Quick Links';
      rightColLinksHtml =
        '<li><a href="ngo-dashboard.html#section=applications">NGO Applications</a></li>' +
        '<li><a href="ngo-dashboard.html#section=users">Manage Users</a></li>' +
        '<li><a href="ngo-dashboard.html#section=audit">Audit Log</a></li>';
    } else if (sess.role === 'ngo') {
      var myNgoHref = getMyPortalUrl(sess);
      portalLinksHtml = myNgoHref === 'ngo-portal.html'
        ? '<li><a href="ngo-portal.html">NGO Workspace</a></li>'
        : '<li><a href="pending-approval.html">Application Status</a></li>';
      rightColTitle = 'My NGO';
      rightColLinksHtml =
        '<li><a href="' + myNgoHref + '">My Portal</a></li>' +
        '<li><a href="get-involved.html">Medicine Drives</a></li>' +
        '<li><a href="about.html">Safety Guidelines</a></li>';
    } else if (sess.role === 'volunteer') {
      portalLinksHtml = '<li><a href="volunteer.html">Volunteer Portal</a></li>';
      rightColTitle = 'Account';
      rightColLinksHtml =
        '<li><a href="volunteer.html">My Portal</a></li>' +
        '<li><a href="get-involved.html">Active Campaigns</a></li>';
    } else {
      portalLinksHtml =
        '<li><a href="donor-dashboard.html">Donor Dashboard</a></li>' +
        '<li><a href="get-involved.html">Active Campaigns</a></li>';
      rightColTitle = 'Donors';
      rightColLinksHtml =
        '<li><a href="donor-dashboard.html">My Portal</a></li>' +
        '<li><a href="get-involved.html#faq">Donation FAQs</a></li>';
    }

    mount.className = 'site-footer';
    mount.innerHTML =
      '<div class="site-footer-grid">' +
        '<div>' +
          '<a href="index.html" class="brand" style="margin-bottom:10px;">' +
            '<span class="mark" aria-hidden="true">' +
              '<svg width="15" height="15" viewBox="0 0 24 24" fill="none">' +
                '<path d="M7 17L17 7M9.5 4.5L4.5 9.5C2.7 11.3 2.7 14.2 4.5 16C6.3 17.8 9.2 17.8 11 16L16 11C17.8 9.2 17.8 6.3 16 4.5C14.2 2.7 11.3 2.7 9.5 4.5Z" stroke="white" stroke-width="1.8" stroke-linecap="round"/>' +
              '</svg>' +
            '</span>' +
            '<span>MedDonate</span>' +
          '</a>' +
          '<p style="font-size:0.84rem; max-width:32ch; margin-top:8px;">Connecting unused, unexpired household and clinic medicines with verified NGOs through transparent QR custody tracking.</p>' +
        '</div>' +

        '<div>' +
          '<h4>Explore</h4>' +
          '<ul>' +
            '<li><a href="index.html">Home</a></li>' +
            '<li><a href="about.html">About &amp; Impact</a></li>' +
            '<li><a href="get-involved.html">Get Involved</a></li>' +
            '<li><a href="get-involved.html#faq">FAQs</a></li>' +
          '</ul>' +
        '</div>' +

        '<div>' +
          '<h4>Portals</h4>' +
          '<ul>' + portalLinksHtml + '</ul>' +
        '</div>' +

        '<div>' +
          '<h4>' + esc(rightColTitle) + '</h4>' +
          '<ul>' + rightColLinksHtml + '</ul>' +
        '</div>' +

        '<div>' +
          '<h4>Contact</h4>' +
          '<ul>' +
            '<li>📍 Plot 42, Health Mission Complex, New Delhi</li>' +
            '<li>📞 +91 98112 34567</li>' +
            '<li>✉️ contact@aarogyaseva.org</li>' +
          '</ul>' +
        '</div>' +
      '</div>' +
      '<div class="site-footer-bottom">' +
        '<span>&copy; 2026 MedDonate &middot; Give medicine a second life</span>' +
        '<span>Verified NGO Network &middot; Non-Resaleable Charitable Aid</span>' +
      '</div>';
  }

  /* Mount consistent user badge, My Portal / allowed links, Change Password, and Logout into any dashboard header */
  function mountPortalUserMenu(container) {
    var target = typeof container === 'string' ? document.querySelector(container) : container;
    if (!target) return;

    var sess = getActiveSession();
    if (!sess) return;

    var existing = target.querySelector('#portalUserMenuWrap');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var cur = getCurrentPage();
    var wrap = document.createElement('div');
    wrap.id = 'portalUserMenuWrap';
    wrap.className = 'site-user-menu';

    var initials = String(sess.name || 'U').trim().split(/\s+/).slice(0, 2).map(function (w) {
      return w.charAt(0).toUpperCase();
    }).join('') || 'U';
    var portalHref = getMyPortalUrl(sess);

    var switcherLinks = '';
    var showFullUserPill = true;

    if (sess.role === 'admin') {
      switcherLinks += '<a href="index.html" class="btn btn-ghost btn-sm" style="padding:5px 10px;font-size:0.78rem;text-decoration:none;">🏠 Home</a>';
      if (cur !== 'ngo-dashboard.html') {
        switcherLinks += '<a href="ngo-dashboard.html" class="btn btn-ghost btn-sm" style="padding:5px 10px;font-size:0.78rem;text-decoration:none;">← Admin Dashboard</a>';
      } else {
        showFullUserPill = false; // ngo-dashboard.html displays #ngoProfileChip
      }
    } else if (sess.role === 'ngo') {
      switcherLinks += '<a href="index.html" class="btn btn-ghost btn-sm" style="padding:5px 10px;font-size:0.78rem;text-decoration:none;">🏠 Home</a>';
      if (cur === 'ngo-portal.html') {
        showFullUserPill = false; // ngo-portal.html displays #ngoProfileChip
      } else if (portalHref === 'ngo-portal.html') {
        switcherLinks += '<a href="ngo-portal.html" class="btn btn-ghost btn-sm" style="padding:5px 10px;font-size:0.78rem;text-decoration:none;">🏥 My Portal</a>';
      }
    } else if (sess.role === 'volunteer') {
      switcherLinks += '<a href="index.html" class="btn btn-ghost btn-sm" style="padding:5px 10px;font-size:0.78rem;text-decoration:none;">🏠 Home</a>';
    } else {
      switcherLinks += '<a href="index.html" class="btn btn-ghost btn-sm" style="padding:5px 10px;font-size:0.78rem;text-decoration:none;">🏠 Home</a>';
      switcherLinks += '<a href="get-involved.html" class="btn btn-ghost btn-sm" style="padding:5px 10px;font-size:0.78rem;text-decoration:none;">🌱 Campaigns</a>';
      if (cur === 'donor-dashboard.html') showFullUserPill = false; // donor-dashboard.html already displays #userProfileChip
    }

    var userBadgeHtml = showFullUserPill
      ? '<span class="site-user-pill" title="' + esc(sess.email) + '">' +
          '<span class="site-user-avatar">' + esc(initials) + '</span>' +
          '<span>' + esc(sess.name) + '</span>' +
          '<span class="site-role-badge role-' + esc(sess.role) + '">' + esc(roleBadgeLabel(sess.role)) + '</span>' +
        '</span>'
      : '<span class="site-role-badge role-' + esc(sess.role) + '" title="' + esc(sess.name + ' (' + sess.email + ')') + '">' + esc(roleBadgeLabel(sess.role)) + '</span>';

    wrap.innerHTML =
      switcherLinks +
      userBadgeHtml +
      '<button type="button" class="btn btn-ghost btn-sm" id="portalChangePwdBtn" title="My Account &amp; Password" style="padding:5px 10px;font-size:0.78rem;">🔑 My Account</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="portalLogoutBtn" style="padding:5px 10px;font-size:0.78rem;">Logout</button>';

    target.appendChild(wrap);

    var pwdBtn = document.getElementById('portalChangePwdBtn');
    if (pwdBtn) pwdBtn.addEventListener('click', openChangePasswordModal);

    var outBtn = document.getElementById('portalLogoutBtn');
    if (outBtn) {
      outBtn.addEventListener('click', function () {
        if (global.Auth) global.Auth.logout();
      });
    }
  }

  /* Accessible Change Password modal using Auth.changePassword */
  function openChangePasswordModal() {
    var existing = document.getElementById('siteChangePwdModal');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var modal = document.createElement('div');
    modal.id = 'siteChangePwdModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'cpModalTitle');
    modal.style.cssText = 'position:fixed;inset:0;z-index:99998;background:rgba(15,24,19,0.58);display:flex;align-items:center;justify-content:center;padding:16px;';
    modal.innerHTML =
      '<div style="background:var(--surface,#fff);color:var(--ink,#1B231E);border:1px solid var(--line,#D3DBCC);border-radius:14px;max-width:420px;width:100%;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,0.25);">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">' +
          '<h3 id="cpModalTitle" style="margin:0;font-family:var(--font-display,Georgia,serif);font-size:1.2rem;">Change Account Password</h3>' +
          '<button type="button" id="cpCloseBtn" aria-label="Close" style="border:0;background:transparent;font-size:1.2rem;cursor:pointer;color:inherit;">✕</button>' +
        '</div>' +
        '<div id="cpErrBox" style="display:none;margin-bottom:12px;padding:9px 12px;border-radius:8px;background:#F5DFD6;color:#B3452F;font-size:0.84rem;font-weight:600;" role="alert"></div>' +
        '<form id="cpForm" novalidate>' +
          '<div class="form-group"><label for="cpOldPwd">Current Password</label><input type="password" id="cpOldPwd" required style="width:100%;padding:9px 11px;border:1px solid var(--line,#ccc);border-radius:8px;"></div>' +
          '<div class="form-group"><label for="cpNewPwd">New Password (8+ chars, letter &amp; number)</label><input type="password" id="cpNewPwd" required style="width:100%;padding:9px 11px;border:1px solid var(--line,#ccc);border-radius:8px;"></div>' +
          '<div class="form-group"><label for="cpConfirmPwd">Confirm New Password</label><input type="password" id="cpConfirmPwd" required style="width:100%;padding:9px 11px;border:1px solid var(--line,#ccc);border-radius:8px;"></div>' +
          '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px;">' +
            '<button type="button" id="cpCancelBtn" style="padding:8px 14px;border-radius:8px;border:1px solid var(--line,#ccc);background:transparent;color:inherit;cursor:pointer;font-weight:600;">Cancel</button>' +
            '<button type="submit" id="cpSaveBtn" style="padding:8px 16px;border-radius:8px;border:0;background:#1F5C4E;color:#fff;cursor:pointer;font-weight:700;">Update Password</button>' +
          '</div>' +
        '</form>' +
      '</div>';

    document.body.appendChild(modal);
    function close() {
      if (modal.parentNode) modal.parentNode.removeChild(modal);
    }
    document.getElementById('cpCloseBtn').addEventListener('click', close);
    document.getElementById('cpCancelBtn').addEventListener('click', close);
    modal.addEventListener('click', function (e) { if (e.target === modal) close(); });

    document.getElementById('cpForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var errBox = document.getElementById('cpErrBox');
      errBox.style.display = 'none';
      var oldPwd = document.getElementById('cpOldPwd').value;
      var newPwd = document.getElementById('cpNewPwd').value;
      var confirmPwd = document.getElementById('cpConfirmPwd').value;

      if (newPwd !== confirmPwd) {
        errBox.textContent = 'New passwords do not match.';
        errBox.style.display = 'block';
        return;
      }
      if (!global.Auth) return;
      var saveBtn = document.getElementById('cpSaveBtn');
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      var res = await global.Auth.changePassword(oldPwd, newPwd);
      if (!res.ok) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Update Password';
        errBox.textContent = res.error || 'Could not update password.';
        errBox.style.display = 'block';
        return;
      }
      close();
      siteToast('✅ Password updated successfully!');
    });
  }

  function siteToast(msg, type) {
    var toastEl = document.getElementById('siteToast');
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'siteToast';
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.className = type === 'error' ? 'is-error show' : 'show';
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 3000);
  }

  function formatIndian(n) {
    var s = String(Math.round(Number(n) || 0));
    if (s.length <= 3) return s;
    return s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + s.slice(-3);
  }

  function initSiteCounters() {
    var els = document.querySelectorAll('.site-counter[data-target]');
    if (!els.length) return;

    var reduced = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function runCounter(el) {
      if (el.dataset.counted) return;
      el.dataset.counted = '1';
      var target = parseFloat(el.getAttribute('data-target')) || 0;
      var prefix = el.getAttribute('data-prefix') || '';
      var suffix = el.getAttribute('data-suffix') || '';
      var decimals = parseInt(el.getAttribute('data-decimals') || '0', 10);

      function renderVal(val) {
        if (decimals > 0) {
          el.textContent = prefix + val.toFixed(decimals) + suffix;
        } else {
          el.textContent = prefix + formatIndian(val) + suffix;
        }
      }

      if (reduced) { renderVal(target); return; }

      var start = null;
      var dur = 1200;
      function tick(ts) {
        if (!start) start = ts;
        var p = Math.min((ts - start) / dur, 1);
        var eased = 1 - Math.pow(1 - p, 3);
        renderVal(eased * target);
        if (p < 1) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }

    if (!('IntersectionObserver' in global)) {
      els.forEach(runCounter);
      return;
    }

    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          runCounter(entry.target);
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.2 });

    els.forEach(function (el) { obs.observe(el); });
  }

  function initSiteShell() {
    renderNavbar();
    renderFooter();
    initTheme();
    initSiteCounters();
  }

  global.addEventListener('meddonate:authchange', function () {
    renderNavbar();
    renderFooter();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSiteShell);
  } else {
    initSiteShell();
  }

  global.MedDonateSite = {
    siteToast: siteToast,
    formatIndian: formatIndian,
    applyTheme: applyTheme,
    toggleTheme: toggleTheme,
    mountPortalUserMenu: mountPortalUserMenu,
    openChangePasswordModal: openChangePasswordModal
  };
})(window);
