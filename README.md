# MedDonate — Node.js + Express + MongoDB Backend & Web Platform

Community medicine redistribution platform with role-based workflows (**Donor**, **NGO**, **Admin**, **Volunteer**), QR batch custody tracking, atomic FEFO/inventory ledger reservations, multipart document verification, server-sent events (SSE), and local MongoDB persistence.

---

## 1. Prerequisites & Verify Local MongoDB

- **Node.js** `>= 20.0.0` (tested on `v24.21.0`) & **npm**
- **MongoDB Community Server** running locally on `mongodb://127.0.0.1:27017`

Verify MongoDB is running before starting:

```bash
mongosh "mongodb://127.0.0.1:27017" --eval "db.runCommand({ ping: 1 })"
```

Expected output includes `{ ok: 1 }`.

---

## 2. Quick Setup & Running Locally

1. **Install dependencies:**

   ```bash
   npm install
   ```

2. **Configure environment (`.env`):**

   Copy `.env.example` to `.env` and set a strong `JWT_SECRET` (never commit `.env`):

   ```bash
   cp .env.example .env
   node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"
   ```

   Environment variables:
   - `PORT=3000`
   - `MONGODB_URI=mongodb://127.0.0.1:27017/meddonate`
   - `JWT_SECRET=<your-96-char-random-hex-secret>` (required in `NODE_ENV=production`)
   - `JWT_EXPIRES_IN=7d`
   - `NODE_ENV=development`
   - `SEED_DEMO=true` (seeds demo users, sample NGO, batches, inventory, requests, listings, and shifts idempotently)
   - `UPLOAD_DIR=uploads` (stored outside static web root)
   - `MAX_UPLOAD_MB=2`

3. **Seed demo data (idempotent — safe to re-run):**

   ```bash
   npm run seed
   ```

   Demo accounts seeded when `SEED_DEMO=true` (mirrored from `js/auth.js`):
   - **Donor**: `donor@ngo.demo` / `Donor@123`
   - **NGO**: `ngo@ngo.demo` / `NGO@1234` (linked to approved sample NGO `Aarogya Seva Medical & Relief Trust`)
   - **Admin**: `admin@ngo.demo` / `Admin@123`
   - **Volunteer**: `volunteer@ngo.demo` / `Volunteer@123`

4. **Start the server:**

   ```bash
   npm run dev
   # or production mode:
   npm start
   ```

5. **Open the application at:**

   **`http://localhost:3000`**

> **Why Express (`http://localhost:3000`) instead of VS Code Live Server (`:5500`)?**
> Express serves all static HTML/CSS/JS pages AND `/api/*` endpoints from the **same origin**, allowing `httpOnly; SameSite=Lax` JWT authentication cookies, strict CSRF/Origin checks, SSE streaming (`/api/events`), and protected file streaming (`/api/documents/:id`) to work cleanly without CORS exposure.
>
> **Rollback / Browser-Only Fallback Toggle:** `js/config.js` sets `MEDDONATE_CONFIG.BACKEND_MODE = true`. Setting `BACKEND_MODE = false` switches `data.js` and `js/auth.js` back to browser `localStorage`/`IndexedDB` mode cleanly.

---

## 3. Architecture & Folder Structure

```text
MedDonate-main/
├── .env.example                 # Template env vars (.env itself is gitignored)
├── .gitignore                   # Ignores node_modules/, .env, uploads/, backups/
├── package.json                 # Scripts: dev, start, seed, import-backup, test
├── README.md
│
├── js/
│   ├── config.js                # MEDDONATE_CONFIG (BACKEND_MODE toggle, API_BASE)
│   ├── api.js                   # Same-origin fetch + X-Requested-With + SSE client
│   ├── auth.js                  # Auth API facade (cookie session in RAM, no secrets in storage)
│   ├── workspace-core.js        # Shared NGO & Admin workspace UI + live SSE updates
│   ├── operator-core.js         # Requests pipeline, FEFO batches, Inventory & Receipts
│   └── admin-tabs.js            # NGO approvals, doc preview, users, audit & settings tabs
├── data.js                      # Shared DB facade (API-hydrated RAM cache + async mutations)
├── site-shared.js               # Navbar, footer, theme toggle, Change Password modal
│
├── server/
│   ├── config.js                # Loads .env & validates server config
│   ├── db.js                    # Mongoose connection & health reporter
│   ├── app.js                   # Helmet + CSP, Morgan, cookies, CSRF, rate limits, static guard
│   ├── index.js                 # HTTP server boot & graceful shutdown
│   ├── middleware/
│   │   ├── auth.js              # httpOnly JWT verification, sliding idle + absExp, RBAC, NGO scope
│   │   ├── csrf.js              # Enforces X-Requested-With: fetch, Origin check & JSON Content-Type
│   │   └── rateLimit.js         # Auth & public tracking rate limiters
│   ├── models/
│   │   ├── User.js              # Accounts, bcrypt hash, lockout counters, donor profile
│   │   ├── Ngo.js               # NGO organizations, reviewHistory, messages, verificationLevel
│   │   ├── Document.js          # Metadata for UUID files stored in UPLOAD_DIR
│   │   ├── Donation.js          # Verified medicine donations & unique NGO-YYYY-NNNN receipts
│   │   ├── DonorListing.js      # Donor medicine listing cards
│   │   ├── NgoListing.js        # NGO incoming pickup queue + chat
│   │   ├── Batch.js             # QR-tracked B-XXXX medicine batches & custody log
│   │   ├── Request.js           # Clinic requests, reservation qty, SLA & history
│   │   ├── InventoryItem.js     # Warehouse SKU stock & reorder thresholds
│   │   ├── StockLedger.js       # Append-only atomic stock movement ledger (update/delete blocked)
│   │   ├── Volunteer.js         # VolunteerRecord, VolunteerShift (atomic slots), VolunteerHour
│   │   └── Platform.js          # Append-only AuditLog, Notification, Settings, Counter, Contact, Newsletter
│   ├── routes/                  # auth, users, ngos, documents, donations, donorListings, ngoListings, batches, requests, inventory, volunteer, platform
│   ├── utils/                   # response, validation (Zod), audit, demoSeeds, stateMachines, stockLedger, uploads (magic bytes), sse
│   ├── scripts/
│   │   ├── seed.js              # Idempotent seed CLI (npm run seed)
│   │   └── import-backup.js     # Idempotent JSON backup importer CLI (npm run import-backup)
│   └── tests/                   # Node native test runner suite (npm test) against *_test DBs
│
└── tools/                       # Static link checker & offline localStorage integration suite
```

*Legacy orphan prototypes (`donor-signup.html`, `ngo-signup.html`, `ngo-login.html`) remain untouched in root for reference and are not linked in active user flows.*

---

## 4. Data Model & Entity Relationships

```mermaid
erDiagram
    User ||--o| Ngo : "owns (ownerUserId)"
    User }o--o| Ngo : "belongs_to (ngoId)"
    Ngo ||--o{ Document : "has_uploads"
    User ||--o{ DonorListing : "lists"
    User ||--o{ Donation : "donates"
    Ngo ||--o{ Donation : "receives"
    Ngo ||--o{ Batch : "tracks_QR"
    Donation }o--o| Batch : "linked_batch"
    Ngo ||--o{ Request : "fulfills"
    Ngo ||--o{ InventoryItem : "stocks"
    InventoryItem ||--o{ StockLedger : "records_movements"
    Ngo ||--o{ NgoListing : "reviews_pickups"
    Ngo ||--o{ VolunteerShift : "hosts_camps"
    User ||--o{ VolunteerHour : "logs_hours"
    User ||--o{ Notification : "receives"
    User ||--o{ AuditLog : "triggers"
```

---

## 5. Complete API Endpoints & Permission Matrix

### Endpoints Summary

| Group | Method & Path | Access | Notes |
|---|---|---|---|
| **Health** | `GET /api/health` | Public | Server & MongoDB connection state |
| **Auth** | `POST /api/auth/register` | Public | Self-register Donor only + sets httpOnly JWT cookie |
| | `POST /api/auth/login` | Public | Role tab check, 5-attempt/5-min DB lockout, cookie |
| | `POST /api/auth/logout` | Any | Clears auth cookie + audit event |
| | `GET /api/auth/me` | Authenticated | Fresh user + linked NGO + sliding idle refresh |
| | `PUT /api/auth/profile` | Authenticated | Update own profile fields |
| | `POST /api/auth/change-password` | Authenticated | Verifies old password, updates bcrypt hash |
| **Users** | `GET /api/users` | Admin | Lists all accounts (secrets stripped) |
| | `POST /api/users` | Admin | Creates account for any role (`donor`/`ngo`/`volunteer`/`admin`) |
| | `PATCH /api/users/:id/status` | Admin | Enable/disable with mandatory reason; blocks self & last Admin |
| | `PATCH /api/users/:id/role` | Admin | Change role; blocks demoting self / last active Admin |
| | `POST /api/users/:id/reset-password` | Admin | Sets temp password & clears brute-force lockout |
| **NGOs** | `GET /api/ngos/public` | Public | Safe summary of approved NGOs only |
| | `POST /api/ngos/register` | Public | `multipart/form-data`: registration JSON + `.jpg`/`.png`/`.pdf` `<= 2MB` |
| | `GET /api/ngos` | Admin / NGO | Admin sees all; NGO sees own NGO only |
| | `GET /api/ngos/:id` | Admin / Own NGO | Single NGO application/profile |
| | `PATCH /api/ngos/:id/profile` | Own NGO only | Strict schema update (`Admin` is read-only) |
| | `POST /api/ngos/:id/resubmit` | Own NGO only | Resubmit `needs_info`/`pending` -> `pending` |
| | `POST /api/ngos/:id/decision` | Admin | State transition (`approved`/`under_review`/`needs_info`/`rejected`/`suspended`) + reason + SSE notification |
| **Documents** | `GET /api/documents/:id` | Admin / Own NGO | Streams file from private `UPLOAD_DIR`; Admin access logged in `AuditLog` |
| **Donations** | `GET /api/donations` | Donor / Approved NGO / Admin | Scoped cleanly; supports filter & search |
| | `GET /api/donations/export.csv` | Approved NGO / Admin | CSV export of medicine donations |
| | `POST /api/donations` | Donor / Approved NGO / Admin | Logs medicine donation |
| | `POST /api/donations/:id/verify` | Approved NGO / Admin | Marks Verified/In Stock & issues atomic unique `NGO-YYYY-NNNN` receipt |
| **Listings** | `GET / POST /api/donor-listings` | Donor / Admin | Donor sees/creates own listings only |
| | `DELETE /api/donor-listings/:id` | Donor (own) / Admin | Deletes donor card |
| | `GET /api/ngo-listings` | Approved NGO / Admin | Scoped incoming pickup cards |
| | `PATCH /api/ngo-listings/:id/status` | Approved NGO / Admin | `accepted`, `rejected`, `pickedup` |
| | `POST /api/ngo-listings/:id/chat` | Approved NGO / Admin | Appends pickup coordinator chat message |
| **Batches** | `GET / POST /api/batches` | Approved NGO / Admin (GET Donor own) | Creates QR batch `B-XXXX` |
| | `GET /api/batches/:code` | Donor (own) / Approved NGO / Admin | QR custody lookup |
| | `PATCH /api/batches/:code/status` | Approved NGO / Admin | State machine (`Received` → `In Stock` → `Dispatched` → `Delivered`, `409` on skip) |
| **Requests** | `GET /api/requests/track` | Public (rate-limited) | Track by `?code=&phone=` |
| | `GET /api/requests/export.csv` | Approved NGO / Admin | CSV export |
| | `GET / POST /api/requests` | Volunteer (GET) / Approved NGO / Admin | Creates clinic medicine request |
| | `POST /api/requests/:code/transition` | Approved NGO / Admin | Atomic StockLedger reservation/release/dispatch + state machine (`409` on conflict) |
| **Inventory** | `GET / POST /api/inventory` | Approved NGO / Admin | List SKUs or upsert catalog item with StockLedger audit |
| | `PATCH /api/inventory/:id/retire` | Approved NGO / Admin | Retire / restore SKU |
| | `GET /api/inventory/:id/ledger` | Approved NGO / Admin | Read-only StockLedger movements |
| **Volunteer** | `GET /api/volunteer/shifts` | Volunteer / Admin | List upcoming medical camp shifts |
| | `POST /api/volunteer/shifts/:id/toggle` | Volunteer / Admin | Atomic slot-capped signup / cancel (`$lt maxSlots`) |
| | `GET / POST /api/volunteer/hours` | Volunteer / Admin | Volunteer views/logs own hours; Admin sees all |
| | `GET /api/volunteer/roster` | Approved NGO / Admin | Volunteer roster scoped to NGO |
| **Platform** | `GET / PUT /api/settings` | OptionalAuth (GET) / Admin (PUT) | Public safe subset vs full Admin settings |
| | `GET /api/audit` | Admin | Read-only append-only audit log |
| | `GET /api/notifications` & `POST /api/notifications/read` | Authenticated | Per-user notifications |
| | `GET /api/events` | Authenticated | SSE live event stream (`ngo_status`, `donation_verified`, `batch_updated`, `request_updated`) |
| | `GET /api/beneficiaries` | Approved NGO / Admin | Camp beneficiary metrics |
| | `GET /api/backup` | Admin | Sanitized JSON export (never exports hashes or files) |
| | `POST /api/public/contact` & `/newsletter` | Public | Stores public contact messages & newsletter signups |

---

## 6. Security Architecture

- **Authentication**: Password hashing via `bcryptjs` (cost 12). Signed JWTs stored exclusively in `httpOnly; SameSite=Lax` cookies (`secure: true` in production); zero auth tokens or passwords in `localStorage`/`sessionStorage`.
- **Session Lifetimes**: Sliding idle timeout (30 min Admin, 60 min Donor/NGO/Volunteer) plus absolute ceiling (8h standard, 7d "Remember me"). Fresh `User` reload on every request enforces immediate disable/role revocation.
- **CSRF & Origin**: State-changing requests require `X-Requested-With: fetch`, matching `Origin`/`Referer` host, and `application/json` (except multipart `POST /api/ngos/register`).
- **Uploads**: Multer memory buffer (`<= 2MB`, max 4 files) inspected for extension, MIME type, AND binary magic bytes (`JPEG`, `PNG`, `PDF`), saved with random UUID names inside `UPLOAD_DIR` (`uploads/`), blocked from static access (`404`), and streamed only to owning NGO or Admin (logged in `AuditLog`).
- **Atomic Inventory & Immutability**: Concurrent last-unit request reservations use conditional MongoDB `$expr` updates (`reservedStock + qty <= totalStock`) plus idempotency keys and compensating `StockLedger` entries. `AuditLog` and `StockLedger` block `update`/`delete` operations at schema hook level.
- **Private Static Guards**: Static middleware denies `/server`, `/uploads`, `/backups`, `/node_modules`, `/.git`, `/.env`, `/package.json`, `/tools`, `/tests`, `/docs`.
- **Content Security Policy Note**: Helmet CSP permits `'unsafe-inline'` scripts/styles and `script-src-attr 'unsafe-inline'` so MedDonate's existing HTML inline `<script>` blocks and legacy inline `onclick`/`oninput` handlers in `admin-dashboard.html` work without breaking UI pages.

---

## 7. MongoDB Compass & Indexes

Connect in **MongoDB Compass** to:

```text
mongodb://127.0.0.1:27017/meddonate
```

Unique & compound indexes defined across Mongoose models:
- `users`: `email` (unique), `legacyId` (unique sparse)
- `ngos`: `slug` (unique), `legacyId` (unique sparse)
- `documents`: `storedName` (unique), `legacyId` (unique sparse)
- `donations`: `legacyId` (unique), `receiptNo` (unique sparse), `reference` (unique sparse)
- `donorlistings`: `legacyId` (unique)
- `ngolistings`: `(ngoId, legacyId)` (unique)
- `batches`: `batchCode` (unique)
- `requests`: `code` (unique)
- `inventoryitems`: `legacyId` (unique), `(ngoId, nameLower)` (unique)
- `stockledgers`: `idempotencyKey` (unique)
- `volunteerecords`, `volunteershifts`, `volunteerhours`: `legacyId` (unique)
- `settings`: `key` (unique), `newslettersubscribers`: `email` (unique)

---

## 8. Testing, Backups & Database Operations

### Run Automated Tests

```bash
# Backend security, RBAC, upload magic-bytes, atomic stock concurrency & API tests
# Runs cleanly in isolated *_test databases and cleans up after itself:
npm test

# Static HTML/JS link & wiring audit:
node tools/check-links.js

# Browser-mode fallback regression tests (localStorage BACKEND_MODE=false compatibility):
node tools/run-integration-tests.js
```

### Backup & Restore (`import-backup`)

- Export sanitized JSON from **Admin Dashboard -> Settings / Backup** or `GET /api/backup`.
- Import a legacy `DB.exportBackup()` or `/api/backup` JSON file safely (idempotent, generates random one-time temporary passwords with `mustChangePassword=true` for newly created accounts):

  ```bash
  npm run import-backup -- path/to/meddonate-backup.json
  ```

### Safe Reset (Dev Database Only)

To wipe and re-seed ONLY the `meddonate` dev DB (never drop other personal MongoDB databases!):

```bash
mongosh "mongodb://127.0.0.1:27017/meddonate" --eval "db.dropDatabase()"
npm run seed
```

---

## 9. Atlas Migration & Production Checklist

1. Replace `MONGODB_URI` with a MongoDB Atlas `mongodb+srv://...` connection string (Mongoose `stockLedger.js` can optionally wrap operations in a replica-set `mongoose.startSession()` transaction on Atlas if desired).
2. Set `NODE_ENV=production` behind HTTPS reverse proxy (`app.set('trust proxy', 1)` if behind Nginx/Cloudflare).
3. Set `SEED_DEMO=false` and configure a high-entropy `JWT_SECRET`.
4. Back up `UPLOAD_DIR` (`uploads/`) alongside MongoDB snapshots.

---

## 10. Troubleshooting & Implemented vs. Missing Scope

- **`MONGO_URI` / Connection refused**: Ensure `mongod` is running on `127.0.0.1:27017` (`brew services start mongodb-community` on macOS).
- **403 CSRF Header / Origin Error**: Do not open HTML pages via VS Code Live Server (`:5500`) or `file://` when `BACKEND_MODE=true`; always browse via `http://localhost:3000`.
- **Rate limit hit during manual lockout testing**: Wait 5 minutes or reset via Admin UI ("Reset Password").

### Feature Scope (Implemented vs. Not Built in This Frontend)
- **Implemented & Backed**: Cookie JWT Auth + Roles (`donor`, `ngo`, `admin`, `volunteer`), Lockout, Admin User Management, NGO Multipart Registration + Magic-Byte Uploads + Approval Workflow, Medicine Donations & Atomic `NGO-YYYY-NNNN` Receipts, Donor Listings, NGO Pickup Listings + Chat, QR Batches + Custody, Clinic Requests + Atomic FEFO/StockLedger, Inventory + Retire + Ledger, Volunteer Shifts + Hours + Roster, Settings, Per-User Notifications + SSE (`/api/events`), Append-Only Audit Log, Beneficiaries, Public Contact/Newsletter, Backup Export & CLI Import.
- **Not Present / Missing in Project (intentionally not invented)**: Online monetary payment gateway (medicine-only donations `amount: 0`; NGO profiles store informational `upiId`/`upiPayee` strings only), Complaint ticketing module, Emergency Mode workflow, Handover OTP verification flow, Geographic auto-matching engine, Live camera QR scanner view.
