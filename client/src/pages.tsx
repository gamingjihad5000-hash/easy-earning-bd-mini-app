import { useEffect, useState, type ReactNode } from 'react';
import {
  api,
  fmtTaka,
  fmtSignedTaka,
  fmtDate,
  TX_LABELS,
  STATUS_LABELS,
  openExternal,
  haptic,
  parseTakaInput,
  telegramWebApp,
  type Overview,
  type TaskItem,
  type Tx,
  type WithdrawalRow,
  type ReferralRow,
  type NotificationItem,
} from './api';

export type Tab = 'home' | 'tasks' | 'bonus' | 'refer' | 'wallet' | 'notifications' | 'admin';
export type ToastFn = (msg: string, kind?: 'ok' | 'err') => void;
export interface PageProps {
  o: Overview;
  toast: ToastFn;
  refresh: () => Promise<void>;
  go: (t: Tab) => void;
}

export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : 'কিছু একটা সমস্যা হয়েছে');
export const initial = (name: string) => (name || 'ব').trim().charAt(0) || 'ব';

// ---------- shared helpers ----------

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="sheet-title">
          <span>{title}</span>
          <button className="sheet-close" onClick={onClose} aria-label="বন্ধ করুন">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Empty({ em, children }: { em: string; children: ReactNode }) {
  return (
    <div className="empty">
      <span className="em">{em}</span>
      {children}
    </div>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback below */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function shiftDateStr(d: string, delta: number): string {
  const dt = new Date(d + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

/** Day number (1..7) of the bonus cycle the user is on / about to claim. */
export function nextBonusDay(o: Overview): number {
  if (o.user.lastBonusDate === o.today) return Math.max(1, o.user.bonusStreak);
  const y = shiftDateStr(o.today, -1);
  return o.user.lastBonusDate === y ? (o.user.bonusStreak % 7) + 1 : 1;
}

function useCountdown(ms: number): string {
  const [target, setTarget] = useState(() => Date.now() + ms);
  const [left, setLeft] = useState(Math.max(0, ms));
  useEffect(() => {
    const t = Date.now() + ms;
    setTarget(t);
    setLeft(Math.max(0, ms));
  }, [ms]);
  useEffect(() => {
    const iv = window.setInterval(() => setLeft(Math.max(0, target - Date.now())), 1000);
    return () => window.clearInterval(iv);
  }, [target]);
  const s = Math.floor(left / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export async function claimBonus(setBusy: (b: boolean) => void, toast: ToastFn, refresh: () => Promise<void>) {
  setBusy(true);
  try {
    const r = await api<{ reward: number; streak: number }>('/bonus/claim', { method: 'POST' });
    haptic('ok');
    toast(`🎁 দিন ${r.streak}-এর বোনাস ${fmtTaka(r.reward)} যোগ হয়েছে!`);
    await refresh();
  } catch (e) {
    haptic('err');
    toast(errMsg(e), 'err');
  } finally {
    setBusy(false);
  }
}

function TxRow({ t }: { t: Tx }) {
  const plus = t.amount >= 0;
  return (
    <div className="list-row">
      <div className={`avatar ic ${plus ? 'plus' : 'minus'}`}>{plus ? '↓' : '↑'}</div>
      <div className="grow">
        <div className="row-title">{TX_LABELS[t.type] || t.type}</div>
        <div className="row-sub">{t.note}</div>
        <div className="row-sub">{fmtDate(t.createdAt)}</div>
      </div>
      <div style={{ textAlign: 'right' }}>
        <div className={`amount ${plus ? 'plus' : 'minus'}`}>{fmtSignedTaka(t.amount)}</div>
        <div className="row-sub">ব্যালেন্স {fmtTaka(t.balanceAfter)}</div>
      </div>
    </div>
  );
}

function BonusStatusChip({ t }: { t: TaskItem }) {
  if (t.status === 'done') return <span className="chip done">✓ সম্পন্ন</span>;
  if (t.status === 'pending') return <span className="chip pending">⏳ পর্যালোচনায়</span>;
  return <span className="chip available">শুরু করুন</span>;
}

// ---------- Home ----------

export function HomePage({ o, toast, refresh, go }: PageProps) {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ tasks: TaskItem[] }>('/tasks')
      .then((r) => setTasks(r.tasks))
      .catch(() => {});
  }, [o.stats.tasksAvailable, o.stats.tasksPending, o.stats.tasksDone, o.user.lastBonusDate]);

  const claimedToday = o.user.lastBonusDate === o.today;
  const todayDay = nextBonusDay(o);
  const countdown = useCountdown(o.nextBonusMs);
  const todaysReward = o.settings.dailyBonusSchedule[todayDay - 1] ?? 0;
  const name = o.user.firstName || 'বন্ধু';

  return (
    <div>
      <div className="hero">
        <div className="hero-label">স্বাগতম, {name} 👋</div>
        <div className="hero-balance">{fmtTaka(o.user.balance)}</div>
        <div className="hero-meta">
          <span className="hero-pill">মোট আয় {fmtTaka(o.user.totalEarned)}</span>
          <span className="hero-pill">🔥 স্ট্রিক {o.user.bonusStreak} দিন</span>
        </div>
        <div className="hero-actions">
          <button className="hero-btn" onClick={() => go('wallet')}>
            💳 উত্তোলন করুন
          </button>
          <button className="hero-btn ghost" onClick={() => go('tasks')}>
            ✅ টাস্ক করুন
          </button>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <em>💰</em>
          <strong>{fmtTaka(o.user.totalEarned)}</strong>
          <span>মোট আয়</span>
        </div>
        <div className="stat">
          <em>👥</em>
          <strong>{o.stats.referralCount}</strong>
          <span>রেফারেল</span>
        </div>
        <div className="stat">
          <em>✅</em>
          <strong>{o.stats.tasksDone}</strong>
          <span>সম্পন্ন টাস্ক</span>
        </div>
        <div className="stat">
          <em>⏳</em>
          <strong>{o.stats.tasksPending + o.stats.pendingWithdrawals}</strong>
          <span>অপেক্ষমাণ</span>
        </div>
      </div>

      <div className="card">
        <div className="row-between">
          <div className="row">
            <div className="avatar ic">🎁</div>
            <div>
              <div className="row-title">{claimedToday ? 'আজকের বোনাস নেওয়া হয়েছে ✓' : 'আজকের দৈনিক বোনাস'}</div>
              <div className="row-sub">
                {claimedToday ? (
                  <>
                    পরবর্তী বোনাস <span className="countdown">{countdown}</span> পরে
                  </>
                ) : (
                  <>
                    দিন {todayDay}/৭ • পুরস্কার <b>{fmtTaka(todaysReward)}</b>
                  </>
                )}
              </div>
            </div>
          </div>
          {!claimedToday && (
            <button
              className="btn sm blk"
              disabled={busy}
              style={{ flex: 'none' }}
              onClick={() => claimBonus(setBusy, toast, refresh)}
            >
              {busy ? '...' : 'নিন'}
            </button>
          )}
        </div>
      </div>

      <div className="section-head">
        <div className="section-title">টাস্ক</div>
        <button className="link-btn" onClick={() => go('tasks')}>
          সব দেখুন →
        </button>
      </div>
      <div className="card" style={{ paddingTop: 6, paddingBottom: 6 }}>
        {tasks.length === 0 ? (
          <Empty em="📋">এখনো কোনো টাস্ক যোগ করা হয়নি। একটু পরে আবার দেখুন।</Empty>
        ) : (
          tasks.slice(0, 3).map((t) => (
            <div className="list-row" key={t.id} onClick={() => go('tasks')} style={{ cursor: 'pointer' }}>
              <div className="avatar ic">📌</div>
              <div className="grow">
                <div className="row-title">{t.title}</div>
                <div className="row-sub">
                  {t.repeatType === 'daily' ? 'প্রতিদিনের টাস্ক' : 'একবারের টাস্ক'} • পুরস্কার {fmtTaka(t.reward)}
                </div>
              </div>
              <BonusStatusChip t={t} />
            </div>
          ))
        )}
      </div>

      <div className="section-head">
        <div className="section-title">সাম্প্রতিক লেনদেন</div>
        <button className="link-btn" onClick={() => go('wallet')}>
          সব দেখুন →
        </button>
      </div>
      <div className="card" style={{ paddingTop: 6, paddingBottom: 6 }}>
        {o.recentTransactions.length === 0 ? (
          <Empty em="🧾">এখনো কোনো লেনদেন নেই। বোনাস নিন বা টাস্ক সম্পন্ন করে শুরু করুন।</Empty>
        ) : (
          o.recentTransactions.map((t) => <TxRow key={t.id} t={t} />)
        )}
      </div>
    </div>
  );
}

// ---------- Tasks ----------

async function compressImage(file: File): Promise<File> {
  if (file.size < 1.2 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], 'screenshot.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

function SubmitSheet({ task, onClose, toast, refresh }: { task: TaskItem; onClose: () => void; toast: ToastFn; refresh: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  function onPick(f: File | null) {
    if (preview) URL.revokeObjectURL(preview);
    setFile(f);
    setPreview(f ? URL.createObjectURL(f) : '');
  }

  async function submit() {
    if (task.requiresProof && !file) {
      toast('স্ক্রিনশট আপলোড করা আবশ্যক', 'err');
      return;
    }
    setBusy(true);
    try {
      let proofUrl = '';
      if (file) {
        const compressed = await compressImage(file);
        const fd = new FormData();
        fd.append('file', compressed);
        const up = await api<{ url: string }>('/uploads', { method: 'POST', formData: fd });
        proofUrl = up.url;
      }
      await api(`/tasks/${task.id}/submit`, { method: 'POST', body: { proofUrl, note: note.trim() } });
      haptic('ok');
      toast('জমা দেওয়া হয়েছে! অ্যাডমিন যাচাই করে অনুমোদন দিলে পুরস্কার যোগ হবে।');
      await refresh();
      onClose();
    } catch (e) {
      haptic('err');
      toast(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="টাস্ক সম্পন্ন করুন" onClose={onClose}>
      <div className="row" style={{ marginBottom: 10 }}>
        <div className="grow">
          <div className="task-title">{task.title}</div>
          <div className="row-sub">
            পুরস্কার <b style={{ color: 'var(--green)' }}>{fmtTaka(task.reward)}</b> •{' '}
            {task.repeatType === 'daily' ? 'প্রতিদিন একবার' : 'একবারের টাস্ক'}
          </div>
        </div>
      </div>

      {task.description && <p className="small muted" style={{ marginBottom: 12, whiteSpace: 'pre-line' }}>{task.description}</p>}

      {task.targetUrl && (
        <>
          <button
            className="btn ghost"
            onClick={() => {
              setOpened(true);
              openExternal(task.targetUrl);
            }}
          >
            🔗 {opened ? 'আবার খুলুন' : 'টাস্ক শুরু করুন'}
          </button>
          <p className="small muted" style={{ margin: '6px 2px 12px' }}>
            টাস্ক শেষ করে স্ক্রিনশট নিন, তারপর নিচে আপলোড করুন।
          </p>
        </>
      )}

      <div className="field">
        <label>স্ক্রিনশট {task.requiresProof ? <span style={{ color: 'var(--red)' }}>*</span> : '(ঐচ্ছিক)'}</label>
        <label className="file-drop">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => onPick(e.target.files?.[0] || null)}
          />
          {preview ? (
            <img className="file-thumb" src={preview} alt="স্ক্রিনশট প্রিভিউ" />
          ) : (
            <span className="file-ic">🖼️</span>
          )}
          <div className="grow">
            <div className="row-title">{file ? file.name.slice(0, 28) : 'ছবি নির্বাচন করুন'}</div>
            <div className="row-sub">JPG / PNG / WEBP • সর্বোচ্চ ৫ MB</div>
          </div>
        </label>
      </div>

      <div className="field">
        <label>নোট (ঐচ্ছিক)</label>
        <textarea
          placeholder="অ্যাডমিনকে কিছু জানানোর থাকলে লিখুন..."
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <button className="btn" disabled={busy} onClick={submit}>
        {busy ? 'পাঠানো হচ্ছে...' : 'জমা দিন'}
      </button>
    </Sheet>
  );
}

export function TasksPage({ o, toast, refresh }: PageProps) {
  const [tasks, setTasks] = useState<TaskItem[]>(o ? [] : []);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<TaskItem | null>(null);
  const [filter, setFilter] = useState<'all' | 'available' | 'pending' | 'done'>('all');

  async function load() {
    try {
      const r = await api<{ tasks: TaskItem[] }>('/tasks');
      setTasks(r.tasks);
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, [o.user.lastBonusDate]);

  const shown = tasks.filter((t) => filter === 'all' || t.status === filter);
  const available = tasks.filter((t) => t.status === 'available').length;

  return (
    <div>
      <div className="section-head">
        <div className="section-title">দৈনিক টাস্ক</div>
        <span className="chip">{available} টি বাকি</span>
      </div>

      <div className="tabs">
        {(
          [
            ['all', 'সব'],
            ['available', 'করার আছে'],
            ['pending', 'পর্যালোচনায়'],
            ['done', 'সম্পন্ন'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={`tab ${filter === k ? 'active' : ''}`} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="empty">
          <div className="spinner" style={{ margin: '0 auto 8px' }} />
          লোড হচ্ছে...
        </div>
      ) : shown.length === 0 ? (
        <Empty em="📋">{tasks.length === 0 ? 'এখনো কোনো টাস্ক যোগ করা হয়নি।' : 'এই তালিকায় কোনো টাস্ক নেই।'}</Empty>
      ) : (
        shown.map((t) => (
          <div className="task-card" key={t.id}>
            <div className="task-top">
              <div className="grow">
                <div className="task-title">{t.title}</div>
                {t.description && <div className="task-desc">{t.description}</div>}
              </div>
              <span className="task-reward">{fmtTaka(t.reward)}</span>
            </div>
            <div className="task-meta">
              <BonusStatusChip t={t} />
              <span className="chip gray">{t.repeatType === 'daily' ? 'প্রতিদিন' : 'একবার'}</span>
              {t.requiresProof ? <span className="chip gray">📸 স্ক্রিনশট প্রয়োজন</span> : null}
            </div>
            {t.note && <div className="task-note">বাতিলের কারণ: {t.note}</div>}
            {t.status === 'available' && (
              <div style={{ marginTop: 12 }}>
                <button className="btn" onClick={() => setSelected(t)}>
                  করুন ও জমা দিন
                </button>
              </div>
            )}
          </div>
        ))
      )}

      {selected && (
        <SubmitSheet
          task={selected}
          onClose={() => setSelected(null)}
          toast={toast}
          refresh={async () => {
            await refresh();
            await load();
          }}
        />
      )}
    </div>
  );
}

// ---------- Bonus ----------

export function BonusPage({ o, toast, refresh }: PageProps) {
  const [busy, setBusy] = useState(false);
  const claimedToday = o.user.lastBonusDate === o.today;
  const todayDay = nextBonusDay(o);
  const countdown = useCountdown(o.nextBonusMs);
  const schedule = o.settings.dailyBonusSchedule;

  return (
    <div>
      <div className="card" style={{ textAlign: 'center', paddingTop: 20 }}>
        <div style={{ fontSize: 42 }}>🎁</div>
        <h2 style={{ fontSize: 19, marginTop: 4 }}>দৈনিক বোনাস</h2>
        <p className="small muted" style={{ marginTop: 2 }}>
          টানা ৭ দিন নিলে সবচেয়ে বড় বোনাস!
        </p>

        <div className="row-between" style={{ background: 'var(--p-soft)', borderRadius: 14, padding: '10px 14px', margin: '14px 0' }}>
          <div className="small" style={{ fontWeight: 600 }}>
            🔥 বর্তমান স্ট্রিক
          </div>
          <div style={{ fontWeight: 700, color: 'var(--p-dark)' }}>{o.user.bonusStreak} দিন</div>
        </div>

        <div className="bonus-grid">
          {schedule.map((amt, i) => {
            const day = i + 1;
            const claimed = claimedToday ? day <= todayDay : day < todayDay;
            const isToday = day === todayDay;
            return (
              <div
                key={day}
                className={`bonus-day ${claimed ? 'claimed' : ''} ${isToday && !claimed ? 'today' : ''} ${day === 7 ? 'day7' : ''}`}
              >
                <div className="d">দিন {day}</div>
                <span className="a">{fmtTaka(amt)}</span>
                <div className="s">{claimed ? (day === 7 ? '🏆 সম্পন্ন' : '✓ নেওয়া') : isToday ? 'আজ' : 'অপেক্ষমাণ'}</div>
              </div>
            );
          })}
        </div>

        <div style={{ marginTop: 16 }}>
          {claimedToday ? (
            <div style={{ background: 'var(--green-bg)', borderRadius: 14, padding: '12px 14px' }}>
              <div style={{ fontWeight: 700, color: 'var(--green)' }}>✅ আজকের বোনাস নেওয়া হয়েছে</div>
              <div className="small muted" style={{ marginTop: 2 }}>
                পরবর্তী বোনাস <span className="countdown">{countdown}</span> পরে (বাংলাদেশ সময় রাত ১২টা)
              </div>
            </div>
          ) : (
            <>
              <button className="btn green" disabled={busy} onClick={() => claimBonus(setBusy, toast, refresh)}>
                {busy ? 'নেওয়া হচ্ছে...' : `🎁 আজকের বোনাস নিন — ${fmtTaka(schedule[todayDay - 1] ?? 0)}`}
              </button>
              <p className="small muted" style={{ marginTop: 8 }}>
                আজকের বোনাস না নিলে স্ট্রিক ১ থেকে আবার শুরু হবে।
              </p>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <div className="section-title" style={{ marginBottom: 8 }}>
          📌 বোনাসের নিয়ম
        </div>
        <ul className="small" style={{ margin: 0, paddingLeft: 18, color: 'var(--muted)', lineHeight: 1.9 }}>
          <li>প্রতিদিন বাংলাদেশ সময় রাত ১২টার পর একবার বোনাস নিতে পারবেন।</li>
          <li>টানা যত দিন নিবেন, বোনাসের পরিমাণ তত বাড়বে (দিন ৭-এ সবচেয়ে বেশি)।</li>
          <li>দিন ৭ শেষ হলে পরের দিন আবার দিন ১ থেকে স্ট্রিক শুরু হবে।</li>
          <li>একদিন বাদ দিলে স্ট্রিক আবার দিন ১ থেকে শুরু হবে।</li>
          <li>বোনাসের টাকা সরাসরি আপনার ব্যালেন্সে যোগ হয়।</li>
        </ul>
      </div>
    </div>
  );
}

// ---------- Referrals ----------

export function ReferPage({ o, toast }: PageProps) {
  const [data, setData] = useState<{
    code: string;
    botUsername: string;
    reward: number;
    rewardEarned: number;
    referrals: ReferralRow[];
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ code: string; botUsername: string; reward: number; rewardEarned: number; referrals: ReferralRow[] }>('/referrals')
      .then(setData)
      .catch((e) => toast(errMsg(e), 'err'))
      .finally(() => setLoading(false));
  }, [o.stats.referralCount, o.stats.referralRewarded, o.stats.referralEarned]);

  const code = data?.code || o.user.referralCode;
  const bot = data?.botUsername || o.settings.botUsername || '';
  const link = bot ? `https://t.me/${bot}?start=${code}` : '';
  const reward = data?.reward ?? o.settings.referralReward;

  async function share() {
    const text = `Easy Earning BD-তে যোগ দিয়ে প্রতিদিন বোনাস ও টাস্ক করে আয় করুন! 🎁\nআমার রেফারেল কোড: ${code}${link ? `\n${link}` : ''}`;
    const tg = telegramWebApp();
    if (bot) {
      const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
      if (tg?.openTelegramLink) {
        tg.openTelegramLink(url);
        return;
      }
    }
    const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string }) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({ title: 'Easy Earning BD', text });
        return;
      } catch {
        /* user cancelled or unsupported */
      }
    }
    const ok = await copyText(text);
    toast(ok ? 'রেফারেল তথ্য কপি হয়েছে — বন্ধুকে পাঠান!' : 'কপি করা যায়নি', ok ? 'ok' : 'err');
  }

  async function copyCode() {
    const ok = await copyText(code);
    toast(ok ? 'রেফারেল কোড কপি হয়েছে!' : 'কপি করা যায়নি', ok ? 'ok' : 'err');
  }

  const list = data?.referrals || [];

  return (
    <div>
      <div className="card" style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 40 }}>👥</div>
        <h2 style={{ fontSize: 18, marginTop: 2 }}>বন্ধুদের আমন্ত্রণ জানান</h2>
        <p className="small muted" style={{ marginTop: 2 }}>
          আপনার লিংক দিয়ে বন্ধু যোগ দিয়ে প্রথম টাস্ক সম্পন্ন করলেই আপনি পাবেন{' '}
          <b style={{ color: 'var(--green)' }}>{fmtTaka(reward)}</b> রেফারেল বোনাস!
        </p>

        <div className="code-box">
          <span className="code">{code}</span>
          <button className="btn sm ghost" onClick={copyCode}>
            কপি
          </button>
        </div>

        {link && (
          <p className="small muted" style={{ wordBreak: 'break-all', marginBottom: 10 }}>
            {link}
          </p>
        )}

        <button className="btn" onClick={share}>
          📤 বন্ধুকে পাঠান
        </button>
        {!bot && (
          <p className="small muted" style={{ marginTop: 8 }}>
            রেফারেল লিংক তৈরি করতে অ্যাডমিন প্যানেল থেকে বট ইউজারনেম যোগ করুন — ততক্ষণ কোডটি শেয়ার করুন।
          </p>
        )}
      </div>

      <div className="stat-grid three">
        <div className="stat">
          <strong>{o.stats.referralCount}</strong>
          <span>মোট রেফারেল</span>
        </div>
        <div className="stat">
          <strong>{o.stats.referralRewarded}</strong>
          <span>বোনাস পাওয়া</span>
        </div>
        <div className="stat">
          <strong>{fmtTaka(data?.rewardEarned ?? o.stats.referralEarned)}</strong>
          <span>মোট আয়</span>
        </div>
      </div>

      <div className="section-head">
        <div className="section-title">আমার রেফারেল</div>
      </div>
      <div className="card" style={{ paddingTop: 6, paddingBottom: 6 }}>
        {loading ? (
          <Empty em="⏳">লোড হচ্ছে...</Empty>
        ) : list.length === 0 ? (
          <Empty em="🤝">এখনো কেউ আপনার রেফারেল লিংক দিয়ে যোগ দেয়নি। কোডটি বন্ধুদের সাথে শেয়ার করুন!</Empty>
        ) : (
          list.map((r) => (
            <div className="list-row" key={r.id}>
              <div className="avatar">
                {r.photoUrl ? <img src={r.photoUrl} alt="" /> : initial(r.firstName)}
              </div>
              <div className="grow">
                <div className="row-title">
                  {r.firstName} {r.lastName}
                </div>
                <div className="row-sub">
                  {r.username ? `@${r.username} • ` : ''}
                  {fmtDate(r.createdAt)}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span className={`chip ${r.status}`}>{STATUS_LABELS[r.status] || r.status}</span>
                {r.status === 'rewarded' && (
                  <div className="row-sub" style={{ color: 'var(--green)', marginTop: 2 }}>
                    +{fmtTaka(r.reward)}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <div className="section-title" style={{ marginBottom: 8 }}>
          📌 রেফারেলের নিয়ম
        </div>
        <ul className="small" style={{ margin: 0, paddingLeft: 18, color: 'var(--muted)', lineHeight: 1.9 }}>
          <li>বন্ধু আপনার লিংক দিয়ে অ্যাপে প্রথমবার প্রবেশ করলেই তিনি আপনার রেফারেল হিসেবে যুক্ত হবেন।</li>
          <li>বন্ধু প্রথম টাস্ক সম্পন্ন করে অ্যাডমিনের অনুমোদন পেলে রেফারেল বোনাস অটো যোগ হবে।</li>
          <li>একজন ব্যবহারকারী শুধু একবারই রেফারেল বোনাস পাবেন।</li>
        </ul>
      </div>
    </div>
  );
}

// ---------- Wallet ----------

export function WalletPage({ o, toast, refresh }: PageProps) {
  const [txs, setTxs] = useState<Tx[]>([]);
  const [wds, setWds] = useState<WithdrawalRow[]>([]);
  const [minWithdraw, setMinWithdraw] = useState(o.settings.minWithdraw);
  const [amount, setAmount] = useState('');
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  async function load() {
    try {
      const [t, w] = await Promise.all([
        api<{ transactions: Tx[] }>('/transactions?limit=80'),
        api<{ minWithdraw: number; withdrawals: WithdrawalRow[] }>('/withdrawals'),
      ]);
      setTxs(t.transactions);
      setWds(w.withdrawals);
      setMinWithdraw(w.minWithdraw);
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, [o.user.balance]);

  const minTaka = Math.round(minWithdraw / 100);
  const quick = Array.from(new Set([minTaka, 100, 200, 500, 1000])).filter((x) => x >= minTaka).slice(0, 4);

  async function requestWithdraw() {
    const paisa = parseTakaInput(amount);
    if (!Number.isFinite(paisa) || paisa <= 0) {
      toast('সঠিক পরিমাণ লিখুন', 'err');
      return;
    }
    if (paisa < minWithdraw) {
      toast(`সর্বনিম্ন উত্তোলন ${fmtTaka(minWithdraw)}`, 'err');
      return;
    }
    if (paisa > o.user.balance) {
      toast('আপনার ব্যালেন্স যথেষ্ট নয়', 'err');
      return;
    }
    const num = account.replace(/[\s-]/g, '');
    if (!/^01[3-9]\d{8}$/.test(num)) {
      toast('সঠিক ১১ ডিজিটের bKash নম্বর দিন', 'err');
      return;
    }
    setBusy(true);
    try {
      await api('/withdrawals', { method: 'POST', body: { amount: paisa, accountNumber: num } });
      haptic('ok');
      toast('উত্তোলন অনুরোধ জমা হয়েছে! অ্যাডমিন যাচাই করে পেমেন্ট সম্পন্ন করবেন।');
      setAmount('');
      await refresh();
      await load();
    } catch (e) {
      haptic('err');
      toast(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  const wdChip = (s: string) => (
    <span className={`chip ${s}`}>{s === 'pending' ? '⏳ অপেক্ষমাণ' : s === 'approved' ? '✓ অনুমোদিত' : s === 'paid' ? '✅ পরিশোধিত' : '❌ বাতিল'}</span>
  );

  return (
    <div>
      <div className="hero" style={{ padding: '18px' }}>
        <div className="hero-label">মোট ব্যালেন্স</div>
        <div className="hero-balance">{fmtTaka(o.user.balance)}</div>
        <div className="hero-meta" style={{ marginBottom: 0 }}>
          <span className="hero-pill">মোট আয় {fmtTaka(o.user.totalEarned)}</span>
          <span className="hero-pill">সর্বনিম্ন উত্তোলন {fmtTaka(minWithdraw)}</span>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}>
          <div className="avatar ic" style={{ background: 'var(--red-bg)', color: '#e2136e' }}>
            💳
          </div>
          <div>
            <div className="row-title">bKash উত্তোলন</div>
            <div className="row-sub">পেমেন্ট শুধু bKash-এ, অ্যাডমিন যাচাই করে পাঠান</div>
          </div>
        </div>

        <div className="field">
          <label>পরিমাণ (৳)</label>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            placeholder={`সর্বনিম্ন ${minTaka} টাকা`}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <div className="btn-row" style={{ marginTop: 8 }}>
            {quick.map((q) => (
              <button key={q} className="btn sm ghost" onClick={() => setAmount(String(q))}>
                ৳{q}
              </button>
            ))}
            <button className="btn sm ghost" onClick={() => setAmount(String(Math.floor(o.user.balance / 100)))}>
              পুরো ব্যালেন্স
            </button>
          </div>
        </div>

        <div className="field">
          <label>আপনার bKash নম্বর</label>
          <input
            type="tel"
            inputMode="numeric"
            maxLength={14}
            placeholder="01XXXXXXXXX"
            value={account}
            onChange={(e) => setAccount(e.target.value)}
          />
        </div>

        <button className="btn" disabled={busy || o.user.balance < minWithdraw} onClick={requestWithdraw}>
          {busy ? 'পাঠানো হচ্ছে...' : 'উত্তোলন অনুরোধ করুন'}
        </button>
        <p className="small muted" style={{ marginTop: 8 }}>
          অনুরোধ করলে টাকাটি ব্যালেন্স থেকে স্থগিত থাকবে। অ্যাডমিন অনুমোদন করে bKash-এ পাঠানোর পর ট্রানজেকশন আইডিসহ "পরিশোধিত" দেখানো হবে। বাতিল হলে টাকা ফেরত পাবেন।
        </p>
      </div>

      <div className="section-head">
        <div className="section-title">উত্তোলন অনুরোধ</div>
      </div>
      <div className="card" style={{ paddingTop: 6, paddingBottom: 6 }}>
        {loading ? (
          <Empty em="⏳">লোড হচ্ছে...</Empty>
        ) : wds.length === 0 ? (
          <Empty em="💸">এখনো কোনো উত্তোলন অনুরোধ নেই।</Empty>
        ) : (
          wds.map((w) => (
            <div className="list-row" key={w.id} style={{ alignItems: 'flex-start' }}>
              <div className="avatar ic">💳</div>
              <div className="grow">
                <div className="row-title">
                  {fmtTaka(w.amount)} • #{w.id}
                </div>
                <div className="row-sub">
                  bKash: {w.accountNumber} • {fmtDate(w.createdAt)}
                </div>
                {w.status === 'paid' && w.trxId && (
                  <div className="row-sub" style={{ color: 'var(--green)', fontWeight: 600 }}>
                    TrxID: {w.trxId}
                  </div>
                )}
                {w.status === 'rejected' && w.adminNote && (
                  <div className="row-sub" style={{ color: 'var(--red)' }}>
                    কারণ: {w.adminNote}
                  </div>
                )}
              </div>
              {wdChip(w.status)}
            </div>
          ))
        )}
      </div>

      <div className="section-head">
        <div className="section-title">লেনদেনের ইতিহাস</div>
      </div>
      <div className="card" style={{ paddingTop: 6, paddingBottom: 6 }}>
        {loading ? (
          <Empty em="⏳">লোড হচ্ছে...</Empty>
        ) : txs.length === 0 ? (
          <Empty em="🧾">এখনো কোনো লেনদেন নেই।</Empty>
        ) : (
          txs.map((t) => <TxRow key={t.id} t={t} />)
        )}
      </div>
    </div>
  );
}

// ---------- Notifications ----------

export function NotificationsPage({ o, toast, refresh }: PageProps) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    try {
      const r = await api<{ notifications: NotificationItem[] }>('/notifications');
      setItems(r.notifications);
    } catch (e) {
      toast(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, [o.unread]);

  async function markRead(id?: number) {
    try {
      await api('/notifications/read', { method: 'POST', body: id ? { id } : {} });
      setItems((prev) => prev.map((n) => (id ? (n.id === id ? { ...n, isRead: true } : n) : { ...n, isRead: true })));
      await refresh();
    } catch (e) {
      toast(errMsg(e), 'err');
    }
  }

  const unread = items.filter((n) => !n.isRead).length;

  return (
    <div>
      <div className="section-head">
        <div className="section-title">নোটিফিকেশন</div>
        {unread > 0 && (
          <button className="link-btn" onClick={() => markRead()}>
            সব পড়া হয়েছে ✓
          </button>
        )}
      </div>
      {loading ? (
        <Empty em="⏳">লোড হচ্ছে...</Empty>
      ) : items.length === 0 ? (
        <Empty em="🔔">এখনো কোনো নোটিফিকেশন নেই।</Empty>
      ) : (
        items.map((n) => (
          <div
            key={n.id}
            className={`notif-item ${n.isRead ? '' : 'unread'}`}
            onClick={() => !n.isRead && markRead(n.id)}
          >
            <div className="row" style={{ alignItems: 'flex-start' }}>
              {!n.isRead && <span className="notif-dot" style={{ marginTop: 6 }} />}
              <div className="grow">
                <div className="row-title">{n.title}</div>
                <div className="small muted" style={{ marginTop: 2, whiteSpace: 'pre-line' }}>
                  {n.body}
                </div>
                <div className="row-sub" style={{ marginTop: 4 }}>
                  {fmtDate(n.createdAt)}
                </div>
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

// re-export for admin.tsx consumers
export { fmtTaka, fmtDate };
