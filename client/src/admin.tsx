import { useEffect, useState } from 'react';
import { api, fmtTaka, fmtSignedTaka, fmtDate, TX_LABELS, parseTakaInput, haptic } from './api';
import { Sheet, Empty, errMsg, initial, copyText, type ToastFn } from './pages';

type AdminTab = 'overview' | 'users' | 'tasks' | 'submissions' | 'withdrawals' | 'settings' | 'notify' | 'audit';

interface AdminStats {
  users: number;
  bannedUsers: number;
  newToday: number;
  totalBalance: number;
  totalEarned: number;
  activeTasks: number;
  totalTasks: number;
  pendingSubmissions: number;
  pendingWithdrawals: number;
  pendingWithdrawalAmount: number;
  approvedWithdrawals: number;
  paidOut: number;
  paidCount: number;
  bonusClaimsToday: number;
  bonusPaidToday: number;
  referrals: number;
  rewardedReferrals: number;
  today: string;
}

interface AdminUser {
  id: number;
  firstName: string;
  lastName: string;
  username: string | null;
  photoUrl: string | null;
  balance: number;
  totalEarned: number;
  bonusStreak: number;
  lastBonusDate: string | null;
  referralCode: string;
  isAdmin: boolean;
  isBanned: boolean;
  createdAt: string;
  lastSeenAt: string | null;
}

interface AdminTask {
  id: number;
  title: string;
  description: string;
  reward: number;
  targetUrl: string;
  requiresProof: boolean;
  repeatType: 'daily' | 'once';
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  submissionCount: number;
  pendingCount: number;
}

interface AdminSub {
  id: number;
  taskId: number;
  taskTitle: string;
  taskReward: number;
  reward: number;
  userId: number;
  firstName: string;
  lastName: string;
  username: string | null;
  userBalance: number;
  proofUrl: string;
  note: string;
  status: string;
  adminNote: string;
  createdAt: string;
  reviewedAt: string | null;
}

interface AdminWd {
  id: number;
  userId: number;
  firstName: string;
  lastName: string;
  username: string | null;
  userBalance: number;
  amount: number;
  method: string;
  accountNumber: string;
  status: string;
  trxId: string;
  adminNote: string;
  createdAt: string;
  reviewedAt: string | null;
  paidAt: string | null;
}

interface AdminLog {
  id: number;
  adminId: number;
  action: string;
  details: string;
  createdAt: string;
}

const fullName = (u: { firstName: string; lastName?: string; username?: string | null }) =>
  `${u.firstName || ''} ${u.lastName || ''}`.trim() || (u.username ? '@' + u.username : 'ব্যবহারকারী');

const wdChip = (s: string) => (
  <span className={`chip ${s}`}>
    {s === 'pending' ? '⏳ অপেক্ষমাণ' : s === 'approved' ? '✓ অনুমোদিত' : s === 'paid' ? '✅ পরিশোধিত' : '❌ বাতিল'}
  </span>
);

export function AdminPanel({ toast, onExit, refresh }: { toast: ToastFn; onExit: () => void; refresh: () => Promise<void> }) {
  const [tab, setTab] = useState<AdminTab>('overview');

  const tabs: [AdminTab, string][] = [
    ['overview', '📊 হোম'],
    ['users', '👤 ইউজার'],
    ['tasks', '📋 টাস্ক'],
    ['submissions', '📝 জমা'],
    ['withdrawals', '💸 উত্তোলন'],
    ['settings', '⚙️ সেটিংস'],
    ['notify', '🔔 নোটিফাই'],
    ['audit', '📜 লগ'],
  ];

  return (
    <div>
      <div className="admin-head">
        <button className="back" onClick={onExit}>
          ← অ্যাপে ফিরুন
        </button>
        <h2>🛡️ অ্যাডমিন প্যানেল</h2>
      </div>
      <div className="tabs">
        {tabs.map(([k, label]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && <AdminOverview setTab={setTab} toast={toast} />}
      {tab === 'users' && <AdminUsers toast={toast} />}
      {tab === 'tasks' && <AdminTasks toast={toast} />}
      {tab === 'submissions' && <AdminSubmissions toast={toast} />}
      {tab === 'withdrawals' && <AdminWithdrawals toast={toast} />}
      {tab === 'settings' && (
        <AdminSettings
          toast={toast}
          onSaved={async () => {
            await refresh();
          }}
        />
      )}
      {tab === 'notify' && <AdminNotify toast={toast} />}
      {tab === 'audit' && <AdminAudit toast={toast} />}
    </div>
  );
}

// ---------- Overview ----------

function AdminOverview({ setTab, toast }: { setTab: (t: AdminTab) => void; toast: ToastFn }) {
  const [s, setS] = useState<AdminStats | null>(null);

  useEffect(() => {
    api<AdminStats>('/admin/stats')
      .then(setS)
      .catch((e) => toast(errMsg(e), 'err'));
  }, []);

  if (!s) return <Empty em="⏳">লোড হচ্ছে...</Empty>;

  return (
    <div>
      <div className="stat-grid two">
        <div className="stat">
          <em>👥</em>
          <strong>{s.users}</strong>
          <span>মোট ইউজার • আজ নতুন {s.newToday}</span>
        </div>
        <div className="stat">
          <em>🚫</em>
          <strong>{s.bannedUsers}</strong>
          <span>স্থগিত ইউজার</span>
        </div>
        <div className="stat">
          <em>💰</em>
          <strong>{fmtTaka(s.totalBalance)}</strong>
          <span>ইউজারদের মোট ব্যালেন্স</span>
        </div>
        <div className="stat">
          <em>📈</em>
          <strong>{fmtTaka(s.totalEarned)}</strong>
          <span>মোট বিতরণ করা আয়</span>
        </div>
        <div className="stat">
          <em>📋</em>
          <strong>{s.activeTasks}</strong>
          <span>সক্রিয় টাস্ক (মোট {s.totalTasks})</span>
        </div>
        <div className="stat">
          <em>📝</em>
          <strong>{s.pendingSubmissions}</strong>
          <span>অপেক্ষমাণ জমা</span>
        </div>
        <div className="stat">
          <em>💸</em>
          <strong>{s.pendingWithdrawals}</strong>
          <span>অপেক্ষমাণ উত্তোলন ({fmtTaka(s.pendingWithdrawalAmount)})</span>
        </div>
        <div className="stat">
          <em>⏳</em>
          <strong>{s.approvedWithdrawals}</strong>
          <span>অনুমোদিত, পেমেন্ট বাকি</span>
        </div>
        <div className="stat">
          <em>✅</em>
          <strong>{fmtTaka(s.paidOut)}</strong>
          <span>পরিশোধিত ({s.paidCount} টি)</span>
        </div>
        <div className="stat">
          <em>🎁</em>
          <strong>{s.bonusClaimsToday}</strong>
          <span>আজকের বোনাস ক্লেইম ({fmtTaka(s.bonusPaidToday)})</span>
        </div>
        <div className="stat">
          <em>👥</em>
          <strong>{s.referrals}</strong>
          <span>মোট রেফারেল ({s.rewardedReferrals} বোনাসপ্রাপ্ত)</span>
        </div>
        <div className="stat">
          <em>🗓️</em>
          <strong>{s.today}</strong>
          <span>আজ (বাংলাদেশ সময়)</span>
        </div>
      </div>

      <div className="btn-row" style={{ marginTop: 4 }}>
        <button className="btn sm" onClick={() => setTab('submissions')}>
          📝 জমা পর্যালোচনা ({s.pendingSubmissions})
        </button>
        <button className="btn sm" onClick={() => setTab('withdrawals')}>
          💸 উত্তোলন ({s.pendingWithdrawals + s.approvedWithdrawals})
        </button>
        <button className="btn sm ghost" onClick={() => setTab('users')}>
          👤 ইউজার খুঁজুন
        </button>
      </div>
    </div>
  );
}

// ---------- Users ----------

interface AdminUserDetail {
  user: AdminUser;
  referrer: { id: number; firstName: string; username: string | null } | null;
  referralCount: number;
  transactions: { id: number; type: string; amount: number; balanceAfter: number; note: string; createdAt: string }[];
  submissions: { id: number; taskTitle: string; reward: number; status: string; adminNote: string; createdAt: string }[];
  withdrawals: { id: number; amount: number; status: string; trxId: string; createdAt: string }[];
}

function AdminUsers({ toast }: { toast: ToastFn }) {
  const [q, setQ] = useState('');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [balUser, setBalUser] = useState<AdminUser | null>(null);
  const [balAmount, setBalAmount] = useState('');
  const [balReason, setBalReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function load(query = q) {
    setLoading(true);
    try {
      const r = await api<{ users: AdminUser[] }>(`/admin/users?q=${encodeURIComponent(query)}&limit=80`);
      setUsers(r.users);
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load('');
  }, []);

  async function openDetail(id: number) {
    try {
      const d = await api<AdminUserDetail>(`/admin/users/${id}`);
      setDetail(d);
    } catch (e) {
      toast(errMsg(e), 'err');
    }
  }

  async function adjustBalance() {
    if (!balUser) return;
    const paisa = parseTakaInput(balAmount);
    if (!Number.isFinite(paisa) || paisa === 0) {
      toast('সঠিক পরিমাণ লিখুন (যোগ =正能量, বিয়োগ = ঋণাত্মক)', 'err');
      return;
    }
    if (!balReason.trim()) {
      toast('কারণ লিখুন', 'err');
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ balance: number }>(`/admin/users/${balUser.id}/balance`, {
        method: 'POST',
        body: { amount: paisa, reason: balReason.trim() },
      });
      haptic('ok');
      toast(`ব্যালেন্স সমন্বয় হয়েছে। নতুন ব্যালেন্স: ${fmtTaka(r.balance)}`);
      setBalUser(null);
      setBalAmount('');
      setBalReason('');
      await load();
    } catch (e) {
      haptic('err');
      toast(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  async function toggleBan(u: AdminUser) {
    try {
      const r = await api<{ ok: boolean; isBanned: boolean }>(`/admin/users/${u.id}/ban`, {
        method: 'POST',
        body: { banned: !u.isBanned },
      });
      toast(r.isBanned ? `${fullName(u)} স্থগিত করা হয়েছে` : `${fullName(u)} আবার সক্রিয় করা হয়েছে`);
      await load();
    } catch (e) {
      toast(errMsg(e), 'err');
    }
  }

  return (
    <div>
      <div className="inline-form" style={{ marginBottom: 10 }}>
        <input
          placeholder="নাম, ইউজারনেম বা Telegram ID"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && load()}
        />
        <button className="btn sm" onClick={() => load()}>
          খুঁজুন
        </button>
      </div>

      {loading ? (
        <Empty em="⏳">লোড হচ্ছে...</Empty>
      ) : users.length === 0 ? (
        <Empty em="👤">কোনো ইউজার পাওয়া যায়নি।</Empty>
      ) : (
        users.map((u) => (
          <div className="admin-card" key={u.id}>
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <div className="avatar">
                {u.photoUrl ? <img src={u.photoUrl} alt="" /> : initial(u.firstName)}
              </div>
              <div className="grow">
                <div className="row-title">
                  {fullName(u)} {u.isAdmin && <span className="chip available">অ্যাডমিন</span>}{' '}
                  {u.isBanned && <span className="chip rejected">স্থগিত</span>}
                </div>
                <div className="row-sub">
                  ID: {u.id}
                  {u.username ? ` • @${u.username}` : ''} • যোগদান {fmtDate(u.createdAt)}
                </div>
                <div className="row-sub">
                  ব্যালেন্স <b>{fmtTaka(u.balance)}</b> • মোট আয় {fmtTaka(u.totalEarned)} • স্ট্রিক {u.bonusStreak} দিন
                </div>
              </div>
            </div>
            <div className="admin-actions">
              <button className="btn sm ghost" onClick={() => openDetail(u.id)}>
                বিস্তারিত
              </button>
              <button
                className="btn sm"
                onClick={() => {
                  setBalUser(u);
                  setBalAmount('');
                  setBalReason('');
                }}
              >
                ব্যালেন্স
              </button>
              {!u.isAdmin && (
                <button className={`btn sm ${u.isBanned ? 'ghost' : 'danger'}`} onClick={() => toggleBan(u)}>
                  {u.isBanned ? 'সক্রিয় করুন' : 'স্থগিত করুন'}
                </button>
              )}
            </div>
          </div>
        ))
      )}

      {balUser && (
        <Sheet title={`ব্যালেন্স সমন্বয় — ${fullName(balUser)}`} onClose={() => setBalUser(null)}>
          <p className="small muted" style={{ marginBottom: 10 }}>
            বর্তমান ব্যালেন্স: <b>{fmtTaka(balUser.balance)}</b>। যোগ করতে ধনাত্মক (যেমন 50), কমাতে ঋণাত্মক (যেমন -20) টাকা লিখুন।
          </p>
          <div className="field">
            <label>পরিমাণ (৳)</label>
            <input type="number" inputMode="decimal" placeholder="যেমন 50 বা -20" value={balAmount} onChange={(e) => setBalAmount(e.target.value)} />
          </div>
          <div className="field">
            <label>কারণ (ইউজার নোটিফিকেশনে দেখবে)</label>
            <input placeholder="যেমন: কনটেস্ট পুরস্কার" value={balReason} onChange={(e) => setBalReason(e.target.value)} />
          </div>
          <button className="btn" disabled={busy} onClick={adjustBalance}>
            {busy ? 'সংরক্ষণ হচ্ছে...' : 'সমন্বয় করুন'}
          </button>
        </Sheet>
      )}

      {detail && (
        <Sheet title={`প্রোফাইল — ID ${detail.user.id}`} onClose={() => setDetail(null)}>
          <div className="row" style={{ marginBottom: 10 }}>
            <div className="avatar">
              {detail.user.photoUrl ? <img src={detail.user.photoUrl} alt="" /> : initial(detail.user.firstName)}
            </div>
            <div className="grow">
              <div className="row-title">{fullName(detail.user)}</div>
              <div className="row-sub">
                {detail.user.username ? `@${detail.user.username} • ` : ''}কোড {detail.user.referralCode}
              </div>
            </div>
          </div>
          <div className="small" style={{ lineHeight: 1.9 }}>
            <div>
              ব্যালেন্স: <b>{fmtTaka(detail.user.balance)}</b> • মোট আয়: <b>{fmtTaka(detail.user.totalEarned)}</b>
            </div>
            <div>
              বোনাস স্ট্রিক: {detail.user.bonusStreak} দিন • শেষ বোনাস: {detail.user.lastBonusDate || '—'}
            </div>
            <div>
              রেফারেল: {detail.referralCount} জন
              {detail.referrer ? ` • রেফারার: ${detail.referrer.firstName} (ID ${detail.referrer.id})` : ''}
            </div>
            <div>যোগদান: {fmtDate(detail.user.createdAt)} • শেষ فعالیت: {fmtDate(detail.user.lastSeenAt)}</div>
          </div>

          <div className="section-title" style={{ margin: '14px 0 6px' }}>
            সাম্প্রতিক লেনদেন
          </div>
          {detail.transactions.length === 0 ? (
            <div className="small muted">কোনো লেনদেন নেই।</div>
          ) : (
            detail.transactions.slice(0, 10).map((t) => (
              <div className="list-row" key={t.id}>
                <div className="grow">
                  <div className="row-title">{TX_LABELS[t.type] || t.type}</div>
                  <div className="row-sub">
                    {t.note} • {fmtDate(t.createdAt)}
                  </div>
                </div>
                <div className={`amount ${t.amount >= 0 ? 'plus' : 'minus'}`}>{fmtSignedTaka(t.amount)}</div>
              </div>
            ))
          )}

          <div className="section-title" style={{ margin: '14px 0 6px' }}>
            টাস্ক জমা
          </div>
          {detail.submissions.length === 0 ? (
            <div className="small muted">কোনো জমা নেই।</div>
          ) : (
            detail.submissions.slice(0, 8).map((s) => (
              <div className="list-row" key={s.id}>
                <div className="grow">
                  <div className="row-title">{s.taskTitle}</div>
                  <div className="row-sub">
                    {fmtTaka(s.reward)} • {fmtDate(s.createdAt)}
                  </div>
                </div>
                <span className={`chip ${s.status}`}>{s.status === 'approved' ? 'অনুমোদিত' : s.status === 'rejected' ? 'বাতিল' : 'অপেক্ষমাণ'}</span>
              </div>
            ))
          )}

          <div className="section-title" style={{ margin: '14px 0 6px' }}>
            উত্তোলন
          </div>
          {detail.withdrawals.length === 0 ? (
            <div className="small muted">কোনো উত্তোলন নেই।</div>
          ) : (
            detail.withdrawals.slice(0, 8).map((w) => (
              <div className="list-row" key={w.id}>
                <div className="grow">
                  <div className="row-title">{fmtTaka(w.amount)}</div>
                  <div className="row-sub">
                    {fmtDate(w.createdAt)}
                    {w.trxId ? ` • TrxID ${w.trxId}` : ''}
                  </div>
                </div>
                {wdChip(w.status)}
              </div>
            ))
          )}
        </Sheet>
      )}
    </div>
  );
}

// ---------- Tasks ----------

interface TaskFormState {
  id: number | null;
  title: string;
  description: string;
  reward: string;
  targetUrl: string;
  requiresProof: boolean;
  repeatType: 'daily' | 'once';
  isActive: boolean;
}

function AdminTasks({ toast }: { toast: ToastFn }) {
  const [tasks, setTasks] = useState<AdminTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<TaskFormState | null>(null);
  const [delTask, setDelTask] = useState<AdminTask | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const r = await api<{ tasks: AdminTask[] }>('/admin/tasks');
      setTasks(r.tasks);
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);

  function openNew() {
    setForm({
      id: null,
      title: '',
      description: '',
      reward: '10',
      targetUrl: '',
      requiresProof: true,
      repeatType: 'daily',
      isActive: true,
    });
  }

  function openEdit(t: AdminTask) {
    setForm({
      id: t.id,
      title: t.title,
      description: t.description,
      reward: String(t.reward / 100),
      targetUrl: t.targetUrl,
      requiresProof: t.requiresProof,
      repeatType: t.repeatType,
      isActive: t.isActive,
    });
  }

  async function save() {
    if (!form) return;
    if (!form.title.trim()) {
      toast('শিরোনাম আবশ্যক', 'err');
      return;
    }
    const reward = parseTakaInput(form.reward);
    if (!Number.isFinite(reward) || reward < 0) {
      toast('পুরস্কার সঠিক নয়', 'err');
      return;
    }
    setBusy(true);
    try {
      const body = {
        title: form.title.trim(),
        description: form.description.trim(),
        reward,
        targetUrl: form.targetUrl.trim(),
        requiresProof: form.requiresProof,
        repeatType: form.repeatType,
        isActive: form.isActive,
      };
      if (form.id) await api(`/admin/tasks/${form.id}`, { method: 'PUT', body });
      else await api('/admin/tasks', { method: 'POST', body });
      haptic('ok');
      toast(form.id ? 'টাস্ক আপডেট হয়েছে ✓' : 'নতুন টাস্ক যোগ হয়েছে ✓');
      setForm(null);
      await load();
    } catch (e) {
      haptic('err');
      toast(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(t: AdminTask) {
    try {
      await api(`/admin/tasks/${t.id}`, {
        method: 'PUT',
        body: {
          title: t.title,
          description: t.description,
          reward: t.reward,
          targetUrl: t.targetUrl,
          requiresProof: t.requiresProof,
          repeatType: t.repeatType,
          isActive: !t.isActive,
        },
      });
      toast(t.isActive ? 'টাস্ক নিষ্ক্রিয় করা হয়েছে' : 'টাস্ক সক্রিয় করা হয়েছে');
      await load();
    } catch (e) {
      toast(errMsg(e), 'err');
    }
  }

  async function remove() {
    if (!delTask) return;
    setBusy(true);
    try {
      const r = await api<{ ok: boolean; deleted?: boolean; deactivated?: boolean }>(`/admin/tasks/${delTask.id}`, {
        method: 'DELETE',
      });
      toast(r.deactivated ? 'জমা থাকায় টাস্কটি মোছা হয়নি — নিষ্ক্রিয় করা হয়েছে' : 'টাস্ক মুছে ফেলা হয়েছে');
      setDelTask(null);
      await load();
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="section-head">
        <div className="section-title">টাস্ক ({tasks.length})</div>
        <button className="btn sm" onClick={openNew}>
          + নতুন টাস্ক
        </button>
      </div>
      {loading ? (
        <Empty em="⏳">লোড হচ্ছে...</Empty>
      ) : tasks.length === 0 ? (
        <Empty em="📋">কোনো টাস্ক নেই। "+ নতুন টাস্ক" চাপুন।</Empty>
      ) : (
        tasks.map((t) => (
          <div className="admin-card" key={t.id}>
            <div className="row-between" style={{ alignItems: 'flex-start', gap: 8 }}>
              <div className="grow">
                <div className="task-title">{t.title}</div>
                {t.description && <div className="task-desc">{t.description}</div>}
              </div>
              <span className="task-reward">{fmtTaka(t.reward)}</span>
            </div>
            <div className="task-meta">
              <span className={`chip ${t.isActive ? 'available' : 'rejected'}`}>{t.isActive ? '✅ সক্রিয়' : '⛔ নিষ্ক্রিয়'}</span>
              <span className="chip gray">{t.repeatType === 'daily' ? 'প্রতিদিন' : 'একবার'}</span>
              <span className="chip gray">{t.requiresProof ? '📸 স্ক্রিনশট' : 'প্রুফ ছাড়া'}</span>
              <span className="chip gray">জমা: {t.submissionCount}</span>
              {t.pendingCount > 0 && <span className="chip pending">অপেক্ষমাণ: {t.pendingCount}</span>}
            </div>
            <div className="admin-actions">
              <button className="btn sm" onClick={() => openEdit(t)}>
                ✏️ এডিট
              </button>
              <button className="btn sm ghost" onClick={() => toggleActive(t)}>
                {t.isActive ? 'নিষ্ক্রিয় করুন' : 'সক্রিয় করুন'}
              </button>
              <button className="btn sm danger-solid" onClick={() => setDelTask(t)}>
                🗑️ ডিলিট
              </button>
            </div>
          </div>
        ))
      )}

      {form && (
        <Sheet title={form.id ? 'টাস্ক এডিট' : 'নতুন টাস্ক'} onClose={() => setForm(null)}>
          <div className="field">
            <label>শিরোনাম *</label>
            <input value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="যেমন: Facebook পেইজ ফলো করুন" />
          </div>
          <div className="field">
            <label>বিবরণ / নির্দেশনা</label>
            <textarea rows={3} value={form.description} maxLength={1500} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="ইউজারকে কী করতে হবে..." />
          </div>
          <div className="field">
            <label>টার্গেট লিংক (https://)</label>
            <input value={form.targetUrl} maxLength={500} onChange={(e) => setForm({ ...form, targetUrl: e.target.value })} placeholder="https://example.com/page" />
          </div>
          <div className="field">
            <label>পুরস্কার (৳) *</label>
            <input type="number" inputMode="decimal" value={form.reward} onChange={(e) => setForm({ ...form, reward: e.target.value })} />
          </div>
          <div className="field">
            <label>টাস্কের ধরন</label>
            <select value={form.repeatType} onChange={(e) => setForm({ ...form, repeatType: e.target.value as 'daily' | 'once' })}>
              <option value="daily">প্রতিদিন (প্রতিদিন একবার করা যায়)</option>
              <option value="once">একবারের টাস্ক (শুধু একবার)</option>
            </select>
          </div>
          <label className="check-row">
            <input type="checkbox" checked={form.requiresProof} onChange={(e) => setForm({ ...form, requiresProof: e.target.checked })} />
            <span>স্ক্রিনশট আপলোড আবশ্যক</span>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            <span>সক্রিয় (ইউজাররা দেখতে পাবেন)</span>
          </label>
          <button className="btn" disabled={busy} onClick={save}>
            {busy ? 'সংরক্ষণ হচ্ছে...' : form.id ? 'আপডেট করুন' : 'তৈরি করুন'}
          </button>
        </Sheet>
      )}

      {delTask && (
        <Sheet title="টাস্ক ডিলিট" onClose={() => setDelTask(null)}>
          <p style={{ marginBottom: 12 }}>
            আপনি কি <b>{delTask.title}</b> ডিলিট করতে চান?
            {delTask.submissionCount > 0 && (
              <span className="small muted"> এই টাস্কে {delTask.submissionCount} টি জমা আছে, তাই এটি মোছা হবে না — শুধু নিষ্ক্রিয় হবে।</span>
            )}
          </p>
          <div className="btn-row">
            <button className="btn danger-solid" disabled={busy} onClick={remove}>
              {busy ? '...' : 'হ্যাঁ, ডিলিট করুন'}
            </button>
            <button className="btn ghost" onClick={() => setDelTask(null)}>
              বাতিল
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

// ---------- Submissions ----------

function AdminSubmissions({ toast }: { toast: ToastFn }) {
  const [status, setStatus] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const [subs, setSubs] = useState<AdminSub[]>([]);
  const [loading, setLoading] = useState(true);
  const [rejectId, setRejectId] = useState<number | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  async function load(st = status) {
    setLoading(true);
    try {
      const r = await api<{ submissions: AdminSub[] }>(`/admin/submissions?status=${st}`);
      setSubs(r.submissions);
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load(status);
  }, [status]);

  async function approve(sub: AdminSub) {
    setBusyId(sub.id);
    try {
      const r = await api<{ ok: boolean; reward: number; referralPaid: number }>(`/admin/submissions/${sub.id}/approve`, {
        method: 'POST',
        body: {},
      });
      haptic('ok');
      toast(
        `অনুমোদিত ✓ ${fmtTaka(r.reward)} যোগ হয়েছে${r.referralPaid ? ` • রেফারেল বোনাস ${fmtTaka(r.referralPaid)}` : ''}`
      );
      await load();
    } catch (e) {
      haptic('err');
      toast(errMsg(e), 'err');
    } finally {
      setBusyId(null);
    }
  }

  async function reject(sub: AdminSub) {
    setBusyId(sub.id);
    try {
      await api(`/admin/submissions/${sub.id}/reject`, { method: 'POST', body: { note: rejectNote.trim() } });
      toast('জমা বাতিল করা হয়েছে');
      setRejectId(null);
      setRejectNote('');
      await load();
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <div className="tabs">
        {(
          [
            ['pending', '⏳ অপেক্ষমাণ'],
            ['approved', '✓ অনুমোদিত'],
            ['rejected', '❌ বাতিল'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={`tab ${status === k ? 'active' : ''}`} onClick={() => setStatus(k)}>
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <Empty em="⏳">লোড হচ্ছে...</Empty>
      ) : subs.length === 0 ? (
        <Empty em="📝">এই তালিকায় কোনো জমা নেই।</Empty>
      ) : (
        subs.map((s) => (
          <div className="admin-card" key={s.id}>
            <div className="row-between" style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <div className="row-title">{s.taskTitle}</div>
                <div className="row-sub">
                  {fullName(s)} ({s.userId}){s.username ? ` • @${s.username}` : ''}
                </div>
                <div className="row-sub">{fmtDate(s.createdAt)}</div>
              </div>
              <span className="task-reward">{fmtTaka(s.taskReward)}</span>
            </div>

            {s.note && <div className="task-note">ইউজারের নোট: {s.note}</div>}
            {s.adminNote && (
              <div className="task-note" style={{ background: 'var(--red-bg)', color: 'var(--red)' }}>
                অ্যাডমিন নোট: {s.adminNote}
              </div>
            )}
            {s.proofUrl ? (
              <a href={s.proofUrl} target="_blank" rel="noreferrer">
                <img className="proof-img" src={s.proofUrl} alt="জমা দেওয়া স্ক্রিনশট" />
              </a>
            ) : (
              <div className="small muted" style={{ marginTop: 8 }}>
                📸 কোনো স্ক্রিনশট জমা দেওয়া হয়নি
              </div>
            )}

            {s.status === 'pending' && (
              <div className="admin-actions">
                <button className="btn sm green" disabled={busyId === s.id} onClick={() => approve(s)}>
                  ✓ অনুমোদন করুন
                </button>
                <button className="btn sm danger-solid" disabled={busyId === s.id} onClick={() => (setRejectId(s.id), setRejectNote(''))}>
                  ✕ বাতিল করুন
                </button>
              </div>
            )}

            {rejectId === s.id && (
              <div className="inline-form" style={{ marginTop: 10 }}>
                <input placeholder="বাতিলের কারণ (ইউজার দেখবে)" value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} />
                <button className="btn sm danger-solid" disabled={busyId === s.id} onClick={() => reject(s)}>
                  নিশ্চিত করুন
                </button>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}

// ---------- Withdrawals ----------

function AdminWithdrawals({ toast }: { toast: ToastFn }) {
  const [status, setStatus] = useState<'pending' | 'approved' | 'paid' | 'rejected'>('pending');
  const [rows, setRows] = useState<AdminWd[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [payId, setPayId] = useState<number | null>(null);
  const [trxId, setTrxId] = useState('');
  const [rejectId, setRejectId] = useState<number | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  async function load(st = status) {
    setLoading(true);
    try {
      const r = await api<{ withdrawals: AdminWd[] }>(`/admin/withdrawals?status=${st}`);
      setRows(r.withdrawals);
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load(status);
  }, [status]);

  async function approve(w: AdminWd) {
    setBusyId(w.id);
    try {
      await api(`/admin/withdrawals/${w.id}/approve`, { method: 'POST', body: {} });
      haptic('ok');
      toast(`অনুরোধ #${w.id} অনুমোদিত। এখন bKash-এ টাকা পাঠিয়ে TrxID দিন।`);
      await load();
    } catch (e) {
      haptic('err');
      toast(errMsg(e), 'err');
    } finally {
      setBusyId(null);
    }
  }

  async function markPaid(w: AdminWd) {
    if (!/^[A-Za-z0-9]{4,64}$/.test(trxId.trim())) {
      toast('সঠিক bKash TrxID লিখুন', 'err');
      return;
    }
    setBusyId(w.id);
    try {
      await api(`/admin/withdrawals/${w.id}/paid`, { method: 'POST', body: { trxId: trxId.trim() } });
      haptic('ok');
      toast(`পেমেন্ট সম্পন্ন ✓ অনুরোধ #${w.id} — TrxID ${trxId.trim()}`);
      setPayId(null);
      setTrxId('');
      await load();
    } catch (e) {
      haptic('err');
      toast(errMsg(e), 'err');
    } finally {
      setBusyId(null);
    }
  }

  async function reject(w: AdminWd) {
    setBusyId(w.id);
    try {
      await api(`/admin/withdrawals/${w.id}/reject`, { method: 'POST', body: { note: rejectNote.trim() } });
      toast(`অনুরোধ #${w.id} বাতিল — ${fmtTaka(w.amount)} ইউজারের ব্যালেন্সে ফেরত গেছে`);
      setRejectId(null);
      setRejectNote('');
      await load();
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <div className="card" style={{ padding: '12px 14px', background: 'var(--amber-bg)', borderColor: 'transparent' }}>
        <p className="small" style={{ margin: 0, color: 'var(--amber)' }}>
          ⚠️ আগে bKash অ্যাপ/ওয়েব থেকে টাকা পাঠান, তারপর TrxID লিখে "পেমেন্ট সম্পন্ন" চাপুন। না পাঠানো পর্যন্ত কোনো কিছু "পরিশোধিত" হবে না — অনুমোদন শুধু যাচাইয়ের ধাপ।
        </p>
      </div>
      <div className="tabs">
        {(
          [
            ['pending', '⏳ অপেক্ষমাণ'],
            ['approved', '✓ অনুমোদিত'],
            ['paid', '✅ পরিশোধিত'],
            ['rejected', '❌ বাতিল'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={`tab ${status === k ? 'active' : ''}`} onClick={() => setStatus(k)}>
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <Empty em="⏳">লোড হচ্ছে...</Empty>
      ) : rows.length === 0 ? (
        <Empty em="💸">এই তালিকায় কোনো অনুরোধ নেই।</Empty>
      ) : (
        rows.map((w) => (
          <div className="admin-card" key={w.id}>
            <div className="row-between" style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <div className="row-title">
                  {fmtTaka(w.amount)} • অনুরোধ #{w.id}
                </div>
                <div className="row-sub">
                  {fullName(w)} ({w.userId}) • ব্যালেন্স {fmtTaka(w.userBalance)}
                </div>
                <div className="row-sub">{fmtDate(w.createdAt)}</div>
              </div>
              {wdChip(w.status)}
            </div>

            <div className="inline-form" style={{ marginTop: 10 }}>
              <code style={{ fontWeight: 700, letterSpacing: 0.5 }}>{w.accountNumber}</code>
              <button
                className="btn sm ghost"
                onClick={async () => {
                  const ok = await copyText(w.accountNumber);
                  toast(ok ? 'নম্বর কপি হয়েছে' : 'কপি করা যায়নি', ok ? 'ok' : 'err');
                }}
              >
                কপি
              </button>
              <span className="chip gray">bKash</span>
            </div>

            {w.status === 'paid' && (
              <div className="small" style={{ marginTop: 8, color: 'var(--green)', fontWeight: 600 }}>
                ✓ পেমেন্ট সম্পন্ন • TrxID: {w.trxId} • {fmtDate(w.paidAt)}
              </div>
            )}
            {w.status === 'rejected' && w.adminNote && (
              <div className="task-note" style={{ background: 'var(--red-bg)', color: 'var(--red)' }}>
                কারণ: {w.adminNote}
              </div>
            )}

            {w.status === 'pending' && (
              <div className="admin-actions">
                <button className="btn sm" disabled={busyId === w.id} onClick={() => approve(w)}>
                  ✓ অনুমোদন করুন
                </button>
                <button className="btn sm danger-solid" disabled={busyId === w.id} onClick={() => (setRejectId(w.id), setRejectNote(''))}>
                  ✕ বাতিল (ব্যালেন্স ফেরত)
                </button>
              </div>
            )}

            {w.status === 'approved' && (
              <>
                {payId === w.id ? (
                  <div className="inline-form" style={{ marginTop: 10 }}>
                    <input placeholder="bKash TrxID (যেমন A1B2C3D4)" value={trxId} onChange={(e) => setTrxId(e.target.value)} />
                    <button className="btn sm green" disabled={busyId === w.id} onClick={() => markPaid(w)}>
                      পেমেন্ট সম্পন্ন
                    </button>
                  </div>
                ) : null}
                <div className="admin-actions">
                  {payId !== w.id && (
                    <button
                      className="btn sm green"
                      onClick={() => {
                        setPayId(w.id);
                        setTrxId('');
                        setRejectId(null);
                      }}
                    >
                      💸 পেমেন্ট সম্পন্ন করুন (TrxID দিন)
                    </button>
                  )}
                  <button className="btn sm danger-solid" disabled={busyId === w.id} onClick={() => (setRejectId(w.id), setRejectNote(''), setPayId(null))}>
                    ✕ বাতিল (ব্যালেন্স ফেরত)
                  </button>
                </div>
              </>
            )}

            {rejectId === w.id && (
              <div className="inline-form" style={{ marginTop: 10 }}>
                <input placeholder="বাতিলের কারণ (ইউজার দেখবে)" value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} />
                <button className="btn sm danger-solid" disabled={busyId === w.id} onClick={() => reject(w)}>
                  নিশ্চিত করুন
                </button>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}

// ---------- Settings ----------

function AdminSettings({ toast, onSaved }: { toast: ToastFn; onSaved: () => Promise<void> }) {
  const [sched, setSched] = useState<string[]>(['1', '1.5', '2.5', '4', '6', '8', '15']);
  const [referral, setReferral] = useState('20');
  const [minWithdraw, setMinWithdraw] = useState('100');
  const [botUsername, setBotUsername] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ dailyBonusSchedule: number[]; referralReward: number; minWithdraw: number; botUsername: string }>('/admin/settings')
      .then((s) => {
        setSched(s.dailyBonusSchedule.map((p) => String(p / 100)));
        setReferral(String(s.referralReward / 100));
        setMinWithdraw(String(s.minWithdraw / 100));
        setBotUsername(s.botUsername || '');
      })
      .catch((e) => toast(errMsg(e), 'err'))
      .finally(() => setLoading(false));
  }, []);

  async function save() {
    const schedule = sched.map((v) => parseTakaInput(v));
    const ref = parseTakaInput(referral);
    const minW = parseTakaInput(minWithdraw);
    if (schedule.some((x) => !Number.isInteger(x) || x < 0)) {
      toast('৭ দিনের বোনাসের পরিমাণ সঠিক নয়', 'err');
      return;
    }
    if (!Number.isInteger(ref) || ref < 0) {
      toast('রেফারেল বোনাস সঠিক নয়', 'err');
      return;
    }
    if (!Number.isInteger(minW) || minW < 100) {
      toast('সর্বনিম্ন উত্তোলন অন্তত ৳১ হতে হবে', 'err');
      return;
    }
    setBusy(true);
    try {
      await api('/admin/settings', {
        method: 'PUT',
        body: {
          dailyBonusSchedule: schedule,
          referralReward: ref,
          minWithdraw: minW,
          botUsername: botUsername.trim().replace(/^@/, ''),
        },
      });
      haptic('ok');
      toast('সেটিংস সংরক্ষণ হয়েছে ✓');
      await onSaved();
    } catch (e) {
      haptic('err');
      toast(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Empty em="⏳">লোড হচ্ছে...</Empty>;

  return (
    <div className="card">
      <div className="section-title" style={{ marginBottom: 6 }}>
        🎁 দৈনিক বোনাস (৭ দিনের স্ট্রিক) — টাকায়
      </div>
      <div className="bonus-inputs">
        {sched.map((v, i) => (
          <div className="field" key={i}>
            <label>দিন {i + 1}</label>
            <input type="number" inputMode="decimal" value={v} onChange={(e) => setSched(sched.map((x, j) => (j === i ? e.target.value : x)))} />
          </div>
        ))}
      </div>

      <div className="field">
        <label>👥 রেফারেল বোনাস (টাকা) — রেফার করা বন্ধুর প্রথম টাস্ক অনুমোদিত হলে</label>
        <input type="number" inputMode="decimal" value={referral} onChange={(e) => setReferral(e.target.value)} />
      </div>

      <div className="field">
        <label>💸 সর্বনিম্ন উত্তোলন (টাকা)</label>
        <input type="number" inputMode="decimal" value={minWithdraw} onChange={(e) => setMinWithdraw(e.target.value)} />
      </div>

      <div className="field">
        <label>🤖 বট ইউজারনেম (@ ছাড়া) — রেফারেল লিংক https://t.me/&lt;নাম&gt;?start=CODE</label>
        <input placeholder="যেমন: EasyEarningBDBot" value={botUsername} onChange={(e) => setBotUsername(e.target.value)} />
      </div>

      <button className="btn" disabled={busy} onClick={save}>
        {busy ? 'সংরক্ষণ হচ্ছে...' : 'সেটিংস সংরক্ষণ করুন'}
      </button>
      <p className="small muted" style={{ marginTop: 8 }}>
        পরিবর্তন পরবর্তী লেনদেন থেকে কার্যকর হবে। ইতিমধ্যে জমা হওয়া বোনাস/উত্তোলন পরিবর্তিত হবে না।
      </p>
    </div>
  );
}

// ---------- Notify ----------

function AdminNotify({ toast }: { toast: ToastFn }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [target, setTarget] = useState<'all' | 'one'>('all');
  const [userId, setUserId] = useState('');
  const [busy, setBusy] = useState(false);

  async function send() {
    if (!title.trim()) {
      toast('শিরোনাম লিখুন', 'err');
      return;
    }
    let uid: number | undefined;
    if (target === 'one') {
      uid = Number(userId.trim());
      if (!Number.isInteger(uid) || uid <= 0) {
        toast('সঠিক ইউজার ID লিখুন', 'err');
        return;
      }
    }
    setBusy(true);
    try {
      const r = await api<{ sent: number }>('/admin/notifications', {
        method: 'POST',
        body: { title: title.trim(), body: body.trim(), ...(uid ? { userId: uid } : {}) },
      });
      haptic('ok');
      toast(`নোটিফিকেশন ${r.sent} জনকে পাঠানো হয়েছে ✓`);
      setTitle('');
      setBody('');
      if (target === 'one') setUserId('');
    } catch (e) {
      haptic('err');
      toast(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="field">
        <label>কাকে পাঠাবেন</label>
        <div className="btn-row">
          <button className={`btn sm ${target === 'all' ? '' : 'ghost'}`} onClick={() => setTarget('all')}>
            সবাইকে
          </button>
          <button className={`btn sm ${target === 'one' ? '' : 'ghost'}`} onClick={() => setTarget('one')}>
            একজনকে
          </button>
        </div>
      </div>
      {target === 'one' && (
        <div className="field">
          <label>ইউজার ID</label>
          <input type="number" inputMode="numeric" placeholder="Telegram ID" value={userId} onChange={(e) => setUserId(e.target.value)} />
        </div>
      )}
      <div className="field">
        <label>শিরোনাম *</label>
        <input maxLength={120} placeholder="যেমন: নতুন টাস্ক যোগ হয়েছে!" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label>বার্তা</label>
        <textarea rows={3} maxLength={1000} placeholder="বিস্তারিত লিখুন..." value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      <button className="btn" disabled={busy} onClick={send}>
        {busy ? 'পাঠানো হচ্ছে...' : '🔔 পাঠান'}
      </button>
      <p className="small muted" style={{ marginTop: 8 }}>
        নোটিফিকেশন অ্যাপের ভেতরে ব্যবহারকারীর নোটিফিকেশন তালিকায় দেখা যাবে।
      </p>
    </div>
  );
}

// ---------- Audit ----------

function AdminAudit({ toast }: { toast: ToastFn }) {
  const [logs, setLogs] = useState<AdminLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ logs: AdminLog[] }>('/admin/audit')
      .then((r) => setLogs(r.logs))
      .catch((e) => toast(errMsg(e), 'err'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Empty em="⏳">লোড হচ্ছে...</Empty>;
  if (logs.length === 0) return <Empty em="📜">এখনো কোনো অ্যাডমিন কাজের লগ নেই।</Empty>;

  return (
    <div>
      {logs.map((l) => (
        <div className="admin-card" key={l.id}>
          <div className="row-title">{l.action}</div>
          <div className="row-sub">{l.details}</div>
          <div className="row-sub">
            অ্যাডমিন ID: {l.adminId} • {fmtDate(l.createdAt)}
          </div>
        </div>
      ))}
    </div>
  );
}
