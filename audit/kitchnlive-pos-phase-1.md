# Kitchnlive POS — Phase 1 Audit

**Date:** 4 November 2026 (Australia/Sydney)  
**Audited checkout:** `C:\Users\mdras\Kitchnlive_restaurant-pos`  
**Commit:** `38c0756` on `master`

## Scope and evidence

This was a Phase 1 source/environment audit only. No application code, schema, branding, containers, demo data, deployment, Git history, remotes, or upstream notices were changed. The requested `C:\Users\mdras\Kitchnlive-POS` directory does not exist; the current checkout above was audited instead.

Evidence labels: **Documented** means repository assertion; **code-inspected** means found in source/configuration; **runtime-verified** means actually exercised. There are no runtime-verified application workflows because Docker/Compose is unavailable.

`pnpm test` was attempted. Dependencies were initially absent; pnpm began resolving the locked graph but did not reach a test result and exhausted disk capacity. The generated Git-ignored `node_modules` directory was removed; no tracked files changed.

## Architecture and modules

| Area | Finding | Evidence |
|---|---|---|
| Repository | pnpm/Turbo monorepo: backend, web and shared types; Node `>=22`, pnpm `11.10.0` pinned. | Code-inspected |
| Backend | NestJS 11, Prisma 6, PostgreSQL, Socket.IO and optional Swagger. | Code-inspected |
| Frontend | Next.js 16 / React 19 back-office, POS, KDS, guest QR and kiosk routes. | Code-inspected |
| Data | PostgreSQL 16, multi-restaurant/multi-branch schema. | Code-inspected |
| Security model | JWT httpOnly/SameSite-Lax cookie, bcrypt password/PIN hashes, optional TOTP/recovery codes, granular RBAC, audit log and two API-key types. | Code-inspected |
| Hardware | Browser receipts plus USB/network ESC/POS printer support; no physical-device proof. | Code-inspected/documented |

Source contains: auth/setup/2FA; roles/permissions/audit; restaurant/branch/settings; floors/tables/reservations/waitlist; POS orders, settlement, refunds and receipts; KDS; menu/modifiers; CRM/loyalty/gift cards; inventory, suppliers, POs, GRNs, waste and costing; delivery; attendance/shifts/leave/payroll; accounting; reports/dashboard; marketing/referrals; notifications; webhooks/integration hub/MCP/API keys; sync; backups; import/export; and VERI*FACTU. Module presence is not proof of working user journeys.

## Database, Compose and startup review

Primary Compose services: Postgres 16, backend, web and updater. Postgres has a healthcheck; backend waits for it and runs `prisma migrate deploy` before starting. Startup changes the selected database schema—never target customer/production data. Named volumes `pg_data` and `uploads_data` persist database and uploads.

Only web publishes `${HOST_PORT:-1995}:3000`; Postgres/backend remain Docker-internal. Expected URL: `http://localhost:1995`, **not started or verified**.

| Safety item | Finding |
|---|---|
| Port | Default 1995; conflict not checked because Docker is unavailable. |
| Credentials | Main Compose has public development fallback DB/updater values; `.env.example` is placeholders only. CasaOS contains a known placeholder DB password. |
| Network | Builds/images/dependencies need external network; update checks use GitHub/GHCR and S3 backup is optional. |
| Privilege | Updater mounts `/var/run/docker.sock`; backend requests USB-device access for printing. |

**Local startup status: BLOCKED.** Neither Docker nor Docker Compose is installed. No images, migrations, container health, database, URL or application response was tested; no demo data was seeded.

## Environment prerequisites

| Requirement | Status | Detail |
|---|---|---|
| Git | PASS | 2.53.0.windows.2 |
| Node | PASS | 24.22.1 meets `>=22`; Node 22 LTS gives closest container parity. |
| pnpm | PASS | 11.25.0; compatible with pinned 11.10.0. |
| Docker Desktop / Compose | BLOCKED | `docker` and `docker-compose` unavailable. |
| WSL2 | PASS | 2.7.8.0 installed. |

Recommended Windows 11 workflow: Docker Desktop with the WSL2 backend and Compose v2, using only an isolated local stack on localhost/LAN. Do not add a public tunnel. `.env` is ignored; the static scan found no tracked private key, production `.env`, or credential-shaped secret. When Docker is approved, create an ignored `.env` with unique random `POSTGRES_PASSWORD`, 32+ character `JWT_SECRET`, and `UPDATER_TOKEN`; never use production credentials.

## Baseline test matrix

| Workflow | Status | Actual evidence |
|---|---|---|
| Authentication and initial setup | BLOCKED | Login/register/PIN/TOTP source only. |
| Restaurant and branch configuration | BLOCKED | Source only. |
| POS ordering | BLOCKED | Source only. |
| Tables and reservations | BLOCKED | Source only. |
| Kitchen Display System | BLOCKED | Source only. |
| Menu management | BLOCKED | Source only. |
| Inventory | BLOCKED | Source only. |
| QR ordering | BLOCKED | Public QR/kiosk routes exist; no live flow. |
| Checkout and receipts | BLOCKED | Settlement/receipt source and tests exist; no live/hardware flow. |
| Staff management | BLOCKED | User/attendance/HR/payroll source only. |
| Reporting | BLOCKED | Reports/dashboard source only. |
| Backup and restore | NOT TESTED | Restore is destructive; intentionally not run. |
| Automated tests | BLOCKED | 47 `*.spec.ts`/`*.test.ts` files found; `pnpm test` did not reach a result. |

## Functional gaps and security review

The roadmap/checklist identifies no live payment gateway/dynamic UPI collection, split tender, QR customer ordering/payment (QR menu described as view-only), kiosk payment, payment-terminal integration, detailed sales breakdowns, purchase returns/price variance/reorder suggestions, client-side offline cache, and unverified hardware paths. README wording is broader than the checklist in places; use the checklist and E2E evidence as the conservative baseline.

Strengths: server-side permission guards, bcrypt, validation, login/PIN throttling, constrained credentialed CORS, Helmet, request limits, signed webhooks, audit actions and explicit backup-restore confirmation.

| Severity | Location | Risk | Recommended Phase 2 action |
|---|---|---|---|
| High | Compose/updater | Docker socket plus reusable default updater token can become host-level control. | Disable updater initially or isolate it with a unique secret. |
| High | Compose/CasaOS | Public fallback DB/updater values unsafe outside disposable local work. | Require generated local secrets; remove fallbacks from Kitchnlive profile. |
| High | BackupConfig | S3 secret is stored plaintext in DB. | External secret manager/encryption, least-privilege bucket policy and rotation. |
| Medium | Sessions | 12-hour JWTs; LAN HTTP needs non-secure cookies; no revocation test. | HTTPS beyond localhost and session/device review. |
| Medium | Supply chain | No completed build/lint/typecheck/test/dependency audit here. | Complete CI checks and add SCA/secret scanning. |
| Medium | Backup restore | Instance-wide destructive restore is controlled but untested. | Isolated restore drill; define RPO/RTO. |
| Medium | Integrations | API keys, webhooks, MCP, SMTP, S3 and updates increase attack surface. | Keep opt-in pending threat modelling and least-privilege tests. |

This is a source review, not a penetration test or compliance certification.

## Australian commercial readiness

| Area | Assessment | Priority |
|---|---|---|
| AUD | Configurable currency/AUD symbol support, but defaults are INR and no AU fresh-install test. | High |
| GST/receipts | Presets are India/US/EU/Spain/CUSTOM; no AU_GST preset. CUSTOM may model 10%, but receipt wording/rounding need acceptance tests. | Critical |
| Address/phone | Generic fields; no Australian validation/formatting evidence. | Medium |
| Timezones/DST | IANA-aware code exists; defaults are India. Test Sydney, Adelaide, Perth and DST transitions. | High |
| Payments | No Australian terminal/acquirer integration found. Do not claim PCI DSS compliance. | Critical |
| Printers | ESC/POS source exists; no Australian printer or Windows/WSL test. | High |
| Offline/LAN | Local server model documented; no client-side offline cache/PWA evidence. | High |
| Backup/DR | Export/S3/restore source exists; no restore drill, RPO or RTO evidence. | Critical |
| Payroll | No award, STP, super, PAYG or Fair Work compliance evidence. | Critical |
| Privacy | No Privacy Act assessment, retention policy, DPIA or PCI certification evidence. | Critical |

No ATO, Fair Work, PCI DSS, Privacy Act, or other compliance claim is made.

## Licence, trademark and Git

The project is **AGPL-3.0-only**. Preserve `LICENSE`, `NOTICE`, `COPYRIGHT`, upstream copyright notices and attribution. Modified files/releases need change/date notices. Network users of a modified version must be offered corresponding source under AGPL section 13.

The marks `Nodedr`, `Nodedr OrderRestro`, `OrderRestro` and logos are not granted by the code licence. A Kitchnlive fork needs its own name/logo, must not imply upstream endorsement, and should retain truthful fork attribution. Before distribution, update the network-source link, preserve third-party notices, run a current licence scan and obtain legal advice.

Initial Git state: clean `master`, commit `38c0756`; `origin` is the user fork `https://github.com/mdraseem/restaurant-pos.git`; no upstream remote. No push, merge, rewrite, visibility or remote change occurred. Recommended future branch: `codex/kitchnlive-phase-2-foundation` (do not create before approval).

## Prioritised Phase 2 plan and next actions

1. Install/enable Docker Desktop + WSL2, create a unique ignored dev `.env`, verify port 1995, start a local-only isolated stack and capture health; do not seed without approval.
2. Complete build/lint/typecheck/unit tests, then E2E smoke tests for setup, auth, branch, POS, KDS, menu, inventory, reservations, QR, staff, reports and backups. Restore only disposable data.
3. Remove fallback secrets, make updater opt-in/isolated, establish secret/TLS policy, scanning, audit retention and backup drills.
4. Add tested AUD/AU GST configuration, receipt/tax/rounding tests, Australian locale/timezone/DST tests and explicit non-compliance boundaries.
5. Select/test Australian payment-terminal and printer support—including offline failure behaviour—before implementing integrations.
6. Scope a separate legally compliant Kitchnlive rebrand only after the above.

Required direction: approve Docker Desktop installation or provide a Docker-enabled environment; approve a controlled dependency installation for local Node checks; confirm whether the checkout should be renamed/moved to `Kitchnlive-POS`; and approve the Phase 2 branch/isolated test stack once Docker exists.
