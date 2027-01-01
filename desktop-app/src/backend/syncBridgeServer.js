/**
 * ============================================================================
 * Mobile Sync Bridge HTTP Server (Embedded & Standalone)
 * ============================================================================
 * Exposes a token-authenticated REST API on port 47820 (or `PORT` /
 * `SYNC_BRIDGE_PORT`) so the React Native Mobile App can:
 *   - Sync inventory, saved BOMs, users (without password hashes), and audit
 *     history with the host's local SQLite and/or configured MySQL database.
 *   - Test the host's configured MySQL connectivity.
 *   - Authenticate or register standard mobile users against the host DB.
 *   - Optionally proxy Gemini Vision label analysis for camera scans.
 *
 * Security controls:
 *   - Opt-in in the Desktop App (disabled by default in Settings -> Database).
 *   - Bearer token authentication (`Authorization: Bearer <token>` or
 *     `X-Bridge-Token` header) verified with `crypto.timingSafeEqual` on all
 *     endpoints except the minimal `GET /api/health` check.
 *   - No wildcard CORS (`*`). Optional strict origin allowlist via
 *     `SYNC_BRIDGE_CORS_ORIGIN` env var only.
 *   - `passwordHash` fields are stripped from all HTTP responses.
 *   - Remote MySQL config overwrite (`POST /api/mysql/config`) is blocked (403)
 *     and caller-supplied `mysqlConfig` payloads are ignored (SSRF prevention).
 *   - Registration blocks reserved `admin` usernames, rejects client-supplied
 *     hashes, enforces the 8-char password minimum, and rejects duplicates (409).
 *   - Login is rate-limited per client IP + account and returns generic errors.
 *   - MySQL pools disable `multipleStatements` and honor `ssl` config.
 */

const http = require('http');
const os = require('os');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const sqliteDb = require('./sqliteDatabase');
const mysqlClient = require('./mysqlClient');
const appSettings = require('./appSettings');
const authService = require('./authService');

const DEFAULT_BRIDGE_PORT = Number(process.env.PORT || process.env.SYNC_BRIDGE_PORT || 47820);
const GENERIC_LOGIN_ERROR = 'Invalid username/email or password.';

let serverInstance = null;
let activePort = DEFAULT_BRIDGE_PORT;
let bridgeRunning = false;
let bridgeError = null;

/**
 * Resolves the active bridge bearer token. Prefers the `SYNC_BRIDGE_TOKEN`
 * environment variable for cloud/headless deployments; otherwise loads or
 * generates the persisted local token via `appSettings`.
 *
 * @returns {string} Active secret bearer token.
 */
function getActiveBridgeToken() {
  const envToken = String(process.env.SYNC_BRIDGE_TOKEN || '').trim();
  if (envToken) return envToken;
  return appSettings.getOrCreateBridgeToken();
}

/**
 * Extracts a bearer token from `Authorization: Bearer <token>` or
 * `X-Bridge-Token` request headers.
 *
 * @param {http.IncomingMessage} req
 * @returns {string} Candidate token or empty string.
 */
function extractRequestToken(req) {
  const authHeader = String(req.headers['authorization'] || '').trim();
  if (/^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  const customHeader = req.headers['x-bridge-token'];
  if (typeof customHeader === 'string' && customHeader.trim()) {
    return customHeader.trim();
  }
  return '';
}

/**
 * Performs a constant-time comparison between the caller token and the active
 * bridge secret to mitigate timing side channels.
 *
 * @param {string} candidate
 * @param {string} expected
 * @returns {boolean}
 */
function verifyBridgeToken(candidate, expected) {
  if (!candidate || !expected) return false;
  const bufA = Buffer.from(String(candidate), 'utf8');
  const bufB = Buffer.from(String(expected), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Applies optional strict CORS headers ONLY when `SYNC_BRIDGE_CORS_ORIGIN` is
 * explicitly configured and matches the incoming `Origin` header. Wildcard
 * `*` is intentionally never emitted.
 *
 * @param {http.IncomingMessage} req
 * @returns {Object<string, string>} CORS headers object (empty if disallowed/unset).
 */
function buildCorsHeaders(req) {
  const allowedOrigin = String(process.env.SYNC_BRIDGE_CORS_ORIGIN || '').trim();
  const requestOrigin = String(req.headers.origin || '').trim();
  if (!allowedOrigin || allowedOrigin === '*' || !requestOrigin || requestOrigin !== allowedOrigin) {
    return {};
  }
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Bridge-Token',
    'Vary': 'Origin'
  };
}

/**
 * Returns a copy of a user record with password hashes stripped out so
 * credentials are never returned over the HTTP bridge.
 *
 * @param {Object | null} user Raw user object.
 * @returns {Object | null} Sanitized user object safe for API responses.
 */
function sanitizeUserForResponse(user) {
  if (!user || typeof user !== 'object') return user;
  const clean = { ...user };
  delete clean.passwordHash;
  delete clean.password_hash;
  return clean;
}

/**
 * Enumerates non-internal IPv4 LAN addresses for displaying pairing URLs
 * inside the local Desktop Settings UI.
 *
 * @returns {string[]}
 */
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

/**
 * Returns full bridge status metadata (including pairing token) for internal
 * backend callers. The IPC layer strips `token` for non-admin users.
 *
 * @returns {Object}
 */
function getBridgeInfo() {
  const ips = getLanIps();
  const urls = ips.map((ip) => `http://${ip}:${activePort}`);
  const settings = appSettings.loadSettings();
  return {
    running: bridgeRunning,
    enabled: Boolean(settings.syncBridgeEnabled || bridgeRunning),
    port: activePort,
    lanIps: ips,
    urls,
    primaryUrl: urls[0] || `http://127.0.0.1:${activePort}`,
    authRequired: true,
    token: getActiveBridgeToken(),
    error: bridgeError
  };
}

/**
 * Sends a JSON HTTP response with security headers and optional strict CORS.
 *
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {Object} data
 */
function sendJson(req, res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...buildCorsHeaders(req)
  });
  res.end(body);
}

/**
 * Reads and parses a JSON request body with a hard byte limit.
 *
 * @param {http.IncomingMessage} req
 * @param {number} [maxBytes=15728640] Maximum allowed payload size (15 MB).
 * @returns {Promise<Object>}
 */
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

/**
 * Verifies a plaintext password against a stored `<salt>:<hash>` scrypt hash
 * using constant-time comparison.
 *
 * @param {string} candidatePassword
 * @param {string} storedHash
 * @returns {boolean}
 */
function verifyScryptPassword(candidatePassword, storedHash) {
  return authService.verifyPassword(candidatePassword, storedHash);
}

/**
 * Hashes a plaintext password with a random 16-byte salt and scrypt.
 *
 * @param {string} password
 * @returns {string}
 */
function hashScryptPassword(password) {
  return authService.hashPassword(password);
}

/**
 * Creates a hardened short-lived MySQL connection pool using the host's saved
 * configuration (`multipleStatements` disabled, optional TLS enforced).
 *
 * @param {Object} cfg Saved MySQL configuration.
 * @returns {Promise<import('mysql2/promise').Pool>}
 */
async function createTempPool(cfg) {
  const opts = {
    host: cfg.host || 'localhost',
    port: Number(cfg.port) || 3306,
    user: cfg.user || 'root',
    password: cfg.password || '',
    database: cfg.database || 'lab_inventory_db',
    connectTimeout: Number(cfg.connectTimeout) || 6000,
    waitForConnections: true,
    connectionLimit: 4,
    multipleStatements: false
  };
  if (cfg.ssl) {
    opts.ssl = { rejectUnauthorized: true };
  }
  return mysql.createPool(opts);
}

/**
 * Ensures all required tables exist on the target MySQL pool.
 *
 * @param {import('mysql2/promise').Pool} p
 */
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

/**
 * Fetches users from MySQL **without** returning `password_hash` so credential
 * hashes are never transmitted over the Sync Bridge API.
 *
 * @param {import('mysql2/promise').Pool} p
 * @returns {Promise<Array<Object>>}
 */
async function fetchPoolUsersSanitized(p) {
  await ensureSchemaOnPool(p);
  const [rows] = await p.query(
    'SELECT id, username, email, role, can_delete_all, can_modify_inventory, can_manage_database, last_login, created_at FROM `lab_users` ORDER BY id ASC;'
  );
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    email: r.email,
    role: r.role || 'user',
    canDeleteAll: Boolean(r.can_delete_all),
    canModifyInventory: Boolean(r.can_modify_inventory ?? 1),
    canManageDatabase: Boolean(r.can_manage_database),
    lastLogin: r.last_login,
    createdAt: r.created_at
  }));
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
    const u = String(r.username || 'Mobile').trim();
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

/**
 * Resolves the host's configured MySQL target ONLY.
 * Security: Caller-supplied `mysqlConfig` payloads are intentionally ignored
 * to prevent SSRF / internal port scanning and unauthorized redirection.
 *
 * @returns {Object | null} Enabled host MySQL config, or null to use local SQLite.
 */
function resolveHostMysqlConfig() {
  const saved = mysqlClient.loadConfig();
  if (saved && saved.enabled) {
    return saved;
  }
  return null;
}

/**
 * Handles bidirectional inventory/BOM/audit sync requests from paired clients.
 * Note: User account mutations and password hashes are intentionally NOT accepted
 * or returned on `/api/sync`; accounts are created via `/api/auth/register`.
 *
 * @param {Object} body Request body.
 * @returns {Promise<Object>}
 */
async function handleSync(body) {
  const mode = body.mode || 'merge';
  const mobileComponents = Array.isArray(body.components) ? body.components.map(normalizeComponent).filter((c) => c.mpn) : [];
  const mobileBoms = Array.isArray(body.boms) ? body.boms : [];
  const mobileLogs = Array.isArray(body.auditLogs) ? body.auditLogs : [];

  const targetCfg = resolveHostMysqlConfig();

  // Path A: Sync directly with host-configured MySQL + mirror to local SQLite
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
        await pushPoolAuditBatch(pool, mobileLogs);
        mergedComponents = mobileComponents;
      } else if (mode === 'pull') {
        mergedComponents = await fetchPoolInventory(pool);
      } else {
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

        const remBoms = await fetchPoolBoms(pool);
        const bomMap = new Map(remBoms.map((b) => [String(b.name).toLowerCase(), b]));
        for (const mb of mobileBoms) {
          if (!bomMap.has(String(mb.name).toLowerCase())) {
            await upsertPoolBom(pool, mb);
          }
        }

        await pushPoolAuditBatch(pool, mobileLogs);
      }

      const finalBoms = await fetchPoolBoms(pool);
      const finalUsers = await fetchPoolUsersSanitized(pool);
      const finalLogs = await fetchPoolAuditLogs(pool, 500);

      // Keep local Desktop SQLite aligned (best-effort)
      try {
        await sqliteDb.saveAllComponents(mergedComponents);
        await sqliteDb.saveAllBomsWithItems(finalBoms);
        await sqliteDb.saveAuditLogsBatchFromRemote(finalLogs);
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
            : `Synced ${mergedComponents.length} parts (${addedFromRemote} from MySQL), ${finalBoms.length} BOMs & history.`,
        mergedComponents,
        boms: finalBoms,
        users: finalUsers.map(sanitizeUserForResponse),
        auditLogs: finalLogs,
        lastSyncTime
      };
    } finally {
      await pool.end().catch(() => {});
    }
  }

  // Path B: MySQL disabled — sync directly with Desktop's local SQLite over LAN
  const localInvRes = await sqliteDb.getAllComponents();
  const desktopComponents = (localInvRes.list || []).map(normalizeComponent);
  let mergedComponents = [];
  let addedFromDesktop = 0;

  if (mode === 'push') {
    await sqliteDb.saveAllComponents(mobileComponents);
    for (const mb of mobileBoms) {
      await sqliteDb.saveBomProject({ ...mb, username: mb.createdBy || 'Mobile' });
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
    await sqliteDb.saveAuditLogsBatchFromRemote(mobileLogs);
  }

  const finalBoms = await sqliteDb.getAllSavedBomsWithItems();
  // `includePasswordHash = false` so hashes never leave SQLite over HTTP
  const finalUsers = await sqliteDb.getAllUsers(false);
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
    users: finalUsers.map(sanitizeUserForResponse),
    auditLogs: logsRes.rows || [],
    lastSyncTime
  };
}

/**
 * Extracts a best-effort client IP string for login rate-limiting.
 *
 * @param {http.IncomingMessage} req
 * @returns {string}
 */
function getClientIp(req) {
  return String((req.socket && req.socket.remoteAddress) || 'unknown');
}

/**
 * Main HTTP router for the Mobile Sync Bridge.
 *
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
async function handleRequest(req, res) {
  const url = (req.url || '/').split('?')[0];

  // Preflight handling: only succeed when caller matches explicit CORS allowlist
  if (req.method === 'OPTIONS') {
    const cors = buildCorsHeaders(req);
    if (Object.keys(cors).length === 0) {
      res.writeHead(403, { 'X-Content-Type-Options': 'nosniff' });
      res.end();
      return;
    }
    res.writeHead(204, cors);
    res.end();
    return;
  }

  try {
    // Public liveness probe (minimal payload — no internal hosts, IPs, or DB names)
    if (req.method === 'GET' && url === '/api/health') {
      return sendJson(req, res, 200, {
        ok: true,
        service: 'lab-inventory-sync-bridge',
        version: '2.2.0',
        authRequired: true
      });
    }

    // All remaining endpoints require a valid Bearer / X-Bridge-Token secret
    const expectedToken = getActiveBridgeToken();
    const providedToken = extractRequestToken(req);
    if (!verifyBridgeToken(providedToken, expectedToken)) {
      return sendJson(req, res, 401, {
        ok: false,
        error: 'Unauthorized: Valid bridge bearer token required.'
      });
    }

    if (req.method === 'GET' && url === '/api/mysql/status') {
      const status = mysqlClient.getStatus();
      const test = await mysqlClient.testConnection();
      return sendJson(req, res, 200, {
        enabled: status.enabled,
        database: status.database,
        lastSyncTime: status.lastSyncTime,
        online: test.online,
        message: test.message
      });
    }

    if (req.method === 'POST' && url === '/api/mysql/test') {
      // Security: always test the host's configured MySQL server (ignore arbitrary caller hosts)
      const result = await mysqlClient.testConnection();
      return sendJson(req, res, 200, result);
    }

    if (req.method === 'POST' && url === '/api/mysql/config') {
      return sendJson(req, res, 403, {
        ok: false,
        error: 'Remote MySQL configuration changes are disabled. Configure MySQL locally on the Desktop app.'
      });
    }

    if (req.method === 'POST' && url === '/api/sync') {
      const body = await readJsonBody(req);
      const result = await handleSync(body);
      return sendJson(req, res, 200, result);
    }

    if (req.method === 'POST' && url === '/api/auth/login') {
      const body = await readJsonBody(req);
      const identifier = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!identifier || !password) {
        return sendJson(req, res, 400, { ok: false, error: 'Username and password are required.' });
      }

      const rateKey = `bridge:${getClientIp(req)}:${identifier.toLowerCase()}`;
      const limitStatus = authService.checkRateLimit(rateKey);
      if (!limitStatus.allowed) {
        return sendJson(req, res, 429, {
          ok: false,
          error: `Too many failed login attempts. Retry in ${limitStatus.retryAfterSeconds}s.`
        });
      }

      const targetCfg = resolveHostMysqlConfig();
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

      if (!userRecord || !verifyScryptPassword(password, userRecord.passwordHash)) {
        authService.recordFailedLogin(rateKey);
        return sendJson(req, res, 401, { ok: false, error: GENERIC_LOGIN_ERROR });
      }

      authService.clearRateLimit(rateKey);
      return sendJson(req, res, 200, { ok: true, user: sanitizeUserForResponse(userRecord) });
    }

    if (req.method === 'POST' && url === '/api/auth/register') {
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

      if (username.length < 3 || !emailRegex.test(email) || password.length < authService.MIN_PASSWORD_LENGTH) {
        return sendJson(req, res, 400, {
          ok: false,
          error: `Invalid registration details. Username >= 3 chars, valid email, password >= ${authService.MIN_PASSWORD_LENGTH} chars required.`
        });
      }

      // Block reserving or overwriting the root administrator account remotely
      if (username.toLowerCase() === 'admin') {
        return sendJson(req, res, 403, {
          ok: false,
          error: 'Registering the reserved "admin" account over the Sync Bridge is not permitted.'
        });
      }

      // Reject duplicates locally before inserting
      const localExistingUser = await sqliteDb.getUserByUsername(username);
      const localExistingEmail = await sqliteDb.getUserByEmail(email);
      if (localExistingUser || localExistingEmail) {
        return sendJson(req, res, 409, {
          ok: false,
          error: 'An account with that username or email already exists.'
        });
      }

      // Always hash server-side; client-supplied `passwordHash` is ignored
      const passwordHash = hashScryptPassword(password);
      const userObj = {
        username,
        email,
        passwordHash,
        role: 'user',
        canDeleteAll: false,
        canModifyInventory: true,
        canManageDatabase: false
      };

      const targetCfg = resolveHostMysqlConfig();
      if (targetCfg) {
        const pool = await createTempPool(targetCfg);
        try {
          await ensureSchemaOnPool(pool);
          const [existing] = await pool.query(
            'SELECT id FROM `lab_users` WHERE username = ? OR email = ? LIMIT 1;',
            [username, email]
          );
          if (existing && existing.length > 0) {
            return sendJson(req, res, 409, {
              ok: false,
              error: 'An account with that username or email already exists.'
            });
          }
          await pool.query(
            'INSERT INTO `lab_users` (`username`, `email`, `password_hash`, `role`, `can_delete_all`, `can_modify_inventory`, `can_manage_database`, `created_at`) VALUES (?, ?, ?, ?, 0, 1, 0, NOW());',
            [username, email, passwordHash, 'user']
          );
        } finally {
          await pool.end().catch(() => {});
        }
      }

      await sqliteDb.createUser({
        username,
        email,
        passwordHash,
        role: 'user',
        canDeleteAll: 0,
        canModifyInventory: 1,
        canManageDatabase: 0
      });

      return sendJson(req, res, 201, { ok: true, user: sanitizeUserForResponse(userObj) });
    }

    if (req.method === 'POST' && url === '/api/boms/delete') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(req, res, 400, { ok: false, error: 'BOM name required.' });

      const targetCfg = resolveHostMysqlConfig();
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
      return sendJson(req, res, 200, { ok: true, name });
    }

    if (req.method === 'POST' && url === '/api/ai/analyze-label') {
      const body = await readJsonBody(req);
      const apiKey = String(body.apiKey || process.env.GEMINI_API_KEY || '').trim();
      const imageBase64 = String(body.imageBase64 || '').trim();
      const mimeType = String(body.mimeType || 'image/jpeg');
      if (!apiKey) {
        return sendJson(req, res, 400, { ok: false, error: 'No Gemini API key configured on bridge or mobile app.' });
      }
      if (!imageBase64) {
        return sendJson(req, res, 400, { ok: false, error: 'No image data provided.' });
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
        return sendJson(req, res, apiResp.status, { ok: false, error: rawJson?.error?.message || 'Gemini API request failed.' });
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
      return sendJson(req, res, 200, { ok: true, data: parsed });
    }

    return sendJson(req, res, 404, { ok: false, error: `Unknown endpoint: ${url}` });
  } catch (err) {
    return sendJson(req, res, 500, { ok: false, error: err.message || 'Internal bridge error' });
  }
}

/**
 * Starts the Mobile Sync Bridge HTTP server on the configured port.
 *
 * @param {number} [port=DEFAULT_BRIDGE_PORT]
 * @returns {Promise<Object>} Bridge metadata including running state and URLs.
 */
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
      console.log(`[SyncBridge] Listening on ${info.primaryUrl} (Bearer token auth ENABLED; LAN IPs: ${info.lanIps.join(', ') || 'localhost'})`);
      resolve(info);
    });
  });
}

/**
 * Gracefully stops the Mobile Sync Bridge HTTP server if running.
 *
 * @returns {Promise<void>}
 */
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
  getLanIps,
  getActiveBridgeToken
};
