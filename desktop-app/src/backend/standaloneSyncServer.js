/**
 * ============================================================================
 * Standalone Sync Bridge Entrypoint (Headless / Railway / LAN Server)
 * ============================================================================
 * Run with: `npm run sync-server` inside `desktop-app/`
 *
 * Security notes:
 *   - All endpoints except `GET /api/health` require a valid Bearer token
 *     supplied via `Authorization: Bearer <token>` or `X-Bridge-Token`.
 *   - Set `SYNC_BRIDGE_TOKEN` in the environment for production/cloud hosting;
 *     otherwise a random token is generated and saved in `data/app_settings.json`.
 *   - Set `SYNC_BRIDGE_CORS_ORIGIN` only if a specific browser origin requires access.
 */

const sqliteDb = require('./sqliteDatabase');
const syncBridge = require('./syncBridgeServer');

async function main() {
  await sqliteDb.getAllComponents();
  const port = Number(process.env.PORT || process.env.SYNC_BRIDGE_PORT || 47820);
  const info = await syncBridge.startSyncBridge(port);
  const usingEnvToken = Boolean(process.env.SYNC_BRIDGE_TOKEN && process.env.SYNC_BRIDGE_TOKEN.trim());

  console.log('====================================================');
  console.log(' Lab Inventory Sync Bridge (Standalone Mode)');
  console.log(` Local URL : http://127.0.0.1:${info.port}`);
  if (info.urls.length > 0) {
    console.log(` Mobile URL: ${info.urls.join('  |  ')}`);
  }
  console.log(' Auth Mode : Bearer / X-Bridge-Token REQUIRED');
  if (usingEnvToken) {
    console.log(' Token Src : SYNC_BRIDGE_TOKEN environment variable (hidden from logs)');
  } else {
    console.log(' Token Src : Persisted in data/app_settings.json (set SYNC_BRIDGE_TOKEN in env for cloud deployments)');
  }
  console.log('====================================================');
}

main().catch((err) => {
  console.error('Failed to start standalone sync bridge:', err);
  process.exit(1);
});
