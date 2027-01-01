/**
 * ============================================================================
 * Main Electron Application Entry Point
 * ============================================================================
 * Coordinates the application lifecycle, hardened BrowserWindow setup,
 * frameless window controls, unsaved-change close guard, opt-in Sync Bridge
 * startup, and IPC handler registration.
 *
 * Security controls applied here:
 *   - `contextIsolation: true` and `nodeIntegration: false` prevent direct
 *     Node.js access from the renderer process.
 *   - `sandbox: true` isolates the renderer inside Chromium's OS sandbox.
 *   - `will-navigate` and `setWindowOpenHandler` block unexpected page
 *     navigations and popup windows.
 *   - The LAN Sync Bridge is opt-in and only starts automatically if the user
 *     explicitly enables it in Settings -> Database.
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const { registerIpcHandlers } = require('./ipcHandlers');
const appSettings = require('./appSettings');
const syncBridgeServer = require('./syncBridgeServer');

/**
 * Resolves an asset path relative to the bundled `assets/` directory.
 *
 * @param {...string} segments Path segments under `assets/`.
 * @returns {string} Absolute filesystem path to the requested asset.
 */
function getBundledAssetPath(...segments) {
  return path.join(__dirname, '../../assets', ...segments);
}

/** @type {Electron.BrowserWindow | null} */
let mainWindow = null;
/** @type {boolean} Tracks whether the renderer has unsaved inventory edits. */
let hasUnsavedChanges = false;
/** @type {boolean} When true, bypasses the unsaved-change close prompt once. */
let forceClose = false;

// Hardware & privacy/startup performance switches
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,SpareRendererForSitePerProcess');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('no-pings');

// Enforce a single running instance to prevent concurrent SQLite file overwrites
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

/**
 * Creates and configures the main desktop application window with strict
 * Chromium/Electron security defaults.
 */
function createWindow() {
  const iconPath = getBundledAssetPath('Images', 'package_6215997.png');

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 820,
    minWidth: 1080,
    minHeight: 680,
    title: 'Lab Inventory',
    icon: iconPath,
    backgroundColor: '#000000',
    frame: false, // Frameless window with custom titlebar in frontend
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  // Security guard: block all in-window navigation away from the local app bundle
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  // Security guard: deny all window.open / target="_blank" popup attempts
  // (legitimate external links go through the validated `app:open-external` IPC)
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Track maximize/unmaximize events for custom title bar icon updates
  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:state-change', true);
    }
  });

  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:state-change', false);
    }
  });

  // Display immediately with dark background to eliminate perceived startup delay
  mainWindow.maximize();
  mainWindow.show();

  // Load the bundled local frontend HTML entry point
  mainWindow.loadFile(path.join(__dirname, '../frontend/index.html'));

  // Intercept window close to prompt user if unsaved changes exist via in-app dialog
  mainWindow.on('close', (e) => {
    if (forceClose || !hasUnsavedChanges) {
      return;
    }

    e.preventDefault();
    mainWindow.webContents.send('app:prompt-close-save');
  });
}

// ----------------------------------------------------------------------------
// Register IPC Handlers with App Context
// ----------------------------------------------------------------------------
registerIpcHandlers({
  getMainWindow: () => mainWindow,
  setDirtyState: (dirty) => {
    hasUnsavedChanges = dirty;
  },
  getDirtyState: () => hasUnsavedChanges,
  setForceClose: () => {
    forceClose = true;
  }
});

// ----------------------------------------------------------------------------
// Application Lifecycle Hooks
// ----------------------------------------------------------------------------

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  // Opt-in LAN Sync Bridge: only bind port 47820 when explicitly enabled in settings
  const settings = appSettings.loadSettings();
  if (settings && settings.syncBridgeEnabled === true) {
    syncBridgeServer.startSyncBridge().catch((err) => {
      console.warn('[Main] Sync Bridge failed to auto-start:', err.message);
    });
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  syncBridgeServer.stopSyncBridge().catch(() => {});
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
