import AsyncStorage from '@react-native-async-storage/async-storage';
import * as sqliteService from '../database/sqliteService';
import { AuditLogEntry, InventoryComponent, MySqlSyncConfig, SavedBomProject } from '../types/models';

const MYSQL_CONFIG_STORAGE_KEY = 'lab_inv_mysql_config_v1';

export const DEFAULT_MYSQL_CONFIG: MySqlSyncConfig = {
  enabled: false,
  bridgeUrl: 'http://192.168.1.100:47820',
  host: 'localhost',
  port: 3306,
  database: 'lab_inventory_db',
  user: 'root',
  password: '',
  lastSyncTime: 'Never',
};

let cachedConfig: MySqlSyncConfig | null = null;

export function normalizeBridgeUrl(url: string): string {
  let clean = String(url || '').trim().replace(/\/+$/, '');
  if (!clean) return 'http://192.168.1.100:47820';
  if (!/^https?:\/\//i.test(clean)) {
    clean = `http://${clean}`;
  }
  return clean;
}

export async function loadMySqlConfig(): Promise<MySqlSyncConfig> {
  if (cachedConfig) return { ...cachedConfig };
  try {
    const raw = await AsyncStorage.getItem(MYSQL_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MySqlSyncConfig>;
      cachedConfig = {
        enabled: Boolean(parsed.enabled ?? DEFAULT_MYSQL_CONFIG.enabled),
        bridgeUrl: normalizeBridgeUrl(parsed.bridgeUrl || DEFAULT_MYSQL_CONFIG.bridgeUrl),
        host: String(parsed.host ?? DEFAULT_MYSQL_CONFIG.host),
        port: Number(parsed.port) || 3306,
        database: String(parsed.database ?? DEFAULT_MYSQL_CONFIG.database),
        user: String(parsed.user ?? DEFAULT_MYSQL_CONFIG.user),
        password: String(parsed.password ?? DEFAULT_MYSQL_CONFIG.password),
        lastSyncTime: parsed.lastSyncTime ?? DEFAULT_MYSQL_CONFIG.lastSyncTime,
      };
      return { ...cachedConfig };
    }
  } catch {}
  cachedConfig = { ...DEFAULT_MYSQL_CONFIG };
  return { ...cachedConfig };
}

export async function saveMySqlConfig(next: Partial<MySqlSyncConfig>): Promise<MySqlSyncConfig> {
  const current = await loadMySqlConfig();
  cachedConfig = {
    ...current,
    ...next,
    port: Number(next.port ?? current.port) || 3306,
    bridgeUrl: normalizeBridgeUrl(next.bridgeUrl ?? current.bridgeUrl),
  };
  try {
    await AsyncStorage.setItem(MYSQL_CONFIG_STORAGE_KEY, JSON.stringify(cachedConfig));
  } catch {}
  return { ...cachedConfig };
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

export async function checkBridgeHealth(bridgeUrlOverride?: string): Promise<{
  ok: boolean;
  message: string;
  mysql?: { enabled: boolean; host: string; database: string; lastSyncTime?: string };
}> {
  const cfg = await loadMySqlConfig();
  const baseUrl = normalizeBridgeUrl(bridgeUrlOverride || cfg.bridgeUrl);
  try {
    const res = await fetchWithTimeout(`${baseUrl}/api/health`, { method: 'GET' }, 5000);
    const data = await res.json();
    if (res.ok && data.ok) {
      return {
        ok: true,
        message: `Sync Bridge online (${data.service || 'ready'})`,
        mysql: data.mysql,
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

export async function testMySqlConnection(customConfig?: Partial<MySqlSyncConfig>): Promise<{
  online: boolean;
  message: string;
}> {
  const saved = await loadMySqlConfig();
  const cfg = { ...saved, ...customConfig };
  const baseUrl = normalizeBridgeUrl(cfg.bridgeUrl);

  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/mysql/test`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mysqlConfig: {
            enabled: true,
            host: cfg.host,
            port: Number(cfg.port) || 3306,
            database: cfg.database,
            user: cfg.user,
            password: cfg.password,
          },
        }),
      },
      8000
    );
    const data = await res.json();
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
  try {
    const localBoms = await sqliteService.getAllSavedBomsWithItems();
    const localUsers = await sqliteService.getAllUsers(true);
    const localLogs = await sqliteService.getAuditLogs({ limit: 500 });

    const res = await fetchWithTimeout(
      `${baseUrl}/api/sync`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          components: localComponents,
          boms: localBoms,
          users: localUsers,
          auditLogs: localLogs,
          mysqlConfig: cfg.host
            ? {
                enabled: true,
                host: cfg.host,
                port: Number(cfg.port) || 3306,
                database: cfg.database,
                user: cfg.user,
                password: cfg.password,
              }
            : null,
        }),
      },
      15000
    );

    const data = await res.json();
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

export async function deleteRemoteBom(name: string): Promise<void> {
  const cfg = await loadMySqlConfig();
  if (!cfg.enabled) return;
  const baseUrl = normalizeBridgeUrl(cfg.bridgeUrl);
  try {
    await fetchWithTimeout(
      `${baseUrl}/api/boms/delete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          mysqlConfig: cfg.host
            ? {
                enabled: true,
                host: cfg.host,
                port: Number(cfg.port) || 3306,
                database: cfg.database,
                user: cfg.user,
                password: cfg.password,
              }
            : null,
        }),
      },
      6000
    );
  } catch {}
}
