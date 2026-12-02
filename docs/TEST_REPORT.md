# MedDonate Integration Testing Report

- **Branch**: `integration-testing`
- **Base Branch (`BASE_BRANCH`)**: `role-clarity-admin`
- **Scope**: 15 HTML pages, 7 JS files, 9 CSS stylesheets, `localStorage` / `sessionStorage`, and IndexedDB (`MedDonateDocs.documents`)

---

## 1. Test Commands & Coverage

| Check | Command | Latest Result | Scope Covered |
| --- | --- | --- | --- |
| Static Link, DOM, Role & Storage Checker | `node tools/check-links.js` | **PASS (0 errors, 9 warnings)** | Local links, `#anchor` targets, duplicate scripts, duplicate IDs, missing JS `#id` selectors, undefined inline `on*=` handlers, `Auth.requireRole` guards, `ROLES` & `PAGE_LABELS` targets, CSS `url()` assets, storage key naming consistency, `TODO`/`FIXME` markers |
| Cross-Feature Integration Scenarios | `node tools/run-integration-tests.js` | **PASS (9/9 scenarios)** | Full `localStorage`/`sessionStorage`/IndexedDB snapshot & restore in `try/finally`, donor register + role-mismatch audit, donor pledge -> Admin `verifyDonation` -> receipt sync, QR batch + FEFO reserve/dispatch stock sync, NGO registration + IDB `ArrayBuffer` doc round-trip + pending gate + Admin approval, multi-tenant `DB.forNgo` isolation + Admin filter, last-Admin protection + disable + lockout, volunteer shifts/hours + backup |
| Syntax Check | `node --check` on all `.js` & extracted HTML `<script>` blocks | **PASS (0 errors)** | All 7 `.js` files + inline scripts across all 15 `.html` pages |
| Live Browser Spot-Check | `http://127.0.0.1:8123` (prior subagent run before user tab takeover) | **Partial** | Confirmed `login.html` 3 equal tabs (`Donor`, `NGO`, `Admin`) + role notices + demo panel, and `index.html` Admin navbar (`My Portal` -> `ngo-dashboard.html`, `Admin` badge, `For NGOs` hidden). Full interactive Playwright/browser regression was not run (requires Playwright install permission or browser resumption). |

---

## 2. Bugs Found & Fixed

| ID | Area | Issue Found | Fix Applied | Commit |
| --- | --- | --- | --- | --- |
| BUG-01 | `about.html:466` | `"Donor Portal"` CTA pointed to disconnected legacy prototype `donor-signup.html` instead of `donor-dashboard.html` | Updated CTA `href` to `donor-dashboard.html` and added role-aware redirect (`login.html?role=donor` when logged out; role home when signed in) | `d5f1ef2` |
| BUG-02 | `js/auth.js:122` | `PAGE_LABELS` included nonexistent target `platform-admin.html` | Removed `platform-admin.html` entry from `PAGE_LABELS` | `d5f1ef2` |
| BUG-03 | `admin-dashboard.html:55, 430` | Hidden legacy login button called undefined `onclick="doLogin()"`; init queried nonexistent `#admin-avatar` | Replaced `onclick="doLogin()"` with `type="button"` and removed dead `#admin-avatar` reference | `d5f1ef2` |
| BUG-04 | `js/admin-tabs.js`, `ngo-portal.html` | `register-ngo.html` stores files via `DB.saveDocument` as `doc.data` (`ArrayBuffer`), whereas Admin Applications & NGO Profile doc viewers checked only `doc.dataUrl`, causing previews to fail | Added `Blob` + `URL.createObjectURL(new Blob([doc.data], ...))` reconstruction with `dataUrl` fallback and object URL revocation on dialog close | `5308841` |
| BUG-05 | `pending-approval.html:719-740` | `reviewHistory` & `messages` used `.reverse()`, displaying oldest entries first when decisions were prepended via `unshift` (`js/admin-tabs.js`), and missed label matching (`Rejected`, `Requested More Info`) | Sorted `reviewHistory` & `messages` descending by timestamp (`Date.parse`) and matched action status substrings cleanly | `5308841` |
| BUG-06 | `get-involved.html:778-782` | `renderUrgentNeeds()` ran `Number(d.quantity || 0)` on string quantities (`"20 units"`), producing `NaN` in urgent needs progress bars, and ignored `d.name` pledges from `donor-dashboard.html` | Parsed integer units via `parseInt(String(d.quantity || '0'), 10) || 0` and included `d.name` matching | `5308841` |

---

## 3. Remaining Warnings (Static Checker)

1. `js/auth.js`: `PAGE_LABELS` includes `register-ngo.html` (kept intentionally for friendly label lookups; page itself is public so not in `PAGE_ACCESS`).
2. `donor-signup.html`, `ngo-login.html`, `ngo-signup.html`: 8 `RAW_STORAGE_ACCESS` warnings from direct `localStorage` usage (`meddonate_user`, `meddonate_ngo`, `meddonate_ngo_applications`) in those legacy orphan prototypes.

---

## 4. Needs My Decision (Not Changed Without Approval)

1. **Legacy Orphan Prototypes (`donor-signup.html`, `ngo-signup.html`, `ngo-login.html`)**: These pages are unlinked (0 incoming links), touch `localStorage` directly outside `DB`, and bypass `Auth`. Should they be retired/redirected to `register.html` / `register-ngo.html` / `login.html` or left untouched as historical files?
2. **Legacy `admin-dashboard.html`**: Now superseded by the Admin tabs (`NGO Applications`, `NGOs`, `Users`, `Audit Log`, `Settings`) inside `ngo-dashboard.html`, while `admin-dashboard.html` still reads legacy `meddonate_ngo_applications`. Should `admin-dashboard.html` redirect to `ngo-dashboard.html`?
3. **Cross-Portal Messaging & Public Forms (`meddonate_chat_messages`, `meddonate_contact_messages`, `meddonate_newsletter`)**:
   - Donor chat (`donor-dashboard.html`) writes `meddonate_chat_messages` keyed by listing ID, whereas NGO chat (`js/workspace-core.js`) writes `listing.messages` inside `meddonate_ngo_listings`. Should both be bridged into a single `DB` chat store?
   - `get-involved.html` contact & newsletter submissions are saved to `localStorage` with no Admin viewer tab yet. Should Admin `ngo-dashboard.html` display them?
4. **Rejected NGO Reapply Email (`pending-approval.html` -> `register-ngo.html?reapply=1`)**: Step 6 blocks re-submitting with an email that already exists in `AUTH_USERS`. Should a signed-in `rejected` NGO be allowed to overwrite/resubmit its existing NGO record under its current email without creating a second email?
5. **Browser Automation (Playwright)**: Would you like me to install Playwright (`npm`) to run automated cross-page DOM & responsive (`375px` / `768px` / `1366px`, light/dark) tests against the live server?
