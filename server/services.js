import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, code = 'ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const nowIso = () => new Date().toISOString();

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000; // Bangladesh is UTC+6 all year

/** Current date (YYYY-MM-DD) in Bangladesh time, optionally shifted by whole days. */
export function dhakaDateStr(offsetDays = 0) {
  return new Date(Date.now() + DHAKA_OFFSET_MS + offsetDays * 86400000).toISOString().slice(0, 10);
}

/** UTC ISO timestamp of 00:00 Asia/Dhaka for the current (or shifted) day. */
export function dhakaDayStartIso(offsetDays = 0) {
  const d = new Date(Date.now() + DHAKA_OFFSET_MS + offsetDays * 86400000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - DHAKA_OFFSET_MS).toISOString();
}

/** Milliseconds until the next 00:00 Asia/Dhaka. */
export function msUntilNextDhakaMidnight() {
  const next = new Date(dhakaDayStartIso(1)).getTime();
  return Math.max(0, next - Date.now());
}

export const DEFAULT_SETTINGS = {
  // 7-day streak rewards in paisa (1/100 BDT): 1, 1.5, 2.5, 4, 6, 8, 15 Taka
  daily_bonus_schedule: [100, 150, 250, 400, 600, 800, 1500],
  referral_reward: 2000, // 20 Taka to referrer after referee's first approved task
  min_withdraw: 10000, // 100 Taka
  bot_username: '',
};

export function getSettings(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key='app'").get();
  let stored = {};
  if (row) {
    try {
      stored = JSON.parse(row.value) || {};
    } catch {
      stored = {};
    }
  }
  const s = { ...DEFAULT_SETTINGS, ...stored };
  if (!Array.isArray(s.daily_bonus_schedule) || s.daily_bonus_schedule.length !== 7) {
    s.daily_bonus_schedule = [...DEFAULT_SETTINGS.daily_bonus_schedule];
  }
  return s;
}

export function saveSettings(db, settings) {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(JSON.stringify(settings));
}

export function publicSettings(db, cfg) {
  const s = getSettings(db);
  return {
    dailyBonusSchedule: s.daily_bonus_schedule,
    referralReward: s.referral_reward,
    minWithdraw: s.min_withdraw,
    botUsername: s.bot_username || cfg.botUsername || '',
  };
}

export function publicUser(user, cfg) {
  return {
    id: user.id,
    firstName: user.first_name || '',
    lastName: user.last_name || '',
    username: user.username || null,
    photoUrl: user.photo_url || null,
    balance: user.balance,
    totalEarned: user.total_earned,
    referralCode: user.referral_code,
    bonusStreak: user.bonus_streak,
    lastBonusDate: user.last_bonus_date || null,
    referredBy: user.referred_by || null,
    isAdmin: cfg.adminIds.includes(user.id),
    isBanned: !!user.is_banned,
    createdAt: user.created_at,
  };
}

/**
 * The ONLY way balances change. Must be called inside db.tx() for multi-step operations.
 * Records an immutable ledger row with the resulting balance.
 */
export function applyBalance(db, { userId, amount, type, note = '', reference = '' }) {
  if (!Number.isInteger(amount) || amount === 0) throw new HttpError(400, 'অবৈধ পরিমাণ');
  const user = db.prepare('SELECT id, balance, total_earned FROM users WHERE id=?').get(userId);
  if (!user) throw new HttpError(404, 'ব্যবহারকারী পাওয়া যায়নি');
  const balance = user.balance + amount;
  if (balance < 0) throw new HttpError(400, 'অপর্যাপ্ত ব্যালেন্স');
  const earned =
    amount > 0 && type !== 'withdraw_refund' ? user.total_earned + amount : user.total_earned;
  db.prepare('UPDATE users SET balance=?, total_earned=? WHERE id=?').run(balance, earned, userId);
  const r = db
    .prepare(
      'INSERT INTO transactions (user_id, type, amount, balance_after, note, reference, created_at) VALUES (?,?,?,?,?,?,?)'
    )
    .run(userId, type, amount, balance, note, reference, nowIso());
  return { balance, earned, transactionId: r.lastInsertRowid };
}

export function notify(db, userId, title, body = '') {
  db.prepare('INSERT INTO notifications (user_id, title, body, created_at) VALUES (?,?,?,?)').run(
    userId,
    title,
    body,
    nowIso()
  );
}

export function audit(db, adminId, action, details = '') {
  db.prepare('INSERT INTO audit_logs (admin_id, action, details, created_at) VALUES (?,?,?,?)').run(
    adminId,
    action,
    details,
    nowIso()
  );
}

export function genReferralCode(db) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = 'EE';
    for (let i = 0; i < 6; i++) code += alphabet[crypto.randomInt(alphabet.length)];
    if (!db.prepare('SELECT 1 FROM users WHERE referral_code=?').get(code)) return code;
  }
  return 'EE' + Date.now().toString(36).toUpperCase();
}

export function parsePositiveInt(value, name, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} সঠিক নয়`);
  return n;
}

export function str(value, name, { max = 2000, required = false } = {}) {
  const s = String(value ?? '').trim();
  if (required && !s) throw new HttpError(400, `${name} আবশ্যক`);
  if (s.length > max) throw new HttpError(400, `${name} অনেক বড়`);
  return s;
}

export function safeUrl(value, name = 'লিংক') {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(s) || s.length > 500) {
    throw new HttpError(400, `${name} অবৈধ হতে হবে (https:// দিয়ে শুরু)`);
  }
  return s;
}
