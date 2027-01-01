/**
 * ============================================================================
 * Mobile Authentication, Preferences & RBAC Service (Hardened)
 * ============================================================================
 * Handles local SQLite authentication, optional Sync Bridge login/registration
 * fallback, scrypt hashing (byte-for-byte compatible with Desktop), login rate
 * limiting, and OS-keystore-backed secret preferences.
 *
 * Security controls:
 *   - `geminiApiKey` is persisted in `secureStorage` (Android Keystore / iOS
 *     Keychain), never in plaintext `AsyncStorage`. Legacy keys are migrated.
 *   - Salts are generated exclusively from a CSPRNG (`globalThis.crypto` or
 *     `expo-crypto`) with no `Math.random()` fallback.
 *   - Minimum password length is 8 characters for registration and changes.
 *   - Login is rate-limited (5 failures per 5 min -> 5-min lockout) and uses
 *     generic errors to prevent account enumeration.
 *   - Bridge auth calls attach `Authorization: Bearer <token>` and omit
 *     `passwordHash` and `mysqlConfig` payloads.
 *   - `updateUserPermissions` enforces admin authorization in the service layer.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as scryptJs from 'scrypt-js';
import * as sqliteService from '../database/sqliteService';
import { AppPreferences, UserAccount } from '../types/models';
import { deleteSecureItem, getSecureItem, setSecureItem } from './secureStorage';
import { getBridgeAuthHeaders, loadMySqlConfig, normalizeBridgeUrl } from './syncService';

const PREFS_STORAGE_KEY = 'lab_inv_app_prefs_v1';
const SECURE_GEMINI_API_KEY = 'lab_inv_gemini_api_key';

export const MIN_PASSWORD_LENGTH = 8;
const RATE_LIMIT_MAX_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_LOCKOUT_MS = 5 * 60 * 1000;
const GENERIC_LOGIN_ERROR = 'Invalid username/email or password.';

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  theme: 'system',
  autoLogin: false,
  autoLoginUsername: '',
  geminiApiKey: '',
  scannerMode: 'hybrid',
};

let currentSessionUser: UserAccount | null = null;
const loginAttemptMap = new Map<string, { count: number; firstAttemptAt: number; lockedUntil: number }>();

function checkRateLimit(key: string): { allowed: boolean; retryAfterSeconds?: number } {
  const now = Date.now();
  const entry = loginAttemptMap.get(key);
  if (!entry) return { allowed: true };
  if (entry.lockedUntil > now) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)) };
  }
  if (now - entry.firstAttemptAt > RATE_LIMIT_WINDOW_MS || entry.lockedUntil > 0) {
    loginAttemptMap.delete(key);
  }
  return { allowed: true };
}

function recordFailedLogin(key: string): void {
  const now = Date.now();
  const entry = loginAttemptMap.get(key);
  if (!entry || now - entry.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
    loginAttemptMap.set(key, { count: 1, firstAttemptAt: now, lockedUntil: 0 });
    return;
  }
  entry.count += 1;
  if (entry.count >= RATE_LIMIT_MAX_ATTEMPTS) {
    entry.lockedUntil = now + RATE_LIMIT_LOCKOUT_MS;
  }
}

function clearRateLimit(key: string): void {
  loginAttemptMap.delete(key);
}

function utf8ToBytes(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const encoded = unescape(encodeURIComponent(str));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) {
    out[i] = encoded.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Generates a cryptographically secure random hex salt using Web Crypto or
 * `expo-crypto`. Throws rather than falling back to insecure `Math.random()`.
 *
 * @param byteCount Number of random bytes (default: 16).
 */
function generateSaltHex(byteCount = 16): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const arr = new Uint8Array(byteCount);
    globalThis.crypto.getRandomValues(arr);
    return bytesToHex(arr);
  }
  const expoBytes = Crypto.getRandomBytes(byteCount);
  if (expoBytes && expoBytes.length === byteCount) {
    return bytesToHex(expoBytes);
  }
  throw new Error('Cryptographically secure random generator is unavailable.');
}

/**
 * Byte-for-byte compatible with `desktop-app/src/backend/authService.js`
 * (`crypto.scryptSync(String(password), saltHex, 64)` with N=16384, r=8, p=1).
 *
 * @param password Plaintext password.
 */
export function hashPassword(password: string): string {
  const saltHex = generateSaltHex(16);
  const derived = scryptJs.syncScrypt(
    utf8ToBytes(String(password)),
    utf8ToBytes(saltHex),
    16384,
    8,
    1,
    64
  );
  return `${saltHex}:${bytesToHex(derived)}`;
}

/**
 * Verifies a plaintext password against a stored `<salt>:<hash>` string using
 * constant-time XOR accumulation to resist timing attacks.
 *
 * @param candidatePassword Plaintext candidate.
 * @param storedHash Stored `<salt>:<hash>` string.
 */
export function verifyPassword(candidatePassword: string, storedHash: string): boolean {
  try {
    if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) {
      return false;
    }
    const [saltHex, expectedHex] = storedHash.split(':');
    const derived = scryptJs.syncScrypt(
      utf8ToBytes(String(candidatePassword)),
      utf8ToBytes(saltHex),
      16384,
      8,
      1,
      64
    );
    const derivedHex = bytesToHex(derived);
    if (derivedHex.length !== expectedHex.length) return false;
    let diff = 0;
    for (let i = 0; i < derivedHex.length; i++) {
      diff |= derivedHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
    }
    return diff === 0;
  } catch {
    return false;
  }
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim().toLowerCase());
}

/**
 * Loads non-secret app preferences from `AsyncStorage` and `geminiApiKey` from
 * `secureStorage`. Automatically migrates legacy plaintext API keys.
 */
export async function loadAppPreferences(): Promise<AppPreferences> {
  try {
    const raw = await AsyncStorage.getItem(PREFS_STORAGE_KEY);
    let storedGeminiKey = (await getSecureItem(SECURE_GEMINI_API_KEY)) || '';

    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppPreferences>;

      // One-time migration: move legacy plaintext Gemini API key into SecureStore
      if (!storedGeminiKey && parsed.geminiApiKey) {
        storedGeminiKey = String(parsed.geminiApiKey);
        await setSecureItem(SECURE_GEMINI_API_KEY, storedGeminiKey);
        const scrubbed = { ...parsed };
        delete scrubbed.geminiApiKey;
        await AsyncStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(scrubbed));
      }

      return { ...DEFAULT_APP_PREFERENCES, ...parsed, geminiApiKey: storedGeminiKey };
    }
    return { ...DEFAULT_APP_PREFERENCES, geminiApiKey: storedGeminiKey };
  } catch {}
  return { ...DEFAULT_APP_PREFERENCES };
}

/**
 * Persists app preferences, keeping `geminiApiKey` strictly in `secureStorage`.
 *
 * @param partial Partial preference updates.
 */
export async function saveAppPreferences(partial: Partial<AppPreferences>): Promise<AppPreferences> {
  const current = await loadAppPreferences();
  const next = { ...current, ...partial };
  try {
    if (partial.geminiApiKey !== undefined) {
      const cleanKey = String(partial.geminiApiKey || '').trim();
      if (cleanKey) {
        await setSecureItem(SECURE_GEMINI_API_KEY, cleanKey);
      } else {
        await deleteSecureItem(SECURE_GEMINI_API_KEY);
      }
      next.geminiApiKey = cleanKey;
    }

    // Never persist geminiApiKey in plaintext AsyncStorage
    const nonSecret = {
      theme: next.theme,
      autoLogin: next.autoLogin,
      autoLoginUsername: next.autoLoginUsername,
      scannerMode: next.scannerMode,
    };
    await AsyncStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(nonSecret));
  } catch {}
  return next;
}

/**
 * Seeds the initial `admin` account on first run only; never resets an
 * existing administrator password.
 */
export async function ensureAdminUser(): Promise<void> {
  const existing = await sqliteService.getUserByUsername('admin');
  if (!existing) {
    const passwordHash = hashPassword('1234');
    await sqliteService.createUser({
      username: 'admin',
      email: 'admin@lab.local',
      passwordHash,
      role: 'admin',
      canDeleteAll: 1,
      canModifyInventory: 1,
      canManageDatabase: 1,
    });
  } else if (existing.role !== 'admin' || !existing.canManageDatabase) {
    await sqliteService.saveUserFromRemote({
      ...existing,
      role: 'admin',
      canDeleteAll: true,
      canModifyInventory: true,
      canManageDatabase: true,
    });
  }
}

/**
 * Registers a new user locally and best-effort via the authenticated Sync Bridge.
 * Enforces an 8-character password minimum and never sends `passwordHash` or
 * `mysqlConfig` to the bridge.
 */
export async function registerUser(params: {
  username: string;
  email: string;
  password: string;
}): Promise<{ ok: boolean; user?: UserAccount; error?: string }> {
  const cleanUser = String(params.username || '').trim();
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const cleanPass = String(params.password || '');

  if (cleanUser.length < 3) {
    return { ok: false, error: 'Username must be at least 3 characters long.' };
  }
  if (!isValidEmail(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (cleanPass.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.` };
  }

  const existingUser = await sqliteService.getUserByUsername(cleanUser);
  if (existingUser) {
    return { ok: false, error: `Username '${cleanUser}' is already taken.` };
  }
  const existingEmail = await sqliteService.getUserByEmail(cleanEmail);
  if (existingEmail) {
    return { ok: false, error: `Email '${cleanEmail}' is already registered.` };
  }

  const passwordHash = hashPassword(cleanPass);
  const isRootAdmin = cleanUser.toLowerCase() === 'admin';
  await sqliteService.createUser({
    username: cleanUser,
    email: cleanEmail,
    passwordHash,
    role: isRootAdmin ? 'admin' : 'user',
    canDeleteAll: isRootAdmin ? 1 : 0,
    canModifyInventory: 1,
    canManageDatabase: isRootAdmin ? 1 : 0,
  });

  // Best-effort remote registration via authenticated Sync Bridge (never sends passwordHash)
  try {
    const cfg = await loadMySqlConfig();
    if (cfg.enabled && !isRootAdmin) {
      const baseUrl = normalizeBridgeUrl(cfg.bridgeUrl);
      const headers = await getBridgeAuthHeaders(cfg.bridgeToken);
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          username: cleanUser,
          email: cleanEmail,
          password: cleanPass,
        }),
      });
    }
  } catch {}

  currentSessionUser = {
    username: cleanUser,
    email: cleanEmail,
    role: isRootAdmin ? 'admin' : 'user',
    canDeleteAll: isRootAdmin,
    canModifyInventory: true,
    canManageDatabase: isRootAdmin,
    lastLogin: null,
    lastFailedLogin: null,
  };

  return { ok: true, user: currentSessionUser };
}

/**
 * Authenticates against local SQLite (with rate limiting and generic errors)
 * and falls back to the authenticated Sync Bridge if the account is missing locally.
 */
export async function loginUser(credentials: {
  username: string;
  password: string;
}): Promise<{ ok: boolean; user?: UserAccount; error?: string }> {
  const cleanUser = String(credentials.username || '').trim();
  const cleanPass = String(credentials.password || '');

  if (!cleanUser) return { ok: false, error: 'Please enter your username or email.' };
  if (!cleanPass) return { ok: false, error: 'Please enter your password.' };

  const rateKey = cleanUser.toLowerCase();
  const limitStatus = checkRateLimit(rateKey);
  if (!limitStatus.allowed) {
    const mins = Math.ceil((limitStatus.retryAfterSeconds || 60) / 60);
    return { ok: false, error: `Too many failed login attempts. Please wait about ${mins} minute(s).` };
  }

  let user = await sqliteService.getUserByUsername(cleanUser);
  if (!user && cleanUser.includes('@')) {
    user = await sqliteService.getUserByEmail(cleanUser);
  }

  // Remote fallback via authenticated Sync Bridge if local SQLite does not have account yet
  if (!user) {
    try {
      const cfg = await loadMySqlConfig();
      if (cfg.enabled) {
        const baseUrl = normalizeBridgeUrl(cfg.bridgeUrl);
        const headers = await getBridgeAuthHeaders(cfg.bridgeToken);
        const resp = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            username: cleanUser,
            password: cleanPass,
          }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok && data.user) {
          // Cache user locally with a fresh hash of the verified password
          const verifiedHash = hashPassword(cleanPass);
          await sqliteService.saveUserFromRemote({ ...data.user, passwordHash: verifiedHash });
          user = await sqliteService.getUserByUsername(data.user.username);
        }
      }
    } catch {}
  }

  if (!user || !verifyPassword(cleanPass, user.passwordHash)) {
    recordFailedLogin(rateKey);
    if (user) {
      await sqliteService.updateUserLoginFailure(user.username);
    }
    // Generic error avoids revealing whether the account exists
    return { ok: false, error: GENERIC_LOGIN_ERROR };
  }

  clearRateLimit(rateKey);
  const prevLastLogin = user.lastLogin;
  const prevLastFailed = user.lastFailedLogin;
  await sqliteService.updateUserLoginSuccess(user.username);

  const isRootAdmin = user.username.toLowerCase() === 'admin';
  currentSessionUser = {
    id: user.id,
    username: user.username,
    email: user.email,
    role: isRootAdmin ? 'admin' : user.role || 'user',
    canDeleteAll: isRootAdmin ? true : Boolean(user.canDeleteAll),
    canModifyInventory: isRootAdmin ? true : Boolean(user.canModifyInventory ?? true),
    canManageDatabase: isRootAdmin ? true : Boolean(user.canManageDatabase),
    lastLogin: prevLastLogin,
    lastFailedLogin: prevLastFailed,
  };

  const prefs = await loadAppPreferences();
  if (prefs.autoLogin) {
    await saveAppPreferences({ autoLoginUsername: user.username });
  }

  return { ok: true, user: currentSessionUser };
}

export async function restoreAutoLogin(): Promise<UserAccount | null> {
  if (currentSessionUser) return currentSessionUser;
  const prefs = await loadAppPreferences();
  if (prefs.autoLogin && prefs.autoLoginUsername) {
    const user = await sqliteService.getUserByUsername(prefs.autoLoginUsername);
    if (user) {
      const isRootAdmin = user.username.toLowerCase() === 'admin';
      currentSessionUser = {
        id: user.id,
        username: user.username,
        email: user.email,
        role: isRootAdmin ? 'admin' : user.role || 'user',
        canDeleteAll: isRootAdmin ? true : Boolean(user.canDeleteAll),
        canModifyInventory: isRootAdmin ? true : Boolean(user.canModifyInventory ?? true),
        canManageDatabase: isRootAdmin ? true : Boolean(user.canManageDatabase),
        lastLogin: user.lastLogin,
        lastFailedLogin: user.lastFailedLogin,
      };
      await sqliteService.updateUserLoginSuccess(user.username);
      return currentSessionUser;
    }
  }
  return null;
}

export function getCurrentUserSync(): UserAccount | null {
  return currentSessionUser;
}

export async function logoutUser(): Promise<void> {
  currentSessionUser = null;
  await saveAppPreferences({ autoLogin: false, autoLoginUsername: '' });
}

export async function changeUserEmail(params: {
  newEmail: string;
  currentPassword: string;
}): Promise<{ ok: boolean; user?: UserAccount; error?: string }> {
  if (!currentSessionUser) return { ok: false, error: 'Not signed in.' };
  const cleanEmail = String(params.newEmail || '').trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) return { ok: false, error: 'Invalid email address.' };

  const user = await sqliteService.getUserByUsername(currentSessionUser.username);
  if (!user || !verifyPassword(params.currentPassword, user.passwordHash)) {
    return { ok: false, error: 'Incorrect current password.' };
  }

  await sqliteService.updateUserEmail(user.username, cleanEmail);
  currentSessionUser = { ...currentSessionUser, email: cleanEmail };
  return { ok: true, user: currentSessionUser };
}

export async function changeUserPassword(params: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!currentSessionUser) return { ok: false, error: 'Not signed in.' };
  if (String(params.newPassword || '').length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters long.` };
  }
  const user = await sqliteService.getUserByUsername(currentSessionUser.username);
  if (!user || !verifyPassword(params.currentPassword, user.passwordHash)) {
    return { ok: false, error: 'Current password is incorrect.' };
  }
  const nextHash = hashPassword(params.newPassword);
  await sqliteService.updateUserPassword(user.username, nextHash);
  return { ok: true };
}

/**
 * Admin-gated permission update helper so UI components cannot bypass RBAC.
 *
 * @param targetUsername Account to update.
 * @param perms Updated boolean flags.
 */
export async function updateUserPermissions(
  targetUsername: string,
  perms: { canDeleteAll: boolean; canModifyInventory: boolean; canManageDatabase: boolean }
): Promise<{ ok: boolean; error?: string }> {
  const isAdmin = Boolean(
    currentSessionUser &&
      (currentSessionUser.role === 'admin' || currentSessionUser.username.toLowerCase() === 'admin')
  );
  if (!isAdmin) {
    return { ok: false, error: 'Unauthorized: Only an administrator can modify user permissions.' };
  }
  await sqliteService.updateUserPermissions(targetUsername, perms);
  return { ok: true };
}
