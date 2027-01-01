/**
 * ============================================================================
 * Lab Inventory Standalone MySQL Sync Bridge (Zero-Electron, Hardened)
 * ============================================================================
 * Deploy to Railway or run locally (`npm install && npm start`) to connect
 * the React Native Mobile App with your remote MySQL database.
 *
 * Security controls:
 *   - Requires Bearer / `X-Bridge-Token` authentication verified with
 *     `crypto.timingSafeEqual` on every endpoint except minimal `GET /api/health`.
 *   - Never emits wildcard CORS (`*`). Set `SYNC_BRIDGE_CORS_ORIGIN` to a
 *     single trusted browser origin only if web access is explicitly required.
 *   - Never returns `passwordHash` / `password_hash` over HTTP.
 *   - Ignores caller-supplied `mysqlConfig` payloads across all routes to
 *     prevent SSRF / internal port scanning; reads only server env vars.
 *   - Disables `multipleStatements` and enforces verified TLS (`MYSQL_SSL=true`).
 *   - Blocks `admin` registration (`403`), ignores client-supplied hashes,
 *     enforces an 8-character password minimum (`400`), rejects duplicates (`409`),
 *     and rate-limits `/api/auth/login` (`429`) with generic error messages.
 *
 * Environment variables:
 *   PORT                    - HTTP listen port (default: 47820)
 *   SYNC_BRIDGE_TOKEN       - Secret Bearer token (strongly recommended in prod)
 *   SYNC_BRIDGE_CORS_ORIGIN - Optional single trusted browser origin (no `*`)
 *   MYSQL_HOST              - MySQL server hostname
 *   MYSQL_PORT              - MySQL port (default: 3306)
 *   MYSQL_USER              - MySQL username
 *   MYSQL_PASSWORD          - MySQL password
 *   MYSQL_DATABASE          - MySQL database name
 *   MYSQL_SSL               - Set to "true" to enforce verified TLS connections
 *   GEMINI_API_KEY          - Optional server-side Gemini key for label scans
 */

const http = require('http');
const crypto = require('crypto');
const mysql = require('mysql2/promise');

const PORT = Number(process.env.PORT || process.env.SYNC_BRIDGE_PORT || 47820);
const MIN_PASSWORD_LENGTH = 8;
const RATE_LIMIT_MAX_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_LOCKOUT_MS = 5 * 60 * 1000;
const GENERIC_LOGIN_ERROR = 'Invalid username/email or password.';

const USING_ENV_TOKEN = Boolean(process.env.SYNC_BRIDGE_TOKEN && process.env.SYNC_BRIDGE_TOKEN.trim());
const ACTIVE_BRIDGE_TOKEN = USING_ENV_TOKEN
  ? process.env.SYNC_BRIDGE_TOKEN.trim()
  : crypto.randomBytes(32).toString('hex');

/** @type {Map<string, { count: number, firstAttemptAt: number, lockedUntil: number }>} */
const loginAttemptMap = new Map();

/**
 * Checks whether a login bucket (`ip:username`) is currently locked out.
 *
 * @param {string} key Rate-limit bucket key.
 * @returns {{ allowed: boolean, retryAfterSeconds?: number }}
 */
function checkRateLimit(key) {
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

/**
 * Records a failed login attempt and locks the bucket after the threshold.
 *
 * @param {string} key Rate-limit bucket key.
 */
function recordFailedLogin(key) {
  const now = Date.now();
  if (loginAttemptMap.size > 500) {
    for (const [k, v] of loginAttemptMap.entries()) {
      if (v.lockedUntil <= now && now - v.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
        loginAttemptMap.delete(k);
      }
    }
  }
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

/**
 * Clears the failed-attempt bucket after a successful authentication.
 *
 * @param {string} key Rate-limit bucket key.
 */
function clearRateLimit(key) {
  loginAttemptMap.delete(key);
}

/**
 * Reads the host MySQL configuration exclusively from server environment
 * variables. Caller-supplied `mysqlConfig` payloads are ignored for SSRF safety.
 *
 * @returns {Object | null}
 */
function getHostMysqlConfig() {
  if (!process.env.MYSQL_HOST) return null;
  return {
    enabled: true,
    host: String(process.env.MYSQL_HOST).trim(),
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: String(process.env.MYSQL_USER || 'root').trim(),
    password: String(process.env.MYSQL_PASSWORD || ''),
    database: String(process.env.MYSQL_DATABASE || 'lab_inventory_db').trim(),
    ssl: String(process.env.MYSQL_SSL || '').toLowerCase() === 'true',
    connectTimeout: 6000
  };
}

/**
 * Extracts a bearer token from `Authorization: Bearer <token>` or `X-Bridge-Token`.
 *
 * @param {http.IncomingMessage} req
 * @returns {string}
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
 * Performs a constant-time comparison between caller and server tokens.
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
 * Returns strict CORS headers only when `SYNC_BRIDGE_CORS_ORIGIN` is set to a
 * specific origin (never `*`) matching the incoming `Origin` header.
 *
 * @param {http.IncomingMessage} req
 * @returns {Object<string, string>}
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
 * Strips password hashes from user objects before serializing HTTP responses.
 *
 * @param {Object | null} user
 * @returns {Object | null}
 */
function sanitizeUser(user) {
  if (!user || typeof user !== 'object') return user;
  const copy = { ...user };
  delete copy.passwordHash;
  delete copy.password_hash;
  return copy;
}

/**
 * Writes a JSON response with security headers and optional strict CORS.
 *
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {Object} data
 */
function sendJson(req, res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...buildCorsHeaders(req)
  });
  res.end(JSON.stringify(data));
}

/**
 * Reads and parses a JSON request body with a hard byte limit.
 *
 * @param {http.IncomingMessage} req
 * @param {number} [maxBytes=15728640]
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

/**
 * Verifies a plaintext password against a stored `<salt>:<hash>` scrypt digest
 * using constant-time comparison.
 *
 * @param {string} candidatePassword
 * @param {string} storedHash
 * @returns {boolean}
 */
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

/**
 * Hashes a password with a cryptographically random 16-byte salt and scrypt.
 *
 * @param {string} password
 * @returns {string}
 */
function hashScryptPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(String(password), salt, 64);
  return `${salt}:${derivedKey.toString('hex')}`;
}

/**
 * Creates a hardened mysql2 connection pool (`multipleStatements: false` and
 * verified TLS when `MYSQL_SSL=true`).
 *
 * @param {Object} cfg
 * @returns {import('mysql2/promise').Pool}
 */
function createTempPool(cfg) {
  const opts = {
    host: cfg.host,
    port: Number(cfg.port) || 3306,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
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
 * Ensures required MySQL tables exist before queries execute.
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

function getClientIp(req) {
  return String((req.socket && req.socket.remoteAddress) || 'unknown');
}

const server = http.createServer(async (req, res) => {
  // Handle CORS preflight strictly (no wildcard `*`)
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

  const url = (req.url || '/').split('?')[0];
  try {
    // Minimal unauthenticated liveness check (no LAN IPs, hosts, or DB info)
    if (req.method === 'GET' && url === '/api/health') {
      return sendJson(req, res, 200, {
        ok: true,
        service: 'lab-inventory-sync-bridge-standalone',
        version: '2.2.0',
        authRequired: true
      });
    }

    // All remaining endpoints require a valid Bearer / X-Bridge-Token secret
    const providedToken = extractRequestToken(req);
    if (!verifyBridgeToken(providedToken, ACTIVE_BRIDGE_TOKEN)) {
      return sendJson(req, res, 401, {
        ok: false,
        error: 'Unauthorized: Valid bridge bearer token required.'
      });
    }

    if (req.method === 'POST' && url === '/api/mysql/config') {
      return sendJson(req, res, 403, {
        ok: false,
        error: 'Remote MySQL configuration changes are disabled. Use server environment variables.'
      });
    }

    if (req.method === 'POST' && url === '/api/mysql/test') {
      const cfg = getHostMysqlConfig();
      if (!cfg) {
        return sendJson(req, res, 400, { online: false, message: 'Server MYSQL_HOST environment variable is not configured.' });
      }
      const pool = createTempPool(cfg);
      try {
        const conn = await pool.getConnection();
        await conn.ping();
        conn.release();
        return sendJson(req, res, 200, { online: true, message: 'Successfully connected to MySQL database!' });
      } catch (err) {
        return sendJson(req, res, 200, { online: false, message: err.message });
      } finally {
        await pool.end().catch(() => {});
      }
    }

    if (req.method === 'POST' && url === '/api/sync') {
      const body = await readJsonBody(req);
      const cfg = getHostMysqlConfig();
      if (!cfg) {
        return sendJson(req, res, 400, { ok: false, message: 'Server MYSQL_HOST environment variable is required in standalone mode.' });
      }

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

        // Security: never select or transmit password_hash over the sync endpoint
        const [userRows] = await pool.query('SELECT id, username, email, role, can_delete_all, can_modify_inventory, can_manage_database FROM `lab_users`;');
        const users = userRows.map((r) => sanitizeUser({
          id: r.id, username: r.username, email: r.email,
          role: r.role || 'user', canDeleteAll: Boolean(r.can_delete_all),
          canModifyInventory: Boolean(r.can_modify_inventory ?? 1), canManageDatabase: Boolean(r.can_manage_database)
        }));

        const [logRows] = await pool.query('SELECT id, username, action_type, mpn, change_details, changed_at FROM `inventory_audit_log` ORDER BY id DESC LIMIT 500;');
        const auditLogs = logRows.map((r) => ({
          id: r.id, username: r.username, actionType: r.action_type, mpn: r.mpn || '',
          changeDetails: r.change_details || '', changedAt: r.changed_at ? new Date(r.changed_at).toISOString().replace('T', ' ').slice(0, 19) : ''
        }));

        return sendJson(req, res, 200, {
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
      const cfg = getHostMysqlConfig();
      if (!cfg) return sendJson(req, res, 400, { ok: false, error: 'Server MYSQL_HOST environment variable required.' });
      const identifier = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!identifier || !password) {
        return sendJson(req, res, 400, { ok: false, error: 'Username and password are required.' });
      }

      const rateKey = `${getClientIp(req)}:${identifier.toLowerCase()}`;
      const limitStatus = checkRateLimit(rateKey);
      if (!limitStatus.allowed) {
        return sendJson(req, res, 429, {
          ok: false,
          error: `Too many failed login attempts. Retry in ${limitStatus.retryAfterSeconds}s.`
        });
      }

      const pool = createTempPool(cfg);
      try {
        await ensureSchemaOnPool(pool);
        const [rows] = await pool.query(
          'SELECT id, username, email, password_hash, role, can_delete_all, can_modify_inventory, can_manage_database FROM `lab_users` WHERE username = ? OR email = ? LIMIT 1;',
          [identifier, identifier.toLowerCase()]
        );
        const r = rows && rows.length > 0 ? rows[0] : null;
        if (!r || !verifyScryptPassword(password, r.password_hash)) {
          recordFailedLogin(rateKey);
          return sendJson(req, res, 401, { ok: false, error: GENERIC_LOGIN_ERROR });
        }
        clearRateLimit(rateKey);
        return sendJson(req, res, 200, {
          ok: true,
          user: sanitizeUser({
            id: r.id, username: r.username, email: r.email,
            role: r.role || 'user', canDeleteAll: Boolean(r.can_delete_all),
            canModifyInventory: Boolean(r.can_modify_inventory ?? 1), canManageDatabase: Boolean(r.can_manage_database)
          })
        });
      } finally {
        await pool.end().catch(() => {});
      }
    }

    if (req.method === 'POST' && url === '/api/auth/register') {
      const body = await readJsonBody(req);
      const cfg = getHostMysqlConfig();
      if (!cfg) return sendJson(req, res, 400, { ok: false, error: 'Server MYSQL_HOST environment variable required.' });
      const username = String(body.username || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

      if (username.length < 3 || !emailRegex.test(email) || password.length < MIN_PASSWORD_LENGTH) {
        return sendJson(req, res, 400, {
          ok: false,
          error: `Invalid registration details. Username >= 3 chars, valid email, password >= ${MIN_PASSWORD_LENGTH} chars required.`
        });
      }

      if (username.toLowerCase() === 'admin') {
        return sendJson(req, res, 403, {
          ok: false,
          error: 'Registering the reserved "admin" account over the Sync Bridge is not permitted.'
        });
      }

      // Always hash server-side; ignore any client-supplied passwordHash
      const passwordHash = hashScryptPassword(password);
      const pool = createTempPool(cfg);
      try {
        await ensureSchemaOnPool(pool);
        const [existing] = await pool.query(
          'SELECT id FROM `lab_users` WHERE username = ? OR email = ? LIMIT 1;',
          [username, email]
        );
        if (existing && existing.length > 0) {
          return sendJson(req, res, 409, { ok: false, error: 'An account with that username or email already exists.' });
        }
        await pool.query(
          'INSERT INTO `lab_users` (`username`, `email`, `password_hash`, `role`, `can_delete_all`, `can_modify_inventory`, `can_manage_database`) VALUES (?, ?, ?, ?, 0, 1, 0);',
          [username, email, passwordHash, 'user']
        );
        return sendJson(req, res, 201, {
          ok: true,
          user: sanitizeUser({
            username, email, role: 'user',
            canDeleteAll: false, canModifyInventory: true, canManageDatabase: false
          })
        });
      } finally {
        await pool.end().catch(() => {});
      }
    }

    if (req.method === 'POST' && url === '/api/boms/delete') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(req, res, 400, { ok: false, error: 'BOM name required.' });
      const cfg = getHostMysqlConfig();
      if (!cfg) return sendJson(req, res, 400, { ok: false, error: 'Server MYSQL_HOST environment variable required.' });
      const pool = createTempPool(cfg);
      try {
        await ensureSchemaOnPool(pool);
        await pool.query('DELETE FROM `saved_boms` WHERE `name` = ?;', [name]);
        return sendJson(req, res, 200, { ok: true, name });
      } finally {
        await pool.end().catch(() => {});
      }
    }

    if (req.method === 'POST' && url === '/api/ai/analyze-label') {
      const body = await readJsonBody(req);
      const apiKey = String(process.env.GEMINI_API_KEY || body.apiKey || '').trim();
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
          mpn: { type: 'string' },
          quantity: { type: 'integer' },
          componentType: { type: 'string' },
          value: { type: 'string' },
          footprint: { type: 'string' },
          supplier: { type: 'string' },
          supplierPartNo: { type: 'string' },
          customerCode: { type: 'string' },
          notes: { type: 'string' }
        },
        required: ['mpn', 'quantity', 'componentType']
      };

      const prompt = 'Analyze this electronics component label/reel/bag photo and extract mpn, quantity (default 1), componentType, value, footprint, supplier, supplierPartNo, and customerCode.';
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
          response_format: { type: 'text', mime_type: 'application/json', schema }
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
            if (part.type === 'text' && part.text) textOut += part.text;
          }
        }
      }
      return sendJson(req, res, 200, { ok: true, data: JSON.parse(textOut || '{}') });
    }

    return sendJson(req, res, 404, { ok: false, error: `Unknown endpoint: ${url}` });
  } catch (err) {
    return sendJson(req, res, 500, { ok: false, error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Lab Inventory Standalone Sync Bridge listening on port ${PORT} (Bearer token auth ENABLED)`);
  if (!USING_ENV_TOKEN) {
    console.warn('[SECURITY] SYNC_BRIDGE_TOKEN env var is not set. Generated an ephemeral token for this session:');
    console.warn(`           ${ACTIVE_BRIDGE_TOKEN}`);
    console.warn('           Set SYNC_BRIDGE_TOKEN explicitly in production deployments.');
  }
});
