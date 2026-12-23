import express from 'express';
import { validateInitData, signSession, rateLimit } from '../auth.js';
import {
  HttpError,
  publicUser,
  publicSettings,
  getSettings,
  genReferralCode,
  notify,
  nowIso,
} from '../services.js';

export default function authRoutes(db, cfg) {
  const r = express.Router();

  r.post('/telegram', rateLimit({ windowMs: 60_000, max: 30 }), (req, res, next) => {
    try {
      if (!cfg.botToken) {
        throw new HttpError(
          503,
          'সার্ভারে TELEGRAM_BOT_TOKEN সেট করা হয়নি। Settings → Environment variables-এ বট টোকেন যোগ করুন।',
          'SETUP_REQUIRED'
        );
      }

      const { user, startParam } = validateInitData(req.body?.initData, cfg.botToken, cfg.initDataMaxAge);
      const now = nowIso();

      let created = false;
      db.tx(() => {
        const existing = db.prepare('SELECT id FROM users WHERE id=?').get(user.id);
        if (!existing) {
          const code = genReferralCode(db);
          db.prepare(
            `INSERT INTO users (id, first_name, last_name, username, photo_url, language_code, referral_code, created_at, last_seen_at)
             VALUES (?,?,?,?,?,?,?,?,?)`
          ).run(
            user.id,
            String(user.first_name || '').slice(0, 128),
            String(user.last_name || '').slice(0, 128),
            user.username ? String(user.username).slice(0, 64) : null,
            user.photo_url ? String(user.photo_url).slice(0, 500) : null,
            user.language_code ? String(user.language_code).slice(0, 10) : null,
            code,
            now,
            now
          );
          created = true;

          const refCode = String(startParam || '').trim().toUpperCase();
          if (refCode) {
            const referrer = db.prepare('SELECT id FROM users WHERE referral_code=?').get(refCode);
            if (referrer && referrer.id !== user.id) {
              db.prepare('UPDATE users SET referred_by=? WHERE id=?').run(referrer.id, user.id);
              db.prepare(
                'INSERT OR IGNORE INTO referrals (referrer_id, referee_id, status, created_at) VALUES (?,?,?,?)'
              ).run(referrer.id, user.id, 'pending', now);
              notify(
                db,
                referrer.id,
                'নতুন রেফারেল 👥',
                `${user.first_name || 'একজন ব্যবহারকারী'} আপনার রেফারেল লিংক দিয়ে যোগ দিয়েছেন। প্রথম টাস্ক অনুমোদিত হলে রেফারেল বোনাস পাবেন।`
              );
            }
          }

          notify(
            db,
            user.id,
            'স্বাগতম! 🎉',
            'Easy Earning BD-তে স্বাগতম। প্রতিদিন বোনাস নিন, টাস্ক সম্পন্ন করে আয় করুন।'
          );
        } else {
          db.prepare(
            'UPDATE users SET first_name=?, last_name=?, username=?, photo_url=?, language_code=?, last_seen_at=? WHERE id=?'
          ).run(
            String(user.first_name || '').slice(0, 128),
            String(user.last_name || '').slice(0, 128),
            user.username ? String(user.username).slice(0, 64) : null,
            user.photo_url ? String(user.photo_url).slice(0, 500) : null,
            user.language_code ? String(user.language_code).slice(0, 10) : null,
            now,
            user.id
          );
        }
      });

      const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
      if (fresh.is_banned) {
        throw new HttpError(403, 'আপনার অ্যাকাউন্ট স্থগিত করা হয়েছে', 'BANNED');
      }
      const token = signSession(user.id, cfg.sessionSecret);
      res.json({
        token,
        user: publicUser(fresh, cfg),
        settings: publicSettings(db, cfg),
        created,
      });
    } catch (err) {
      next(err);
    }
  });

  return r;
}

export const _internal = { HttpError, getSettings };
