import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { rateLimit } from '../auth.js';
import {
  HttpError,
  nowIso,
  dhakaDateStr,
  dhakaDayStartIso,
  msUntilNextDhakaMidnight,
  getSettings,
  publicSettings,
  publicUser,
  applyBalance,
  notify,
  parsePositiveInt,
  str,
} from '../services.js';

const ACTIVE_SUB = ['pending', 'approved'];

function detectImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

function listTasksForUser(db, userId) {
  const tasks = db.prepare('SELECT * FROM tasks WHERE is_active=1 ORDER BY id DESC').all();
  const subs = db
    .prepare('SELECT task_id, status, created_at, admin_note FROM submissions WHERE user_id=? ORDER BY id DESC')
    .all(userId);
  const dayStart = dhakaDayStartIso();

  return tasks.map((t) => {
    const mine = subs.filter((s) => s.task_id === t.id);
    const relevant = t.repeat_type === 'daily' ? mine.filter((s) => s.created_at >= dayStart) : mine;
    let status = 'available';
    let note = '';
    if (relevant.some((s) => s.status === 'pending')) status = 'pending';
    else if (relevant.some((s) => s.status === 'approved')) status = 'done';
    else if (mine.length && mine[0].status === 'rejected') note = mine[0].admin_note || '';
    return {
      id: t.id,
      title: t.title,
      description: t.description,
      reward: t.reward,
      targetUrl: t.target_url || '',
      requiresProof: !!t.requires_proof,
      repeatType: t.repeat_type,
      status,
      note,
    };
  });
}

function fmtTaka(paisa) {
  return '৳' + (paisa / 100).toFixed(paisa % 100 === 0 ? 0 : 2);
}

export default function userRoutes(db, cfg, requireAuth) {
  const r = express.Router();
  r.use(requireAuth);

  const uploadsDir = path.join(cfg.dataDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: cfg.uploadMaxBytes, files: 1, fields: 5 },
  });

  // ---------- Overview ----------
  r.get('/overview', (req, res, next) => {
    try {
      const uid = req.user.id;
      const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
      const tasks = listTasksForUser(db, uid);
      const referralsCount = db
        .prepare('SELECT COUNT(*) AS c FROM referrals WHERE referrer_id=?')
        .get(uid).c;
      const rewardedCount = db
        .prepare("SELECT COUNT(*) AS c FROM referrals WHERE referrer_id=? AND status='rewarded'")
        .get(uid).c;
      const referralEarned = db
        .prepare("SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE user_id=? AND type='referral_reward'")
        .get(uid).s;
      const pendingWithdrawals = db
        .prepare("SELECT COUNT(*) AS c FROM withdrawals WHERE user_id=? AND status IN ('pending','approved')")
        .get(uid).c;
      const unread = db
        .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND is_read=0')
        .get(uid).c;

      res.json({
        user: publicUser(fresh, cfg),
        settings: publicSettings(db, cfg),
        today: dhakaDateStr(),
        nextBonusMs: msUntilNextDhakaMidnight(),
        unread,
        notifications: db
          .prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 5')
          .all(uid)
          .map((n) => ({ id: n.id, title: n.title, body: n.body, isRead: !!n.is_read, createdAt: n.created_at })),
        recentTransactions: db
          .prepare('SELECT * FROM transactions WHERE user_id=? ORDER BY id DESC LIMIT 5')
          .all(uid)
          .map((t) => ({
            id: t.id,
            type: t.type,
            amount: t.amount,
            balanceAfter: t.balance_after,
            note: t.note,
            createdAt: t.created_at,
          })),
        stats: {
          tasksAvailable: tasks.filter((t) => t.status === 'available').length,
          tasksPending: tasks.filter((t) => t.status === 'pending').length,
          tasksDone: tasks.filter((t) => t.status === 'done').length,
          referralCount: referralsCount,
          referralRewarded: rewardedCount,
          referralEarned,
          pendingWithdrawals,
          unreadNotifications: unread,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Daily bonus ----------
  r.post('/bonus/claim', (req, res, next) => {
    try {
      const uid = req.user.id;
      const settings = getSettings(db);
      const today = dhakaDateStr();
      const yesterday = dhakaDateStr(-1);

      const result = db.tx(() => {
        const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
        if (u.last_bonus_date === today) {
          throw new HttpError(409, 'আজকের বোনাস ইতিমধ্যে নেওয়া হয়েছে', 'ALREADY_CLAIMED');
        }
        const streak = u.last_bonus_date === yesterday ? (u.bonus_streak % 7) + 1 : 1;
        const reward = settings.daily_bonus_schedule[streak - 1];
        db.prepare('UPDATE users SET bonus_streak=?, last_bonus_date=? WHERE id=?').run(streak, today, uid);
        const bal = applyBalance(db, {
          userId: uid,
          amount: reward,
          type: 'daily_bonus',
          note: `দৈনিক বোনাস (দিন ${streak})`,
          reference: `bonus:${today}`,
        });
        notify(
          db,
          uid,
          'দৈনিক বোনাস পেয়েছেন 🎁',
          `দিন ${streak}-এর বোনাস হিসেবে ${fmtTaka(reward)} যোগ হয়েছে। ধারাবাহিকতা বজায় রাখুন!`
        );
        return { reward, streak, balance: bal.balance, claimedToday: true, today };
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Tasks ----------
  r.get('/tasks', (req, res, next) => {
    try {
      res.json({ tasks: listTasksForUser(db, req.user.id), today: dhakaDateStr() });
    } catch (err) {
      next(err);
    }
  });

  r.post('/uploads', rateLimit({ windowMs: 60_000, max: 20 }), (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      try {
        if (err) {
          if (err.code === 'LIMIT_FILE_SIZE') throw new HttpError(400, 'ছবিটি অনেক বড় (সর্বোচ্চ ৫ MB)');
          throw new HttpError(400, 'আপলোড ব্যর্থ হয়েছে');
        }
        if (!req.file || !req.file.buffer) throw new HttpError(400, 'ছবি নির্বাচন করুন');
        const info = detectImage(req.file.buffer);
        if (!info) throw new HttpError(400, 'শুধু JPG, PNG বা WEBP ছবি আপলোড করা যাবে');

        const filename = `${req.user.id}-${crypto.randomBytes(12).toString('hex')}.${info.ext}`;
        fs.writeFileSync(path.join(uploadsDir, filename), req.file.buffer);
        db.prepare('INSERT INTO uploads (user_id, filename, mime, size, created_at) VALUES (?,?,?,?,?)').run(
          req.user.id,
          filename,
          info.mime,
          req.file.buffer.length,
          nowIso()
        );
        res.json({ url: `/uploads/${filename}` });
      } catch (e) {
        next(e);
      }
    });
  });

  r.post('/tasks/:id/submit', rateLimit({ windowMs: 60_000, max: 30 }), (req, res, next) => {
    try {
      const uid = req.user.id;
      const taskId = parsePositiveInt(req.params.id, 'টাস্ক', { min: 1 });
      const task = db.prepare('SELECT * FROM tasks WHERE id=?').get(taskId);
      if (!task || !task.is_active) throw new HttpError(404, 'টাস্কটি পাওয়া যায়নি বা নিষ্ক্রিয় করা হয়েছে');

      const note = str(req.body?.note, 'নোট', { max: 500 });
      let proofUrl = '';
      const rawProof = str(req.body?.proofUrl, 'স্ক্রিনশট', { max: 200 });
      if (rawProof) {
        const filename = path.basename(rawProof);
        if (rawProof !== `/uploads/${filename}`) throw new HttpError(400, 'অবৈধ স্ক্রিনশট');
        const up = db.prepare('SELECT * FROM uploads WHERE filename=? AND user_id=?').get(filename, uid);
        if (!up) throw new HttpError(400, 'স্ক্রিনশটটি খুঁজে পাওয়া যায়নি, আবার আপলোড করুন');
        proofUrl = `/uploads/${filename}`;
      }
      if (task.requires_proof && !proofUrl) throw new HttpError(400, 'স্ক্রিনশট আপলোড করা আবশ্যক');

      const out = db.tx(() => {
        const dayStart = dhakaDayStartIso();
        const dup =
          task.repeat_type === 'daily'
            ? db
                .prepare(
                  "SELECT id FROM submissions WHERE task_id=? AND user_id=? AND created_at>=? AND status IN ('pending','approved')"
                )
                .get(taskId, uid, dayStart)
            : db
                .prepare(
                  "SELECT id FROM submissions WHERE task_id=? AND user_id=? AND status IN ('pending','approved')"
                )
                .get(taskId, uid);
        if (dup) {
          throw new HttpError(
            409,
            task.repeat_type === 'daily'
              ? 'আজ এই টাস্কে ইতিমধ্যে জমা দিয়েছেন'
              : 'এই টাস্কটি ইতিমধ্যে জমা দেওয়া হয়েছে',
            'DUPLICATE'
          );
        }
        const ins = db
          .prepare(
            "INSERT INTO submissions (task_id, user_id, proof_url, note, status, reward, created_at) VALUES (?,?,?,?, 'pending', 0, ?)"
          )
          .run(taskId, uid, proofUrl, note, nowIso());
        return { id: ins.lastInsertRowid, status: 'pending' };
      });

      res.json({ submission: out });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Referrals ----------
  r.get('/referrals', (req, res, next) => {
    try {
      const uid = req.user.id;
      const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
      const settings = getSettings(db);
      const rows = db
        .prepare(
          `SELECT r.id, r.status, r.reward, r.created_at, r.rewarded_at,
                  u.first_name, u.last_name, u.username, u.photo_url
           FROM referrals r JOIN users u ON u.id = r.referee_id
           WHERE r.referrer_id=? ORDER BY r.id DESC LIMIT 100`
        )
        .all(uid);
      const rewardEarned = db
        .prepare("SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE user_id=? AND type='referral_reward'")
        .get(uid).s;
      res.json({
        code: u.referral_code,
        botUsername: settings.bot_username || cfg.botUsername || '',
        reward: settings.referral_reward,
        rewardEarned,
        referrals: rows.map((x) => ({
          id: x.id,
          firstName: x.first_name,
          lastName: x.last_name,
          username: x.username,
          photoUrl: x.photo_url,
          status: x.status,
          reward: x.reward,
          createdAt: x.created_at,
          rewardedAt: x.rewarded_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Wallet ----------
  r.get('/transactions', (req, res, next) => {
    try {
      const limit = Math.min(parsePositiveInt(req.query.limit ?? 60, 'limit', { min: 1, max: 200 }), 200);
      const rows = db
        .prepare('SELECT * FROM transactions WHERE user_id=? ORDER BY id DESC LIMIT ?')
        .all(req.user.id, limit);
      res.json({
        transactions: rows.map((t) => ({
          id: t.id,
          type: t.type,
          amount: t.amount,
          balanceAfter: t.balance_after,
          note: t.note,
          reference: t.reference,
          createdAt: t.created_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  r.get('/withdrawals', (req, res, next) => {
    try {
      const rows = db
        .prepare('SELECT * FROM withdrawals WHERE user_id=? ORDER BY id DESC LIMIT 50')
        .all(req.user.id);
      res.json({
        minWithdraw: getSettings(db).min_withdraw,
        withdrawals: rows.map((w) => ({
          id: w.id,
          amount: w.amount,
          method: w.method,
          accountNumber: w.account_number,
          status: w.status,
          trxId: w.trx_id || '',
          adminNote: w.admin_note || '',
          createdAt: w.created_at,
          reviewedAt: w.reviewed_at,
          paidAt: w.paid_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  r.post('/withdrawals', rateLimit({ windowMs: 60_000, max: 10 }), (req, res, next) => {
    try {
      const uid = req.user.id;
      const settings = getSettings(db);
      const amount = parsePositiveInt(req.body?.amount, 'পরিমাণ', { min: 1, max: 100_000_000 });
      if (amount < settings.min_withdraw) {
        throw new HttpError(400, `সর্বনিম্ন উত্তোলন ${fmtTaka(settings.min_withdraw)}`);
      }
      const accountNumber = str(req.body?.accountNumber, 'bKash নম্বর', { required: true, max: 20 }).replace(
        /[\s-]/g,
        ''
      );
      if (!/^01[3-9]\d{8}$/.test(accountNumber)) {
        throw new HttpError(400, 'সঠিক ১১ ডিজিটের bKash নম্বর দিন (যেমন: 01XXXXXXXXX)');
      }

      const out = db.tx(() => {
        const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
        if (u.balance < amount) throw new HttpError(400, 'আপনার ব্যালেন্স যথেষ্ট নয়', 'INSUFFICIENT_BALANCE');
        const active = db
          .prepare("SELECT COUNT(*) AS c FROM withdrawals WHERE user_id=? AND status IN ('pending','approved')")
          .get(uid).c;
        if (active >= 3) {
          throw new HttpError(409, 'একাধিক অপেক্ষমাণ অনুরোধ রয়েছে — আগেরগুলো নিষ্পত্তি হওয়া পর্যন্ত অপেক্ষা করুন');
        }
        const ins = db
          .prepare(
            "INSERT INTO withdrawals (user_id, amount, method, account_number, status, created_at) VALUES (?,?,?,?, 'pending', ?)"
          )
          .run(uid, amount, 'bKash', accountNumber, nowIso());
        const bal = applyBalance(db, {
          userId: uid,
          amount: -amount,
          type: 'withdraw_hold',
          note: `উত্তোলন অনুরোধ #${ins.lastInsertRowid} (bKash ${accountNumber})`,
          reference: `withdrawal:${ins.lastInsertRowid}`,
        });
        notify(
          db,
          uid,
          'উত্তোলন অনুরোধ জমা হয়েছে 💳',
          `${fmtTaka(amount)} উত্তোলনের অনুরোধ #${ins.lastInsertRowid} পর্যালোচনার অপেক্ষায় আছে। অনুমোদনের পর bKash পেমেন্টের তথ্য জানানো হবে।`
        );
        return {
          withdrawal: { id: ins.lastInsertRowid, amount, status: 'pending', accountNumber },
          balance: bal.balance,
        };
      });

      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Notifications ----------
  r.get('/notifications', (req, res, next) => {
    try {
      const rows = db
        .prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100')
        .all(req.user.id);
      const unread = db
        .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND is_read=0')
        .get(req.user.id).c;
      res.json({
        unread,
        notifications: rows.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          isRead: !!n.is_read,
          createdAt: n.created_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  r.post('/notifications/read', (req, res, next) => {
    try {
      const id = req.body?.id;
      if (id) {
        const nid = parsePositiveInt(id, 'নোটিফিকেশন', { min: 1 });
        db.prepare('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?').run(nid, req.user.id);
      } else {
        db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=?').run(req.user.id);
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return r;
}
