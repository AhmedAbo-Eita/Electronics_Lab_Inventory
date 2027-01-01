/**
 * ============================================================================
 * Mobile Sync Bridge HTTP Server (Embedded & Standalone)
 * ============================================================================
 * Exposes a lightweight CORS-enabled REST API on port 47820 (or PORT/SYNC_BRIDGE_PORT)
 * so the React Native Mobile App can:
 *   - Sync inventory, saved BOMs, users, and audit history with local SQLite
 *     and/or remote MySQL (including custom MySQL credentials configured in Mobile)
 *   - Test MySQL connectivity with the exact same options as the Desktop app
 *   - Authenticate or register users when offline local cache doesn't have them yet
 *   - Optionally proxy Gemini Vision label analysis for camera scans
 */

const http = require('http');
const os = require('os');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const sqliteDb = require('./sqliteDatabase');
const mysqlClient = require('./mysqlClient');

const DEFAULT_BRIDGE_PORT = Number(process.env.PORT || process.env.SYNC_BRIDGE_PORT || 47820);

let serverInstance = null;
let activePort = DEFAULT_BRIDGE_PORT;
let bridgeRunning = false;
let bridgeError = null;

function getLanIps() {
  const ips = [];
  try {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === 'IPv4' && !net.internal) {
          ips.push(net.address);
        }
      }
    }
  } catch {}
  return ips;
}

function getBridgeInfo() {
  const ips = getLanIps();
  const urls = ips.map((ip) => `http://${ip}:${activePort}`);
  return {
    running: bridgeRunning,
    port: activePort,
    lanIps: ips,
    urls,
    primaryUrl: urls[0] || `http://127.0.0.1:${activePort}`,
    error: bridgeError
  };
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request payload too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });
    req.on('error', reject);
  });
}

function verifyScryptPassword(candidatePassword, storedHash) {
  try {
    if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) {
      return false;
    }
    const [salt, key] = storedHash.split(':');
    const keyBuffer = Buffer.from(key, 'hex');
    const derivedKey = crypto.scryptSync(String(candidatePassword), salt, 64);
    if (keyBuffer.length !== derivedKey.length) return false;
    return crypto.timingSafeEqual(keyBuffer, derivedKey);
  } catch {
    return false;
  }
}

function hashScryptPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(String(password), salt, 64);
  return `${salt}:${derivedKey.toString('hex')}`;
}

async function createTempPool(cfg) {
  return mysql.createPool({
    host: cfg.host || 'localhost',
    port: Number(cfg.port) || 3306,
    user: cfg.user || 'root',
    password: cfg.password || '',
    database: cfg.database || 'lab_inventory_db',
    connectTimeout: Number(cfg.connectTimeout) || 6000,
    waitForConnections: true,
    connectionLimit: 4,
    multipleStatements: true
  });
}

async function ensureSchemaOnPool(p) {
  await p.query(`
    CREATE TABLE IF NOT EXISTS \`lab_inventory\` (
      \`id\` INT AUTO_INCREMENT PRIMARY KEY,
      \`mpn\` VARCHAR(120) NOT NULL,
      \`quantity\` INT NOT NULL DEFAULT 0,
      \`component_type\` VARCHAR(80) DEFAULT '',
      \`value\` VARCHAR(80) DEFAULT '',
      \`footprint\` VARCHAR(80) DEFAULT '',
      \`location\` VARCHAR(120) DEFAULT '',
      \`customer_code\` VARCHAR(80) DEFAULT '',
      \`min_stock\` INT NOT NULL DEFAULT 10,
      \`unit_price\` DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
      \`datasheet_url\` VARCHAR(500) DEFAULT '',
      \`supplier_part_no\` VARCHAR(120) DEFAULT '',
      \`supplier\` VARCHAR(80) DEFAULT '',
      \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      \`deleted_at\` TIMESTAMP NULL DEFAULT NULL,
      INDEX \`idx_mpn\` (\`mpn\`),
      INDEX \`idx_type\` (\`component_type\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS \`lab_users\` (
      \`id\` INT AUTO_INCREMENT PRIMARY KEY,
      \`username\` VARCHAR(80) NOT NULL UNIQUE,
      \`email\` VARCHAR(120) NOT NULL UNIQUE,
      \`password_hash\` VARCHAR(255) NOT NULL,
      \`role\` VARCHAR(30) DEFAULT 'user',
      \`can_delete_all\` TINYINT(1) DEFAULT 0,
      \`can_modify_inventory\` TINYINT(1) DEFAULT 1,
      \`can_manage_database\` TINYINT(1) DEFAULT 0,
      \`last_login\` DATETIME NULL DEFAULT NULL,
      \`last_failed_login\` DATETIME NULL DEFAULT NULL,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX \`idx_username\` (\`username\`),
      INDEX \`idx_email\` (\`email\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS \`inventory_audit_log\` (
      \`id\` INT AUTO_INCREMENT PRIMARY KEY,
      \`username\` VARCHAR(80) NOT NULL,
      \`action_type\` VARCHAR(50) NOT NULL,
      \`mpn\` VARCHAR(120) DEFAULT '',
      \`change_details\` TEXT NOT NULL,
      \`changed_at\` DATETIME NOT NULL,
      INDEX \`idx_changed_at\` (\`changed_at\`),
      INDEX \`idx_username\` (\`username\`),
      INDEX \`idx_mpn\` (\`mpn\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS \`saved_boms\` (
      \`id\` INT AUTO_INCREMENT PRIMARY KEY,
      \`name\` VARCHAR(150) NOT NULL UNIQUE,
      \`boards_count\` INT NOT NULL DEFAULT 1,
      \`items_count\` INT NOT NULL DEFAULT 0,
      \`created_by\` VARCHAR(80) DEFAULT '',
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      \`deleted_at\` TIMESTAMP NULL DEFAULT NULL,
      INDEX \`idx_saved_boms_name\` (\`name\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS \`saved_bom_items\` (
      \`id\` INT AUTO_INCREMENT PRIMARY KEY,
      \`bom_id\` INT NOT NULL,
      \`mpn\` VARCHAR(120) NOT NULL,
      \`quantity\` INT NOT NULL DEFAULT 1,
      \`component_type\` VARCHAR(80) DEFAULT '',
      \`value\` VARCHAR(80) DEFAULT '',
      \`footprint\` VARCHAR(80) DEFAULT '',
      \`customer_code\` VARCHAR(255) DEFAULT '',
      INDEX \`idx_bom_items_bom_id\` (\`bom_id\`),
      INDEX \`idx_bom_items_mpn\` (\`mpn\`),
      FOREIGN KEY (\`bom_id\`) REFERENCES \`saved_boms\`(\`id\`) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
}

function normalizeComponent(c) {
  return {
    mpn: String(c.mpn || '').trim(),
    quantity: Math.max(0, Number(c.quantity) || 0),
    type: String(c.type || c.componentType || '').trim(),
    componentType: String(c.componentType || c.type || '').trim(),
    value: String(c.value || '').trim(),
    footprint: String(c.footprint || '').trim(),
    location: String(c.location || '').trim(),
    customerCode: String(c.customerCode || '').trim(),
    minStock: c.minStock !== undefined && c.minStock !== null ? Math.max(0, Number(c.minStock)) : 10,
    unitPrice: c.unitPrice !== undefined && c.unitPrice !== null ? Math.max(0, Number(c.unitPrice)) : 0.0,
    datasheetUrl: String(c.datasheetUrl || '').trim(),
    supplierPartNo: String(c.supplierPartNo || '').trim(),
    supplier: String(c.supplier || '').trim()
  };
}

function componentMergeKey(c) {
  const mpn = String(c.mpn || '').trim().toUpperCase();
  const loc = String(c.location || '').trim().toUpperCase();
  return loc ? `${mpn}@@${loc}` : mpn;
}

async function fetchPoolInventory(p) {
  await ensureSchemaOnPool(p);
  const [rows] = await p.query(
    'SELECT mpn, quantity, component_type, value, footprint, location, customer_code, updated_at, min_stock, unit_price, datasheet_url, supplier_part_no, supplier FROM `lab_inventory` WHERE deleted_at IS NULL ORDER BY mpn ASC'
  );
  return rows.map((r) => normalizeComponent({
    mpn: r.mpn,
    quantity: r.quantity,
    componentType: r.component_type,
    value: r.value,
    footprint: r.footprint,
    location: r.location,
    customerCode: r.customer_code,
    minStock: r.min_stock,
    unitPrice: r.unit_price,
    datasheetUrl: r.datasheet_url,
    supplierPartNo: r.supplier_part_no,
    supplier: r.supplier
  }));
}

async function replacePoolInventory(p, components) {
  await ensureSchemaOnPool(p);
  const valid = (components || []).map(normalizeComponent).filter((c) => c.mpn !== '');
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM `lab_inventory`;');
    if (valid.length > 0) {
      const values = valid.map((c) => [
        c.mpn,
        c.quantity,
        c.componentType || c.type || '',
        c.value || '',
        c.footprint || '',
        c.location || '',
        c.customerCode || '',
        c.minStock,
        c.unitPrice,
        c.datasheetUrl || '',
        c.supplierPartNo || '',
        c.supplier || '',
        new Date(),
        null
      ]);
      await conn.query(
        'INSERT INTO `lab_inventory` (`mpn`, `quantity`, `component_type`, `value`, `footprint`, `location`, `customer_code`, `min_stock`, `unit_price`, `datasheet_url`, `supplier_part_no`, `supplier`, `updated_at`, `deleted_at`) VALUES ?;',
        [values]
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function fetchPoolBoms(p) {
  await ensureSchemaOnPool(p);
  const [bomRows] = await p.query(
    'SELECT id, name, boards_count, items_count, created_by, created_at, updated_at FROM `saved_boms` WHERE deleted_at IS NULL ORDER BY updated_at DESC;'
  );
  const list = [];
  for (const b of bomRows) {
    const [itemRows] = await p.query(
      'SELECT id, mpn, quantity, component_type, value, footprint, customer_code FROM `saved_bom_items` WHERE bom_id = ? ORDER BY id ASC;',
      [b.id]
    );
    list.push({
      id: b.id,
      name: b.name,
      boardsCount: b.boards_count,
      itemsCount: b.items_count,
      createdBy: b.created_by || 'Admin',
      createdAt: b.created_at,
      updatedAt: b.updated_at,
      items: itemRows.map((it) => ({
        id: it.id,
        mpn: it.mpn || '',
        quantity: Math.max(1, Number(it.quantity) || 1),
        componentType: it.component_type || '',
        type: it.component_type || '',
        value: it.value || '',
        footprint: it.footprint || '',
        customerCode: it.customer_code || ''
      }))
    });
  }
  return list;
}

async function upsertPoolBom(p, bom) {
  const cleanName = String(bom.name || '').trim();
  if (!cleanName) return;
  await ensureSchemaOnPool(p);
  const count = Math.max(1, Number(bom.boardsCount) || 1);
  const author = String(bom.createdBy || bom.username || 'Admin').trim();
  const validItems = Array.isArray(bom.items) ? bom.items.filter((it) => it && it.mpn && String(it.mpn).trim()) : [];
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`
      INSERT INTO \`saved_boms\` (\`name\`, \`boards_count\`, \`items_count\`, \`created_by\`, \`deleted_at\`)
      VALUES (?, ?, ?, ?, NULL)
      ON DUPLICATE KEY UPDATE
        \`boards_count\` = VALUES(\`boards_count\`),
        \`items_count\` = VALUES(\`items_count\`),
        \`created_by\` = CASE WHEN VALUES(\`created_by\`) != '' THEN VALUES(\`created_by\`) ELSE \`created_by\` END,
        \`deleted_at\` = NULL,
        \`updated_at\` = CURRENT_TIMESTAMP;
    `, [cleanName, count, validItems.length, author]);

    const [rows] = await conn.query('SELECT id FROM `saved_boms` WHERE `name` = ? LIMIT 1;', [cleanName]);
    if (rows && rows.length > 0) {
      const bomId = rows[0].id;
      await conn.query('DELETE FROM `saved_bom_items` WHERE `bom_id` = ?;', [bomId]);
      if (validItems.length > 0) {
        const values = validItems.map((it) => [
          bomId,
          String(it.mpn).trim(),
          Math.max(1, Number(it.quantity) || 1),
          it.componentType || it.type || '',
          it.value || '',
          it.footprint || '',
          it.customerCode || it.designator || ''
        ]);
        await conn.query(
          'INSERT INTO `saved_bom_items` (`bom_id`, `mpn`, `quantity`, `component_type`, `value`, `footprint`, `customer_code`) VALUES ?;',
          [values]
        );
      }
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function fetchPoolUsers(p) {
  await ensureSchemaOnPool(p);
  const [rows] = await p.query(
    'SELECT id, username, email, password_hash, role, can_delete_all, can_modify_inventory, can_manage_database, last_login, created_at FROM `lab_users` ORDER BY id ASC;'
  );
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    email: r.email,
    passwordHash: r.password_hash,
    role: r.role || 'user',
    canDeleteAll: Boolean(r.can_delete_all),
    canModifyInventory: Boolean(r.can_modify_inventory ?? 1),
    canManageDatabase: Boolean(r.can_manage_database),
    lastLogin: r.last_login,
    createdAt: r.created_at
  }));
}

async function upsertPoolUser(p, user) {
  if (!user || !user.username) return;
  await ensureSchemaOnPool(p);
  await p.query(`
    INSERT INTO \`lab_users\` (\`username\`, \`email\`, \`password_hash\`, \`role\`, \`can_delete_all\`, \`can_modify_inventory\`, \`can_manage_database\`, \`created_at\`)
    VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
    ON DUPLICATE KEY UPDATE
      \`email\` = VALUES(\`email\`),
      \`password_hash\` = IF(VALUES(\`password_hash\`) != '', VALUES(\`password_hash\`), \`password_hash\`),
      \`role\` = VALUES(\`role\`),
      \`can_delete_all\` = VALUES(\`can_delete_all\`),
      \`can_modify_inventory\` = VALUES(\`can_modify_inventory\`),
      \`can_manage_database\` = VALUES(\`can_manage_database\`);
  `, [
    String(user.username).trim(),
    String(user.email || '').trim().toLowerCase(),
    user.passwordHash || user.password_hash || '',
    user.role || 'user',
    user.canDeleteAll || user.can_delete_all ? 1 : 0,
    user.canModifyInventory !== undefined ? (user.canModifyInventory ? 1 : 0) : 1,
    user.canManageDatabase || user.can_manage_database ? 1 : 0
  ]);
}

async function fetchPoolAuditLogs(p, limit = 500) {
  await ensureSchemaOnPool(p);
  const [rows] = await p.query(
    'SELECT id, username, action_type, mpn, change_details, changed_at FROM `inventory_audit_log` ORDER BY id DESC LIMIT ?;',
    [Number(limit) || 500]
  );
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    actionType: r.action_type,
    mpn: r.mpn || '',
    changeDetails: r.change_details || '',
    changedAt: r.changed_at ? new Date(r.changed_at).toISOString().replace('T', ' ').slice(0, 19) : ''
  }));
}

async function pushPoolAuditBatch(p, records = []) {
  if (!Array.isArray(records) || records.length === 0) return 0;
  await ensureSchemaOnPool(p);
  const [existing] = await p.query(
    'SELECT username, action_type, mpn, change_details FROM `inventory_audit_log` ORDER BY id DESC LIMIT 1000;'
  );
  const existingSet = new Set(
    existing.map((r) => `${String(r.username).trim()}|${String(r.action_type).trim().toUpperCase()}|${String(r.mpn || '').trim()}|${String(r.change_details || '').trim()}`)
  );
  const values = [];
  for (const r of records) {
    if (!r) continue;
    const u = String(r.username || 'Admin').trim();
    const a = String(r.actionType || r.action_type || 'UNKNOWN').trim().toUpperCase();
    const m = String(r.mpn || '').trim();
    const d = String(r.changeDetails || r.change_details || '').trim();
    const key = `${u}|${a}|${m}|${d}`;
    if (!existingSet.has(key)) {
      existingSet.add(key);
      const at = r.changedAt || r.changed_at ? new Date(r.changedAt || r.changed_at) : new Date();
      values.push([u, a, m, d, isNaN(at.getTime()) ? new Date() : at]);
    }
  }
  if (values.length > 0) {
    await p.query(
      'INSERT INTO `inventory_audit_log` (`username`, `action_type`, `mpn`, `change_details`, `changed_at`) VALUES ?;',
      [values]
    );
  }
  return values.length;
}

function resolveTargetMysqlConfig(requestMysqlConfig) {
  if (requestMysqlConfig && requestMysqlConfig.host && requestMysqlConfig.enabled !== false) {
    return {
      enabled: true,
      host: String(requestMysqlConfig.host).trim(),
      port: Number(requestMysqlConfig.port) || 3306,
      user: String(requestMysqlConfig.user || 'root').trim(),
      password: String(requestMysqlConfig.password || ''),
      database: String(requestMysqlConfig.database || 'lab_inventory_db').trim(),
      connectTimeout: Number(requestMysqlConfig.connectTimeout) || 6000
    };
  }
  const saved = mysqlClient.loadConfig();
  if (saved && saved.enabled) {
    return saved;
  }
  return null;
}

async function handleSync(body) {
  const mode = body.mode || 'merge';
  const mobileComponents = Array.isArray(body.components) ? body.components.map(normalizeComponent).filter((c) => c.mpn) : [];
  const mobileBoms = Array.isArray(body.boms) ? body.boms : [];
  const mobileUsers = Array.isArray(body.users) ? body.users : [];
  const mobileLogs = Array.isArray(body.auditLogs) ? body.auditLogs : [];

  const targetCfg = resolveTargetMysqlConfig(body.mysqlConfig);

  // Path A: Sync directly with MySQL (shared cloud DB) + mirror to Desktop SQLite if local config matches
  if (targetCfg) {
    const pool = await createTempPool(targetCfg);
    try {
      const conn = await pool.getConnection();
      await conn.ping();
      conn.release();

      let mergedComponents = [];
      let addedFromRemote = 0;

      if (mode === 'push') {
        await replacePoolInventory(pool, mobileComponents);
        for (const b of mobileBoms) await upsertPoolBom(pool, b);
        for (const u of mobileUsers) await upsertPoolUser(pool, u);
        await pushPoolAuditBatch(pool, mobileLogs);
        mergedComponents = mobileComponents;
      } else if (mode === 'pull') {
        mergedComponents = await fetchPoolInventory(pool);
      } else {
        // Bidirectional merge: combine mobile + remote MySQL
        const remoteComponents = await fetchPoolInventory(pool);
        const map = new Map();
        for (const mc of mobileComponents) {
          map.set(componentMergeKey(mc), mc);
        }
        for (const rc of remoteComponents) {
          const key = componentMergeKey(rc);
          if (!map.has(key)) {
            map.set(key, rc);
            addedFromRemote++;
          }
        }
        mergedComponents = Array.from(map.values());
        await replacePoolInventory(pool, mergedComponents);

        // Merge BOMs
        const remBoms = await fetchPoolBoms(pool);
        const bomMap = new Map(remBoms.map((b) => [String(b.name).toLowerCase(), b]));
        for (const mb of mobileBoms) {
          if (!bomMap.has(String(mb.name).toLowerCase())) {
            await upsertPoolBom(pool, mb);
          }
        }

        // Merge Users
        const remUsers = await fetchPoolUsers(pool);
        const userMap = new Map(remUsers.map((u) => [String(u.username).toLowerCase(), u]));
        for (const mu of mobileUsers) {
          if (!userMap.has(String(mu.username).toLowerCase())) {
            await upsertPoolUser(pool, mu);
          }
        }

        // Push mobile audit logs
        await pushPoolAuditBatch(pool, mobileLogs);
      }

      const finalBoms = await fetchPoolBoms(pool);
      const finalUsers = await fetchPoolUsers(pool);
      const finalLogs = await fetchPoolAuditLogs(pool, 500);

      // Keep local Desktop SQLite aligned too if host/db match Desktop's config (best-effort)
      try {
        const localCfg = mysqlClient.loadConfig();
        if (localCfg && localCfg.host === targetCfg.host && localCfg.database === targetCfg.database) {
          await sqliteDb.saveAllComponents(mergedComponents);
          await sqliteDb.saveAllBomsWithItems(finalBoms);
          for (const ru of finalUsers) await sqliteDb.saveUserFromRemote(ru);
          await sqliteDb.saveAuditLogsBatchFromRemote(finalLogs);
        }
      } catch {}

      const lastSyncTime = new Date().toLocaleTimeString();
      return {
        ok: true,
        target: 'mysql',
        mode,
        message:
          mode === 'push'
            ? `Cloud MySQL overwritten with ${mergedComponents.length} parts & ${finalBoms.length} BOMs.`
            : mode === 'pull'
            ? `Pulled ${mergedComponents.length} parts & ${finalBoms.length} BOMs from Cloud MySQL.`
            : `Synced ${mergedComponents.length} parts (${addedFromRemote} from MySQL), ${finalBoms.length} BOMs, users & history.`,
        mergedComponents,
        boms: finalBoms,
        users: finalUsers,
        auditLogs: finalLogs,
        lastSyncTime
      };
    } finally {
      await pool.end().catch(() => {});
    }
  }

  // Path B: MySQL disabled — sync directly with Desktop's local SQLite over LAN!
  const localInvRes = await sqliteDb.getAllComponents();
  const desktopComponents = (localInvRes.list || []).map(normalizeComponent);
  let mergedComponents = [];
  let addedFromDesktop = 0;

  if (mode === 'push') {
    await sqliteDb.saveAllComponents(mobileComponents);
    for (const mb of mobileBoms) {
      await sqliteDb.saveBomProject({ ...mb, username: mb.createdBy || 'Mobile' });
    }
    for (const mu of mobileUsers) {
      await sqliteDb.saveUserFromRemote(mu);
    }
    await sqliteDb.saveAuditLogsBatchFromRemote(mobileLogs);
    mergedComponents = mobileComponents;
  } else if (mode === 'pull') {
    mergedComponents = desktopComponents;
  } else {
    const map = new Map();
    for (const mc of mobileComponents) {
      map.set(componentMergeKey(mc), mc);
    }
    for (const dc of desktopComponents) {
      const key = componentMergeKey(dc);
      if (!map.has(key)) {
        map.set(key, dc);
        addedFromDesktop++;
      }
    }
    mergedComponents = Array.from(map.values());
    await sqliteDb.saveAllComponents(mergedComponents);

    const desktopBoms = await sqliteDb.getAllSavedBomsWithItems();
    const bomMap = new Map(desktopBoms.map((b) => [String(b.name).toLowerCase(), b]));
    for (const mb of mobileBoms) {
      if (!bomMap.has(String(mb.name).toLowerCase())) {
        await sqliteDb.saveBomProject({ ...mb, username: mb.createdBy || 'Mobile' });
      }
    }

    const desktopUsers = await sqliteDb.getAllUsers(true);
    const userMap = new Map(desktopUsers.map((u) => [String(u.username).toLowerCase(), u]));
    for (const mu of mobileUsers) {
      if (!userMap.has(String(mu.username).toLowerCase())) {
        await sqliteDb.saveUserFromRemote(mu);
      }
    }
    await sqliteDb.saveAuditLogsBatchFromRemote(mobileLogs);
  }

  const finalBoms = await sqliteDb.getAllSavedBomsWithItems();
  const finalUsers = await sqliteDb.getAllUsers(true);
  const logsRes = await sqliteDb.getAuditLogs({ limit: 500 });
  const lastSyncTime = new Date().toLocaleTimeString();

  return {
    ok: true,
    target: 'desktop-sqlite',
    mode,
    message:
      mode === 'push'
        ? `Desktop SQLite updated with ${mergedComponents.length} parts & ${finalBoms.length} BOMs.`
        : mode === 'pull'
        ? `Pulled ${mergedComponents.length} parts & ${finalBoms.length} BOMs from Desktop SQLite.`
        : `LAN Sync complete! ${mergedComponents.length} parts (${addedFromDesktop} from Desktop), ${finalBoms.length} BOMs.`,
    mergedComponents,
    boms: finalBoms,
    users: finalUsers,
    auditLogs: logsRes.rows || [],
    lastSyncTime
  };
}

async function handleRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    res.end();
    return;
  }

  const url = (req.url || '/').split('?')[0];

  try {
    if (req.method === 'GET' && url === '/api/health') {
      const cfg = mysqlClient.loadConfig();
      const status = mysqlClient.getStatus();
      return sendJson(res, 200, {
        ok: true,
        service: 'lab-inventory-sync-bridge',
        version: '2.2.0',
        bridge: getBridgeInfo(),
        mysql: {
          enabled: Boolean(cfg.enabled),
          host: cfg.host,
          port: cfg.port,
          database: cfg.database,
          lastSyncTime: status.lastSyncTime
        }
      });
    }

    if (req.method === 'GET' && url === '/api/mysql/status') {
      const status = mysqlClient.getStatus();
      const test = await mysqlClient.testConnection();
      return sendJson(res, 200, {
        ...status,
        online: test.online,
        message: test.message,
        bridge: getBridgeInfo()
      });
    }

    if (req.method === 'POST' && url === '/api/mysql/test') {
      const body = await readJsonBody(req);
      const cfg = body.mysqlConfig || body;
      if (cfg && cfg.host) {
        const result = await mysqlClient.testConnection(cfg);
        return sendJson(res, 200, result);
      }
      const result = await mysqlClient.testConnection();
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && url === '/api/mysql/config') {
      const body = await readJsonBody(req);
      const cfg = body.mysqlConfig || body;
      const saved = mysqlClient.saveConfig({
        enabled: Boolean(cfg.enabled),
        host: String(cfg.host || 'localhost').trim(),
        port: Number(cfg.port) || 3306,
        database: String(cfg.database || 'lab_inventory_db').trim(),
        user: String(cfg.user || 'root').trim(),
        password: String(cfg.password || '')
      });
      return sendJson(res, 200, { ok: true, config: { ...saved, password: '***' } });
    }

    if (req.method === 'POST' && url === '/api/sync') {
      const body = await readJsonBody(req);
      const result = await handleSync(body);
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && url === '/api/auth/login') {
      const body = await readJsonBody(req);
      const identifier = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!identifier || !password) {
        return sendJson(res, 400, { ok: false, error: 'Username and password are required.' });
      }

      const targetCfg = resolveTargetMysqlConfig(body.mysqlConfig);
      let userRecord = null;
      if (targetCfg) {
        const pool = await createTempPool(targetCfg);
        try {
          await ensureSchemaOnPool(pool);
          const [rows] = await pool.query(
            'SELECT id, username, email, password_hash, role, can_delete_all, can_modify_inventory, can_manage_database FROM `lab_users` WHERE username = ? OR email = ? LIMIT 1;',
            [identifier, identifier.toLowerCase()]
          );
          if (rows && rows.length > 0) {
            const r = rows[0];
            userRecord = {
              id: r.id,
              username: r.username,
              email: r.email,
              passwordHash: r.password_hash,
              role: r.role || 'user',
              canDeleteAll: Boolean(r.can_delete_all),
              canModifyInventory: Boolean(r.can_modify_inventory ?? 1),
              canManageDatabase: Boolean(r.can_manage_database)
            };
          }
        } finally {
          await pool.end().catch(() => {});
        }
      }

      if (!userRecord) {
        let localUser = await sqliteDb.getUserByUsername(identifier);
        if (!localUser && identifier.includes('@')) {
          localUser = await sqliteDb.getUserByEmail(identifier);
        }
        if (localUser) {
          userRecord = {
            id: localUser.id,
            username: localUser.username,
            email: localUser.email,
            passwordHash: localUser.passwordHash,
            role: localUser.role || 'user',
            canDeleteAll: Boolean(localUser.canDeleteAll),
            canModifyInventory: Boolean(localUser.canModifyInventory ?? 1),
            canManageDatabase: Boolean(localUser.canManageDatabase)
          };
        }
      }

      if (!userRecord) {
        return sendJson(res, 404, { ok: false, error: 'Account not found on server.' });
      }

      if (!verifyScryptPassword(password, userRecord.passwordHash)) {
        return sendJson(res, 401, { ok: false, error: 'Incorrect password.' });
      }

      return sendJson(res, 200, { ok: true, user: userRecord });
    }

    if (req.method === 'POST' && url === '/api/auth/register') {
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (username.length < 3 || !email.includes('@') || password.length < 4) {
        return sendJson(res, 400, { ok: false, error: 'Invalid registration details.' });
      }

      const passwordHash = body.passwordHash || hashScryptPassword(password);
      const isRootAdmin = username.toLowerCase() === 'admin';
      const userObj = {
        username,
        email,
        passwordHash,
        role: isRootAdmin ? 'admin' : 'user',
        canDeleteAll: isRootAdmin,
        canModifyInventory: true,
        canManageDatabase: isRootAdmin
      };

      const targetCfg = resolveTargetMysqlConfig(body.mysqlConfig);
      if (targetCfg) {
        const pool = await createTempPool(targetCfg);
        try {
          await upsertPoolUser(pool, userObj);
        } finally {
          await pool.end().catch(() => {});
        }
      }
      await sqliteDb.saveUserFromRemote(userObj);
      return sendJson(res, 200, { ok: true, user: userObj });
    }

    if (req.method === 'POST' && url === '/api/boms/delete') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { ok: false, error: 'BOM name required.' });

      const targetCfg = resolveTargetMysqlConfig(body.mysqlConfig);
      if (targetCfg) {
        const pool = await createTempPool(targetCfg);
        try {
          await ensureSchemaOnPool(pool);
          await pool.query('DELETE FROM `saved_boms` WHERE `name` = ?;', [name]);
        } finally {
          await pool.end().catch(() => {});
        }
      }
      await sqliteDb.deleteSavedBom(name).catch(() => {});
      return sendJson(res, 200, { ok: true, name });
    }

    if (req.method === 'POST' && url === '/api/ai/analyze-label') {
      const body = await readJsonBody(req);
      const apiKey = String(body.apiKey || process.env.GEMINI_API_KEY || '').trim();
      const imageBase64 = String(body.imageBase64 || '').trim();
      const mimeType = String(body.mimeType || 'image/jpeg');
      if (!apiKey) {
        return sendJson(res, 400, { ok: false, error: 'No Gemini API key configured on bridge or mobile app.' });
      }
      if (!imageBase64) {
        return sendJson(res, 400, { ok: false, error: 'No image data provided.' });
      }

      const schema = {
        type: 'object',
        properties: {
          mpn: { type: 'string', description: 'Manufacturer Part Number (MPN), e.g. STM32F103C8T6 or RC0603FR-0710KL' },
          quantity: { type: 'integer', description: 'Quantity shown on reel/bag label, or 1 if not visible' },
          componentType: { type: 'string', description: 'One of: IC, MOSFET, Transistor, Connector, Resistor, Capacitor, Inductor, Diode, Other' },
          value: { type: 'string', description: 'Electrical value or rating, e.g. 10k, 100nF 50V, 3.3V' },
          footprint: { type: 'string', description: 'Package or footprint, e.g. 0603, SOT-23, LQFP-48' },
          supplier: { type: 'string', description: 'DigiKey, Mouser, LCSC, or empty if unknown' },
          supplierPartNo: { type: 'string', description: 'Distributor part number (e.g. C8734 or 497-6063-ND)' },
          customerCode: { type: 'string', description: 'Customer reference or code if printed' },
          notes: { type: 'string', description: 'Brief human-readable summary of what was detected' }
        },
        required: ['mpn', 'quantity', 'componentType']
      };

      const prompt = [
        'Analyze this photo of an electronics component label, reel, anti-static bag, or IC marking.',
        'Extract the Manufacturer Part Number (MPN), quantity, componentType (must be one of IC, MOSFET, Transistor, Connector, Resistor, Capacitor, Inductor, Diode, Other), electrical value/rating, footprint/package, supplier (DigiKey, Mouser, LCSC if visible), supplier part number, and customer code.',
        'If quantity is not printed on the label, default quantity to 1.'
      ].join(' ');

      const apiResp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          'Api-Revision': '2026-05-20'
        },
        body: JSON.stringify({
          model: 'gemini-3.5-flash-lite',
          input: [
            { type: 'text', text: prompt },
            { type: 'image', data: imageBase64, mime_type: mimeType }
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema
          }
        })
      });

      const rawJson = await apiResp.json();
      if (!apiResp.ok) {
        return sendJson(res, apiResp.status, { ok: false, error: rawJson?.error?.message || 'Gemini API request failed.' });
      }

      const steps = Array.isArray(rawJson.steps) ? rawJson.steps : [];
      let textOut = '';
      for (const s of steps) {
        if (s.type === 'model_output' && Array.isArray(s.content)) {
          for (const part of s.content) {
            if (part.type === 'text' && part.text) {
              textOut += part.text;
            }
          }
        }
      }
      const parsed = JSON.parse(textOut || '{}');
      return sendJson(res, 200, { ok: true, data: parsed });
    }

    return sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${url}` });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message || 'Internal bridge error' });
  }
}

function startSyncBridge(port = DEFAULT_BRIDGE_PORT) {
  return new Promise((resolve) => {
    if (serverInstance && bridgeRunning) {
      resolve(getBridgeInfo());
      return;
    }

    activePort = Number(port) || DEFAULT_BRIDGE_PORT;
    const srv = http.createServer((req, res) => {
      handleRequest(req, res);
    });

    srv.on('error', (err) => {
      bridgeRunning = false;
      bridgeError = err.code === 'EADDRINUSE' ? `Port ${activePort} already in use` : err.message;
      console.warn(`[SyncBridge] Notice: ${bridgeError}`);
      resolve(getBridgeInfo());
    });

    srv.listen(activePort, '0.0.0.0', () => {
      serverInstance = srv;
      bridgeRunning = true;
      bridgeError = null;
      const info = getBridgeInfo();
      console.log(`[SyncBridge] Listening on ${info.primaryUrl} (LAN IPs: ${info.lanIps.join(', ') || 'localhost'})`);
      resolve(info);
    });
  });
}

function stopSyncBridge() {
  return new Promise((resolve) => {
    if (!serverInstance) {
      bridgeRunning = false;
      resolve();
      return;
    }
    serverInstance.close(() => {
      serverInstance = null;
      bridgeRunning = false;
      resolve();
    });
  });
}

module.exports = {
  startSyncBridge,
  stopSyncBridge,
  getBridgeInfo,
  getLanIps
};
