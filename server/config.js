import crypto from 'node:crypto';
import path from 'node:path';

export function loadConfig(env = process.env) {
  const botToken = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const adminIds = String(env.ADMIN_TELEGRAM_IDS || '')
    .split(/[,\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);

  let sessionSecret = String(env.SESSION_SECRET || '').trim();
  let sessionSecretGenerated = false;
  if (!sessionSecret) {
    // Derive a stable secret from the bot token when possible so sessions survive restarts.
    sessionSecret = botToken
      ? crypto.createHmac('sha256', botToken).update('easy-earning-bd-session').digest('hex')
      : crypto.randomBytes(32).toString('hex');
    sessionSecretGenerated = !botToken;
  }

  return {
    port: Number(env.PORT || 3000),
    botToken,
    botUsername: String(env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@/, ''),
    adminIds,
    sessionSecret,
    sessionSecretGenerated,
    dataDir: env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.resolve('data'),
    webAppUrl: String(env.WEBAPP_URL || '').trim().replace(/\/$/, ''),
    initDataMaxAge: Number(env.INIT_DATA_MAX_AGE || 86400),
    uploadMaxBytes: Number(env.UPLOAD_MAX_BYTES || 5 * 1024 * 1024),
    trustProxy: env.TRUST_PROXY ? Number(env.TRUST_PROXY) : 1,
  };
}
