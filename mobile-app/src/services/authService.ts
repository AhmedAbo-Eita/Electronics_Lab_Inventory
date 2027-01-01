import AsyncStorage from '@react-native-async-storage/async-storage';
import * as scryptJs from 'scrypt-js';
import * as sqliteService from '../database/sqliteService';
import { AppPreferences, UserAccount } from '../types/models';
import { loadMySqlConfig, normalizeBridgeUrl } from './syncService';

const PREFS_STORAGE_KEY = 'lab_inv_app_prefs_v1';

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  theme: 'system',
  autoLogin: false,
  autoLoginUsername: '',
  geminiApiKey: '',
  scannerMode: 'hybrid',
};

let currentSessionUser: UserAccount | null = null;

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

function generateSaltHex(byteCount = 16): string {
  const arr = new Uint8Array(byteCount);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < byteCount; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(arr);
}

/**
 * 100% byte-for-byte compatible with desktop-app/src/backend/authService.js
 * (`crypto.scryptSync(String(password), saltHex, 64)` with N=16384, r=8, p=1).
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

export async function loadAppPreferences(): Promise<AppPreferences> {
  try {
    const raw = await AsyncStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_APP_PREFERENCES, ...JSON.parse(raw) };
    }
  } catch {}
  return { ...DEFAULT_APP_PREFERENCES };
}

export async function saveAppPreferences(partial: Partial<AppPreferences>): Promise<AppPreferences> {
  const current = await loadAppPreferences();
  const next = { ...current, ...partial };
  try {
    await AsyncStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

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
  if (cleanPass.length < 4) {
    return { ok: false, error: 'Password must be at least 4 characters long.' };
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

  // Best-effort push to remote Sync Bridge if enabled
  try {
    const cfg = await loadMySqlConfig();
    if (cfg.enabled) {
      const baseUrl = normalizeBridgeUrl(cfg.bridgeUrl);
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: cleanUser,
          email: cleanEmail,
          password: cleanPass,
          passwordHash,
          mysqlConfig: cfg.host ? cfg : null,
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

export async function loginUser(credentials: {
  username: string;
  password: string;
}): Promise<{ ok: boolean; user?: UserAccount; error?: string }> {
  const cleanUser = String(credentials.username || '').trim();
  const cleanPass = String(credentials.password || '');

  if (!cleanUser) return { ok: false, error: 'Please enter your username or email.' };
  if (!cleanPass) return { ok: false, error: 'Please enter your password.' };

  let user = await sqliteService.getUserByUsername(cleanUser);
  if (!user && cleanUser.includes('@')) {
    user = await sqliteService.getUserByEmail(cleanUser);
  }

  // Remote fallback via Sync Bridge if local SQLite does not have account yet
  if (!user) {
    try {
      const cfg = await loadMySqlConfig();
      if (cfg.enabled) {
        const baseUrl = normalizeBridgeUrl(cfg.bridgeUrl);
        const resp = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: cleanUser,
            password: cleanPass,
            mysqlConfig: cfg.host ? cfg : null,
          }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok && data.user) {
          await sqliteService.saveUserFromRemote(data.user);
          user = await sqliteService.getUserByUsername(data.user.username);
        }
      }
    } catch {}
  }

  if (!user) {
    return { ok: false, error: 'Account not found. Check your username or register.' };
  }

  if (!verifyPassword(cleanPass, user.passwordHash)) {
    await sqliteService.updateUserLoginFailure(user.username);
    return { ok: false, error: 'Incorrect password.' };
  }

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
  if (String(params.newPassword || '').length < 4) {
    return { ok: false, error: 'New password must be at least 4 characters long.' };
  }
  const user = await sqliteService.getUserByUsername(currentSessionUser.username);
  if (!user || !verifyPassword(params.currentPassword, user.passwordHash)) {
    return { ok: false, error: 'Current password is incorrect.' };
  }
  const nextHash = hashPassword(params.newPassword);
  await sqliteService.updateUserPassword(user.username, nextHash);
  return { ok: true };
}
