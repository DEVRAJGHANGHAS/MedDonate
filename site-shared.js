/* ============================================================
   MEDDONATE SHARED SITE SHELL (site-shared.js)
   Single place to edit sticky navbar, footer, and dark mode
   across index.html, about.html, and get-involved.html.
   ============================================================ */
(function (global) {
  'use strict';

  var THEME_KEY = 'meddonate_theme';

  function getCurrentPage() {
    var path = (window.location.pathname || '').split('/').pop().toLowerCase();
    return path || 'index.html';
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
      window.dispatchEvent(new CustomEvent('meddonate:themechange', { detail: { isDark: isDark } }));
    } catch (e) {}
  }

  function initTheme() {
    var saved = '';
    try { saved = localStorage.getItem(THEME_KEY) || ''; } catch (e) {}
    if (!saved && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      saved = 'dark';
    }
    applyTheme(saved === 'dark' ? 'dark' : 'light');
  }

  function toggleTheme() {
    var isDark = document.body.classList.contains('dark-mode');
    var next = isDark ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
    applyTheme(next);
    siteToast(next === 'dark' ? '🌙 Dark mode enabled' : '☀️ Light mode enabled');
  }

  function resolvePortalLinks() {
    var donorHref = 'donor-signup.html';
    var ngoHref = 'ngo-signup.html';
    try {
      if (localStorage.getItem('meddonate_user')) donorHref = 'donor-dashboard.html';
      if (localStorage.getItem('meddonate_ngo')) ngoHref = 'ngo-dashboard.html';
    } catch (e) {}
    return { donorHref: donorHref, ngoHref: ngoHref };
  }

  function renderNavbar() {
    var mount = document.getElementById('siteHeader');
    if (!mount) return;

    var cur = getCurrentPage();
    var portals = resolvePortalLinks();

    var navItems = [
      { label: 'Home',         href: 'index.html',        key: 'index.html' },
      { label: 'About Us',     href: 'about.html',        key: 'about.html' },
      { label: 'Get Involved', href: 'get-involved.html', key: 'get-involved.html' },
      { label: 'Donor Portal', href: portals.donorHref,   key: 'donor-dashboard.html' },
      { label: 'NGO Portal',   href: portals.ngoHref,     key: 'ngo-dashboard.html' }
    ];

    var desktopLinks = navItems.map(function (item) {
      var isActive = cur === item.key ? ' active' : '';
      return '<a href="' + item.href + '" class="site-nav-link' + isActive + '">' + item.label + '</a>';
    }).join('');

    var mobileLinks = navItems.map(function (item) {
      var isActive = cur === item.key ? ' active' : '';
      return '<a href="' + item.href + '" class="site-nav-link' + isActive + '">' + item.label + '</a>';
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
          '<a href="get-involved.html#donate-forms" class="btn btn-primary btn-sm btn-donate-nav">Donate Now</a>' +
          '<button type="button" class="site-burger" id="siteNavBurger" aria-expanded="false" aria-label="Toggle navigation menu">☰</button>' +
        '</div>' +
      '</div>' +
      '<nav class="site-mobile-menu" id="siteMobileMenu" aria-label="Mobile navigation">' +
        mobileLinks +
        '<a href="get-involved.html#donate-forms" class="btn btn-primary btn-sm" style="margin-top:6px;">Donate Now</a>' +
      '</nav>';

    var themeBtn = document.getElementById('siteThemeToggle');
    if (themeBtn) themeBtn.addEventListener('click', toggleTheme);

    var burgerBtn = document.getElementById('siteNavBurger');
    var mobMenu = document.getElementById('siteMobileMenu');
    if (burgerBtn && mobMenu) {
      burgerBtn.addEventListener('click', function () {
        var open = mobMenu.classList.toggle('open');
        burgerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        burgerBtn.textContent = open ? '✕' : '☰';
      });
    }
  }

  function renderFooter() {
    var mount = document.getElementById('siteFooter');
    if (!mount) return;
    var portals = resolvePortalLinks();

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
            '<li><a href="get-involved.html#faqSection">FAQs</a></li>' +
          '</ul>' +
        '</div>' +

        '<div>' +
          '<h4>Dashboards</h4>' +
          '<ul>' +
            '<li><a href="' + portals.donorHref + '">Donor Dashboard</a></li>' +
            '<li><a href="' + portals.ngoHref + '">NGO / Clinic Dashboard</a></li>' +
            '<li><a href="ngo-login.html">NGO Sign In</a></li>' +
            '<li><a href="admin-dashboard.html">Admin Portal</a></li>' +
          '</ul>' +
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

    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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

      if (reduced) {
        renderVal(target);
        return;
      }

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

    if (!('IntersectionObserver' in window)) {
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

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSiteShell);
  } else {
    initSiteShell();
  }

  global.MedDonateSite = {
    siteToast: siteToast,
    formatIndian: formatIndian,
    applyTheme: applyTheme,
    toggleTheme: toggleTheme
  };
})(window);
