import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { loadConfig } from '../server/config.js';
import { openDatabase, seedDefaults } from '../server/db.js';
import { createApp } from '../server/app.js';
import { dhakaDateStr } from '../server/services.js';

const BOT_TOKEN = '123456:TEST-bot-token-for-integration-tests';
const ADMIN_ID = 700001;
const USER_A = 500001;
const USER_B = 500002;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ee-bd-test-'));
const cfg = loadConfig({
  TELEGRAM_BOT_TOKEN: BOT_TOKEN,
  ADMIN_TELEGRAM_IDS: String(ADMIN_ID),
  SESSION_SECRET: 'integration-test-secret',
  DATA_DIR: tmpDir,
});
const dbFile = path.join(tmpDir, 'easy-earning.sqlite');
const db = await openDatabase(dbFile);
seedDefaults(db, new Date().toISOString());
const app = createApp({ db, cfg });
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;

test.after(() => {
  server.close();
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------- helpers ----------

function signInitData(user, { authDate = Math.floor(Date.now() / 1000), startParam = '', token = BOT_TOKEN } = {}) {
  const fields = {
    auth_date: String(authDate),
    query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
    user: JSON.stringify(user),
  };
  if (startParam) fields.start_param = startParam;
  const dataCheckString = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

async function call(method, urlPath, { token, body, raw } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (raw instanceof FormData) payload = raw;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(base + urlPath, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

async function upload(token, buf = PNG_1x1, name = 'proof.png', type = 'image/png') {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type }), name);
  return call('POST', '/api/uploads', { token, raw: fd });
}

async function login(user, opts) {
  const initData = signInitData(user, opts);
  const r = await call('POST', '/api/auth/telegram', {
    body: { initData, startParam: opts?.startParam || '' },
  });
  return { initData, status: r.status, data: r.data, token: r.data?.token };
}

const S = {};

// ---------- tests ----------

test('health and config endpoints report ready setup', async () => {
  const h = await call('GET', '/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.data.ok, true);
  assert.equal(h.data.setup.botToken, true);
  assert.equal(h.data.setup.admins, true);

  const c = await call('GET', '/api/config');
  assert.equal(c.status, 200);
  assert.equal(c.data.setupRequired, false);
});

test('rejects missing, forged, tampered and expired Telegram initData', async () => {
  const noAuth = await call('GET', '/api/overview');
  assert.equal(noAuth.status, 401);

  const missing = await call('POST', '/api/auth/telegram', { body: {} });
  assert.equal(missing.status, 401);
  assert.equal(missing.data.code, 'NO_INIT_DATA');

  const user = { id: USER_A, first_name: 'রহিম', username: 'rahim_test' };
  const forged = await login(user, { token: '999:WRONG-TOKEN' });
  assert.equal(forged.status, 401);
  assert.equal(forged.data.code, 'BAD_SIGNATURE');

  const valid = signInitData(user);
  const params = new URLSearchParams(valid);
  params.set('hash', '0'.repeat(64));
  const tampered = await call('POST', '/api/auth/telegram', { body: { initData: params.toString() } });
  assert.equal(tampered.status, 401);
  assert.equal(tampered.data.code, 'BAD_SIGNATURE');

  const expired = await login(user, { authDate: Math.floor(Date.now() / 1000) - 2 * 86400 });
  assert.equal(expired.status, 401);
  assert.equal(expired.data.code, 'INIT_DATA_EXPIRED');

  // A user record must NOT have been created by any rejected attempt.
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM users WHERE id=?').get(USER_A).c, 0);
});

test('authenticated user is created with zero balance and welcome notification', async () => {
  const r = await login({ id: USER_A, first_name: 'রহিম', last_name: 'আহমেদ', username: 'rahim_test' });
  assert.equal(r.status, 200);
  assert.ok(r.token);
  assert.equal(r.data.user.id, USER_A);
  assert.equal(r.data.user.balance, 0);
  assert.equal(r.data.user.totalEarned, 0);
  assert.match(r.data.user.referralCode, /^EE[A-Z0-9]{6}$/);
  assert.equal(r.data.user.isAdmin, false);
  S.tokenA = r.token;
  S.codeA = r.data.user.referralCode;

  const overview = await call('GET', '/api/overview', { token: S.tokenA });
  assert.equal(overview.status, 200);
  assert.equal(overview.data.user.balance, 0);
  assert.ok(overview.data.unread >= 1, 'welcome notification should be unread');
  assert.equal(overview.data.settings.dailyBonusSchedule.length, 7);
});

test('login without Telegram user id header is rejected; invalid token rejected', async () => {
  const bad = await call('GET', '/api/overview', { token: 'not-a-real-jwt' });
  assert.equal(bad.status, 401);
});

test('referral: second user logs in with referral code and is tracked as pending', async () => {
  const r = await login(
    { id: USER_B, first_name: 'করিম', username: 'karim_test' },
    { startParam: S.codeA }
  );
  assert.equal(r.status, 200);
  assert.equal(r.data.user.referredBy, USER_A);
  S.tokenB = r.token;

  const refs = await call('GET', '/api/referrals', { token: S.tokenA });
  assert.equal(refs.status, 200);
  assert.equal(refs.data.code, S.codeA);
  assert.equal(refs.data.referrals.length, 1);
  assert.equal(refs.data.referrals[0].status, 'pending');
  assert.equal(refs.data.referrals[0].firstName, 'করিম');

  // Logging in again with the same referral code must not change the referrer.
  const again = await login({ id: USER_B, first_name: 'করিম', username: 'karim_test' }, { startParam: S.codeA });
  assert.equal(again.data.user.referredBy, USER_A);
});

test('daily bonus: once per day, 7-day streak progression, wrap after day 7, reset after missed day', async () => {
  const r1 = await call('POST', '/api/bonus/claim', { token: S.tokenA });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.reward, 100);
  assert.equal(r1.data.streak, 1);
  assert.equal(r1.data.balance, 100);

  const again = await call('POST', '/api/bonus/claim', { token: S.tokenA });
  assert.equal(again.status, 409);
  assert.equal(again.data.code, 'ALREADY_CLAIMED');

  db.prepare('UPDATE users SET bonus_streak=1, last_bonus_date=? WHERE id=?').run(dhakaDateStr(-1), USER_A);
  const r2 = await call('POST', '/api/bonus/claim', { token: S.tokenA });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.streak, 2);
  assert.equal(r2.data.reward, 150);
  assert.equal(r2.data.balance, 250);

  db.prepare('UPDATE users SET bonus_streak=7, last_bonus_date=? WHERE id=?').run(dhakaDateStr(-1), USER_A);
  const r3 = await call('POST', '/api/bonus/claim', { token: S.tokenA });
  assert.equal(r3.status, 200);
  assert.equal(r3.data.streak, 1, 'streak wraps to day 1 after day 7');
  assert.equal(r3.data.reward, 100);
  assert.equal(r3.data.balance, 350);

  db.prepare('UPDATE users SET bonus_streak=5, last_bonus_date=? WHERE id=?').run(dhakaDateStr(-3), USER_A);
  const r4 = await call('POST', '/api/bonus/claim', { token: S.tokenA });
  assert.equal(r4.status, 200);
  assert.equal(r4.data.streak, 1, 'streak resets after a missed day');
  assert.equal(r4.data.balance, 450);
});

test('admin access requires ADMIN_TELEGRAM_IDS', async () => {
  const denied = await call('GET', '/api/admin/stats', { token: S.tokenB });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.code, 'ADMIN_ONLY');

  const adminLogin = await login({ id: ADMIN_ID, first_name: 'অ্যাডমিন', username: 'admin_test' });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.data.user.isAdmin, true);
  S.tokenAdmin = adminLogin.token;

  const stats = await call('GET', '/api/admin/stats', { token: S.tokenAdmin });
  assert.equal(stats.status, 200);
  assert.ok(stats.data.users >= 3);
});

test('task lifecycle: admin creates task, user uploads screenshot proof and submits, admin approves and balance is credited', async () => {
  const created = await call('POST', '/api/admin/tasks', {
    token: S.tokenAdmin,
    body: {
      title: 'ইউটিউব ভিডিও দেখুন (টেস্ট)',
      description: 'ভিডিওটি দেখে স্ক্রিনশট জমা দিন',
      reward: 10000,
      targetUrl: 'https://example.com/video',
      requiresProof: true,
      repeatType: 'daily',
      isActive: true,
    },
  });
  assert.equal(created.status, 200);
  assert.equal(created.data.task.reward, 10000);
  S.task1 = created.data.task.id;

  const tasks = await call('GET', '/api/tasks', { token: S.tokenA });
  assert.equal(tasks.status, 200);
  const t1 = tasks.data.tasks.find((t) => t.id === S.task1);
  assert.ok(t1, 'new task must be listed for users');
  assert.equal(t1.status, 'available');

  // Submitting a proof-required task without a screenshot must fail.
  const noProof = await call('POST', `/api/tasks/${S.task1}/submit`, { token: S.tokenA, body: {} });
  assert.equal(noProof.status, 400);

  // Non-image upload must be rejected.
  const badUpload = await upload(S.tokenA, Buffer.from('not an image at all, just text'), 'x.png', 'image/png');
  assert.equal(badUpload.status, 400);

  // Fake proof URL must be rejected.
  const fakeProof = await call('POST', `/api/tasks/${S.task1}/submit`, {
    token: S.tokenA,
    body: { proofUrl: '/uploads/does-not-exist.png' },
  });
  assert.equal(fakeProof.status, 400);

  const up = await upload(S.tokenA);
  assert.equal(up.status, 200);
  assert.match(up.data.url, /^\/uploads\/\d+-[a-f0-9]+\.png$/);
  S.proofUrl = up.data.url;

  const sub = await call('POST', `/api/tasks/${S.task1}/submit`, {
    token: S.tokenA,
    body: { proofUrl: up.data.url, note: 'আমি ভিডিওটি দেখেছি' },
  });
  assert.equal(sub.status, 200);
  assert.equal(sub.data.submission.status, 'pending');
  S.sub1 = sub.data.submission.id;

  // Balance must NOT change before approval.
  let ov = await call('GET', '/api/overview', { token: S.tokenA });
  assert.equal(ov.data.user.balance, 450);

  const dup = await call('POST', `/api/tasks/${S.task1}/submit`, { token: S.tokenA, body: { proofUrl: S.proofUrl } });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.code, 'DUPLICATE');

  const pending = await call('GET', '/api/admin/submissions?status=pending', { token: S.tokenAdmin });
  assert.equal(pending.status, 200);
  const row = pending.data.submissions.find((s) => s.id === S.sub1);
  assert.ok(row);
  assert.equal(row.proofUrl, S.proofUrl);
  assert.equal(row.taskReward, 10000);

  const approve = await call('POST', `/api/admin/submissions/${S.sub1}/approve`, {
    token: S.tokenAdmin,
    body: {},
  });
  assert.equal(approve.status, 200);
  assert.equal(approve.data.reward, 10000);
  assert.equal(approve.data.referralPaid, 0, 'no referral payout for the referrer-less user');

  ov = await call('GET', '/api/overview', { token: S.tokenA });
  assert.equal(ov.data.user.balance, 10450);
  assert.equal(ov.data.user.totalEarned, 10450);
});

test('referral reward is paid to referrer only after referee completes their first approved task', async () => {
  const up = await upload(S.tokenB);
  assert.equal(up.status, 200);
  const sub = await call('POST', `/api/tasks/${S.task1}/submit`, {
    token: S.tokenB,
    body: { proofUrl: up.data.url, note: 'B-এর জমা' },
  });
  assert.equal(sub.status, 200);
  const subId = sub.data.submission.id;

  // Referrer must not be paid yet (referee has no approved task).
  let refs = await call('GET', '/api/referrals', { token: S.tokenA });
  assert.equal(refs.data.referrals[0].status, 'pending');
  assert.equal(refs.data.rewardEarned, 0);

  const approve = await call('POST', `/api/admin/submissions/${subId}/approve`, {
    token: S.tokenAdmin,
    body: {},
  });
  assert.equal(approve.status, 200);
  assert.equal(approve.data.reward, 10000);
  assert.equal(approve.data.referralPaid, 2000);

  const ovA = await call('GET', '/api/overview', { token: S.tokenA });
  assert.equal(ovA.data.user.balance, 12450);
  const ovB = await call('GET', '/api/overview', { token: S.tokenB });
  assert.equal(ovB.data.user.balance, 10000);

  refs = await call('GET', '/api/referrals', { token: S.tokenA });
  assert.equal(refs.data.referrals[0].status, 'rewarded');
  assert.equal(refs.data.referrals[0].reward, 2000);
  assert.equal(refs.data.rewardEarned, 2000);

  const notif = await call('GET', '/api/notifications', { token: S.tokenA });
  assert.ok(notif.data.notifications.some((n) => n.title.includes('রেফারেল')));
});

test('withdrawals: validation, hold, reject refund, approve, paid requires real transaction id', async () => {
  // Below the ৳100 minimum → rejected.
  let w = await call('POST', '/api/withdrawals', {
    token: S.tokenA,
    body: { amount: 5000, accountNumber: '01712345678' },
  });
  assert.equal(w.status, 400);

  // Bad bKash number → rejected.
  w = await call('POST', '/api/withdrawals', {
    token: S.tokenA,
    body: { amount: 15000, accountNumber: '12345' },
  });
  assert.equal(w.status, 400);

  // More than available balance → rejected.
  w = await call('POST', '/api/withdrawals', {
    token: S.tokenA,
    body: { amount: 20000, accountNumber: '01712345678' },
  });
  assert.equal(w.status, 400);
  assert.equal(w.data.code, 'INSUFFICIENT_BALANCE');

  // Valid request holds (deducts) balance immediately.
  w = await call('POST', '/api/withdrawals', {
    token: S.tokenA,
    body: { amount: 12000, accountNumber: '01712-345678' },
  });
  assert.equal(w.status, 200);
  assert.equal(w.data.balance, 450);
  S.wd1 = w.data.withdrawal.id;
  assert.equal(w.data.withdrawal.accountNumber, '01712345678');

  let ov = await call('GET', '/api/overview', { token: S.tokenA });
  assert.equal(ov.data.user.balance, 450);
  assert.equal(ov.data.user.totalEarned, 12450, 'withdraw hold does not reduce total earned');

  const pending = await call('GET', '/api/admin/withdrawals?status=pending', { token: S.tokenAdmin });
  assert.equal(pending.status, 200);
  assert.ok(pending.data.withdrawals.some((x) => x.id === S.wd1));

  // Paid cannot happen before approval.
  const earlyPaid = await call('POST', `/api/admin/withdrawals/${S.wd1}/paid`, {
    token: S.tokenAdmin,
    body: { trxId: 'BK123456' },
  });
  assert.equal(earlyPaid.status, 409);

  // Reject refunds the held amount.
  const reject = await call('POST', `/api/admin/withdrawals/${S.wd1}/reject`, {
    token: S.tokenAdmin,
    body: { note: 'নম্বর যাচাই করা যায়নি' },
  });
  assert.equal(reject.status, 200);
  assert.equal(reject.data.balance, 12450);

  ov = await call('GET', '/api/overview', { token: S.tokenA });
  assert.equal(ov.data.user.balance, 12450);

  const tx = await call('GET', '/api/transactions?limit=200', { token: S.tokenA });
  assert.ok(tx.data.transactions.some((t) => t.type === 'withdraw_hold' && t.amount === -12000));
  assert.ok(tx.data.transactions.some((t) => t.type === 'withdraw_refund' && t.amount === 12000));

  // New request → approve → paid with a real transaction id.
  w = await call('POST', '/api/withdrawals', {
    token: S.tokenA,
    body: { amount: 12000, accountNumber: '01712345678' },
  });
  assert.equal(w.status, 200);
  S.wd2 = w.data.withdrawal.id;
  assert.equal(w.data.balance, 450);

  const approve = await call('POST', `/api/admin/withdrawals/${S.wd2}/approve`, {
    token: S.tokenAdmin,
    body: {},
  });
  assert.equal(approve.status, 200);
  ov = await call('GET', '/api/overview', { token: S.tokenA });
  assert.equal(ov.data.user.balance, 450, 'approval does not change balance (already held)');

  const noTrx = await call('POST', `/api/admin/withdrawals/${S.wd2}/paid`, {
    token: S.tokenAdmin,
    body: {},
  });
  assert.equal(noTrx.status, 400);

  const paid = await call('POST', `/api/admin/withdrawals/${S.wd2}/paid`, {
    token: S.tokenAdmin,
    body: { trxId: 'BK123456' },
  });
  assert.equal(paid.status, 200);

  const mine = await call('GET', '/api/withdrawals', { token: S.tokenA });
  const mineRows = mine.data.withdrawals;
  const paidRow = mineRows.find((x) => x.id === S.wd2);
  assert.equal(paidRow.status, 'paid');
  assert.equal(paidRow.trxId, 'BK123456');
  assert.equal(mineRows.find((x) => x.id === S.wd1).status, 'rejected');

  // Paid request can no longer be cancelled.
  const late = await call('POST', `/api/admin/withdrawals/${S.wd2}/reject`, { token: S.tokenAdmin, body: {} });
  assert.equal(late.status, 409);
});

test('admin balance adjustments are validated and audited', async () => {
  const plus = await call('POST', `/api/admin/users/${USER_A}/balance`, {
    token: S.tokenAdmin,
    body: { amount: 1000, reason: 'ইভেন্ট পুরস্কার' },
  });
  assert.equal(plus.status, 200);
  assert.equal(plus.data.balance, 1450);

  const minus = await call('POST', `/api/admin/users/${USER_A}/balance`, {
    token: S.tokenAdmin,
    body: { amount: -500, reason: 'ভুল সমন্বয়' },
  });
  assert.equal(minus.status, 200);
  assert.equal(minus.data.balance, 950);

  const tooMuch = await call('POST', `/api/admin/users/${USER_A}/balance`, {
    token: S.tokenAdmin,
    body: { amount: -999999, reason: 'অসম্ভব' },
  });
  assert.equal(tooMuch.status, 400);

  const noReason = await call('POST', `/api/admin/users/${USER_A}/balance`, {
    token: S.tokenAdmin,
    body: { amount: 100 },
  });
  assert.equal(noReason.status, 400);

  const tx = await call('GET', '/api/transactions?limit=200', { token: S.tokenA });
  const sum = tx.data.transactions.reduce((s, t) => s + t.amount, 0);
  assert.equal(sum, 950, 'ledger sum must equal balance');
  assert.equal(tx.data.transactions[0].balanceAfter, 950);

  const auditLogs = await call('GET', '/api/admin/audit', { token: S.tokenAdmin });
  assert.ok(auditLogs.data.logs.some((l) => l.action === 'balance_adjust'));
});

test('admin can edit, deactivate and delete tasks; rejected submissions do not pay', async () => {
  // Edit task 1 title/reward.
  const upd = await call('PUT', `/api/admin/tasks/${S.task1}`, {
    token: S.tokenAdmin,
    body: {
      title: 'ইউটিউব ভিডিও দেখুন (আপডেট)',
      description: 'আপডেট করা বর্ণনা',
      reward: 5000,
      targetUrl: 'https://example.com/video2',
      requiresProof: true,
      repeatType: 'daily',
      isActive: true,
    },
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.task.title, 'ইউটিউব ভিডিও দেখুন (আপডেট)');

  // A no-proof, once-only task for the rejection flow.
  const created = await call('POST', '/api/admin/tasks', {
    token: S.tokenAdmin,
    body: { title: 'রিজেক্ট টেস্ট টাস্ক', description: '', reward: 1200, requiresProof: false, repeatType: 'once' },
  });
  assert.equal(created.status, 200);
  const rejectTaskId = created.data.task.id;

  const sub = await call('POST', `/api/tasks/${rejectTaskId}/submit`, { token: S.tokenA, body: { note: 'করেছি' } });
  assert.equal(sub.status, 200);
  const subId = sub.data.submission.id;

  const rej = await call('POST', `/api/admin/submissions/${subId}/reject`, {
    token: S.tokenAdmin,
    body: { note: 'প্রমাণ যথেষ্ট নয়' },
  });
  assert.equal(rej.status, 200);

  const ov = await call('GET', '/api/overview', { token: S.tokenA });
  assert.equal(ov.data.user.balance, 950, 'rejected submission must not change balance');

  // Task becomes available again after rejection.
  const tasks = await call('GET', '/api/tasks', { token: S.tokenA });
  const t = tasks.data.tasks.find((x) => x.id === rejectTaskId);
  assert.equal(t.status, 'available');

  // A task with submissions is soft-deactivated, not hard-deleted.
  const delUsed = await call('DELETE', `/api/admin/tasks/${S.task1}`, { token: S.tokenAdmin });
  assert.equal(delUsed.status, 200);
  assert.equal(delUsed.data.deactivated, true);

  // Unused task is hard-deleted.
  const unused = await call('POST', '/api/admin/tasks', {
    token: S.tokenAdmin,
    body: { title: 'মুছে ফেলার টাস্ক', reward: 100, requiresProof: false, repeatType: 'once' },
  });
  const delUnused = await call('DELETE', `/api/admin/tasks/${unused.data.task.id}`, { token: S.tokenAdmin });
  assert.equal(delUnused.status, 200);
  assert.equal(delUnused.data.deleted, true);

  const listAdmin = await call('GET', '/api/admin/tasks', { token: S.tokenAdmin });
  assert.ok(!listAdmin.data.tasks.some((x) => x.title === 'মুছে ফেলার টাস্ক'));
});

test('admin settings control bonus schedule, referral reward and minimum withdrawal', async () => {
  const bad = await call('PUT', '/api/admin/settings', {
    token: S.tokenAdmin,
    body: { dailyBonusSchedule: [100, 100], referralReward: 1000, minWithdraw: 5000, botUsername: '' },
  });
  assert.equal(bad.status, 400);

  const ok = await call('PUT', '/api/admin/settings', {
    token: S.tokenAdmin,
    body: {
      dailyBonusSchedule: [200, 300, 400, 500, 600, 800, 1600],
      referralReward: 1500,
      minWithdraw: 5000,
      botUsername: '@easyearningbd_bot',
    },
  });
  assert.equal(ok.status, 200);

  const ov = await call('GET', '/api/overview', { token: S.tokenA });
  assert.deepEqual(ov.data.settings.dailyBonusSchedule, [200, 300, 400, 500, 600, 800, 1600]);
  assert.equal(ov.data.settings.referralReward, 1500);
  assert.equal(ov.data.settings.minWithdraw, 5000);
  assert.equal(ov.data.settings.botUsername, 'easyearningbd_bot');
});

test('notifications: broadcast, mark as read, unread counter', async () => {
  const before = await call('GET', '/api/overview', { token: S.tokenB });
  const unreadBefore = before.data.unread;

  const sent = await call('POST', '/api/admin/notifications', {
    token: S.tokenAdmin,
    body: { title: 'ঘোষণা', body: 'আগামীকাল নতুন টাস্ক আসছে' },
  });
  assert.equal(sent.status, 200);
  assert.ok(sent.data.sent >= 3);

  const list = await call('GET', '/api/notifications', { token: S.tokenB });
  assert.equal(list.status, 200);
  assert.equal(list.data.unread, unreadBefore + 1);
  assert.ok(list.data.notifications.some((n) => n.title === 'ঘোষণা'));

  const read = await call('POST', '/api/notifications/read', { token: S.tokenB, body: {} });
  assert.equal(read.status, 200);
  const after = await call('GET', '/api/overview', { token: S.tokenB });
  assert.equal(after.data.unread, 0);
});

test('banning a user blocks their API access', async () => {
  const ban = await call('POST', `/api/admin/users/${USER_B}/ban`, {
    token: S.tokenAdmin,
    body: { banned: true },
  });
  assert.equal(ban.status, 200);
  assert.equal(ban.data.isBanned, true);

  const blocked = await call('GET', '/api/overview', { token: S.tokenB });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'BANNED');

  const loginBlocked = await login({ id: USER_B, first_name: 'করিম', username: 'karim_test' });
  assert.equal(loginBlocked.status, 403);

  const unban = await call('POST', `/api/admin/users/${USER_B}/ban`, {
    token: S.tokenAdmin,
    body: { banned: false },
  });
  assert.equal(unban.status, 200);
  const ok = await call('GET', '/api/overview', { token: S.tokenB });
  assert.equal(ok.status, 200);
});

test('data is persisted to the SQLite file on disk (survives restart)', async () => {
  const stat = fs.statSync(dbFile);
  assert.ok(stat.size > 0, 'database file must exist on disk');
  const uploads = fs.readdirSync(path.join(tmpDir, 'uploads')).filter((f) => f.endsWith('.png'));
  assert.ok(uploads.length >= 2, 'uploaded screenshots must be stored on disk');

  // Re-open the same file with a brand new handle and verify the state.
  const reopened = await openDatabase(dbFile);
  try {
    const a = reopened.prepare('SELECT balance, total_earned FROM users WHERE id=?').get(USER_A);
    assert.equal(a.balance, 950);
    assert.equal(a.total_earned, 13450);
    const ledger = reopened
      .prepare('SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE user_id=?')
      .get(USER_A).s;
    assert.equal(ledger, 950);
    const w = reopened.prepare('SELECT status, trx_id FROM withdrawals WHERE id=?').get(S.wd2);
    assert.equal(w.status, 'paid');
    assert.equal(w.trx_id, 'BK123456');
  } finally {
    reopened.close();
  }
});
