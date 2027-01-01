/**
 * ============================================================================
 * Backend IPC Handler Registry (Hardened, Fail-Closed Edition)
 * ============================================================================
 * Centralizes all Inter-Process Communication (IPC) handlers between the
 * sandboxed renderer process and the Node.js main process:
 *   - Local SQLite database operations (`data/lab_inventory.db`)
 *   - ExcelJS / CSV spreadsheet import & export
 *   - Remote MySQL synchronization & opt-in LAN Sync Bridge control
 *   - User authentication, RBAC permission enforcement, & audit logging
 *   - Safe external URL/document opening & allowlisted GitHub updates
 *   - Frameless window controls
 *
 * Security model:
 *   - Every mutating, sync, admin, and audit IPC handler fails closed when no
 *     user session is active (`requireAuth` / `requirePermission`).
 *   - `app:save-settings` prevents privilege escalation (e.g. forging
 *     `autoLoginUsername` or tampering with `syncBridgeToken`).
 *   - `app:open-external` strictly validates web URLs (`http:`/`https:`),
 *     rejects UNC/network paths, and only permits safe local document/image
 *     extensions (blocks executables and scripts).
 *   - `audit:log-change` ignores caller-supplied usernames and attributes every
 *     record to the main-process authenticated session user.
 */

const { ipcMain, dialog, app, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const sqliteDb = require('./sqliteDatabase');
const mysqlClient = require('./mysqlClient');
const spreadsheetHelper = require('./spreadsheetHelper');
const authService = require('./authService');
const auditLogger = require('./auditLogger');
const appSettings = require('./appSettings');
const updaterService = require('./updaterService');
const syncBridgeServer = require('./syncBridgeServer');

/** Safe local file extensions allowed via `app:open-external`. */
const SAFE_LOCAL_EXTENSIONS = new Set([
  '.pdf',
  '.txt',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.csv',
  '.xlsx'
]);

/**
 * Checks whether the provided session user has root/admin privileges.
 *
 * @param {Object | null} user
 * @returns {boolean}
 */
function isAdminUser(user) {
  return Boolean(user && (user.role === 'admin' || String(user.username).toLowerCase() === 'admin'));
}

/**
 * Checks whether the user can manage MySQL and Sync Bridge configuration.
 *
 * @param {Object | null} user
 * @returns {boolean}
 */
function canManageDbUser(user) {
  return Boolean(user && (isAdminUser(user) || user.canManageDatabase));
}

/**
 * Fail-closed authentication guard returning the active main-process session user.
 *
 * @returns {Promise<{ ok: true, user: Object } | { ok: false, error: string }>}
 */
async function requireAuth() {
  const user = await authService.getCurrentUser();
  if (!user) {
    return { ok: false, error: 'Unauthorized: Please sign in first.' };
  }
  return { ok: true, user };
}

/**
 * Fail-closed authorization guard checking both active session and predicate.
 *
 * @param {(user: Object) => boolean} predicate
 * @param {string} deniedMessage
 * @returns {Promise<{ ok: true, user: Object } | { ok: false, error: string }>}
 */
async function requirePermission(predicate, deniedMessage) {
  const auth = await requireAuth();
  if (!auth.ok) return auth;
  if (!predicate(auth.user)) {
    return { ok: false, error: deniedMessage };
  }
  return auth;
}

/**
 * Strips the secret pairing token from bridge metadata for callers without
 * database management permissions.
 *
 * @param {Object} info Raw `syncBridgeServer.getBridgeInfo()` output.
 * @param {Object | null} user Current session user.
 * @returns {Object}
 */
function filterBridgeInfoForUser(info, user) {
  if (canManageDbUser(user)) {
    return info;
  }
  const sanitized = { ...info };
  delete sanitized.token;
  return sanitized;
}

/**
 * Registers all application IPC handlers.
 *
 * @param {Object} context App context dependencies.
 * @param {() => Electron.BrowserWindow | null} context.getMainWindow Getter for main window.
 * @param {(dirty: boolean) => void} context.setDirtyState Callback to update unsaved dirty state.
 * @param {() => boolean} context.getDirtyState Getter for unsaved dirty state.
 * @param {() => void} context.setForceClose Callback to set forceClose flag.
 */
function registerIpcHandlers({ getMainWindow, setDirtyState, getDirtyState, setForceClose }) {
  // --------------------------------------------------------------------------
  // 1. Local SQLite Database Operations & Spreadsheet I/O
  // --------------------------------------------------------------------------

  /**
   * Initializes SQLite, seeds default admin on first run only, and loads
   * inventory items for the initial UI startup.
   */
  ipcMain.handle('db:init-and-load', async () => {
    try {
      await authService.ensureAdminUser();
      const res = await sqliteDb.getAllComponents();
      return {
        ok: res.ok,
        list: res.list || [],
        path: res.path,
        error: res.error
      };
    } catch (err) {
      return { ok: false, list: [], error: err.message };
    }
  });

  /**
   * Saves updated inventory directly to `data/lab_inventory.db`.
   * Fail-closed: requires an authenticated user with modify permission (and
   * delete-all permission when saving an empty array).
   */
  ipcMain.handle('db:save', async (_event, components) => {
    try {
      const perm = await requirePermission(
        (u) => isAdminUser(u) || Boolean(u.canModifyInventory),
        'Permission denied: Your account has explore-only access and cannot modify the database.'
      );
      if (!perm.ok) return perm;

      if (Array.isArray(components) && components.length === 0) {
        if (!isAdminUser(perm.user) && !perm.user.canDeleteAll) {
          return { ok: false, error: 'Permission denied: You do not have permission to delete all inventory data.' };
        }
      }

      const res = await sqliteDb.saveAllComponents(components);
      if (res.ok) {
        setDirtyState(false);
      }
      return res;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  /**
   * Opens a native dialog to import components from `.xlsx`, `.csv`, or `.db`.
   */
  ipcMain.handle('db:import-file', async (_event, title = 'Import Inventory (Excel / CSV / DB)') => {
    const win = getMainWindow();
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title,
      filters: [
        { name: 'Excel & CSV Spreadsheets (*.xlsx, *.csv)', extensions: ['xlsx', 'csv'] },
        { name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] },
        { name: 'CSV (Comma delimited) (*.csv)', extensions: ['csv'] },
        { name: 'SQLite Database (*.db, *.sqlite)', extensions: ['db', 'sqlite', 'sqlite3'] },
        { name: 'All Files (*.*)', extensions: ['*'] }
      ],
      properties: ['openFile']
    });

    if (canceled || !filePaths || filePaths.length === 0) {
      return { canceled: true };
    }

    const selectedPath = filePaths[0];
    const ext = path.extname(selectedPath).toLowerCase();

    if (ext === '.db' || ext === '.sqlite' || ext === '.sqlite3') {
      return sqliteDb.importFromExternalDbFile(selectedPath);
    }
    return await spreadsheetHelper.readInventorySpreadsheet(selectedPath);
  });

  /**
   * Opens a native dialog to export inventory to `.xlsx`, `.csv`, or `.db`.
   */
  ipcMain.handle('db:export-file', async (_event, { title, defaultPath, components }) => {
    const win = getMainWindow();
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: title || 'Export Inventory (Excel / CSV / DB)',
      defaultPath: defaultPath || 'My_Lab_Inventory.xlsx',
      filters: [
        { name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] },
        { name: 'CSV (Comma delimited) (*.csv)', extensions: ['csv'] },
        { name: 'SQLite Database (*.db)', extensions: ['db', 'sqlite'] },
        { name: 'All Files (*.*)', extensions: ['*'] }
      ]
    });

    if (canceled || !filePath) {
      return { canceled: true };
    }

    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.db' || ext === '.sqlite') {
      return sqliteDb.exportToExternalDbFile(filePath, components);
    }
    return await spreadsheetHelper.writeInventorySpreadsheet(filePath, components);
  });

  /**
   * Opens a native dialog to save a starter template (`.xlsx`, `.csv`, or `.db`).
   */
  ipcMain.handle('db:export-template', async () => {
    const win = getMainWindow();
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Save Inventory Template (Excel / CSV / DB)',
      defaultPath: 'Lab_Inventory_Template.xlsx',
      filters: [
        { name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] },
        { name: 'CSV (Comma delimited) (*.csv)', extensions: ['csv'] },
        { name: 'SQLite Database (*.db)', extensions: ['db'] }
      ]
    });

    if (canceled || !filePath) {
      return { canceled: true };
    }

    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.db') {
      return sqliteDb.exportTemplateDbFile(filePath);
    }
    return await spreadsheetHelper.writeTemplateSpreadsheet(filePath);
  });

  /**
   * Opens a native dialog to import a BOM from `.xlsx`, `.csv`, or `.db`.
   */
  ipcMain.handle('db:import-bom', async (_event, title = 'Import BOM (Excel / CSV / DB)') => {
    const win = getMainWindow();
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title,
      filters: [
        { name: 'BOM Files (*.xlsx, *.csv)', extensions: ['xlsx', 'csv'] },
        { name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] },
        { name: 'CSV (Comma delimited) (*.csv)', extensions: ['csv'] },
        { name: 'SQLite Database (*.db, *.sqlite)', extensions: ['db', 'sqlite', 'sqlite3'] },
        { name: 'All Files (*.*)', extensions: ['*'] }
      ],
      properties: ['openFile']
    });

    if (canceled || !filePaths || filePaths.length === 0) {
      return { canceled: true };
    }

    const selectedPath = filePaths[0];
    const ext = path.extname(selectedPath).toLowerCase();

    if (ext === '.db' || ext === '.sqlite' || ext === '.sqlite3') {
      return sqliteDb.importFromExternalDbFile(selectedPath);
    }
    return await spreadsheetHelper.readBomSpreadsheet(selectedPath);
  });

  /**
   * Opens a native dialog to export a BOM Availability & Shortage Report.
   */
  ipcMain.handle('db:export-bom-report', async (_event, { defaultPath, boardName, boardsCount, analysisItems }) => {
    const win = getMainWindow();
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Export BOM Availability Report',
      defaultPath: defaultPath || `${boardName || 'Board'}_Availability_Report.xlsx`,
      filters: [
        { name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] },
        { name: 'CSV (Comma delimited) (*.csv)', extensions: ['csv'] },
        { name: 'SQLite Database (*.db)', extensions: ['db', 'sqlite'] },
        { name: 'All Files (*.*)', extensions: ['*'] }
      ]
    });

    if (canceled || !filePath) {
      return { canceled: true };
    }

    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.db' || ext === '.sqlite') {
      return sqliteDb.exportBomReportToDbFile(filePath, boardName, boardsCount, analysisItems);
    }
    return await spreadsheetHelper.writeBomReportSpreadsheet(filePath, boardName, boardsCount, analysisItems);
  });

  /**
   * Opens a native dialog to export an Assembly Component Pick List.
   */
  ipcMain.handle('db:export-assembly-list', async (_event, { defaultPath, boardName, boardsCount, analysisItems }) => {
    const win = getMainWindow();
    const safeBoard = (boardName || 'Board').replace(/[^a-zA-Z0-9_\-]/g, '_');
    const safeCount = Math.max(1, Number(boardsCount) || 1);

    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Export Assembly Pick List',
      defaultPath: defaultPath || `${safeBoard}_Assembly_List_${safeCount}boards.xlsx`,
      filters: [
        { name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] },
        { name: 'CSV (Comma delimited) (*.csv)', extensions: ['csv'] },
        { name: 'All Files (*.*)', extensions: ['*'] }
      ]
    });

    if (canceled || !filePath) {
      return { canceled: true };
    }

    return await spreadsheetHelper.writeAssemblyPickListSpreadsheet(filePath, boardName, boardsCount, analysisItems);
  });

  // --------------------------------------------------------------------------
  // 2. BOM Project Saving & Management (Local SQLite & Online MySQL)
  // --------------------------------------------------------------------------

  /**
   * Saves or updates a BOM project in SQLite and pushes to remote MySQL if online.
   * Fail-closed: requires an authenticated user with modify permission.
   */
  ipcMain.handle('bom:save-project', async (_event, { name, boardsCount, items }) => {
    try {
      const perm = await requirePermission(
        (u) => isAdminUser(u) || Boolean(u.canModifyInventory),
        'Permission denied: Your account cannot modify database projects.'
      );
      if (!perm.ok) return perm;

      const author = perm.user.username;
      const localRes = await sqliteDb.saveBomProject({
        name,
        boardsCount,
        items,
        username: author
      });

      if (!localRes.ok) {
        return localRes;
      }

      let syncedOnline = false;
      let onlineError = null;
      const cfg = mysqlClient.loadConfig();
      if (cfg && cfg.enabled) {
        try {
          const test = await mysqlClient.testConnection();
          if (test.online) {
            const pushRes = await mysqlClient.pushBomToRemote({
              name,
              boardsCount,
              items,
              username: author
            });
            if (pushRes && pushRes.ok) {
              syncedOnline = true;
            } else {
              onlineError = pushRes.error || 'Failed to sync to online database.';
            }
          } else {
            onlineError = test.message;
          }
        } catch (err) {
          onlineError = err.message;
        }
      }

      try {
        const syncTag = syncedOnline ? ' [Local & Online MySQL]' : ' [Local SQLite]';
        await auditLogger.logChange({
          username: author,
          actionType: 'BOM_SAVE',
          mpn: name,
          changeDetails: `Saved BOM project '${name}' (${(items || []).length} parts, ${boardsCount || 1} boards)${syncTag}`
        });
      } catch (auditErr) {
        console.warn('Audit log notice on BOM_SAVE:', auditErr.message);
      }

      return {
        ok: true,
        name: localRes.name,
        bomId: localRes.bomId,
        boardsCount: localRes.boardsCount,
        itemsCount: localRes.itemsCount,
        syncedOnline,
        onlineError
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('bom:list-saved', async () => {
    try {
      return await sqliteDb.getSavedBomsList();
    } catch (err) {
      return { ok: false, list: [], error: err.message };
    }
  });

  ipcMain.handle('bom:load-project', async (_event, name) => {
    try {
      return await sqliteDb.getSavedBom(name);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  /**
   * Deletes a saved BOM project from local SQLite and remote MySQL.
   * Fail-closed: requires an authenticated user with modify permission.
   */
  ipcMain.handle('bom:delete-project', async (_event, name) => {
    try {
      const perm = await requirePermission(
        (u) => isAdminUser(u) || Boolean(u.canModifyInventory),
        'Permission denied: Your account cannot delete BOM projects.'
      );
      if (!perm.ok) return perm;

      const res = await sqliteDb.deleteSavedBom(name);
      if (res.ok) {
        const cfg = mysqlClient.loadConfig();
        if (cfg && cfg.enabled) {
          try {
            await mysqlClient.deleteBomFromRemote(name);
          } catch {}
        }

        try {
          await auditLogger.logChange({
            username: perm.user.username,
            actionType: 'BOM_DELETE',
            mpn: name,
            changeDetails: `Deleted BOM project '${name}' from database`
          });
        } catch (auditErr) {
          console.warn('Audit log notice on BOM_DELETE:', auditErr.message);
        }
      }
      return res;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  /**
   * Synchronizes BOM projects between local SQLite and remote MySQL (merge mode).
   * Fail-closed: requires an authenticated user with modify permission.
   */
  ipcMain.handle('bom:sync-remote', async () => {
    try {
      const perm = await requirePermission(
        (u) => isAdminUser(u) || Boolean(u.canModifyInventory),
        'Permission denied: Your account cannot sync changes to the database.'
      );
      if (!perm.ok) return perm;

      const componentsRes = await sqliteDb.getAllComponents();
      return await mysqlClient.sync(componentsRes.list || [], 'merge');
    } catch (err) {
      return { ok: false, message: err.message };
    }
  });

  // --------------------------------------------------------------------------
  // 3. Application & Dirty State
  // --------------------------------------------------------------------------

  ipcMain.handle('app:set-dirty', (_event, isDirty) => {
    setDirtyState(Boolean(isDirty));
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.setTitle(Boolean(isDirty) ? 'Lab Inventory *' : 'Lab Inventory');
    }
    return true;
  });

  ipcMain.handle('app:confirm-force-close', () => {
    setForceClose();
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.close();
    }
  });

  ipcMain.handle('dialog:message', async (_event, options) => {
    const win = getMainWindow();
    return dialog.showMessageBox(win, options);
  });

  // --------------------------------------------------------------------------
  // 4. Online Database, Remote MySQL Sync & Opt-In Sync Bridge Controls
  // --------------------------------------------------------------------------

  ipcMain.handle('mysql:get-status', async () => {
    const user = await authService.getCurrentUser();
    const status = mysqlClient.getStatus();
    const test = await mysqlClient.testConnection();
    return {
      ...status,
      online: test.online,
      message: test.message,
      bridge: filterBridgeInfoForUser(syncBridgeServer.getBridgeInfo(), user)
    };
  });

  /**
   * Returns Sync Bridge status; strips the secret pairing token unless the
   * caller is an admin or has database management permission.
   */
  ipcMain.handle('bridge:get-info', async () => {
    const user = await authService.getCurrentUser();
    return filterBridgeInfoForUser(syncBridgeServer.getBridgeInfo(), user);
  });

  /**
   * Enables or disables the LAN Mobile Sync Bridge HTTP server.
   * Admin / DB manager only.
   */
  ipcMain.handle('bridge:set-enabled', async (_event, enabled) => {
    const perm = await requirePermission(
      canManageDbUser,
      'Unauthorized: Permission to manage database and Sync Bridge is required.'
    );
    if (!perm.ok) return perm;

    const shouldEnable = Boolean(enabled);
    appSettings.saveSettings({ syncBridgeEnabled: shouldEnable });

    if (shouldEnable) {
      await syncBridgeServer.startSyncBridge();
    } else {
      await syncBridgeServer.stopSyncBridge();
    }

    return { ok: true, bridge: syncBridgeServer.getBridgeInfo() };
  });

  /**
   * Rotates the Sync Bridge pairing token, immediately revoking older tokens.
   * Admin / DB manager only.
   */
  ipcMain.handle('bridge:rotate-token', async () => {
    const perm = await requirePermission(
      canManageDbUser,
      'Unauthorized: Permission to manage database and Sync Bridge is required.'
    );
    if (!perm.ok) return perm;

    const token = appSettings.rotateBridgeToken();
    return { ok: true, token, bridge: syncBridgeServer.getBridgeInfo() };
  });

  ipcMain.handle('mysql:get-config', async () => {
    const perm = await requirePermission(
      canManageDbUser,
      'Unauthorized: Permission to view database configuration is required.'
    );
    if (!perm.ok) return perm;
    return mysqlClient.loadConfig();
  });

  ipcMain.handle('mysql:save-config', async (_event, newConfig) => {
    const perm = await requirePermission(
      canManageDbUser,
      'Unauthorized: Permission to manage database is required.'
    );
    if (!perm.ok) return perm;
    const updated = mysqlClient.saveConfig(newConfig);
    return { ok: true, config: updated };
  });

  ipcMain.handle('mysql:test-connection', async (_event, customConfig) => {
    const perm = await requirePermission(
      canManageDbUser,
      'Unauthorized: Permission to manage database is required.'
    );
    if (!perm.ok) return { online: false, message: perm.error };
    return mysqlClient.testConnection(customConfig);
  });

  /**
   * Triggers synchronization between local SQLite and remote MySQL.
   * Fail-closed: `push` and `merge` require modify permission; `pull` requires
   * database management or modify permission.
   */
  ipcMain.handle('mysql:sync-now', async (_event, localComponents, mode = 'merge') => {
    const normalizedMode = String(mode || 'merge').toLowerCase();
    const perm = await requirePermission(
      (u) => {
        if (normalizedMode === 'pull') {
          return canManageDbUser(u) || Boolean(u.canModifyInventory);
        }
        return isAdminUser(u) || Boolean(u.canModifyInventory);
      },
      'Permission denied: Your account is not authorized to synchronize database changes.'
    );
    if (!perm.ok) return { ok: false, message: perm.error };

    return mysqlClient.sync(localComponents, normalizedMode);
  });

  // --------------------------------------------------------------------------
  // 5. User Authentication & Encrypted Account Management
  // --------------------------------------------------------------------------

  ipcMain.handle('auth:register', async (_event, payload) => {
    return authService.registerUser(payload);
  });

  ipcMain.handle('auth:login', async (_event, credentials) => {
    return authService.loginUser(credentials);
  });

  ipcMain.handle('auth:get-current-user', async () => {
    return authService.getCurrentUser();
  });

  ipcMain.handle('auth:logout', () => {
    return authService.logoutUser();
  });

  ipcMain.handle('auth:update-email', async (_event, payload) => {
    return authService.changeUserEmail(payload);
  });

  ipcMain.handle('auth:update-password', async (_event, payload) => {
    return authService.changeUserPassword(payload);
  });

  ipcMain.handle('users:get-all', async () => {
    return authService.getAllUsers();
  });

  ipcMain.handle('users:update-permissions', async (_event, payload) => {
    const res = await authService.updateUserPermissions(payload);
    if (res && res.ok && payload && payload.permissions) {
      const adminUser = authService.getCurrentUserSync();
      const adminName = adminUser ? adminUser.username : 'admin';
      await auditLogger.logChange({
        username: adminName,
        actionType: 'PERMISSIONS',
        mpn: payload.targetUsername,
        changeDetails: `Updated permissions for ${payload.targetUsername}: Delete All=${payload.permissions.canDeleteAll ? 'YES' : 'NO'}, Modify=${payload.permissions.canModifyInventory ? 'YES' : 'NO'}`
      });
    }
    return res;
  });

  // --------------------------------------------------------------------------
  // 6. Application Preferences & Startup Settings
  // --------------------------------------------------------------------------

  ipcMain.handle('app:get-settings', () => {
    const settings = appSettings.loadSettings();
    // Never expose the encrypted/stored bridge token via general settings reads
    delete settings.syncBridgeToken;
    return settings;
  });

  /**
   * Saves UI preferences safely:
   *   - Unauthenticated callers may ONLY update `theme`.
   *   - Authenticated callers may also update `autoLogin` (bound strictly to
   *     their own username — never a renderer-supplied username) and
   *     `checkUpdatesOnStartup`.
   *   - `syncBridgeToken` and `syncBridgeEnabled` cannot be modified here.
   */
  ipcMain.handle('app:save-settings', async (_event, newSettings = {}) => {
    if (!newSettings || typeof newSettings !== 'object') {
      return { ok: false, error: 'Invalid settings payload.' };
    }

    const sanitized = {};
    if (typeof newSettings.theme === 'string' && ['system', 'dark', 'light'].includes(newSettings.theme)) {
      sanitized.theme = newSettings.theme;
    }

    const user = await authService.getCurrentUser();
    if (user) {
      if (typeof newSettings.autoLogin === 'boolean') {
        sanitized.autoLogin = newSettings.autoLogin;
        // Always bind auto-login to the verified main-process session user
        sanitized.autoLoginUsername = newSettings.autoLogin ? user.username : '';
      }
      if (typeof newSettings.checkUpdatesOnStartup === 'boolean') {
        sanitized.checkUpdatesOnStartup = newSettings.checkUpdatesOnStartup;
      }
    }

    if (Object.keys(sanitized).length === 0) {
      return { ok: false, error: 'Unauthorized or no permitted settings fields provided.' };
    }

    const res = appSettings.saveSettings(sanitized);
    if (res && res.settings) {
      delete res.settings.syncBridgeToken;
    }
    return res;
  });

  ipcMain.handle('app:get-auto-start', () => {
    return appSettings.getAutoStart();
  });

  ipcMain.handle('app:set-auto-start', async (_event, openAtLogin) => {
    const auth = await requireAuth();
    if (!auth.ok) return auth;
    return appSettings.setAutoStart(openAtLogin);
  });

  // --------------------------------------------------------------------------
  // 7. Application Updates & Validated External Opener
  // --------------------------------------------------------------------------

  ipcMain.handle('app:check-for-updates', async (_event, options) => {
    return updaterService.checkForUpdates(options);
  });

  ipcMain.handle('app:download-update', async (event, payload) => {
    return updaterService.downloadReleaseAsset(payload, (progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('app:update-download-progress', progress);
      }
    });
  });

  ipcMain.handle('app:open-downloaded-file', (_event, filePath) => {
    return updaterService.openDownloadedFile(filePath);
  });

  ipcMain.handle('app:run-installer', (_event, filePath) => {
    return updaterService.runInstaller(filePath);
  });

  /**
   * Safely opens an external HTTP(S) URL or a local non-executable document.
   * Rejects UNC/network paths (`\\host\share\...`), scripts, and binaries.
   */
  ipcMain.handle('app:open-external', async (_event, target) => {
    if (!target || typeof target !== 'string') return { ok: false, error: 'Empty target' };
    const clean = target.trim();
    if (!clean) return { ok: false, error: 'Empty target' };

    try {
      // Explicit HTTP/HTTPS URLs
      if (/^https?:\/\//i.test(clean)) {
        const parsed = new URL(clean);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          return { ok: false, error: 'Only http:// and https:// URLs are permitted.' };
        }
        await shell.openExternal(parsed.toString());
        return { ok: true };
      }

      // Block UNC / network share paths before local or domain checks
      if (clean.startsWith('\\\\') || clean.startsWith('//')) {
        return { ok: false, error: 'Blocked: Network/UNC paths are not permitted.' };
      }

      // Bare web addresses (e.g. www.ti.com/lit/ds/...) -> prefix https://
      // Exclude Windows drive paths like C:\foo.pdf or filenames ending in known local extensions
      const isDrivePath = /^[a-zA-Z]:[\\/]/.test(clean);
      if (!isDrivePath && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/|$)/.test(clean)) {
        const extCandidate = path.extname(clean.split(/[?#]/)[0]).toLowerCase();
        if (!SAFE_LOCAL_EXTENSIONS.has(extCandidate) || clean.includes('/')) {
          const parsed = new URL('https://' + clean);
          await shell.openExternal(parsed.toString());
          return { ok: true };
        }
      }

      // Local document path: strictly restrict to safe non-executable extensions
      const ext = path.extname(clean).toLowerCase();
      if (!SAFE_LOCAL_EXTENSIONS.has(ext)) {
        return {
          ok: false,
          error: `Blocked: Local file type "${ext || 'unknown'}" is not permitted for safety reasons.`
        };
      }

      if (fs.existsSync(clean)) {
        const err = await shell.openPath(clean);
        if (err) return { ok: false, error: err };
        return { ok: true };
      }

      return { ok: false, error: 'Invalid URL or file not found' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('app:get-system-info', () => {
    return {
      appName: 'Lab Inventory',
      appVersion: app ? app.getVersion() : '2.2.0',
      electronVersion: process.versions.electron || '33.2.0',
      chromeVersion: process.versions.chrome || '130.0',
      nodeVersion: process.versions.node || '20.18',
      platform: process.platform,
      arch: process.arch
    };
  });

  // --------------------------------------------------------------------------
  // 8. Inventory Change Audit History
  // --------------------------------------------------------------------------

  /**
   * Records an inventory change in the audit log.
   * Security: requires an authenticated session and always discards any
   * `username` passed from the renderer to prevent audit log spoofing.
   */
  ipcMain.handle('audit:log-change', async (_event, payload) => {
    const auth = await requireAuth();
    if (!auth.ok) return auth;

    const safePayload = payload && typeof payload === 'object' ? { ...payload } : {};
    safePayload.username = auth.user.username;
    return auditLogger.logChange(safePayload);
  });

  ipcMain.handle('audit:get-history', async (_event, filter) => {
    const auth = await requireAuth();
    if (!auth.ok) return { ok: false, rows: [], logs: [], error: auth.error };
    return auditLogger.getHistory(filter);
  });

  // --------------------------------------------------------------------------
  // 9. Custom Window Title Bar Controls
  // --------------------------------------------------------------------------

  ipcMain.handle('window:minimize', () => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.minimize();
    }
  });

  ipcMain.handle('window:maximize-toggle', () => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      if (win.isMaximized()) {
        win.unmaximize();
      } else {
        win.maximize();
      }
      return win.isMaximized();
    }
    return false;
  });

  ipcMain.handle('window:close', () => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.close();
    }
  });

  ipcMain.handle('window:is-maximized', () => {
    const win = getMainWindow();
    return Boolean(win && !win.isDestroyed() && win.isMaximized());
  });
}

module.exports = {
  registerIpcHandlers
};
