# Security Architecture & Hardening Guide

This document describes the security controls implemented in **Electronics Lab Inventory Desktop (`desktop-app/`)**, its threat model, and safe operational practices.

---

## 1. Threat Model

The desktop application handles local laboratory inventory data, user accounts, optional remote MySQL credentials, spreadsheet imports/exports, external datasheet links, software updates, and an optional LAN Sync Bridge for the mobile companion app.

Key threats addressed:
- **Renderer compromise / XSS**: Mitigated via Electron process isolation, strict CSP, navigation guards, and DOM-safe rendering.
- **Unauthorized LAN or browser-origin access**: Mitigated by making the Sync Bridge opt-in, requiring constant-time bearer token auth, removing wildcard CORS, and refusing remote MySQL configuration changes.
- **Privilege escalation & broken access control**: Mitigated by fail-closed IPC authorization, proper backend logout exposure, non-resetting admin seeding, and strict audit-log attribution.
- **Local credential theft & SQL risk**: Mitigated via Electron `safeStorage` (Windows DPAPI) encryption at rest, parameterized queries, disabled `multipleStatements`, and optional verified TLS.
- **Arbitrary file execution & supply-chain risk**: Mitigated by validating external URLs/extensions, allowlisting GitHub update hosts with SHA-256 hashing, restricting `runInstaller` to updater-downloaded files, and removing vulnerable `xlsx` (`SheetJS 0.18.5`) in favor of `exceljs` with patched transitive overrides.

---

## 2. Electron Renderer Isolation (`main.js`, `preload.js`, `index.html`)

- `BrowserWindow` runs with:
  - `contextIsolation: true`
  - `nodeIntegration: false`
  - `sandbox: true`
- `will-navigate` prevents all in-window navigation away from the local bundled `index.html`.
- `setWindowOpenHandler` denies all `window.open` / popup attempts.
- `index.html` enforces a Content Security Policy:
  `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self';`
- `preload.js` exposes only an explicit, minimal `window.electronAPI` bridge, including `logoutUser`, `setSyncBridgeEnabled`, and `rotateBridgeToken`.

---

## 3. Authentication, Password Policy & RBAC (`authService.js`, `ipcHandlers.js`)

- **Password hashing**: `crypto.scryptSync` with a random 16-byte per-user salt (`<salt>:<hash>`), verified via `crypto.timingSafeEqual`.
- **Minimum password length**: 8 characters for newly registered accounts and password changes.
- **No automatic admin password reset**: `ensureAdminUser()` only seeds the initial `admin` account if no `admin` row exists. Existing passwords are **never** overwritten on startup.
  - **First-run recommendation**: Immediately change the seeded `admin` password in **Settings -> Account** after first launch.
- **Brute-force rate limiting**: In-memory sliding window (5 failed attempts within 5 minutes triggers a 5-minute lockout) enforced on both local desktop login and Sync Bridge `/api/auth/login`.
- **Account enumeration defense**: Failed logins return a generic error (`"Invalid username/email or password."`).
- **Proper session termination**: `preload.js` exposes `logoutUser()` -> `auth:logout`, clearing the main-process session and disabling auto-login.
- **Fail-closed IPC authorization**:
  - `db:save`, `bom:save-project`, `bom:delete-project`, `bom:sync-remote`, and `mysql:sync-now` reject unauthenticated callers and enforce role/permission flags (`canModifyInventory`, `canDeleteAll`, `canManageDatabase`).
  - `mysql:get-config`, `mysql:save-config`, `mysql:test-connection`, `bridge:set-enabled`, and `bridge:rotate-token` require `admin` or `canManageDatabase`.
  - `app:save-settings` allows unauthenticated writes only for `theme`; `autoLoginUsername` is always bound to the verified session user; `syncBridgeToken` and `syncBridgeEnabled` cannot be modified via general settings.
  - `audit:log-change` ignores any renderer-supplied `username` and records the authenticated main-process user.

---

## 4. Credential & Secret Protection (`appSettings.js`, `mysqlClient.js`)

- **At-rest encryption**: When running inside Electron with OS encryption available (`safeStorage.isEncryptionAvailable()`, Windows DPAPI), both the MySQL password (`passwordEncrypted` in `data/mysql_config.json`) and the Sync Bridge bearer token (`syncBridgeToken` in `data/app_settings.json`) are stored as `safe:<base64>`.
- **Headless compatibility**: When running `npm run sync-server` outside Electron, `safeStorage` is unavailable; prefer providing `SYNC_BRIDGE_TOKEN` via environment variable.
- **MySQL hardening**:
  - `multipleStatements` is disabled (`false`) across all connection pools.
  - Setting `ssl: true` in `mysql_config.json` enables TLS with strict certificate verification (`rejectUnauthorized: true`).
  - `mysql2` is updated to resolve `GHSA-f763-mv98-7rv9`.

---

## 5. Mobile Sync Bridge Security (`syncBridgeServer.js`, `standaloneSyncServer.js`)

- **Opt-in by default**: The Desktop App does **not** bind port `47820` unless explicitly enabled in **Settings -> Database**.
- **Bearer token authentication**: Every endpoint except minimal `GET /api/health` requires `Authorization: Bearer <token>` or `X-Bridge-Token`, checked with `crypto.timingSafeEqual`.
- **Pairing token management**: Generated with `crypto.randomBytes(32).toString('hex')` and viewable/copyable/rotatable only by admins or users with `canManageDatabase`. Rotating immediately invalidates old tokens.
- **No wildcard CORS**: `Access-Control-Allow-Origin: *` is never sent. Set `SYNC_BRIDGE_CORS_ORIGIN` only if a single trusted browser origin requires access.
- **Minimal `/api/health`**: Exposes only `{ ok, service, version, authRequired }` (no DB hosts, LAN IPs, or sync timestamps).
- **No password hash exposure**: `passwordHash` is omitted from all `/api/sync`, `/api/auth/login`, and `/api/auth/register` responses.
- **SSRF & remote takeover prevention**:
  - `POST /api/mysql/config` always returns `403`.
  - Caller-supplied `mysqlConfig` payloads are ignored across all endpoints; the server uses only the host's saved config.
  - `/api/auth/register` blocks `admin`, ignores client-supplied `passwordHash`, enforces 8-character passwords, and returns `409 Conflict` for duplicates.

---

## 6. External Links, Spreadsheets & Software Updater

- **External URL / document opener (`ipcHandlers.js` -> `app:open-external`)**:
  - Web links are parsed with `new URL()` and restricted to `http:` and `https:`.
  - Network/UNC paths (`\\host\share\...`, `//...`) are blocked.
  - Local file paths are restricted to safe document/image extensions (`.pdf`, `.txt`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.csv`, `.xlsx`). Executables and scripts are blocked.
- **Spreadsheet handling (`spreadsheetHelper.js`)**:
  - Uses `exceljs` instead of vulnerable `xlsx@0.18.5`, with npm `overrides` pinning `unzipper` (`^0.12.5`) and `uuid` (`^11.1.1`).
  - Rejects legacy binary `.xls` files.
  - Neutralizes formula injection (`=`, `+`, `-`, `@`, tab, CR) on CSV exports.
- **GitHub updater (`updaterService.js`)**:
  - Allows HTTPS downloads and redirects (max 5) **only** from GitHub release hosts (`github.com`, `api.github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, `github-releases.githubusercontent.com`).
  - Sanitizes `assetName` against path traversal and verifies strict containment inside the Downloads folder.
  - Computes and returns the streaming `sha256` digest of downloaded assets.
  - `runInstaller` and `openDownloadedFile` only accept the exact file path downloaded during the current session.

---

## 7. Verification Notes

Run from `desktop-app/`:
```bash
npm audit --omit=dev
```
This checks runtime production dependencies for known vulnerabilities. Note that `devDependencies` (`electron`, `electron-builder`) are build-time tooling; keep them updated on major release cycles.
