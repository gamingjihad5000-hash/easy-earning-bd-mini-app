import express from 'express';
import {
  HttpError,
  nowIso,
  dhakaDateStr,
  dhakaDayStartIso,
  getSettings,
  saveSettings,
  publicUser,
  applyBalance,
  notify,
  audit,
  parsePositiveInt,
  str,
  safeUrl,
} from '../services.js';

function fmtTaka(paisa) {
  return '৳' + (paisa / 100).toFixed(paisa % 100 === 0 ? 0 : 2);
}

function parseTaskBody(body) {
  return {
    title: str(body?.title, 'শিরোনাম', { required: true, max: 120 }),
    description: str(body?.description, 'বিবরণ', { max: 1500 }),
    reward: parsePositiveInt(body?.reward, 'পুরস্কার', { min: 0, max: 100_000_000 }),
    targetUrl: safeUrl(body?.targetUrl, 'টার্গেট লিংক'),
    requiresProof: body?.requiresProof === false ? 0 : 1,
    repeatType: body?.repeatType === 'once' ? 'once' : 'daily',
    isActive: body?.isActive === false ? 0 : 1,
  };
}

function adminTask(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    reward: row.reward,
    targetUrl: row.target_url || '',
    requiresProof: !!row.requires_proof,
    repeatType: row.repeat_type,
    isActive: !!row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export default function adminRoutes(db, cfg) {
  const r = express.Router();

  // ---------- Dashboard stats ----------
  r.get('/stats', (_req, res, next) => {
    try {
      const dayStart = dhakaDayStartIso();
      const today = dhakaDateStr();
      const one = (sql, ...p) => db.prepare(sql).get(...p);
      res.json({
        users: one('SELECT COUNT(*) AS c FROM users').c,
        bannedUsers: one('SELECT COUNT(*) AS c FROM users WHERE is_banned=1').c,
        newToday: one('SELECT COUNT(*) AS c FROM users WHERE created_at>=?', dayStart).c,
        totalBalance: one('SELECT COALESCE(SUM(balance),0) AS s FROM users').s,
        totalEarned: one('SELECT COALESCE(SUM(total_earned),0) AS s FROM users').s,
        activeTasks: one('SELECT COUNT(*) AS c FROM tasks WHERE is_active=1').c,
        totalTasks: one('SELECT COUNT(*) AS c FROM tasks').c,
        pendingSubmissions: one("SELECT COUNT(*) AS c FROM submissions WHERE status='pending'").c,
        pendingWithdrawals: one("SELECT COUNT(*) AS c FROM withdrawals WHERE status='pending'").c,
        pendingWithdrawalAmount: one(
          "SELECT COALESCE(SUM(amount),0) AS s FROM withdrawals WHERE status='pending'"
        ).s,
        approvedWithdrawals: one("SELECT COUNT(*) AS c FROM withdrawals WHERE status='approved'").c,
        paidOut: one("SELECT COALESCE(SUM(amount),0) AS s FROM withdrawals WHERE status='paid'").s,
        paidCount: one("SELECT COUNT(*) AS c FROM withdrawals WHERE status='paid'").c,
        bonusClaimsToday: one(
          "SELECT COUNT(*) AS c FROM transactions WHERE type='daily_bonus' AND created_at>=?",
          dayStart
        ).c,
        bonusPaidToday: one(
          "SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE type='daily_bonus' AND created_at>=?",
          dayStart
        ).s,
        referrals: one('SELECT COUNT(*) AS c FROM referrals').c,
        rewardedReferrals: one("SELECT COUNT(*) AS c FROM referrals WHERE status='rewarded'").c,
        today,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Users ----------
  r.get('/users', (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim().slice(0, 60);
      const limit = Math.min(parsePositiveInt(req.query.limit ?? 50, 'limit', { min: 1, max: 200 }), 200);
      let rows;
      if (q) {
        const like = `%${q.replace(/[%_]/g, '')}%`;
        const asId = Number(q);
        if (Number.isInteger(asId) && asId > 0) {
          rows = db
            .prepare('SELECT * FROM users WHERE id=? OR username LIKE ? OR first_name LIKE ? ORDER BY id DESC LIMIT ?')
            .all(asId, like, like, limit);
        } else {
          rows = db
            .prepare('SELECT * FROM users WHERE username LIKE ? OR first_name LIKE ? OR last_name LIKE ? ORDER BY id DESC LIMIT ?')
            .all(like, like, like, limit);
        }
      } else {
        rows = db.prepare('SELECT * FROM users ORDER BY created_at DESC, id DESC LIMIT ?').all(limit);
      }
      res.json({
        users: rows.map((u) => ({
          ...publicUser(u, cfg),
          lastSeenAt: u.last_seen_at || null,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  r.get('/users/:id', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'ইউজার আইডি', { min: 1 });
      const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
      if (!u) throw new HttpError(404, 'ব্যবহারকারী পাওয়া যায়নি');
      const referrer = u.referred_by ? db.prepare('SELECT id, first_name, username FROM users WHERE id=?').get(u.referred_by) : null;
      res.json({
        user: { ...publicUser(u, cfg), lastSeenAt: u.last_seen_at || null },
        referrer: referrer ? { id: referrer.id, firstName: referrer.first_name, username: referrer.username } : null,
        referralCount: db.prepare('SELECT COUNT(*) AS c FROM referrals WHERE referrer_id=?').get(id).c,
        transactions: db
          .prepare('SELECT * FROM transactions WHERE user_id=? ORDER BY id DESC LIMIT 50')
          .all(id)
          .map((t) => ({
            id: t.id,
            type: t.type,
            amount: t.amount,
            balanceAfter: t.balance_after,
            note: t.note,
            reference: t.reference,
            createdAt: t.created_at,
          })),
        submissions: db
          .prepare(
            `SELECT s.*, t.title AS task_title FROM submissions s LEFT JOIN tasks t ON t.id = s.task_id
             WHERE s.user_id=? ORDER BY s.id DESC LIMIT 50`
          )
          .all(id)
          .map((s) => ({
            id: s.id,
            taskId: s.task_id,
            taskTitle: s.task_title || '(মুছে ফেলা টাস্ক)',
            proofUrl: s.proof_url,
            note: s.note,
            status: s.status,
            reward: s.reward,
            adminNote: s.admin_note,
            createdAt: s.created_at,
            reviewedAt: s.reviewed_at,
          })),
        withdrawals: db
          .prepare('SELECT * FROM withdrawals WHERE user_id=? ORDER BY id DESC LIMIT 50')
          .all(id)
          .map((w) => ({
            id: w.id,
            amount: w.amount,
            accountNumber: w.account_number,
            status: w.status,
            trxId: w.trx_id,
            adminNote: w.admin_note,
            createdAt: w.created_at,
            paidAt: w.paid_at,
          })),
      });
    } catch (err) {
      next(err);
    }
  });

  r.post('/users/:id/balance', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'ইউজার আইডি', { min: 1 });
      const amount = parsePositiveInt(req.body?.amount, 'পরিমাণ', { min: -100_000_000, max: 100_000_000 });
      if (amount === 0) throw new HttpError(400, 'পরিমাণ শূন্য হতে পারে না');
      const reason = str(req.body?.reason, 'কারণ', { required: true, max: 300 });

      const out = db.tx(() => {
        const u = db.prepare('SELECT id FROM users WHERE id=?').get(id);
        if (!u) throw new HttpError(404, 'ব্যবহারকারী পাওয়া যায়নি');
        const bal = applyBalance(db, {
          userId: id,
          amount,
          type: 'admin_adjust',
          note: `অ্যাডমিন সমন্বয়: ${reason}`,
          reference: `admin:${req.user.id}`,
        });
        notify(
          db,
          id,
          'ব্যালেন্স সমন্বয়',
          amount > 0
            ? `অ্যাডমিন আপনার ব্যালেন্সে ${fmtTaka(amount)} যোগ করেছেন। কারণ: ${reason}`
            : `অ্যাডমিন আপনার ব্যালেন্স থেকে ${fmtTaka(-amount)} কমিয়েছেন। কারণ: ${reason}`
        );
        audit(db, req.user.id, 'balance_adjust', `user=${id} amount=${amount} reason=${reason}`);
        return { balance: bal.balance };
      });
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  r.post('/users/:id/ban', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'ইউজার আইডি', { min: 1 });
      const banned = req.body?.banned === true ? 1 : 0;
      if (id === req.user.id) throw new HttpError(400, 'নিজেকে স্থগিত করতে পারবেন না');
      const u = db.prepare('SELECT id FROM users WHERE id=?').get(id);
      if (!u) throw new HttpError(404, 'ব্যবহারকারী পাওয়া যায়নি');
      db.tx(() => {
        db.prepare('UPDATE users SET is_banned=? WHERE id=?').run(banned, id);
        audit(db, req.user.id, banned ? 'user_ban' : 'user_unban', `user=${id}`);
      });
      res.json({ ok: true, isBanned: !!banned });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Tasks ----------
  r.get('/tasks', (_req, res, next) => {
    try {
      const rows = db
        .prepare(
          `SELECT t.*,
            (SELECT COUNT(*) FROM submissions s WHERE s.task_id=t.id) AS submission_count,
            (SELECT COUNT(*) FROM submissions s WHERE s.task_id=t.id AND s.status='pending') AS pending_count
           FROM tasks t ORDER BY t.id DESC`
        )
        .all();
      res.json({
        tasks: rows.map((t) => ({
          ...adminTask(t),
          submissionCount: t.submission_count,
          pendingCount: t.pending_count,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  r.post('/tasks', (req, res, next) => {
    try {
      const t = parseTaskBody(req.body);
      const now = nowIso();
      const out = db.tx(() => {
        const ins = db
          .prepare(
            `INSERT INTO tasks (title, description, reward, target_url, requires_proof, repeat_type, is_active, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?)`
          )
          .run(t.title, t.description, t.reward, t.targetUrl, t.requiresProof, t.repeatType, t.isActive, now, now);
        audit(db, req.user.id, 'task_create', `task=${ins.lastInsertRowid} title=${t.title}`);
        return { task: adminTask(db.prepare('SELECT * FROM tasks WHERE id=?').get(ins.lastInsertRowid)) };
      });
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  r.put('/tasks/:id', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'টাস্ক', { min: 1 });
      const existing = db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
      if (!existing) throw new HttpError(404, 'টাস্ক পাওয়া যায়নি');
      const t = parseTaskBody(req.body);
      db.tx(() => {
        db.prepare(
          `UPDATE tasks SET title=?, description=?, reward=?, target_url=?, requires_proof=?, repeat_type=?, is_active=?, updated_at=? WHERE id=?`
        ).run(t.title, t.description, t.reward, t.targetUrl, t.requiresProof, t.repeatType, t.isActive, nowIso(), id);
        audit(db, req.user.id, 'task_update', `task=${id}`);
      });
      res.json({ task: adminTask(db.prepare('SELECT * FROM tasks WHERE id=?').get(id)) });
    } catch (err) {
      next(err);
    }
  });

  r.delete('/tasks/:id', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'টাস্ক', { min: 1 });
      const existing = db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
      if (!existing) throw new HttpError(404, 'টাস্ক পাওয়া যায়নি');
      const subs = db.prepare('SELECT COUNT(*) AS c FROM submissions WHERE task_id=?').get(id).c;
      if (subs > 0) {
        db.tx(() => {
          db.prepare('UPDATE tasks SET is_active=0, updated_at=? WHERE id=?').run(nowIso(), id);
          audit(db, req.user.id, 'task_deactivate', `task=${id} (has ${subs} submissions)`);
        });
        return res.json({ ok: true, deactivated: true });
      }
      db.tx(() => {
        db.prepare('DELETE FROM tasks WHERE id=?').run(id);
        audit(db, req.user.id, 'task_delete', `task=${id}`);
      });
      res.json({ ok: true, deleted: true });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Submissions ----------
  r.get('/submissions', (req, res, next) => {
    try {
      const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
      const rows = db
        .prepare(
          `SELECT s.*, t.title AS task_title, t.reward AS task_reward,
                  u.first_name, u.last_name, u.username, u.balance
           FROM submissions s
           LEFT JOIN tasks t ON t.id = s.task_id
           LEFT JOIN users u ON u.id = s.user_id
           WHERE s.status=? ORDER BY s.id DESC LIMIT 100`
        )
        .all(status);
      res.json({
        submissions: rows.map((s) => ({
          id: s.id,
          taskId: s.task_id,
          taskTitle: s.task_title || '(মুছে ফেলা টাস্ক)',
          taskReward: s.task_reward ?? 0,
          reward: s.reward,
          userId: s.user_id,
          firstName: s.first_name || '',
          lastName: s.last_name || '',
          username: s.username,
          userBalance: s.balance ?? 0,
          proofUrl: s.proof_url,
          note: s.note,
          status: s.status,
          adminNote: s.admin_note,
          createdAt: s.created_at,
          reviewedAt: s.reviewed_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  r.post('/submissions/:id/approve', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'জমা', { min: 1 });
      const out = db.tx(() => {
        const s = db.prepare('SELECT * FROM submissions WHERE id=?').get(id);
        if (!s) throw new HttpError(404, 'জমা পাওয়া যায়নি');
        if (s.status !== 'pending') throw new HttpError(409, 'এই জমাটি ইতিমধ্যে পর্যালোচনা করা হয়েছে');
        const task = db.prepare('SELECT * FROM tasks WHERE id=?').get(s.task_id);
        if (!task) throw new HttpError(404, 'টাস্কটি পাওয়া যায়নি');
        if (task.requires_proof && !s.proof_url) throw new HttpError(400, 'এই টাস্কের জন্য স্ক্রিনশট জমা দেওয়া হয়নি');

        const reward = task.reward;
        const bal = applyBalance(db, {
          userId: s.user_id,
          amount: reward,
          type: 'task_reward',
          note: `টাস্ক পুরস্কার: ${task.title}`,
          reference: `submission:${id}`,
        });
        db.prepare(
          "UPDATE submissions SET status='approved', reward=?, reviewed_at=?, reviewed_by=?, admin_note=? WHERE id=?"
        ).run(reward, nowIso(), req.user.id, str(req.body?.note, 'নোট', { max: 300 }), id);
        notify(
          db,
          s.user_id,
          'টাস্ক অনুমোদিত ✅',
          `"${task.title}" টাস্কটি অনুমোদিত হয়েছে। ${fmtTaka(reward)} আপনার ব্যালেন্সে যোগ হয়েছে।`
        );

        // Referral reward: pay the referrer once, after the referee's first approved task.
        let referralPaid = 0;
        const referee = db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id);
        if (referee && referee.referred_by && !referee.referral_rewarded) {
          const ref = db.prepare('SELECT * FROM referrals WHERE referee_id=?').get(referee.id);
          if (ref && ref.status === 'pending') {
            const rewardRef = getSettings(db).referral_reward;
            if (rewardRef > 0) {
              applyBalance(db, {
                userId: ref.referrer_id,
                amount: rewardRef,
                type: 'referral_reward',
                note: `রেফারেল বোনাস: ${referee.first_name || 'ব্যবহারকারী'}`,
                reference: `referral:${ref.id}`,
              });
              notify(
                db,
                ref.referrer_id,
                'রেফারেল বোনাস পেয়েছেন 👥',
                `${referee.first_name || 'আপনার রেফারেল'} প্রথম টাস্ক সম্পন্ন করেছেন। ${fmtTaka(rewardRef)} বোনাস যোগ হয়েছে।`
              );
              referralPaid = rewardRef;
            }
            db.prepare("UPDATE referrals SET status='rewarded', reward=?, rewarded_at=? WHERE id=?").run(
              rewardRef,
              nowIso(),
              ref.id
            );
            db.prepare('UPDATE users SET referral_rewarded=1 WHERE id=?').run(referee.id);
          }
        }

        audit(db, req.user.id, 'submission_approve', `submission=${id} user=${s.user_id} reward=${reward}`);
        return { ok: true, reward, balance: bal.balance, referralPaid };
      });
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  r.post('/submissions/:id/reject', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'জমা', { min: 1 });
      const note = str(req.body?.note, 'কারণ', { max: 300 });
      const out = db.tx(() => {
        const s = db.prepare('SELECT * FROM submissions WHERE id=?').get(id);
        if (!s) throw new HttpError(404, 'জমা পাওয়া যায়নি');
        if (s.status !== 'pending') throw new HttpError(409, 'এই জমাটি ইতিমধ্যে পর্যালোচনা করা হয়েছে');
        const task = db.prepare('SELECT title FROM tasks WHERE id=?').get(s.task_id);
        db.prepare(
          "UPDATE submissions SET status='rejected', admin_note=?, reviewed_at=?, reviewed_by=? WHERE id=?"
        ).run(note, nowIso(), req.user.id, id);
        notify(
          db,
          s.user_id,
          'টাস্ক জমা বাতিল ❌',
          `"${task?.title || 'টাস্ক'}" জমাটি বাতিল হয়েছে।${note ? ` কারণ: ${note}` : ''}`
        );
        audit(db, req.user.id, 'submission_reject', `submission=${id} user=${s.user_id}`);
        return { ok: true };
      });
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Withdrawals ----------
  r.get('/withdrawals', (req, res, next) => {
    try {
      const status = ['pending', 'approved', 'paid', 'rejected'].includes(req.query.status)
        ? req.query.status
        : 'pending';
      const rows = db
        .prepare(
          `SELECT w.*, u.first_name, u.last_name, u.username, u.balance
           FROM withdrawals w LEFT JOIN users u ON u.id = w.user_id
           WHERE w.status=? ORDER BY w.id DESC LIMIT 100`
        )
        .all(status);
      res.json({
        withdrawals: rows.map((w) => ({
          id: w.id,
          userId: w.user_id,
          firstName: w.first_name || '',
          lastName: w.last_name || '',
          username: w.username,
          userBalance: w.balance ?? 0,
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

  r.post('/withdrawals/:id/approve', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'অনুরোধ', { min: 1 });
      const out = db.tx(() => {
        const w = db.prepare('SELECT * FROM withdrawals WHERE id=?').get(id);
        if (!w) throw new HttpError(404, 'অনুরোধ পাওয়া যায়নি');
        if (w.status !== 'pending') throw new HttpError(409, 'শুধুমাত্র অপেক্ষমাণ অনুরোধ অনুমোদন করা যায়');
        db.prepare("UPDATE withdrawals SET status='approved', reviewed_at=?, reviewed_by=? WHERE id=?").run(
          nowIso(),
          req.user.id,
          id
        );
        notify(
          db,
          w.user_id,
          'উত্তোলন অনুরোধ অনুমোদিত 💳',
          `${fmtTaka(w.amount)} অনুরোধ #${id} অনুমোদিত হয়েছে। bKash পেমেন্ট পাঠানোর পর ট্রানজেকশন আইডি যুক্ত হবে।`
        );
        audit(db, req.user.id, 'withdrawal_approve', `withdrawal=${id} user=${w.user_id}`);
        return { ok: true };
      });
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  r.post('/withdrawals/:id/paid', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'অনুরোধ', { min: 1 });
      const trxId = str(req.body?.trxId, 'bKash ট্রানজেকশন আইডি', { required: true, max: 64 });
      if (!/^[A-Za-z0-9]{4,64}$/.test(trxId)) throw new HttpError(400, 'সঠিক bKash ট্রানজেকশন আইডি দিন');
      const out = db.tx(() => {
        const w = db.prepare('SELECT * FROM withdrawals WHERE id=?').get(id);
        if (!w) throw new HttpError(404, 'অনুরোধ পাওয়া যায়নি');
        if (w.status !== 'approved') throw new HttpError(409, 'আগে অনুরোধটি অনুমোদন করতে হবে');
        const now = nowIso();
        db.prepare("UPDATE withdrawals SET status='paid', trx_id=?, paid_at=? WHERE id=?").run(trxId, now, id);
        notify(
          db,
          w.user_id,
          'bKash পেমেন্ট সম্পন্ন হয়েছে ✅',
          `${fmtTaka(w.amount)} bKash (${w.account_number}) নম্বরে পাঠানো হয়েছে। ট্রানজেকশন আইডি: ${trxId}`
        );
        audit(db, req.user.id, 'withdrawal_paid', `withdrawal=${id} trx=${trxId}`);
        return { ok: true };
      });
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  r.post('/withdrawals/:id/reject', (req, res, next) => {
    try {
      const id = parsePositiveInt(req.params.id, 'অনুরোধ', { min: 1 });
      const note = str(req.body?.note, 'কারণ', { max: 300 });
      const out = db.tx(() => {
        const w = db.prepare('SELECT * FROM withdrawals WHERE id=?').get(id);
        if (!w) throw new HttpError(404, 'অনুরোধ পাওয়া যায়নি');
        if (w.status !== 'pending' && w.status !== 'approved') {
          throw new HttpError(409, 'এই অনুরোধটি আর বাতিল করা যাবে না');
        }
        const now = nowIso();
        db.prepare(
          "UPDATE withdrawals SET status='rejected', admin_note=?, reviewed_at=?, reviewed_by=? WHERE id=?"
        ).run(note, now, req.user.id, id);
        const bal = applyBalance(db, {
          userId: w.user_id,
          amount: w.amount,
          type: 'withdraw_refund',
          note: `উত্তোলন অনুরোধ #${id} বাতিল — ব্যালেন্স ফেরত`,
          reference: `withdrawal:${id}`,
        });
        notify(
          db,
          w.user_id,
          'উত্তোলন অনুরোধ বাতিল ❌',
          `${fmtTaka(w.amount)} অনুরোধ #${id} বাতিল হয়েছে এবং ব্যালেন্সে ফেরত দেওয়া হয়েছে।${note ? ` কারণ: ${note}` : ''}`
        );
        audit(db, req.user.id, 'withdrawal_reject', `withdrawal=${id} user=${w.user_id}`);
        return { ok: true, balance: bal.balance };
      });
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Settings (bonus schedule, referral reward, min withdraw) ----------
  r.get('/settings', (_req, res, next) => {
    try {
      const s = getSettings(db);
      res.json({
        dailyBonusSchedule: s.daily_bonus_schedule,
        referralReward: s.referral_reward,
        minWithdraw: s.min_withdraw,
        botUsername: s.bot_username || cfg.botUsername || '',
      });
    } catch (err) {
      next(err);
    }
  });

  r.put('/settings', (req, res, next) => {
    try {
      const schedule = req.body?.dailyBonusSchedule;
      if (!Array.isArray(schedule) || schedule.length !== 7) {
        throw new HttpError(400, '৭ দিনের বোনাস তালিকা দিতে হবে');
      }
      const dailyBonusSchedule = schedule.map((v, i) =>
        parsePositiveInt(v, `দিন ${i + 1}-এর বোনাস`, { min: 0, max: 10_000_000 })
      );
      const referralReward = parsePositiveInt(req.body?.referralReward, 'রেফারেল বোনাস', {
        min: 0,
        max: 10_000_000,
      });
      const minWithdraw = parsePositiveInt(req.body?.minWithdraw, 'সর্বনিম্ন উত্তোলন', {
        min: 100,
        max: 10_000_000,
      });
      const botUsername = str(req.body?.botUsername, 'বট ইউজারনেম', { max: 40 }).replace(/^@/, '');
      if (botUsername && !/^[A-Za-z0-9_]{3,40}$/.test(botUsername)) {
        throw new HttpError(400, 'বট ইউজারনেম সঠিক নয়');
      }
      const current = getSettings(db);
      db.tx(() => {
        saveSettings(db, {
          ...current,
          daily_bonus_schedule: dailyBonusSchedule,
          referral_reward: referralReward,
          min_withdraw: minWithdraw,
          bot_username: botUsername,
        });
        audit(db, req.user.id, 'settings_update', JSON.stringify({ dailyBonusSchedule, referralReward, minWithdraw, botUsername }));
      });
      res.json({ ok: true, settings: { dailyBonusSchedule, referralReward, minWithdraw, botUsername } });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Notifications ----------
  r.post('/notifications', (req, res, next) => {
    try {
      const title = str(req.body?.title, 'শিরোনাম', { required: true, max: 120 });
      const body = str(req.body?.body, 'বার্তা', { max: 1000 });
      const userId = req.body?.userId ? parsePositiveInt(req.body.userId, 'ইউজার আইডি', { min: 1 }) : null;
      const out = db.tx(() => {
        if (userId) {
          const u = db.prepare('SELECT id FROM users WHERE id=?').get(userId);
          if (!u) throw new HttpError(404, 'ব্যবহারকারী পাওয়া যায়নি');
          notify(db, userId, title, body);
          return { sent: 1 };
        }
        const ids = db.prepare('SELECT id FROM users').all();
        for (const row of ids) notify(db, row.id, title, body);
        return { sent: ids.length };
      });
      audit(db, req.user.id, 'notification_send', `target=${userId || 'all'} title=${title}`);
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Audit log ----------
  r.get('/audit', (_req, res, next) => {
    try {
      const rows = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all();
      res.json({
        logs: rows.map((l) => ({ id: l.id, adminId: l.admin_id, action: l.action, details: l.details, createdAt: l.created_at })),
      });
    } catch (err) {
      next(err);
    }
  });

  return r;
}
