# MedDonate Project Map & Architecture Inventory

Generated directly from source inspection on branch `integration-testing` (base: `role-clarity-admin`).

---

## 1. HTML Pages, Access Rules & Assets

| Page | `<title>` | Access / Role Guard | Loaded CSS | Loaded JS |
| --- | --- | --- | --- | --- |
| `index.html` | `MedDonate — Give medicine a second life` | Public (choice cards adapt via `Auth.getSession()`) | `site-shared.css`, `style.css`, `animations.css` | `data.js`, `js/auth.js`, `site-shared.js`, `animations.js` |
| `about.html` | `About Us — MedDonate` | Public | `site-shared.css`, `animations.css` | Chart.js CDN, `data.js`, `js/auth.js`, `site-shared.js`, `animations.js` |
| `get-involved.html` | `MedDonate — Donate Medicines & Active Campaigns` | Public view; pledge forms require signed-in session (`login.html?next=get-involved.html`) | `site-shared.css`, `animations.css` | `data.js`, `js/auth.js`, `site-shared.js` |
| `login.html` | `Sign In — MedDonate` | Public (if signed in, redirects to `?next=` or role home / NGO approval gate) | `site-shared.css`, `css/auth.css` | `data.js`, `js/auth.js` |
| `register.html` | `Donor Registration — MedDonate` | Public (self-registration creates `donor` only; signed-in users redirect to home) | `site-shared.css`, `css/auth.css` | `data.js`, `js/auth.js` |
| `register-ngo.html` | `Register your NGO — MedDonate` | Public / signed-in pending/needs_info NGO in `?edit=<id>` mode | `site-shared.css`, `css/auth.css`, Leaflet CSS CDN | `data.js`, `js/auth.js`, Leaflet JS CDN |
| `pending-approval.html` | `NGO Approval Status — MedDonate` | `Auth.requireRole(['ngo', 'admin'])` (checks `NGO_LOGIN_ENABLED` in UI) | `site-shared.css`, `css/auth.css` | `data.js`, `js/auth.js` |
| `donor-dashboard.html` | `MedDonate — Donor Dashboard` | `Auth.requireRole(['donor', 'admin'])` | `site-shared.css`, `donor-dashboard.css`, `animations.css` | jsPDF CDN, `data.js`, `js/auth.js`, `site-shared.js`, `animations.js` |
| `ngo-dashboard.html` | `MedDonate - Admin` | `Auth.requireRole(['admin'])` | `ngo-dashboard.css`, `animations.css`, Leaflet CSS CDN | Chart.js, QRCodeJS, jsPDF, Leaflet, Leaflet.heat CDNs, `data.js`, `js/auth.js`, `site-shared.js`, `js/workspace-core.js`, `js/operator-core.js`, `js/admin-tabs.js`, `animations.js` |
| `ngo-portal.html` | `MedDonate - NGO Workspace` | `Auth.requireRole(['ngo', 'admin'])` + approved NGO check (`pending-approval.html`) + `NGO_LOGIN_ENABLED` | `ngo-dashboard.css`, `animations.css`, Leaflet CSS CDN | Chart.js, QRCodeJS, jsPDF, Leaflet, Leaflet.heat CDNs, `data.js`, `js/auth.js`, `site-shared.js`, `js/workspace-core.js`, `js/operator-core.js`, `animations.js` |
| `volunteer.html` | `MedDonate — Volunteer Portal` | `Auth.requireRole(['volunteer', 'admin'])` | `site-shared.css`, `ngo-dashboard.css`, `animations.css` | `data.js`, `js/auth.js`, `site-shared.js` |
| `admin-dashboard.html` | `MedDonate - Admin` | `Auth.requireRole(['admin'])` (legacy Admin console) | `site-shared.css`, `admin-dashboard.css`, `animations.css` | `data.js`, `js/auth.js`, `site-shared.js`, `animations.js` |
| `donor-signup.html` | `MedDonate — Donor Sign Up` | Public (orphan legacy OTP prototype; no `Auth`/`DB` scripts) | `donor-signup.css`, `animations.css` | Firebase compat CDNs, `animations.js` |
| `ngo-signup.html` | `MedDonate — NGO & Clinic Verification & Registration` | Public (orphan legacy prototype; no `Auth`/`DB` scripts) | `ngo-signup.css`, `animations.css` | Firebase compat CDNs, `animations.js` |
| `ngo-login.html` | `MedDonate — NGO Login` | Public (orphan legacy prototype checking `localStorage.meddonate_ngo`) | `donor-signup.css`, `animations.css` | `animations.js` |

---

## 2. Internal Links, Redirects, Role Homes & `PAGE_LABELS`

| From | Element / Mechanism | Target | Exists | Notes |
| --- | --- | --- | --- | --- |
| `site-shared.js` (navbar) | Brand / Home / About / Campaigns | `index.html`, `about.html`, `get-involved.html` | Yes | Shown on all pages using `#siteHeader` |
| `site-shared.js` (navbar logged-out) | Auth buttons & For NGOs dropdown | `login.html`, `register.html`, `register-ngo.html`, `login.html?role=ngo` | Yes | `NGO Login` hidden when `NGO_LOGIN_ENABLED === false` |
| `site-shared.js` (navbar logged-in) | `"My Portal"` CTA | `donor-dashboard.html`, `ngo-portal.html` / `pending-approval.html`, `ngo-dashboard.html`, `volunteer.html` | Yes | Scoped per `sess.role`; `"For NGOs"` dropdown hidden |
| `site-shared.js` (footer) | Admin quick links & FAQs | `ngo-dashboard.html#section=applications`, `#section=users`, `#section=audit`, `get-involved.html#faq` | Yes | Anchors & hash sections resolved by target pages |
| `index.html` | Choice cards & join NGO actions | `login.html?role=donor`, `login.html?role=ngo`, `register-ngo.html`, `get-involved.html#featured-campaign`, `get-involved.html#donate-forms` | Yes | Dynamically hidden/adapted when signed in |
| `about.html:466` | CTA `"Donor Portal"` button | `donor-dashboard.html` / `login.html?role=donor` (or user's portal) | Yes | Role-aware CTA routing |
| `get-involved.html` | Auth / CTA links | `login.html?next=...`, `register.html?next=...`, `register-ngo.html`, `login.html?role=ngo`, `#donate-forms` | Yes | Unauthenticated submits prompt login or carry pending draft |
| `login.html` | Role tabs / post-login redirect | `?next=`, `donor-dashboard.html`, `ngo-portal.html`, `pending-approval.html?ngo=...`, `ngo-dashboard.html`, `volunteer.html`, `register.html`, `register-ngo.html` | Yes | `?notice=ngo-disabled`, `?reason=idle`, `?reason=logged_out` handled |
| `register.html` | Registration & footer switches | `donor-dashboard.html`, `login.html?role=admin`, `register-ngo.html` | Yes | Checks `?next=` via `isSafeRelativePage` + `canRoleVisitPage` |
| `register-ngo.html` | Header / Step 6 / submit redirect | `index.html`, `login.html?role=ngo`, `pending-approval.html?ngo=...` | Yes | Supports `?edit=<ngoId>` and `?reapply=1` |
| `pending-approval.html` | Status action buttons | `register-ngo.html?edit=<id>`, `register-ngo.html?reapply=1`, `ngo-portal.html`, `index.html` | Yes | `"Open NGO Portal"` shown only when status is `approved` & `NGO_LOGIN_ENABLED` |
| `ngo-portal.html` | Read-only banner & guard | `ngo-dashboard.html`, `pending-approval.html`, `index.html` | Yes | Redirects unapproved NGO to `pending-approval.html` |
| `js/admin-tabs.js` (on `ngo-dashboard.html`) | `"Open Workspace"` in NGOs table | `ngo-portal.html?ngo=<id>` | Yes | Opens NGO portal in Admin read-only preview mode |
| `js/auth.js` `ROLES.*.home` | `donor`, `ngo`, `admin`, `volunteer` | `donor-dashboard.html`, `ngo-portal.html`, `ngo-dashboard.html`, `volunteer.html` | Yes | All 4 home files exist |
| `js/auth.js` `PAGE_ACCESS` | Protected route map | `admin-dashboard.html`, `ngo-dashboard.html`, `ngo-portal.html`, `pending-approval.html`, `donor-dashboard.html`, `volunteer.html` | Yes | All 6 protected HTML files exist |
| `js/auth.js` `PAGE_LABELS` | Redirect message labels | `admin-dashboard.html`, `ngo-dashboard.html`, `ngo-portal.html`, `pending-approval.html`, `donor-dashboard.html`, `volunteer.html`, `register-ngo.html` | Yes | All referenced files exist |
| `ngo-login.html` | Legacy auto/submit redirect | `ngo-dashboard.html`, `index.html` | Yes | Orphan page; unauthenticated redirect triggers `Auth.requireRole` back to `login.html` |
| `donor-signup.html` / `ngo-signup.html` | Legacy Done step links | `donor-dashboard.html`, `ngo-dashboard.html`, `index.html` | Yes | Orphan prototype pages bypassing `Auth` |

---

## 3. Forms, Modals & Tabs

### Forms & Submit Handlers
- `login.html`: `#loginForm` -> async `submit` calling `Auth.login(email, password, remember, selectedRole)`.
- `register.html`: `#registerForm` -> async `submit` calling `Auth.register({ name, email, phone, password })`.
- `register-ngo.html`: `#ngoRegForm` -> `submit` validating all 6 steps, saving docs to IndexedDB (`DB.saveDocument`), calling `Auth.registerNgoOperator(...)` & `DB.saveNgo(...)` (or updating `existingEditNgo` in `?edit=` mode).
- `get-involved.html`: `#giMedicineForm` (`DB.saveDonorListingsForUser` + `DB.addDonation`), `#giContactForm` (`DB.KEYS.CONTACT_MSGS`), `#giNewsletterForm` (`DB.KEYS.NEWSLETTER`).
- `donor-dashboard.html`: `#dpProfileForm` & `#profileEditForm` (`DB.saveCurrentDonor`), `#listMedicineForm` (`DB.saveDonorListingsForUser` + `DB.addDonation`), `#chatForm` (`meddonate_chat_messages`).
- `ngo-dashboard.html`: `#adminSettingsForm` (`DB.saveSettings`), `#adminReasonForm` (in `js/admin-tabs.js` inside `<dialog id="adminReasonDialog">`), `#registerBatchForm`, `#newPipelineReqForm`, `#rejectPipelineReqForm`, `#invEditForm`, `#recordDonationForm` (`js/operator-core.js` / `js/workspace-core.js`).
- `ngo-portal.html`: `#ngoProfileEditForm` (`DB.saveNgo`), plus `#registerBatchForm`, `#newPipelineReqForm`, `#rejectPipelineReqForm`, `#invEditForm`, `#recordDonationForm`.
- `volunteer.html`: `#volLogHoursForm` (`DB.addVolunteerHours` + `DB.addAuditEvent`).
- `admin-dashboard.html`: `#admCreateUserForm` (`Auth.createUser`).
- Orphan forms: `donor-signup.html`, `ngo-login.html`, `ngo-signup.html` (`[data-form="profile"]` / `[data-form="org-details"]`).

### Modals & Dialogs
- `ngo-dashboard.html`: `<dialog id="adminReasonDialog">`, `<dialog id="adminDocModal">`, overlays `#rejectModal`, `#requestModal`, `#registerBatchModal`, `#qrViewModal`, `#newPipelineReqModal`, `#rejectPipelineReqModal`, `#reqHistoryModal`, `#invEditModal`, `#recordDonationModal`.
- `ngo-portal.html`: `<dialog id="ngoDocModal">`, overlays `#rejectModal`, `#requestModal`, `#registerBatchModal`, `#qrViewModal`, `#newPipelineReqModal`, `#rejectPipelineReqModal`, `#reqHistoryModal`, `#invEditModal`, `#recordDonationModal`.
- `pending-approval.html`: `<dialog id="demoActionDialog">`.
- `donor-dashboard.html`: overlays `#profileEditModal`, `#listMedicineModal`.
- `admin-dashboard.html`: overlays `#reset-pwd-modal`, `#details-modal`, `#reject-modal`.
- `about.html`: overlay `#abtLightbox`.
- `site-shared.js`: dynamically created `#siteChangePwdModal` via `"My Account"` button.

### Tabs & Controlled Panels
- `login.html`: `#loginRoleTabs` (`role="tab"`, `data-role`) switches `Donor` / `NGO` / `Admin` login context.
- `donor-dashboard.html`: `#tabBtnListings` -> `#tabPanelListings`, `#tabBtnDonations` -> `#tabPanelDonations`, `#tabBtnTracker` -> `#tabPanelTracker`, `#tabBtnProfile` -> `#tabPanelProfile`.
- `ngo-dashboard.html`: `#tabBtnOverview` -> `#tabPanelOverview`, `#tabBtnMedicines` -> `#tabPanelMedicines`, `#tabBtnBatches` -> `#tabPanelBatches`, `#tabBtnDonations` -> `#tabPanelDonations`, `#tabBtnImpact` -> `#tabPanelImpact`, `#tabBtnApps` -> `#tabPanelApplications`, `#tabBtnNgos` -> `#tabPanelNgos`, `#tabBtnUsers` -> `#tabPanelUsers`, `#tabBtnAudit` -> `#tabPanelAudit`, `#tabBtnSettings` -> `#tabPanelSettings`. (Plus `Stock` sub-tabs `subTabInventory` / `subTabBatches` inside `#tabPanelBatches`.)
- `ngo-portal.html`: `#tabBtnOverview` -> `#tabPanelOverview`, `#tabBtnMedicines` -> `#tabPanelMedicines`, `#tabBtnBatches` -> `#tabPanelBatches`, `#tabBtnDonations` -> `#tabPanelDonations`, `#tabBtnImpact` -> `#tabPanelImpact`, `#tabBtnProfile` -> `#tabPanelProfile`.
- `admin-dashboard.html`: `.tab-btn[data-tab]` (`applications`, `operations`, `donors`, `users`, `activity`, `backup`) -> `#tab-*`.

---

## 4. Storage Map (`localStorage` / `sessionStorage` & IndexedDB)

### IndexedDB (`MedDonateDocs`, v1, Store `documents`, keyPath `id`)
- **Writers**: `register-ngo.html` (`DB.saveDocument`, `DB.deleteDocument`)
- **Readers**: `register-ngo.html`, `pending-approval.html`, `js/admin-tabs.js` (`ngo-dashboard.html`), `ngo-portal.html` (`DB.getDocument`)
- **Shape**: `{ id, slot, slotLabel, name, type, size, uploadedAt, dataUrl }`

### `localStorage` & `sessionStorage` Keys (`data.js` `DB.KEYS`)
| Key Constant | Exact Storage Key | Writers | Readers | Record Shape |
| --- | --- | --- | --- | --- |
| `AUTH_USERS` | `meddonate_auth_users` | `data.js`, `js/auth.js` | `data.js`, `js/auth.js`, `register-ngo.html` | `[{ id, name, email, phone, role, ngoId?, active, salt, passwordHash, hashAlgo, createdAt }]` |
| `SESSION` | `meddonate_session` | `data.js`, `js/auth.js` (`local` if Remember, else `sessionStorage`) | `data.js`, `js/auth.js` | `{ userId, name, email, role, ngoId?, loginAt, expiresAt, lastActivityAt }` |
| `LOGOUT_SIGNAL` | `meddonate_logout_signal` | `data.js` | `js/auth.js` (`storage` listener) | Timestamp / nonce string |
| `AUTH_ATTEMPTS` | `meddonate_auth_attempts` | `data.js` | `data.js` | `{ [email]: { count, firstAt, lockedUntil } }` |
| `AUDIT_LOG` | `meddonate_audit_log` | `data.js` | `data.js` (rendered in `js/admin-tabs.js`, `admin-dashboard.html`) | `[{ id, time, color, actorEmail, actorRole, action, text }]` |
| `NGOS` | `meddonate_ngos` | `data.js`, `register-ngo.html`, `pending-approval.html`, `js/admin-tabs.js`, `ngo-portal.html` | `data.js`, `pending-approval.html`, `js/admin-tabs.js`, `js/workspace-core.js`, `ngo-portal.html` | `{ id, slug, name, status, submittedAt, decidedAt, ownerUserId, profile, documents[], checklist, riskFlags[], reviewHistory[], messages[], verificationLevel }` |
| `NGO_REG_DRAFT` | `meddonate_ngo_reg_draft` | `register-ngo.html`, `pending-approval.html` | `register-ngo.html` | `{ savedAt, currentStep, maxVisitedStep, editNgoId, isReapply, profile, operatorName, operatorEmail, docMetas }` |
| `DONATIONS` | `donations` | `data.js`, `donor-dashboard.html`, `get-involved.html`, `js/operator-core.js` | `data.js`, `donor-dashboard.html`, `js/operator-core.js`, `admin-dashboard.html` | `[{ id, ngoId, donorId, userId, donorName, type, medicine, quantity, expiry, campaign, date, status, batchId, receiptNo, reference }]` |
| `DONOR_LISTINGS` | `meddonate_donations` | `data.js`, `donor-dashboard.html`, `get-involved.html` | `data.js`, `donor-dashboard.html`, `get-involved.html` | `[{ id, donorId, donorName, name, category, quantity, expiry, location, status, listedDate, ... }]` |
| `NGO_LISTINGS` | `meddonate_ngo_listings` | `js/workspace-core.js` | `data.js`, `js/workspace-core.js`, `js/operator-core.js` | `[{ id, ngoId, medicine, donor, qty, category, expiry, status, distanceKm, messages[] }]` |
| `BATCHES` | `meddonate_batches` | `data.js`, `js/workspace-core.js`, `js/operator-core.js`, `admin-dashboard.html` | `data.js`, `donor-dashboard.html`, `js/workspace-core.js`, `js/operator-core.js`, `admin-dashboard.html` | `[{ id, ngoId, medicine, category, quantity, donor, donorId, expiry, camp, status, verifiedBy, history[] }]` |
| `REQUESTS` | `meddonate_requests` | `data.js`, `js/workspace-core.js`, `js/operator-core.js`, `admin-dashboard.html` | `data.js`, `js/workspace-core.js`, `js/operator-core.js`, `volunteer.html`, `admin-dashboard.html` | `[{ id, ngoId, medicine, category, qty, area, urgency, requester, status, reservedBatchId, date }]` |
| `INVENTORY` | `meddonate_inventory` | `data.js`, `js/operator-core.js` | `data.js`, `js/operator-core.js`, `js/workspace-core.js` | `[{ id, ngoId, medicineName, category, totalStock, reservedStock, reorderThreshold, retired }]` |
| `STOCK` | `meddonate_stock` | `js/workspace-core.js` | `data.js`, `js/workspace-core.js` | `{ [itemKey]: { qty, expiry }, _byNgo?: { [ngoId]: ... } }` |
| `DONOR_PROFILES` | `meddonate_donor_profiles` | `data.js` | `data.js` | `{ [userId]: { firstName, lastName, city, phone, email, ... } }` |
| `VOLUNTEERS` | `meddonate_volunteers` | `data.js` | `data.js`, `admin-dashboard.html` | `[{ id, ngoId, name, phone, area, active }]` |
| `VOLUNTEER_SHIFTS` | `meddonate_volunteer_shifts` | `data.js`, `volunteer.html` | `data.js`, `volunteer.html` | `[{ id, ngoId, title, date, time, location, maxSlots, signups[] }]` |
| `VOLUNTEER_HOURS` | `meddonate_volunteer_hours` | `data.js`, `volunteer.html` | `data.js`, `volunteer.html`, `admin-dashboard.html` | `[{ id, userId, userName, date, activity, hours, notes }]` |
| `SETTINGS` | `meddonate_settings` | `data.js`, `js/admin-tabs.js` | `data.js`, `donor-dashboard.html`, `js/workspace-core.js`, `js/admin-tabs.js` | `{ ngoName, address, phone, email, lowStockThreshold, expiryWarningDays, receiptFooterNote }` |
| `CHAT` | `meddonate_chat_messages` | `donor-dashboard.html` | `donor-dashboard.html` | `{ [medId]: [{ sender, text, time }] }` |
| `CONTACT_MSGS` | `meddonate_contact_messages` | `get-involved.html` | `get-involved.html` (dedupe/append only) | `[{ name, email, subject, message, date }]` |
| `NEWSLETTER` | `meddonate_newsletter` | `get-involved.html` | `get-involved.html` (dedupe only) | `[email]` |
| `PENDING_FORM` | `meddonate_pending_form` | `data.js`, `get-involved.html`, `js/auth.js` (`sessionStorage`) | `data.js`, `get-involved.html`, `js/auth.js` | `{ type, fields, authNotice }` |
| `THEME`, `NGO_TAB`, `NGO_HERO`, `DONOR_TAB`, `DONOR_HERO`, `SCHEMA_VERSION`, `PLATFORM_MIGRATED`, `ROLE_CLARITY_MIGRATED`, `OPS_NGO_MIGRATED` | `meddonate_*` | `data.js`, `site-shared.js`, dashboards | Same | UI preferences & one-time migration flags |
| `BENEFICIARIES`, `CAMPS`, `NOTIFICATIONS`, `NGO_APPS`, `NGO_PROFILE`, `USER`, `LEGACY_USERS` | See Orphans section | Seeded/legacy only | Legacy/unused | Legacy/seeded arrays |

---

## 5. Roles, Permissions & Guards

| Role (`js/auth.js`) | Home Page | Accessible Protected Pages | Guards |
| --- | --- | --- | --- |
| `donor` | `donor-dashboard.html` | `donor-dashboard.html` | `Auth.requireRole(['donor', 'admin'])`; `DB.getDonationsForUser` & `getDonorListingsForUser` scope by `userId` |
| `ngo` | `ngo-portal.html` | `ngo-portal.html` (only if `status === 'approved'` & `NGO_LOGIN_ENABLED`), `pending-approval.html` | `Auth.requireRole(['ngo', 'admin'])` redirects unapproved NGO to `pending-approval.html`; `data.js` `getActiveAuthScope()` locks `DB.forNgo(...)` to user's own `ngoId` |
| `admin` | `ngo-dashboard.html` | All 6 pages in `PAGE_ACCESS` (`ngo-portal.html` is read-only preview for Admins) | `Auth.requireRole(['admin'])` on `ngo-dashboard.html` & `admin-dashboard.html`; last active Admin protected against disable/demote |
| `volunteer` | `volunteer.html` | `volunteer.html` | `Auth.requireRole(['volunteer', 'admin'])`; read-only requests view |

---

## 6. Architecture Diagrams

### Page-to-Page Navigation
```mermaid
flowchart LR
  Index["index.html"] --> Login["login.html"]
  Index --> RegDonor["register.html"]
  Index --> RegNgo["register-ngo.html"]
  Index --> About["about.html"]
  Index --> GetInv["get-involved.html"]
  About --> GetInv
  About -->|"Donor Portal CTA"| DonorDash
  Login -->|"role=donor"| DonorDash["donor-dashboard.html"]
  Login -->|"role=ngo approved"| NgoPortal["ngo-portal.html"]
  Login -->|"role=ngo pending/rejected"| Pending["pending-approval.html"]
  Login -->|"role=admin"| AdminDash["ngo-dashboard.html"]
  Login -->|"role=volunteer"| VolPortal["volunteer.html"]
  RegDonor --> DonorDash
  RegNgo --> Pending
  Pending -->|"approved"| NgoPortal
  Pending -->|"?edit or ?reapply=1"| RegNgo
  AdminDash -->|"Open Workspace ?ngo="| NgoPortal
  NgoPortal -->|"Back to Admin"| AdminDash
```

### Cross-Feature Data Flow
```mermaid
flowchart LR
  DonorUI["donor-dashboard / get-involved"] -->|"addDonation & saveDonorListingsForUser"| DonationsStore["localStorage: donations & meddonate_donations"]
  DonationsStore -->|"DB.forNgo / getDonations"| OpsDash["ngo-dashboard & ngo-portal (Donations)"]
  OpsDash -->|"verifyDonation / receiptNo / batchId"| DonationsStore
  DonationsStore -->|"getDonationsForUser & Tracker"| DonorUI
  NgoReg["register-ngo.html"] -->|"saveNgo & saveDocument"| NgoStore["localStorage: meddonate_ngos + IDB documents"]
  NgoStore -->|"Admin Applications & NGOs"| AdminTabs["js/admin-tabs.js"]
  AdminTabs -->|"Approve / Request Info / Reject"| NgoStore
  NgoStore -->|"getNgoForUser + status gate"| PendingOrPortal["pending-approval / ngo-portal"]
  AdminFilter["#adminNgoFilter / getActiveAuthScope"] -->|"DB.forNgo(ngoId)"| ScopedOps["Requests, Batches, Inventory, Listings"]
  ScopedOps -->|"pending requests"| VolHub["volunteer.html"]
```

---

## 7. Orphans & Disconnected Artifacts

- **Orphan Pages (`0` incoming links)**:
  - `donor-signup.html` (disconnected legacy OTP prototype writing `meddonate_user`)
  - `ngo-login.html` (disconnected prototype writing `meddonate_ngo`, bypassing `Auth`)
  - `ngo-signup.html` (disconnected prototype writing `meddonate_ngo_applications` & `meddonate_ngo`)
  - *(Legacy `admin-dashboard.html` only referenced by `js/auth.js` route config)*
- **Uncalled Functions**:
  - `donor-dashboard.html`: `formatRupees()`, `amountInWordsINR()`, `buildBatchScanUrl()` (currency-era / helper remnants)
  - `site-shared.js`: local helper `canRole()`
  - `js/auth.js`: exported helper alias `Auth.getPortalForNgo` and migration inspection getter `Auth.getMigratedRoleAccounts`
- **Data Written but Never Read (by UI)**:
  - `meddonate_contact_messages` (written in `get-involved.html`; no Admin reader UI)
  - `meddonate_newsletter` (written in `get-involved.html`; read only to prevent duplicate emails)
  - `meddonate_ngo` & `meddonate_ngo_applications` (written by orphan prototypes, ignored by active `meddonate_ngos` flow)
- **Data Defined / Seeded but Never Mutated**:
  - `meddonate_camps`, `notifications` (`KEYS.CAMPS`, `KEYS.NOTIFICATIONS` — never read or written)
  - `meddonate_beneficiaries` (seeded once in `data.js`, read in `js/operator-core.js`, no UI writer)
  - `meddonate_users` (`KEYS.LEGACY_USERS` — read as empty fallback in `admin-dashboard.html`, never written)
