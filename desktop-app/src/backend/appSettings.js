/**
 * ============================================================================
 * Application Persistent Settings & Secret Storage Service
 * ============================================================================
 * Manages desktop preferences stored in `data/app_settings.json`:
 *   - UI theme preference (`system`, `dark`, `light`)
 *   - Windows startup behavior (`openAtLogin`)
 *   - Auto-login state (`autoLogin`, `autoLoginUsername`)
 *   - Automatic update checking on startup (`checkUpdatesOnStartup`)
 *   - Opt-in Mobile Sync Bridge state (`syncBridgeEnabled`)
 *   - Mobile Sync Bridge pairing token (`syncBridgeToken`), encrypted at rest
 *     with Electron `safeStorage` (Windows DPAPI) when available.
 *
 * Designed to remain compatible with headless Node.js execution (used by
 * `standaloneSyncServer.js`) where Electron's `app` and `safeStorage` modules
 * are unavailable.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SAFE_PREFIX = 'safe:';

/**
 * Lazily retrieves Electron's `app` module when running inside Electron.
 *
 * @returns {Electron.App | null}
 */
function getElectronApp() {
  try {
    const electron = require('electron');
    return electron && electron.app ? electron.app : null;
  } catch {
    return null;
  }
}

/**
 * Lazily retrieves Electron's `safeStorage` module if encryption is available.
 *
 * @returns {Electron.SafeStorage | null}
 */
function getSafeStorage() {
  try {
    const electron = require('electron');
    if (electron && electron.safeStorage && typeof electron.safeStorage.isEncryptionAvailable === 'function') {
      if (electron.safeStorage.isEncryptionAvailable()) {
        return electron.safeStorage;
      }
    }
  } catch {
    // Running headless in plain Node.js
  }
  return null;
}

/**
 * Encrypts a secret string using Electron `safeStorage` (DPAPI on Windows).
 * Falls back to plaintext when running headless without `safeStorage`.
 *
 * @param {string} plainText Secret value to protect.
 * @returns {string} Encoded secret (`safe:<base64>`) or raw plaintext fallback.
 */
function encryptSecret(plainText) {
  const value = String(plainText || '');
  if (!value) return '';
  const safeStorage = getSafeStorage();
  if (safeStorage) {
    try {
      const encrypted = safeStorage.encryptString(value);
      return SAFE_PREFIX + encrypted.toString('base64');
    } catch (err) {
      console.warn('[AppSettings] safeStorage encryption failed, falling back to plaintext:', err.message);
    }
  }
  return value;
}

/**
 * Decrypts a secret string previously protected by `encryptSecret`.
 * Transparently passes through legacy or headless plaintext values.
 *
 * @param {string} storedValue Value read from disk.
 * @returns {string} Decrypted plaintext secret, or empty string if decryption fails.
 */
function decryptSecret(storedValue) {
  const raw = String(storedValue || '');
  if (!raw) return '';
  if (!raw.startsWith(SAFE_PREFIX)) {
    return raw;
  }
  const safeStorage = getSafeStorage();
  if (!safeStorage) {
    console.warn('[AppSettings] Encrypted secret present, but safeStorage is unavailable in this runtime.');
    return '';
  }
  try {
    const buf = Buffer.from(raw.slice(SAFE_PREFIX.length), 'base64');
    return safeStorage.decryptString(buf);
  } catch (err) {
    console.warn('[AppSettings] Failed to decrypt stored secret:', err.message);
    return '';
  }
}

/**
 * Resolves the persistent `app_settings.json` path across packaged, portable,
 * development, and headless standalone environments.
 *
 * @returns {string} Absolute path to `app_settings.json`.
 */
function getSettingsFilePath() {
  const app = getElectronApp();
  let baseDir;
  if (app && app.isPackaged) {
    if (process.env.PORTABLE_EXECUTABLE_DIR) {
      baseDir = process.env.PORTABLE_EXECUTABLE_DIR;
    } else {
      baseDir = path.dirname(process.execPath);
    }
  } else if (app && typeof app.getAppPath === 'function') {
    baseDir = app.getAppPath();
  } else {
    baseDir = path.resolve(__dirname, '../..');
  }

  const dataDir = path.join(baseDir, 'data');
  if (!fs.existsSync(dataDir)) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
    } catch {
      if (app && typeof app.getPath === 'function') {
        return path.join(app.getPath('userData'), 'app_settings.json');
      }
      return path.join(baseDir, 'app_settings.json');
    }
  }
  return path.join(dataDir, 'app_settings.json');
}

const DEFAULT_SETTINGS = {
  theme: 'system',
  openAtLogin: false,
  autoLogin: false,
  autoLoginUsername: '',
  checkUpdatesOnStartup: true,
  lastUpdateCheck: null,
  syncBridgeEnabled: false,
  syncBridgeToken: ''
};

let cachedSettings = null;

/**
 * Loads application settings from disk (cached after first read), falling back
 * to `DEFAULT_SETTINGS` if the file does not exist or cannot be parsed.
 *
 * @returns {Object} Shallow copy of current settings.
 */
function loadSettings() {
  if (cachedSettings) return { ...cachedSettings };
  const filePath = getSettingsFilePath();
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      cachedSettings = { ...DEFAULT_SETTINGS, ...parsed };
      return { ...cachedSettings };
    }
  } catch (err) {
    console.warn('[AppSettings] Failed to read settings, falling back to defaults:', err.message);
  }
  cachedSettings = { ...DEFAULT_SETTINGS };
  return { ...cachedSettings };
}

/**
 * Merges and persists updated settings to `data/app_settings.json`.
 *
 * @param {Object} [newSettings={}] Partial settings object to merge.
 * @returns {{ ok: boolean, settings: Object, error?: string }}
 */
function saveSettings(newSettings = {}) {
  const current = loadSettings();
  cachedSettings = { ...current, ...newSettings };
  const filePath = getSettingsFilePath();
  try {
    fs.writeFileSync(filePath, JSON.stringify(cachedSettings, null, 2), 'utf-8');
    return { ok: true, settings: { ...cachedSettings } };
  } catch (err) {
    console.error('[AppSettings] Failed to save settings to disk:', err.message);
    return { ok: false, error: err.message, settings: { ...cachedSettings } };
  }
}

/**
 * Returns the active Mobile Sync Bridge pairing token (decrypted in memory).
 * Generates and persists a new cryptographically random 256-bit hex token on
 * first use. Protected with `safeStorage` when available.
 *
 * @returns {string} Plaintext bearer token for the Sync Bridge.
 */
function getOrCreateBridgeToken() {
  const settings = loadSettings();
  const existing = decryptSecret(settings.syncBridgeToken);
  if (existing && existing.length >= 32) {
    return existing;
  }
  return rotateBridgeToken();
}

/**
 * Generates and persists a brand-new 256-bit Mobile Sync Bridge pairing token,
 * immediately invalidating any previously issued token.
 *
 * @returns {string} The newly generated plaintext bearer token.
 */
function rotateBridgeToken() {
  const newToken = crypto.randomBytes(32).toString('hex');
  const stored = encryptSecret(newToken);
  saveSettings({ syncBridgeToken: stored });
  return newToken;
}

/**
 * Queries Windows auto-start registration via Electron's `loginItemSettings`.
 *
 * @returns {{ openAtLogin: boolean }}
 */
function getAutoStart() {
  const app = getElectronApp();
  if (!app) return { openAtLogin: false };
  try {
    const loginItem = app.getLoginItemSettings();
    return { openAtLogin: Boolean(loginItem.openAtLogin) };
  } catch (err) {
    console.warn('[AppSettings] Error checking login item settings:', err.message);
    return { openAtLogin: false };
  }
}

/**
 * Configures Windows auto-start via Electron's `loginItemSettings` and persists
 * the preference locally.
 *
 * @param {boolean} openAtLogin Whether to launch automatically at OS login.
 * @returns {{ ok: boolean, openAtLogin: boolean }}
 */
function setAutoStart(openAtLogin) {
  const shouldOpen = Boolean(openAtLogin);
  const app = getElectronApp();
  if (app) {
    try {
      app.setLoginItemSettings({
        openAtLogin: shouldOpen,
        path: process.execPath,
        args: []
      });
    } catch (err) {
      console.warn('[AppSettings] Error setting login item settings:', err.message);
    }
  }
  saveSettings({ openAtLogin: shouldOpen });
  return { ok: true, openAtLogin: shouldOpen };
}

module.exports = {
  loadSettings,
  saveSettings,
  getOrCreateBridgeToken,
  rotateBridgeToken,
  encryptSecret,
  decryptSecret,
  getAutoStart,
  setAutoStart
};
