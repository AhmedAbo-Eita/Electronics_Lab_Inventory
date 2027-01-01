/**
 * ============================================================================
 * Mobile Sync Bridge HTTP Client (Hardened)
 * ============================================================================
 * Communicates with the Desktop or Standalone Sync Bridge using Bearer token
 * authentication (`Authorization: Bearer <token>`).
 *
 * Security controls:
 *   - `bridgeToken` and `password` are persisted in `secureStorage` (Android
 *     Keystore / iOS Keychain) rather than plaintext `AsyncStorage`. Legacy
 *     plaintext values found in `AsyncStorage` are migrated automatically.
 *   - Never transmits local user `passwordHash` lists (`getAllUsers(true)`) or
 *     MySQL credentials over the Sync Bridge; the server owns MySQL config.
 *   - Flags non-local cleartext `http://` URLs via `isInsecureRemoteHttpUrl`.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as sqliteService from '../database/sqliteService';
import { AuditLogEntry, InventoryComponent, MySqlSyncConfig, SavedBomProject } from '../types/models';
import { getSecureItem, setSecureItem } from './secureStorage';

const MYSQL_CONFIG_STORAGE_KEY = 'lab_inv_mysql_config_v1';
const SECURE_BRIDGE_TOKEN_KEY = 'lab_inv_bridge_token';
const SECURE_MYSQL_PASSWORD_KEY = 'lab_inv_mysql_password';

export const DEFAULT_MYSQL_CONFIG: MySqlSyncConfig = {
  enabled: false,
  bridgeUrl: 'http://192.168.1.100:47820',
  bridgeToken: '',
  host: 'localhost',
  port: 3306,
  database: 'lab_inventory_db',
  user: 'root',
  password: '',
  lastSyncTime: 'Never',
};

let cachedConfig: MySqlSyncConfig | null = null;

/**
 * Normalizes a Sync Bridge URL (ensures scheme and strips trailing slashes).
 *
 * @param url Raw user-entered URL.
 */
export function normalizeBridgeUrl(url: string): string {
  let clean = String(url || '').trim().replace(/\/+$/, '');
  if (!clean) return 'http://192.168.1.100:47820';
  if (!/^https?:\/\//i.test(clean)) {
    clean = `http://${clean}`;
  }
  return clean;
}

/**
 * Returns `true` when a URL uses cleartext `http://` to reach a non-loopback,
 * non-RFC1918 host so the UI can warn the user to switch to `https://`.
 *
 * @param url Candidate Sync Bridge URL.
 */
export function isInsecureRemoteHttpUrl(url: string): boolean {
  const normalized = normalizeBridgeUrl(url);
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
    // Allow private LAN ranges silently as local-network notice, flag public hosts
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Loads non-secret sync configuration from `AsyncStorage` and secrets
 * (`bridgeToken`, `password`) from OS Keystore via `secureStorage`.
 * Transparently migrates legacy plaintext `password` out of `AsyncStorage`.
 */
export async function loadMySqlConfig(): Promise<MySqlSyncConfig> {
  if (cachedConfig) return { ...cachedConfig };
  try {
    const raw = await AsyncStorage.getItem(MYSQL_CONFIG_STORAGE_KEY);
    const storedToken = (await getSecureItem(SECURE_BRIDGE_TOKEN_KEY)) || '';
    let storedPassword = (await getSecureItem(SECURE_MYSQL_PASSWORD_KEY)) || '';

    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MySqlSyncConfig>;

      // One-time migration: move legacy plaintext password from AsyncStorage to SecureStore
      if (!storedPassword && parsed.password) {
        storedPassword = String(parsed.password);
        await setSecureItem(SECURE_MYSQL_PASSWORD_KEY, storedPassword);
        const scrubbed = { ...parsed };
        delete scrubbed.password;
        delete scrubbed.bridgeToken;
        await AsyncStorage.setItem(MYSQL_CONFIG_STORAGE_KEY, JSON.stringify(scrubbed));
      }

      cachedConfig = {
        enabled: Boolean(parsed.enabled ?? DEFAULT_MYSQL_CONFIG.enabled),
        bridgeUrl: normalizeBridgeUrl(parsed.bridgeUrl || DEFAULT_MYSQL_CONFIG.bridgeUrl),
        bridgeToken: storedToken,
        host: String(parsed.host ?? DEFAULT_MYSQL_CONFIG.host),
        port: Number(parsed.port) || 3306,
        database: String(parsed.database ?? DEFAULT_MYSQL_CONFIG.database),
        user: String(parsed.user ?? DEFAULT_MYSQL_CONFIG.user),
        password: storedPassword,
        lastSyncTime: parsed.lastSyncTime ?? DEFAULT_MYSQL_CONFIG.lastSyncTime,
      };
      return { ...cachedConfig };
    }

    cachedConfig = { ...DEFAULT_MYSQL_CONFIG, bridgeToken: storedToken, password: storedPassword };
    return { ...cachedConfig };
  } catch {}
  cachedConfig = { ...DEFAULT_MYSQL_CONFIG };
  return { ...cachedConfig };
}

/**
 * Persists sync configuration, storing `bridgeToken` and `password` strictly
 * inside `secureStorage` (never written to plaintext `AsyncStorage`).
 *
 * @param next Partial configuration updates.
 */
export async function saveMySqlConfig(next: Partial<MySqlSyncConfig>): Promise<MySqlSyncConfig> {
  const current = await loadMySqlConfig();
  cachedConfig = {
    ...current,
    ...next,
    port: Number(next.port ?? current.port) || 3306,
    bridgeUrl: normalizeBridgeUrl(next.bridgeUrl ?? current.bridgeUrl),
    bridgeToken: String(next.bridgeToken ?? current.bridgeToken ?? '').trim(),
    password: String(next.password ?? current.password ?? ''),
  };

  try {
    await setSecureItem(SECURE_BRIDGE_TOKEN_KEY, cachedConfig.bridgeToken);
    await setSecureItem(SECURE_MYSQL_PASSWORD_KEY, cachedConfig.password);

    // Store only non-secret fields in AsyncStorage
    const nonSecret = {
      enabled: cachedConfig.enabled,
      bridgeUrl: cachedConfig.bridgeUrl,
      host: cachedConfig.host,
      port: cachedConfig.port,
      database: cachedConfig.database,
      user: cachedConfig.user,
      lastSyncTime: cachedConfig.lastSyncTime,
    };
    await AsyncStorage.setItem(MYSQL_CONFIG_STORAGE_KEY, JSON.stringify(nonSecret));
  } catch {}

  return { ...cachedConfig };
}

/**
 * Builds authenticated HTTP headers (`Authorization: Bearer <token>`) for
 * Sync Bridge requests.
 *
 * @param tokenOverride Optional unsaved token entered in the Settings form.
 */
export async function getBridgeAuthHeaders(tokenOverride?: string): Promise<Record<string, string>> {
  const token =
    tokenOverride !== undefined
      ? String(tokenOverride).trim()
      : (await loadMySqlConfig()).bridgeToken.trim();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 9000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks the minimal unauthenticated `/api/health` liveness endpoint.
 *
 * @param bridgeUrlOverride Optional URL override from Settings UI.
 */
export async function checkBridgeHealth(bridgeUrlOverride?: string): Promise<{
  ok: boolean;
  message: string;
  authRequired?: boolean;
}> {
  const cfg = await loadMySqlConfig();
  const baseUrl = normalizeBridgeUrl(bridgeUrlOverride || cfg.bridgeUrl);
  try {
    const res = await fetchWithTimeout(`${baseUrl}/api/health`, { method: 'GET' }, 5000);
    const data = await res.json();
    if (res.ok && data.ok) {
      const authNote = data.authRequired ? ' (Bearer token required)' : '';
      return {
        ok: true,
        message: `Sync Bridge online (${data.service || 'ready'})${authNote}`,
        authRequired: Boolean(data.authRequired),
      };
    }
    return { ok: false, message: data.error || 'Bridge returned an error.' };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.name === 'AbortError' ? 'Sync Bridge request timed out.' : `Cannot reach Sync Bridge at ${baseUrl}`,
    };
  }
}

/**
 * Tests the Sync Bridge host's configured MySQL connection.
 * Security: sends only the bearer token — MySQL credentials are held on the host.
 *
 * @param customConfig Optional bridge URL/token override from the Settings form.
 */
export async function testMySqlConnection(customConfig?: Partial<MySqlSyncConfig>): Promise<{
  online: boolean;
  message: string;
}> {
  const saved = await loadMySqlConfig();
  const baseUrl = normalizeBridgeUrl(customConfig?.bridgeUrl ?? saved.bridgeUrl);
  const headers = await getBridgeAuthHeaders(customConfig?.bridgeToken);

  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/mysql/test`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      },
      8000
    );
    const data = await res.json();
    if (res.status === 401) {
      return { online: false, message: 'Unauthorized: Check your Bridge Pairing Token.' };
    }
    return {
      online: Boolean(data.online),
      message: data.message || (data.online ? 'Connected to MySQL!' : 'Connection failed.'),
    };
  } catch (err: any) {
    return {
      online: false,
      message: `Bridge unreachable (${baseUrl}): ${err?.message || 'Network error'}`,
    };
  }
}

/**
 * Synchronizes inventory, saved BOMs, and audit history with the authenticated
 * Sync Bridge.
 *
 * Security: does NOT transmit local `passwordHash` lists or MySQL credentials
 * over the network; account creation goes through `/api/auth/register`.
 */
export async function syncWithRemote(
  localComponents: InventoryComponent[],
  mode: 'merge' | 'push' | 'pull' = 'merge'
): Promise<{
  ok: boolean;
  message: string;
  mergedComponents?: InventoryComponent[];
  boms?: SavedBomProject[];
  auditLogs?: AuditLogEntry[];
  lastSyncTime?: string;
}> {
  const cfg = await loadMySqlConfig();
  if (!cfg.enabled) {
    return { ok: false, message: 'Database synchronization is disabled in Settings.' };
  }

  const baseUrl = normalizeBridgeUrl(cfg.bridgeUrl);
  const headers = await getBridgeAuthHeaders(cfg.bridgeToken);
  try {
    const localBoms = await sqliteService.getAllSavedBomsWithItems();
    const localLogs = await sqliteService.getAuditLogs({ limit: 500 });

    const res = await fetchWithTimeout(
      `${baseUrl}/api/sync`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode,
          components: localComponents,
          boms: localBoms,
          auditLogs: localLogs,
        }),
      },
      15000
    );

    const data = await res.json();
    if (res.status === 401) {
      return { ok: false, message: 'Unauthorized: Verify your Bridge Pairing Token in Settings -> Database.' };
    }
    if (!res.ok || !data.ok) {
      return { ok: false, message: data.message || data.error || 'Sync failed.' };
    }

    if (Array.isArray(data.mergedComponents)) {
      await sqliteService.saveAllComponents(data.mergedComponents);
    }
    if (Array.isArray(data.boms)) {
      await sqliteService.saveAllBomsWithItems(data.boms);
    }
    if (Array.isArray(data.users)) {
      for (const u of data.users) {
        await sqliteService.saveUserFromRemote(u);
      }
    }
    if (Array.isArray(data.auditLogs)) {
      await sqliteService.saveAuditLogsBatchFromRemote(data.auditLogs);
    }

    const lastSyncTime = data.lastSyncTime || new Date().toLocaleTimeString();
    await saveMySqlConfig({ lastSyncTime });

    return {
      ok: true,
      message: data.message || 'Synchronization complete!',
      mergedComponents: data.mergedComponents,
      boms: data.boms,
      auditLogs: data.auditLogs,
      lastSyncTime,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: `Sync failed (${baseUrl}): ${err?.message || 'Network error'}`,
    };
  }
}

/**
 * Deletes a saved BOM project via the authenticated Sync Bridge.
 *
 * @param name Project name to delete.
 */
export async function deleteRemoteBom(name: string): Promise<void> {
  const cfg = await loadMySqlConfig();
  if (!cfg.enabled) return;
  const baseUrl = normalizeBridgeUrl(cfg.bridgeUrl);
  const headers = await getBridgeAuthHeaders(cfg.bridgeToken);
  try {
    await fetchWithTimeout(
      `${baseUrl}/api/boms/delete`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ name }),
      },
      6000
    );
  } catch {}
}
