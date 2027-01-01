import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import {
  AuditLogEntry,
  BomItem,
  InventoryComponent,
  SavedBomProject,
  UserAccount,
} from '../types/models';
import { createComponent, getLocalSqlTimestamp } from '../utils/componentHelpers';

export const DEFAULT_STARTER_COMPONENTS: InventoryComponent[] = [
  createComponent({ mpn: '1N4148W-7-F', quantity: 110, type: 'Diode', value: '100V 300mA Fast Switching', footprint: 'SOD-123', location: 'Cabinet D - Bin 03', customerCode: 'DIO-4148', minStock: 25, unitPrice: 0.04, datasheetUrl: 'https://www.diodes.com/assets/Datasheets/ds30104.pdf', supplierPartNo: '1N4148W-7-FDICT-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: '2N2222A', quantity: 50, type: 'Transistor', value: '40V 600mA NPN', footprint: 'SOT-23', location: 'Cabinet B - Bin 05', customerCode: 'BJT-001', minStock: 15, unitPrice: 0.12, supplierPartNo: 'MMBT2222A-TP', supplier: 'Mouser' }),
  createComponent({ mpn: 'AMS1117-3.3', quantity: 45, type: 'IC', value: '3.3V 1A LDO Regulator', footprint: 'SOT-223', location: 'Cabinet A - Bin 04', customerCode: 'REG-003', minStock: 10, unitPrice: 0.25, supplierPartNo: 'AMS1117-3.3CT', supplier: 'LCSC' }),
  createComponent({ mpn: 'AO3400A', quantity: 60, type: 'MOSFET', value: '30V 5.7A N-Channel', footprint: 'SOT-23', location: 'Cabinet B - Bin 02', customerCode: 'MOS-002', minStock: 15, unitPrice: 0.08, supplierPartNo: 'AO3400A', supplier: 'LCSC' }),
  createComponent({ mpn: 'B2B-XH-A(LF)(SN)', quantity: 0, type: 'Connector', value: '2-Pin JST-XH 2.5mm', footprint: 'TH-2P', location: 'Cabinet J - Bin 01', customerCode: 'CON-XH2', minStock: 20, unitPrice: 0.15, supplierPartNo: 'B2B-XH-A', supplier: 'DigiKey' }),
  createComponent({ mpn: 'CH340G', quantity: 8, type: 'IC', value: 'USB to UART Bridge', footprint: 'SOP-16', location: 'Cabinet A - Bin 09', customerCode: 'USB-005', minStock: 10, unitPrice: 0.65, supplierPartNo: 'CH340G-SOIC16', supplier: 'LCSC' }),
  createComponent({ mpn: 'CL10B104KB8NNNC', quantity: 320, type: 'Capacitor', value: '100nF 50V', footprint: '0603', location: 'Rack C - Drawer 01', customerCode: 'CAP-100N', minStock: 100, unitPrice: 0.015, supplierPartNo: '1276-1005-1-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: 'CL21A106KAYNNNE', quantity: 75, type: 'Capacitor', value: '10uF 25V', footprint: '0805', location: 'Rack C - Drawer 04', customerCode: 'CAP-10U', minStock: 25, unitPrice: 0.045, supplierPartNo: '1276-2872-1-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: 'ESP32-WROOM-32E', quantity: 15, type: 'IC', value: 'Wi-Fi + BT SoC Module', footprint: 'SMD-38', location: 'Cabinet A - Bin 02', customerCode: 'MOD-002', minStock: 5, unitPrice: 2.85, datasheetUrl: 'https://www.espressif.com/sites/default/files/documentation/esp32-wroom-32e_esp32-wroom-32ue_datasheet_en.pdf', supplierPartNo: '1965-ESP32-WROOM-32E-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: 'IRFZ44NPBF', quantity: 18, type: 'MOSFET', value: '55V 49A N-Channel', footprint: 'TO-220', location: 'Cabinet B - Bin 01', customerCode: 'MOS-001', minStock: 5, unitPrice: 0.95, supplierPartNo: 'IRFZ44NPBF-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: 'LM358DR', quantity: 32, type: 'IC', value: 'Dual Op-Amp', footprint: 'SOP-8', location: 'Cabinet A - Bin 06', customerCode: 'AMP-004', minStock: 10, unitPrice: 0.22, supplierPartNo: '296-1014-1-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: 'RC0603FR-0710KL', quantity: 250, type: 'Resistor', value: '10k', footprint: '0603', location: 'Rack R - Drawer 01', customerCode: 'RES-10K', minStock: 100, unitPrice: 0.01, supplierPartNo: '311-10.0KHRTR-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: 'RC0603FR-074K7L', quantity: 180, type: 'Resistor', value: '4.7k', footprint: '0603', location: 'Rack R - Drawer 02', customerCode: 'RES-4K7', minStock: 50, unitPrice: 0.01, supplierPartNo: '311-4.70KHRTR-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: 'RC0805FR-07330RL', quantity: 95, type: 'Resistor', value: '330R', footprint: '0805', location: 'Rack R - Drawer 05', customerCode: 'RES-330R', minStock: 30, unitPrice: 0.012, supplierPartNo: '311-330CRTR-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: 'SRN4018-4R7M', quantity: 6, type: 'Inductor', value: '4.7uH 2.5A', footprint: 'SMD', location: 'Cabinet L - Bin 02', customerCode: 'IND-4U7', minStock: 10, unitPrice: 0.42, supplierPartNo: 'SRN4018-4R7MCT-ND', supplier: 'DigiKey' }),
  createComponent({ mpn: 'SS34', quantity: 40, type: 'Diode', value: '40V 3A Schottky', footprint: 'SMA', location: 'Cabinet D - Bin 01', customerCode: 'DIO-SS34', minStock: 15, unitPrice: 0.14, supplierPartNo: 'SS34-TPMSCT-ND', supplier: 'Mouser' }),
  createComponent({ mpn: 'STM32F103C8T6', quantity: 24, type: 'IC', value: '32-bit ARM Cortex-M3 MCU', footprint: 'LQFP-48', location: 'Cabinet A - Bin 01', customerCode: 'MCU-001', minStock: 5, unitPrice: 3.20, datasheetUrl: 'https://www.st.com/resource/en/datasheet/stm32f103c8.pdf', supplierPartNo: '497-6063-ND', supplier: 'DigiKey' }),
];

let dbPromise: Promise<SQLiteDatabase> | null = null;
let initialized = false;

// In-memory fallback exclusively for SSR/web verification if expo-sqlite web worker isn't active
let webFallbackState = {
  components: [...DEFAULT_STARTER_COMPONENTS],
  users: [] as Array<UserAccount & { passwordHash: string }>,
  auditLogs: [] as AuditLogEntry[],
  boms: [] as SavedBomProject[],
  seeded: false,
};

async function getDb(): Promise<SQLiteDatabase | null> {
  if (Platform.OS === 'web') {
    return null;
  }
  if (!dbPromise) {
    dbPromise = openDatabaseAsync('lab_inventory.db');
  }
  const db = await dbPromise;
  if (!initialized) {
    initialized = true;
    await ensureSchema(db);
  }
  return db;
}

async function ensureSchema(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS lab_inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mpn TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      component_type TEXT DEFAULT '',
      value TEXT DEFAULT '',
      footprint TEXT DEFAULT '',
      location TEXT DEFAULT '',
      customer_code TEXT DEFAULT '',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      min_stock INTEGER DEFAULT 10,
      unit_price REAL DEFAULT 0.0,
      datasheet_url TEXT DEFAULT '',
      supplier_part_no TEXT DEFAULT '',
      supplier TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_inventory_mpn ON lab_inventory(mpn);
    CREATE INDEX IF NOT EXISTS idx_inventory_type ON lab_inventory(component_type);

    CREATE TABLE IF NOT EXISTS lab_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT DEFAULT 'user',
      can_delete_all INTEGER DEFAULT 0,
      can_modify_inventory INTEGER DEFAULT 1,
      can_manage_database INTEGER DEFAULT 0,
      last_login DATETIME DEFAULT NULL,
      last_failed_login DATETIME DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_users_username ON lab_users(username);
    CREATE INDEX IF NOT EXISTS idx_users_email ON lab_users(email);

    CREATE TABLE IF NOT EXISTS inventory_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      action_type TEXT NOT NULL,
      mpn TEXT DEFAULT '',
      change_details TEXT NOT NULL,
      changed_at DATETIME NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_changed_at ON inventory_audit_log(changed_at DESC);

    CREATE TABLE IF NOT EXISTS saved_boms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      boards_count INTEGER NOT NULL DEFAULT 1,
      items_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS saved_bom_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bom_id INTEGER NOT NULL,
      mpn TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      component_type TEXT DEFAULT '',
      value TEXT DEFAULT '',
      footprint TEXT DEFAULT '',
      customer_code TEXT DEFAULT '',
      FOREIGN KEY (bom_id) REFERENCES saved_boms(id) ON DELETE CASCADE
    );
  `);

  const countRow = await db.getFirstAsync<{ cnt: number }>('SELECT COUNT(*) as cnt FROM lab_inventory');
  if (!countRow || countRow.cnt === 0) {
    await db.withTransactionAsync(async () => {
      for (const c of DEFAULT_STARTER_COMPONENTS) {
        await db.runAsync(
          `INSERT INTO lab_inventory
            (mpn, quantity, component_type, value, footprint, location, customer_code, updated_at, min_stock, unit_price, datasheet_url, supplier_part_no, supplier)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            c.mpn,
            c.quantity,
            c.type,
            c.value,
            c.footprint,
            c.location,
            c.customerCode,
            getLocalSqlTimestamp(),
            c.minStock,
            c.unitPrice,
            c.datasheetUrl,
            c.supplierPartNo,
            c.supplier,
          ]
        );
      }
    });
  }
}

export async function getAllComponents(): Promise<InventoryComponent[]> {
  const db = await getDb();
  if (!db) return [...webFallbackState.components];
  const rows = await db.getAllAsync<any>(
    `SELECT id, mpn, quantity, component_type, value, footprint, location, customer_code, updated_at, min_stock, unit_price, datasheet_url, supplier_part_no, supplier
     FROM lab_inventory
     ORDER BY mpn COLLATE NOCASE ASC`
  );
  return rows.map((r) =>
    createComponent({
      id: r.id,
      mpn: r.mpn,
      quantity: r.quantity,
      type: r.component_type,
      value: r.value,
      footprint: r.footprint,
      location: r.location,
      customerCode: r.customer_code,
      minStock: r.min_stock,
      unitPrice: r.unit_price,
      datasheetUrl: r.datasheet_url,
      supplierPartNo: r.supplier_part_no,
      supplier: r.supplier,
    })
  );
}

export async function saveAllComponents(components: InventoryComponent[]): Promise<void> {
  const valid = (components || []).map((c) => createComponent(c)).filter((c) => c.mpn !== '');
  const db = await getDb();
  if (!db) {
    webFallbackState.components = valid;
    return;
  }
  const now = getLocalSqlTimestamp();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM lab_inventory');
    for (const c of valid) {
      await db.runAsync(
        `INSERT INTO lab_inventory
          (mpn, quantity, component_type, value, footprint, location, customer_code, updated_at, min_stock, unit_price, datasheet_url, supplier_part_no, supplier)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          c.mpn,
          c.quantity,
          c.type,
          c.value,
          c.footprint,
          c.location,
          c.customerCode,
          now,
          c.minStock,
          c.unitPrice,
          c.datasheetUrl,
          c.supplierPartNo,
          c.supplier,
        ]
      );
    }
  });
}

// ============================================================================
// Users & Permissions
// ============================================================================

function mapUserRow(r: any): UserAccount & { passwordHash: string } {
  return {
    id: r.id,
    username: r.username,
    email: r.email,
    passwordHash: r.password_hash,
    role: r.role || 'user',
    canDeleteAll: Boolean(r.can_delete_all),
    canModifyInventory: Boolean(r.can_modify_inventory ?? 1),
    canManageDatabase: Boolean(r.can_manage_database),
    lastLogin: r.last_login,
    lastFailedLogin: r.last_failed_login,
    createdAt: r.created_at,
  };
}

export async function getUserByUsername(username: string): Promise<(UserAccount & { passwordHash: string }) | null> {
  const clean = String(username || '').trim();
  if (!clean) return null;
  const db = await getDb();
  if (!db) {
    return webFallbackState.users.find((u) => u.username.toLowerCase() === clean.toLowerCase()) || null;
  }
  const row = await db.getFirstAsync<any>('SELECT * FROM lab_users WHERE username = ? COLLATE NOCASE LIMIT 1', [clean]);
  return row ? mapUserRow(row) : null;
}

export async function getUserByEmail(email: string): Promise<(UserAccount & { passwordHash: string }) | null> {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return null;
  const db = await getDb();
  if (!db) {
    return webFallbackState.users.find((u) => u.email.toLowerCase() === clean) || null;
  }
  const row = await db.getFirstAsync<any>('SELECT * FROM lab_users WHERE email = ? COLLATE NOCASE LIMIT 1', [clean]);
  return row ? mapUserRow(row) : null;
}

export async function createUser(user: {
  username: string;
  email: string;
  passwordHash: string;
  role: string;
  canDeleteAll: number;
  canModifyInventory: number;
  canManageDatabase: number;
}): Promise<void> {
  const db = await getDb();
  if (!db) {
    webFallbackState.users.push({
      id: webFallbackState.users.length + 1,
      username: user.username,
      email: user.email,
      passwordHash: user.passwordHash,
      role: user.role,
      canDeleteAll: Boolean(user.canDeleteAll),
      canModifyInventory: Boolean(user.canModifyInventory),
      canManageDatabase: Boolean(user.canManageDatabase),
      lastLogin: null,
      lastFailedLogin: null,
    });
    return;
  }
  await db.runAsync(
    `INSERT INTO lab_users
      (username, email, password_hash, role, can_delete_all, can_modify_inventory, can_manage_database, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      user.username,
      user.email,
      user.passwordHash,
      user.role,
      user.canDeleteAll,
      user.canModifyInventory,
      user.canManageDatabase,
      getLocalSqlTimestamp(),
    ]
  );
}

export async function saveUserFromRemote(u: any): Promise<void> {
  if (!u || !u.username) return;
  const db = await getDb();
  const isRootAdmin = String(u.username).toLowerCase() === 'admin';
  const role = isRootAdmin ? 'admin' : u.role || 'user';
  const canDeleteAll = isRootAdmin ? 1 : u.canDeleteAll || u.can_delete_all ? 1 : 0;
  const canModifyInventory = isRootAdmin ? 1 : u.canModifyInventory !== undefined ? (u.canModifyInventory ? 1 : 0) : 1;
  const canManageDatabase = isRootAdmin ? 1 : u.canManageDatabase || u.can_manage_database ? 1 : 0;
  const hash = u.passwordHash || u.password_hash || '';

  if (!db) {
    const idx = webFallbackState.users.findIndex((x) => x.username.toLowerCase() === String(u.username).toLowerCase());
    const item = {
      id: idx >= 0 ? webFallbackState.users[idx].id : webFallbackState.users.length + 1,
      username: u.username,
      email: u.email || `${u.username}@lab.local`,
      passwordHash: hash,
      role,
      canDeleteAll: Boolean(canDeleteAll),
      canModifyInventory: Boolean(canModifyInventory),
      canManageDatabase: Boolean(canManageDatabase),
    };
    if (idx >= 0) webFallbackState.users[idx] = item;
    else webFallbackState.users.push(item);
    return;
  }

  const existing = await getUserByUsername(u.username);
  if (existing) {
    await db.runAsync(
      `UPDATE lab_users SET
        email = ?,
        password_hash = CASE WHEN ? != '' THEN ? ELSE password_hash END,
        role = ?,
        can_delete_all = ?,
        can_modify_inventory = ?,
        can_manage_database = ?
       WHERE username = ? COLLATE NOCASE`,
      [u.email || existing.email, hash, hash, role, canDeleteAll, canModifyInventory, canManageDatabase, u.username]
    );
  } else {
    await db.runAsync(
      `INSERT INTO lab_users (username, email, password_hash, role, can_delete_all, can_modify_inventory, can_manage_database, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [u.username, u.email || `${u.username}@lab.local`, hash, role, canDeleteAll, canModifyInventory, canManageDatabase, getLocalSqlTimestamp()]
    );
  }
}

export async function getAllUsers(includeHashes = false): Promise<UserAccount[]> {
  const db = await getDb();
  if (!db) {
    return webFallbackState.users.map((u) => ({
      ...u,
      passwordHash: includeHashes ? u.passwordHash : undefined,
    }));
  }
  const rows = await db.getAllAsync<any>('SELECT * FROM lab_users ORDER BY id ASC');
  return rows.map((r) => {
    const mapped = mapUserRow(r);
    if (!includeHashes) delete (mapped as any).passwordHash;
    return mapped;
  });
}

export async function updateUserEmail(username: string, newEmail: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    const u = webFallbackState.users.find((x) => x.username.toLowerCase() === username.toLowerCase());
    if (u) u.email = newEmail;
    return;
  }
  await db.runAsync('UPDATE lab_users SET email = ? WHERE username = ? COLLATE NOCASE', [newEmail, username]);
}

export async function updateUserPassword(username: string, newHash: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    const u = webFallbackState.users.find((x) => x.username.toLowerCase() === username.toLowerCase());
    if (u) u.passwordHash = newHash;
    return;
  }
  await db.runAsync('UPDATE lab_users SET password_hash = ? WHERE username = ? COLLATE NOCASE', [newHash, username]);
}

export async function updateUserLoginSuccess(username: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.runAsync('UPDATE lab_users SET last_login = ? WHERE username = ? COLLATE NOCASE', [getLocalSqlTimestamp(), username]);
}

export async function updateUserLoginFailure(username: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.runAsync('UPDATE lab_users SET last_failed_login = ? WHERE username = ? COLLATE NOCASE', [getLocalSqlTimestamp(), username]);
}

export async function updateUserPermissions(
  targetUsername: string,
  perms: { canDeleteAll: boolean; canModifyInventory: boolean; canManageDatabase: boolean }
): Promise<void> {
  const db = await getDb();
  if (!db) {
    const u = webFallbackState.users.find((x) => x.username.toLowerCase() === targetUsername.toLowerCase());
    if (u) {
      u.canDeleteAll = perms.canDeleteAll;
      u.canModifyInventory = perms.canModifyInventory;
      u.canManageDatabase = perms.canManageDatabase;
    }
    return;
  }
  await db.runAsync(
    `UPDATE lab_users SET can_delete_all = ?, can_modify_inventory = ?, can_manage_database = ? WHERE username = ? COLLATE NOCASE`,
    [perms.canDeleteAll ? 1 : 0, perms.canModifyInventory ? 1 : 0, perms.canManageDatabase ? 1 : 0, targetUsername]
  );
}

// ============================================================================
// Audit Logs
// ============================================================================

export async function insertAuditLog(entry: {
  username: string;
  actionType: string;
  mpn: string;
  changeDetails: string;
  changedAt?: string;
}): Promise<void> {
  const changedAt = entry.changedAt || getLocalSqlTimestamp();
  const db = await getDb();
  if (!db) {
    webFallbackState.auditLogs.unshift({
      id: webFallbackState.auditLogs.length + 1,
      username: entry.username,
      actionType: entry.actionType,
      mpn: entry.mpn,
      changeDetails: entry.changeDetails,
      changedAt,
    });
    return;
  }
  await db.runAsync(
    'INSERT INTO inventory_audit_log (username, action_type, mpn, change_details, changed_at) VALUES (?, ?, ?, ?, ?)',
    [entry.username, entry.actionType, entry.mpn, entry.changeDetails, changedAt]
  );
}

export async function getAuditLogs(options: {
  limit?: number;
  search?: string;
  action?: string;
} = {}): Promise<AuditLogEntry[]> {
  const limit = options.limit || 250;
  const search = String(options.search || '').trim().toLowerCase();
  const action = String(options.action || '').trim().toUpperCase();

  const db = await getDb();
  if (!db) {
    return webFallbackState.auditLogs
      .filter((r) => {
        if (action && r.actionType.toUpperCase() !== action) return false;
        if (search) {
          return (
            r.username.toLowerCase().includes(search) ||
            r.mpn.toLowerCase().includes(search) ||
            r.changeDetails.toLowerCase().includes(search)
          );
        }
        return true;
      })
      .slice(0, limit);
  }

  let sql = 'SELECT id, username, action_type, mpn, change_details, changed_at FROM inventory_audit_log WHERE 1=1';
  const params: any[] = [];
  if (action) {
    sql += ' AND UPPER(action_type) = ?';
    params.push(action);
  }
  if (search) {
    sql += ' AND (LOWER(username) LIKE ? OR LOWER(mpn) LIKE ? OR LOWER(change_details) LIKE ? OR LOWER(action_type) LIKE ?)';
    const pattern = `%${search}%`;
    params.push(pattern, pattern, pattern, pattern);
  }
  sql += ' ORDER BY id DESC LIMIT ?';
  params.push(limit);

  const rows = await db.getAllAsync<any>(sql, params);
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    actionType: r.action_type,
    mpn: r.mpn || '',
    changeDetails: r.change_details || '',
    changedAt: r.changed_at || '',
  }));
}

export async function saveAuditLogsBatchFromRemote(records: AuditLogEntry[]): Promise<void> {
  if (!Array.isArray(records) || records.length === 0) return;
  const db = await getDb();
  if (!db) {
    webFallbackState.auditLogs = records.slice(0, 500);
    return;
  }
  const existing = await getAuditLogs({ limit: 1000 });
  const existingKeys = new Set(
    existing.map((r) => `${r.username.trim()}|${r.actionType.toUpperCase()}|${r.mpn.trim()}|${r.changeDetails.trim()}`)
  );
  await db.withTransactionAsync(async () => {
    for (const r of records) {
      const key = `${String(r.username || 'Admin').trim()}|${String(r.actionType || '').toUpperCase()}|${String(r.mpn || '').trim()}|${String(r.changeDetails || '').trim()}`;
      if (!existingKeys.has(key)) {
        existingKeys.add(key);
        await db.runAsync(
          'INSERT INTO inventory_audit_log (username, action_type, mpn, change_details, changed_at) VALUES (?, ?, ?, ?, ?)',
          [r.username || 'Admin', String(r.actionType || 'UNKNOWN').toUpperCase(), r.mpn || '', r.changeDetails || '', r.changedAt || getLocalSqlTimestamp()]
        );
      }
    }
  });
}

// ============================================================================
// Saved BOM Projects
// ============================================================================

export async function saveBomProject(payload: {
  name: string;
  boardsCount: number;
  items: BomItem[];
  username: string;
}): Promise<SavedBomProject> {
  const cleanName = String(payload.name || '').trim();
  const count = Math.max(1, Number(payload.boardsCount) || 1);
  const items = (payload.items || []).filter((it) => it && String(it.mpn || '').trim() !== '');
  const now = getLocalSqlTimestamp();
  const author = String(payload.username || 'Admin').trim();

  const db = await getDb();
  if (!db) {
    const idx = webFallbackState.boms.findIndex((b) => b.name.toLowerCase() === cleanName.toLowerCase());
    const proj: SavedBomProject = {
      id: idx >= 0 ? webFallbackState.boms[idx].id : webFallbackState.boms.length + 1,
      name: cleanName,
      boardsCount: count,
      itemsCount: items.length,
      createdBy: author,
      createdAt: now,
      updatedAt: now,
      items,
    };
    if (idx >= 0) webFallbackState.boms[idx] = proj;
    else webFallbackState.boms.unshift(proj);
    return proj;
  }

  let bomId = 0;
  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync<{ id: number }>('SELECT id FROM saved_boms WHERE name = ? COLLATE NOCASE LIMIT 1', [cleanName]);
    if (existing) {
      bomId = existing.id;
      await db.runAsync(
        'UPDATE saved_boms SET boards_count = ?, items_count = ?, created_by = CASE WHEN ? != "" THEN ? ELSE created_by END, updated_at = ? WHERE id = ?',
        [count, items.length, author, author, now, bomId]
      );
      await db.runAsync('DELETE FROM saved_bom_items WHERE bom_id = ?', [bomId]);
    } else {
      const res = await db.runAsync(
        'INSERT INTO saved_boms (name, boards_count, items_count, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [cleanName, count, items.length, author, now, now]
      );
      bomId = res.lastInsertRowId;
    }

    for (const it of items) {
      await db.runAsync(
        'INSERT INTO saved_bom_items (bom_id, mpn, quantity, component_type, value, footprint, customer_code) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [bomId, String(it.mpn).trim(), Math.max(1, Number(it.quantity) || 1), it.type || it.componentType || '', it.value || '', it.footprint || '', it.customerCode || '']
      );
    }
  });

  return {
    id: bomId,
    name: cleanName,
    boardsCount: count,
    itemsCount: items.length,
    createdBy: author,
    updatedAt: now,
    items,
  };
}

export async function getAllSavedBomsWithItems(): Promise<SavedBomProject[]> {
  const db = await getDb();
  if (!db) return [...webFallbackState.boms];

  const bomRows = await db.getAllAsync<any>('SELECT * FROM saved_boms ORDER BY updated_at DESC');
  const results: SavedBomProject[] = [];
  for (const b of bomRows) {
    const itemRows = await db.getAllAsync<any>('SELECT * FROM saved_bom_items WHERE bom_id = ? ORDER BY id ASC', [b.id]);
    results.push({
      id: b.id,
      name: b.name,
      boardsCount: b.boards_count || 1,
      itemsCount: b.items_count || itemRows.length,
      createdBy: b.created_by || 'Admin',
      createdAt: b.created_at,
      updatedAt: b.updated_at,
      items: itemRows.map((it) => ({
        id: it.id,
        mpn: it.mpn,
        quantity: Math.max(1, Number(it.quantity) || 1),
        type: it.component_type || '',
        componentType: it.component_type || '',
        value: it.value || '',
        footprint: it.footprint || '',
        customerCode: it.customer_code || '',
      })),
    });
  }
  return results;
}

export async function saveAllBomsWithItems(boms: SavedBomProject[]): Promise<void> {
  const db = await getDb();
  if (!db) {
    webFallbackState.boms = [...boms];
    return;
  }
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM saved_bom_items');
    await db.runAsync('DELETE FROM saved_boms');
  });
  for (const b of boms) {
    await saveBomProject({
      name: b.name,
      boardsCount: b.boardsCount,
      items: b.items || [],
      username: b.createdBy || 'Admin',
    });
  }
}

export async function deleteSavedBom(name: string): Promise<void> {
  const cleanName = String(name || '').trim();
  const db = await getDb();
  if (!db) {
    webFallbackState.boms = webFallbackState.boms.filter((b) => b.name.toLowerCase() !== cleanName.toLowerCase());
    return;
  }
  await db.runAsync('DELETE FROM saved_boms WHERE name = ? COLLATE NOCASE', [cleanName]);
}
