/**
 * ============================================================================
 * Standalone Sync Bridge Entrypoint (Headless / Railway / LAN Server)
 * ============================================================================
 * Run with: `npm run sync-server` inside `desktop-app/`
 */

const sqliteDb = require('./sqliteDatabase');
const syncBridge = require('./syncBridgeServer');

async function main() {
  await sqliteDb.getAllComponents();
  const port = Number(process.env.PORT || process.env.SYNC_BRIDGE_PORT || 47820);
  const info = await syncBridge.startSyncBridge(port);
  console.log('====================================================');
  console.log(' Lab Inventory Sync Bridge (Standalone Mode)');
  console.log(` Local URL : http://127.0.0.1:${info.port}`);
  if (info.urls.length > 0) {
    console.log(` Mobile URL: ${info.urls.join('  |  ')}`);
  }
  console.log('====================================================');
}

main().catch((err) => {
  console.error('Failed to start standalone sync bridge:', err);
  process.exit(1);
});
