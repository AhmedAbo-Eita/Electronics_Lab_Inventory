/**
 * ============================================================================
 * Lab Inventory Standalone MySQL Sync Bridge (Zero-Electron)
 * ============================================================================
 * Deploy to Railway or run locally (`npm install && npm start`) to connect
 * the React Native Mobile App with your remote MySQL database.
 *
 * Environment variables (optional):
 *   PORT           - HTTP listen port (default: 47820)
 *   MYSQL_HOST     - Default MySQL host if mobile doesn't pass custom config
 *   MYSQL_PORT     - Default MySQL port (3306)
 *   MYSQL_USER     - Default MySQL username
 *   MYSQL_PASSWORD - Default MySQL password
 *   MYSQL_DATABASE - Default MySQL database name
 *   GEMINI_API_KEY - Optional server-side Gemini API key for /api/ai/analyze-label
 */

const http = require('http');
const os = require('os');
const crypto = require('crypto');
const mysql = require('mysql2/promise');

const PORT = Number(process.env.PORT || process.env.SYNC_BRIDGE_PORT || 47820);

function getDefaultMysqlConfig() {
  if (!process.env.MYSQL_HOST) return null;
  return {
    enabled: true,
    host: process.env.MYSQL_HOST,
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database: process.env.MYSQL_DATABASE || 'lab_inventory_db',
    connectTimeout: 6000
  };
}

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

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(JSON.stringify(data));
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
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });
    req.on('error', reject);
  });
}

function verifyScryptPassword(candidatePassword, storedHash) {
  try {
    if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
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

function resolveCfg(requestCfg) {
  if (requestCfg && requestCfg.host && requestCfg.enabled !== false) {
    return {
      enabled: true,
      host: String(requestCfg.host).trim(),
      port: Number(requestCfg.port) || 3306,
      user: String(requestCfg.user || 'root').trim(),
      password: String(requestCfg.password || ''),
      database: String(requestCfg.database || 'lab_inventory_db').trim(),
      connectTimeout: Number(requestCfg.connectTimeout) || 6000
    };
  }
  return getDefaultMysqlConfig();
}

function createTempPool(cfg) {
  return mysql.createPool({
    host: cfg.host,
    port: Number(cfg.port) || 3306,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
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
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS \`inventory_audit_log\` (
      \`id\` INT AUTO_INCREMENT PRIMARY KEY,
      \`username\` VARCHAR(80) NOT NULL,
      \`action_type\` VARCHAR(50) NOT NULL,
      \`mpn\` VARCHAR(120) DEFAULT '',
      \`change_details\` TEXT NOT NULL,
      \`changed_at\` DATETIME NOT NULL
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
      \`deleted_at\` TIMESTAMP NULL DEFAULT NULL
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

function mergeKey(c) {
  const mpn = String(c.mpn || '').trim().toUpperCase();
  const loc = String(c.location || '').trim().toUpperCase();
  return loc ? `${mpn}@@${loc}` : mpn;
}

const server = http.createServer(async (req, res) => {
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
      const ips = getLanIps();
      return sendJson(res, 200, {
        ok: true,
        service: 'lab-inventory-sync-bridge-standalone',
        version: '2.2.0',
        bridge: { running: true, port: PORT, lanIps: ips, urls: ips.map((ip) => `http://${ip}:${PORT}`) }
      });
    }

    if (req.method === 'POST' && url === '/api/mysql/test') {
      const body = await readJsonBody(req);
      const cfg = resolveCfg(body.mysqlConfig || body);
      if (!cfg) return sendJson(res, 400, { online: false, message: 'No MySQL credentials provided.' });
      const pool = createTempPool(cfg);
      try {
        const conn = await pool.getConnection();
        await conn.ping();
        conn.release();
        return sendJson(res, 200, { online: true, message: 'Successfully connected to MySQL database!' });
      } catch (err) {
        return sendJson(res, 200, { online: false, message: err.message });
      } finally {
        await pool.end().catch(() => {});
      }
    }

    if (req.method === 'POST' && url === '/api/sync') {
      const body = await readJsonBody(req);
      const cfg = resolveCfg(body.mysqlConfig);
      if (!cfg) return sendJson(res, 400, { ok: false, message: 'MySQL configuration is required in standalone mode.' });

      const mode = body.mode || 'merge';
      const mobileComponents = (Array.isArray(body.components) ? body.components : []).map(normalizeComponent).filter((c) => c.mpn);
      const pool = createTempPool(cfg);
      try {
        await ensureSchemaOnPool(pool);
        const [rows] = await pool.query(
          'SELECT mpn, quantity, component_type, value, footprint, location, customer_code, min_stock, unit_price, datasheet_url, supplier_part_no, supplier FROM `lab_inventory` WHERE deleted_at IS NULL ORDER BY mpn ASC'
        );
        const remoteComponents = rows.map((r) => normalizeComponent({
          mpn: r.mpn, quantity: r.quantity, componentType: r.component_type, value: r.value,
          footprint: r.footprint, location: r.location, customerCode: r.customer_code,
          minStock: r.min_stock, unitPrice: r.unit_price, datasheetUrl: r.datasheet_url,
          supplierPartNo: r.supplier_part_no, supplier: r.supplier
        }));

        let merged = [];
        let addedFromRemote = 0;
        if (mode === 'pull') {
          merged = remoteComponents;
        } else {
          if (mode === 'push') {
            merged = mobileComponents;
          } else {
            const map = new Map();
            for (const mc of mobileComponents) map.set(mergeKey(mc), mc);
            for (const rc of remoteComponents) {
              const k = mergeKey(rc);
              if (!map.has(k)) { map.set(k, rc); addedFromRemote++; }
            }
            merged = Array.from(map.values());
          }
          const conn = await pool.getConnection();
          try {
            await conn.beginTransaction();
            await conn.query('DELETE FROM `lab_inventory`;');
            if (merged.length > 0) {
              const values = merged.map((c) => [
                c.mpn, c.quantity, c.componentType || '', c.value || '', c.footprint || '',
                c.location || '', c.customerCode || '', c.minStock, c.unitPrice,
                c.datasheetUrl || '', c.supplierPartNo || '', c.supplier || '', new Date(), null
              ]);
              await conn.query(
                'INSERT INTO `lab_inventory` (`mpn`, `quantity`, `component_type`, `value`, `footprint`, `location`, `customer_code`, `min_stock`, `unit_price`, `datasheet_url`, `supplier_part_no`, `supplier`, `updated_at`, `deleted_at`) VALUES ?;',
                [values]
              );
            }
            await conn.commit();
          } catch (e) {
            await conn.rollback().catch(() => {});
            throw e;
          } finally {
            conn.release();
          }
        }

        const [bomRows] = await pool.query('SELECT id, name, boards_count, items_count, created_by, created_at, updated_at FROM `saved_boms` WHERE deleted_at IS NULL ORDER BY updated_at DESC;');
        const boms = [];
        for (const b of bomRows) {
          const [itemRows] = await pool.query('SELECT id, mpn, quantity, component_type, value, footprint, customer_code FROM `saved_bom_items` WHERE bom_id = ?;', [b.id]);
          boms.push({
            id: b.id, name: b.name, boardsCount: b.boards_count, itemsCount: b.items_count,
            createdBy: b.created_by || 'Admin', createdAt: b.created_at, updatedAt: b.updated_at,
            items: itemRows.map((it) => ({
              id: it.id, mpn: it.mpn, quantity: it.quantity, componentType: it.component_type || '',
              type: it.component_type || '', value: it.value || '', footprint: it.footprint || '', customerCode: it.customer_code || ''
            }))
          });
        }
        const [userRows] = await pool.query('SELECT id, username, email, password_hash, role, can_delete_all, can_modify_inventory, can_manage_database FROM `lab_users`;');
        const users = userRows.map((r) => ({
          id: r.id, username: r.username, email: r.email, passwordHash: r.password_hash,
          role: r.role || 'user', canDeleteAll: Boolean(r.can_delete_all),
          canModifyInventory: Boolean(r.can_modify_inventory ?? 1), canManageDatabase: Boolean(r.can_manage_database)
        }));
        const [logRows] = await pool.query('SELECT id, username, action_type, mpn, change_details, changed_at FROM `inventory_audit_log` ORDER BY id DESC LIMIT 500;');
        const auditLogs = logRows.map((r) => ({
          id: r.id, username: r.username, actionType: r.action_type, mpn: r.mpn || '',
          changeDetails: r.change_details || '', changedAt: r.changed_at ? new Date(r.changed_at).toISOString().replace('T', ' ').slice(0, 19) : ''
        }));

        return sendJson(res, 200, {
          ok: true,
          target: 'mysql',
          mode,
          message: `Synced ${merged.length} parts (${addedFromRemote} from MySQL) & ${boms.length} BOMs.`,
          mergedComponents: merged,
          boms,
          users,
          auditLogs,
          lastSyncTime: new Date().toLocaleTimeString()
        });
      } finally {
        await pool.end().catch(() => {});
      }
    }

    if (req.method === 'POST' && url === '/api/auth/login') {
      const body = await readJsonBody(req);
      const cfg = resolveCfg(body.mysqlConfig);
      if (!cfg) return sendJson(res, 400, { ok: false, error: 'MySQL configuration required.' });
      const identifier = String(body.username || '').trim();
      const password = String(body.password || '');
      const pool = createTempPool(cfg);
      try {
        await ensureSchemaOnPool(pool);
        const [rows] = await pool.query(
          'SELECT id, username, email, password_hash, role, can_delete_all, can_modify_inventory, can_manage_database FROM `lab_users` WHERE username = ? OR email = ? LIMIT 1;',
          [identifier, identifier.toLowerCase()]
        );
        if (!rows || rows.length === 0) return sendJson(res, 404, { ok: false, error: 'Account not found on server.' });
        const r = rows[0];
        if (!verifyScryptPassword(password, r.password_hash)) return sendJson(res, 401, { ok: false, error: 'Incorrect password.' });
        return sendJson(res, 200, {
          ok: true,
          user: {
            id: r.id, username: r.username, email: r.email, passwordHash: r.password_hash,
            role: r.role || 'user', canDeleteAll: Boolean(r.can_delete_all),
            canModifyInventory: Boolean(r.can_modify_inventory ?? 1), canManageDatabase: Boolean(r.can_manage_database)
          }
        });
      } finally {
        await pool.end().catch(() => {});
      }
    }

    if (req.method === 'POST' && url === '/api/auth/register') {
      const body = await readJsonBody(req);
      const cfg = resolveCfg(body.mysqlConfig);
      if (!cfg) return sendJson(res, 400, { ok: false, error: 'MySQL configuration required.' });
      const username = String(body.username || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const passwordHash = body.passwordHash || hashScryptPassword(password);
      const isRootAdmin = username.toLowerCase() === 'admin';
      const pool = createTempPool(cfg);
      try {
        await ensureSchemaOnPool(pool);
        await pool.query(
          'INSERT INTO `lab_users` (`username`, `email`, `password_hash`, `role`, `can_delete_all`, `can_modify_inventory`, `can_manage_database`) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `email` = VALUES(`email`);',
          [username, email, passwordHash, isRootAdmin ? 'admin' : 'user', isRootAdmin ? 1 : 0, 1, isRootAdmin ? 1 : 0]
        );
        return sendJson(res, 200, {
          ok: true,
          user: { username, email, passwordHash, role: isRootAdmin ? 'admin' : 'user', canDeleteAll: isRootAdmin, canModifyInventory: true, canManageDatabase: isRootAdmin }
        });
      } finally {
        await pool.end().catch(() => {});
      }
    }

    return sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${url}` });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Lab Inventory Standalone Sync Bridge listening on port ${PORT}`);
});
