# Security Architecture & Hardening Guide (Android / Mobile App)

This document describes the security controls implemented in **Electronics Lab Inventory Mobile (`mobile-app/`)** and its companion standalone bridge (`mobile-app/sync-bridge/`).

---

## 1. Secret Storage at Rest (`secureStorage.ts`)

- Sensitive values — **Bridge Pairing Token**, **MySQL password**, and **Gemini API key** — are stored in the OS hardware-backed keystore via `expo-secure-store`:
  - **Android**: Android Keystore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
  - **iOS**: Keychain (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
  - **Web**: Falls back to `AsyncStorage` only when running in a browser.
- Non-secret UI preferences (theme, scanner mode, bridge URL) remain in `AsyncStorage`.
- Any legacy plaintext `password` or `geminiApiKey` discovered in `AsyncStorage` is transparently migrated into `expo-secure-store` and scrubbed from `AsyncStorage`.

---

## 2. Android Platform Hardening (`AndroidManifest.xml`, `build.gradle`, `app.json`)

- **Backup protection**: `android:allowBackup="false"` is set in both `app.json` and `android/app/src/main/AndroidManifest.xml` to block `adb backup` and cloud extraction of `lab_inventory.db` and app storage.
- **Least-privilege permissions**: Removed `SYSTEM_ALERT_WINDOW` (kept only in `src/debug/AndroidManifest.xml` for dev overlay) and unused `RECORD_AUDIO` from the main manifest.
- **Release signing**: `android/app/build.gradle` configures `signingConfigs.release` using environment variables or `gradle.properties`:
  - `MYAPP_UPLOAD_STORE_FILE`
  - `MYAPP_UPLOAD_STORE_PASSWORD`
  - `MYAPP_UPLOAD_KEY_ALIAS`
  - `MYAPP_UPLOAD_KEY_PASSWORD`
  - Local dev builds fall back to debug signing with a Gradle warning only when `MYAPP_UPLOAD_STORE_FILE` is absent. Never distribute debug-signed APKs.

---

## 3. Authentication, Cryptography & RBAC (`authService.ts`, `AuthGateModal.tsx`)

- **Password hashing**: `scrypt-js` (`N=16384, r=8, p=1, dkLen=64`) producing `<16-byte-hex-salt>:<64-byte-hex-hash>`, byte-for-byte compatible with the Desktop app. Verified with constant-time XOR comparison.
- **CSPRNG salts**: `generateSaltHex()` uses `globalThis.crypto.getRandomValues` or `expo-crypto` (`Crypto.getRandomBytes`). The insecure `Math.random()` fallback has been removed.
- **Password policy**: Minimum **8 characters** for registration and password changes (enforced in both UI and `authService.ts`).
- **Rate limiting & generic errors**: 5 failed logins within 5 minutes trigger a 5-minute lockout, and failed logins return `"Invalid username/email or password."` to prevent account enumeration.
- **No password reset on launch**: `ensureAdminUser()` seeds `admin` only when missing; existing passwords are never overwritten.
- **Service-layer RBAC**: `authService.updateUserPermissions()` requires an active `admin` session before mutating role flags.

---

## 4. Sync Bridge Pairing & Network Security (`syncService.ts`, `labelAnalyzer.ts`, `sync-bridge/server.js`)

- **Bearer token authentication**: The mobile client attaches `Authorization: Bearer <token>` (configured in **Settings -> Database**) to every request to `/api/sync`, `/api/mysql/test`, `/api/auth/*`, `/api/boms/delete`, and `/api/ai/analyze-label`.
- **No password hashes or MySQL creds on the wire**: Mobile no longer transmits `localUsers` (`passwordHash` lists) or `mysqlConfig` payloads to the bridge.
- **Cleartext HTTP warning**: Settings warns the user whenever `http://` is used with a non-loopback, non-RFC1918 hostname. Use `https://` for any remote/cloud bridge.
- **Standalone bridge (`mobile-app/sync-bridge/server.js`)**:
  - Requires `SYNC_BRIDGE_TOKEN` Bearer / `X-Bridge-Token` auth (`crypto.timingSafeEqual`) on all routes except minimal `GET /api/health`. (If unset, generates an ephemeral random token and logs a warning.)
  - No wildcard CORS (`SYNC_BRIDGE_CORS_ORIGIN` strict single-origin opt-in only).
  - Never returns `passwordHash` / `password_hash`.
  - Reads MySQL settings exclusively from server environment variables (`MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, `MYSQL_SSL=true`); ignores caller-supplied `mysqlConfig` (SSRF defense).
  - Blocks `POST /api/mysql/config` (`403`), disables `multipleStatements`, validates registration (`400` short/invalid, `403` `admin`, `409` duplicate), and rate-limits `/api/auth/login` (`429`).
  - Pins `mysql2: "^3.25.0"` (fixes `GHSA-f763-mv98-7rv9`).

---

## 5. External URLs & Spreadsheets (`BottomSlideSheet.tsx`, `spreadsheetService.ts`)

- **URL scheme validation**: `BottomSlideSheet.tsx` parses `datasheetUrl` with `new URL()` and allows only `http:` and `https:` before calling `Linking.openURL()`, blocking `intent://`, `file://`, `tel:`, `sms:`, and custom deep links.
- **Spreadsheet hardening**:
  - Upgraded `xlsx` from vulnerable `0.18.5` to patched SheetJS `0.20.3`.
  - Rejects legacy binary `.xls` files and enforces a 15 MB upload size cap.
  - Neutralizes formula injection (`=`, `+`, `-`, `@`, tab, CR) on exported string cells.
