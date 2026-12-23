import path from 'node:path';
import { loadConfig } from './config.js';
import { openDatabase, seedDefaults } from './db.js';
import { createApp } from './app.js';
import { nowIso } from './services.js';

const cfg = loadConfig();
const dbFile = cfg.dataDir === ':memory:' ? ':memory:' : path.join(cfg.dataDir, 'easy-earning.sqlite');
const db = await openDatabase(dbFile);
seedDefaults(db, nowIso());

const app = createApp({ db, cfg });

const server = app.listen(cfg.port, '0.0.0.0', () => {
  console.log(`[Easy Earning BD] server listening on http://0.0.0.0:${cfg.port}`);
  if (!cfg.botToken) {
    console.warn('[warn] TELEGRAM_BOT_TOKEN is not set — Telegram login is disabled until configured.');
  }
  if (!cfg.adminIds.length) {
    console.warn('[warn] ADMIN_TELEGRAM_IDS is not set — the admin panel is inaccessible.');
  }
  if (cfg.sessionSecretGenerated) {
    console.warn('[warn] SESSION_SECRET is not set — using a random per-start secret (sessions reset on restart).');
  }
  console.log(`[db] ${dbFile}`);
});

let closing = false;
function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`[shutdown] ${signal}`);
  server.close(() => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
