// Shared API client, types and formatting helpers.
// The frontend never stores business logic for balances: every money change is
// computed and validated on the server.

export interface User {
  id: number;
  firstName: string;
  lastName: string;
  username: string;
  photoUrl: string;
  balance: number;
  totalEarned: number;
  bonusStreak: number;
  lastBonusDate: string;
  referralCode: string;
  isAdmin: boolean;
  isBanned: boolean;
  referralRewarded: boolean;
  createdAt: string;
}

export interface Settings {
  dailyBonusSchedule: number[];
  referralReward: number;
  minWithdraw: number;
  botUsername: string;
}

export interface TaskItem {
  id: number;
  title: string;
  description: string;
  reward: number;
  targetUrl: string;
  requiresProof: boolean;
  repeatType: 'daily' | 'once';
  status: 'available' | 'pending' | 'done';
  note: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
}

export interface Tx {
  id: number;
  type: string;
  amount: number;
  balanceAfter: number;
  note: string;
  reference?: string;
  createdAt: string;
}

export interface Stats {
  tasksAvailable: number;
  tasksPending: number;
  tasksDone: number;
  referralCount: number;
  referralRewarded: number;
  referralEarned: number;
  pendingWithdrawals: number;
  unreadNotifications: number;
}

export interface Overview {
  user: User;
  settings: Settings;
  today: string;
  nextBonusMs: number;
  unread: number;
  notifications: NotificationItem[];
  recentTransactions: Tx[];
  stats: Stats;
}

export interface ReferralRow {
  id: number;
  firstName: string;
  lastName: string;
  username: string | null;
  photoUrl: string | null;
  status: 'pending' | 'rewarded';
  reward: number;
  createdAt: string;
  rewardedAt: string | null;
}

export interface WithdrawalRow {
  id: number;
  amount: number;
  method: string;
  accountNumber: string;
  status: 'pending' | 'approved' | 'paid' | 'rejected';
  trxId: string;
  adminNote: string;
  createdAt: string;
  reviewedAt: string | null;
  paidAt: string | null;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 0, code = 'ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const TOKEN_KEY = 'ee_token';
let token: string | null = sessionStorage.getItem(TOKEN_KEY);

export function clearSession() {
  token = null;
  sessionStorage.removeItem(TOKEN_KEY);
}

export function hasSession() {
  return !!token;
}

interface RequestOpts {
  method?: string;
  body?: unknown;
  formData?: FormData;
}

export async function api<T = unknown>(path: string, opts: RequestOpts = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (opts.formData) {
    payload = opts.formData;
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch('/api' + path, { method: opts.method || 'GET', headers, body: payload });
  } catch {
    throw new ApiError('ইন্টারনেট সংযোগ পাওয়া যায়নি। আবার চেষ্টা করুন।', 0, 'NETWORK');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : 'কিছু একটা সমস্যা হয়েছে, আবার চেষ্টা করুন',
      res.status,
      typeof data.code === 'string' ? data.code : 'ERROR'
    );
  }
  return data as T;
}

interface TelegramWebApp {
  initData: string;
  initDataUnsafe?: { start_param?: string };
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (c: string) => void;
  setBackgroundColor?: (c: string) => void;
  openLink?: (url: string, opts?: { try_instant_view?: boolean }) => void;
  openTelegramLink?: (url: string) => void;
  HapticFeedback?: { impactOccurred?: (style: string) => void; notificationOccurred?: (type: string) => void };
  BackButton?: { show?: () => void; hide?: () => void; onClick?: (cb: () => void) => void; offClick?: (cb: () => void) => void };
  disableVerticalSwipes?: () => void;
}

export function telegramWebApp(): TelegramWebApp | null {
  const w = window as unknown as { Telegram?: { WebApp?: TelegramWebApp } };
  return w.Telegram?.WebApp || null;
}

export function openExternal(url: string) {
  const tg = telegramWebApp();
  try {
    if (tg?.openLink) tg.openLink(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export function haptic(kind: 'ok' | 'err' = 'ok') {
  try {
    const tg = telegramWebApp();
    tg?.HapticFeedback?.notificationOccurred?.(kind === 'ok' ? 'success' : 'error');
  } catch {
    /* optional */
  }
}

interface TgUser {
  id: number;
  first_name?: string;
}

/**
 * UX-only pre-check of the Telegram initData payload. The real security check
 * (HMAC-SHA256 signature verification with the bot token) happens on the server.
 */
export function precheckInitData(initData: string): { user: TgUser; authDate: number } {
  if (!initData) {
    throw new ApiError(
      'Telegram থেকে লগইন তথ্য পাওয়া যায়নি। অ্যাপটি আপনার বটের Mini App বাটন দিয়ে Telegram-এর ভেতর থেকে খুলুন।',
      0,
      'NO_INIT_DATA'
    );
  }
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') || '';
  const rawUser = params.get('user') || '';
  const authDate = Number(params.get('auth_date') || 0);
  if (!hash || !rawUser || !authDate) {
    throw new ApiError('লগইন তথ্য সঠিক নয়। অ্যাপটি বন্ধ করে আবার খুলুন।', 0, 'BAD_INIT_DATA');
  }
  if (Math.abs(Date.now() / 1000 - authDate) > 3600) {
    throw new ApiError('লগইন সেশনের সময় শেষ। অ্যাপটি বন্ধ করে আবার খুলুন।', 0, 'INIT_DATA_EXPIRED');
  }
  let user: TgUser;
  try {
    user = JSON.parse(rawUser) as TgUser;
  } catch {
    throw new ApiError('লগইন তথ্য পড়া যায়নি। অ্যাপটি বন্ধ করে আবার খুলুন।', 0, 'BAD_INIT_DATA');
  }
  if (!user || typeof user.id !== 'number') {
    throw new ApiError('Telegram ব্যবহারকারীর তথ্য পাওয়া যায়নি।', 0, 'BAD_INIT_DATA');
  }
  return { user, authDate };
}

export async function loginWithTelegram(): Promise<{ token: string; user: User; settings: Settings }> {
  const tg = telegramWebApp();
  if (!tg) {
    throw new ApiError(
      'এই অ্যাপটি Telegram Mini App হিসেবে খুলুন — সাধারণ ব্রাউজারে নয়।',
      0,
      'NO_TELEGRAM'
    );
  }
  try {
    tg.ready?.();
    tg.expand?.();
    tg.setHeaderColor?.('#7c3aed');
    tg.setBackgroundColor?.('#f4f1fb');
    tg.disableVerticalSwipes?.();
  } catch {
    /* optional */
  }
  const initData = tg.initData || '';
  precheckInitData(initData);
  const res = await api<{ token: string; user: User; settings: Settings }>('/auth/telegram', {
    method: 'POST',
    body: { initData, startParam: tg.initDataUnsafe?.start_param || '' },
  });
  token = res.token;
  sessionStorage.setItem(TOKEN_KEY, token);
  return res;
}

export async function fetchConfig(): Promise<{ botUsername: string; setupRequired: boolean }> {
  return api<{ botUsername: string; setupRequired: boolean }>('/config');
}

// ---------- formatting ----------

export function fmtTaka(paisa: number): string {
  const sign = paisa < 0 ? '-' : '';
  const abs = Math.abs(paisa) / 100;
  return `${sign}৳${abs.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

export function fmtSignedTaka(paisa: number): string {
  return `${paisa > 0 ? '+' : ''}${fmtTaka(paisa)}`;
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

export const TX_LABELS: Record<string, string> = {
  daily_bonus: 'দৈনিক বোনাস',
  task_reward: 'টাস্ক পুরস্কার',
  referral_reward: 'রেফারেল বোনাস',
  withdraw_hold: 'উত্তোলন অনুরোধ',
  withdraw_refund: 'উত্তোলন ফেরত',
  admin_adjust: 'অ্যাডমিন সমন্বয়',
};

export const STATUS_LABELS: Record<string, string> = {
  pending: 'অপেক্ষমাণ',
  approved: 'অনুমোদিত',
  paid: 'পরিশোধিত',
  rejected: 'বাতিল',
  rewarded: 'পুরস্কার পাওয়া',
  done: 'সম্পন্ন',
  available: 'শুরু করুন',
};

export function parseTakaInput(value: string): number {
  const n = Number(String(value).replace(/[,৳\s]/g, ''));
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}
