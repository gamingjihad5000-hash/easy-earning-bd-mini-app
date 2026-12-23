import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  ApiError,
  clearSession,
  hasSession,
  fetchConfig,
  loginWithTelegram,
  telegramWebApp,
  type Overview,
} from './api';
import {
  HomePage,
  TasksPage,
  BonusPage,
  ReferPage,
  WalletPage,
  NotificationsPage,
  type Tab,
  type ToastFn,
} from './pages';
import { AdminPanel } from './admin';

interface ErrState {
  message: string;
  code: string;
}

export default function App() {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [err, setErr] = useState<ErrState | null>(null);
  const [o, setO] = useState<Overview | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [toastState, setToastState] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const toast: ToastFn = useCallback((msg, kind = 'ok') => {
    setToastState({ msg, kind });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToastState(null), 3400);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const n = await api<Overview>('/overview');
      setO(n);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403 || e.code === 'BANNED')) {
        clearSession();
        setErr({ message: e.message, code: e.code });
        setPhase('error');
      }
    }
  }, []);

  const boot = useCallback(async () => {
    setPhase('loading');
    setErr(null);
    try {
      const cfg = await fetchConfig();
      if (cfg.setupRequired) {
        setErr({ message: 'সেটআপ সম্পন্ন হয়নি', code: 'SETUP_REQUIRED' });
        setPhase('error');
        return;
      }
      const tg = telegramWebApp();
      if (tg && tg.initData) {
        await loginWithTelegram();
      } else if (!hasSession()) {
        // Throws NO_TELEGRAM / NO_INIT_DATA with a Bengali explanation.
        await loginWithTelegram();
      }
      const n = await api<Overview>('/overview');
      setO(n);
      setPhase('ready');
    } catch (e) {
      if (e instanceof ApiError) setErr({ message: e.message, code: e.code });
      else setErr({ message: 'কিছু একটা সমস্যা হয়েছে, আবার চেষ্টা করুন', code: 'ERROR' });
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    boot();
  }, [boot]);

  // Telegram BackButton for sub-pages
  useEffect(() => {
    const bb = telegramWebApp()?.BackButton;
    if (!bb) return;
    if (tab === 'admin' || tab === 'notifications') {
      const cb = () => setTab('home');
      bb.show?.();
      bb.onClick?.(cb);
      return () => {
        bb.offClick?.(cb);
        bb.hide?.();
      };
    }
    bb.hide?.();
  }, [tab]);

  // Slight poll so fresh admin changes / notifications show up while open
  useEffect(() => {
    if (phase !== 'ready') return;
    const iv = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 45000);
    return () => window.clearInterval(iv);
  }, [phase, refresh]);

  if (phase === 'loading') {
    return (
      <div className="splash">
        <div className="splash-logo">৳</div>
        <div className="spinner" />
        <p className="muted">লোড হচ্ছে...</p>
      </div>
    );
  }

  if (phase === 'error' || !o) {
    const code = err?.code || 'ERROR';
    return (
      <div className="splash">
        <div className="splash-logo">{code === 'SETUP_REQUIRED' ? '🛠️' : code === 'NO_TELEGRAM' || code === 'NO_INIT_DATA' ? '📱' : code === 'BANNED' ? '🚫' : '⚠️'}</div>
        <h1 style={{ fontSize: 18 }}>Easy Earning BD</h1>
        <p className="muted" style={{ maxWidth: 320 }}>{err?.message || 'কিছু একটা সমস্যা হয়েছে'}</p>

        {code === 'SETUP_REQUIRED' && (
          <div className="setup-card">
            <b>সেটআপের ধাপ:</b>
            <ol>
              <li>
                Settings → Environment variables-এ <code>TELEGRAM_BOT_TOKEN</code> (BotFather থেকে),{' '}
                <code>ADMIN_TELEGRAM_IDS</code> (আপনার Telegram ID) ও <code>SESSION_SECRET</code> যোগ করুন।
              </li>
              <li>অ্যাপটি আবার ডিপ্লয় করুন।</li>
              <li>BotFather-এ <code>/newapp</code> দিয়ে এই অ্যাপের লিংক Mini App হিসেবে সেট করুন।</li>
            </ol>
          </div>
        )}

        {(code === 'NO_TELEGRAM' || code === 'NO_INIT_DATA' || code === 'BAD_INIT_DATA' || code === 'INIT_DATA_EXPIRED') && (
          <div className="setup-card">
            <b>কীভাবে খুলবেন:</b>
            <ol>
              <li>Telegram-এ আপনার বট খুলুন।</li>
              <li>বটের মেনুতে Mini App বাটন চাপুন।</li>
              <li>অ্যাপটি Telegram-এর ভেতরেই লোড হবে ও আপনার অ্যাকাউন্টে লগইন হবে।</li>
            </ol>
          </div>
        )}

        {code !== 'SETUP_REQUIRED' && code !== 'BANNED' && (
          <button className="btn" style={{ maxWidth: 240 }} onClick={boot}>
            🔄 আবার চেষ্টা করুন
          </button>
        )}
      </div>
    );
  }

  const navItems: { tab: Tab; label: string; icon: string }[] = [
    { tab: 'home', label: 'হোম', icon: '🏠' },
    { tab: 'tasks', label: 'টাস্ক', icon: '✅' },
    { tab: 'bonus', label: 'বোনাস', icon: '🎁' },
    { tab: 'refer', label: 'রেফার', icon: '👥' },
    { tab: 'wallet', label: 'ওয়ালেট', icon: '💳' },
  ];

  const pageProps = { o, toast, refresh, go: setTab };
  const homeTab: Tab = tab === 'notifications' ? 'home' : tab;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">৳</div>
          <div>
            <div className="brand-name">Easy Earning BD</div>
            <div className="brand-sub">প্রতিদিন আয় করুন</div>
          </div>
        </div>
        <div className="topbar-actions">
          <button
            className="icon-btn"
            aria-label="নোটিফিকেশন"
            onClick={() => setTab(tab === 'notifications' ? 'home' : 'notifications')}
          >
            🔔{o.unread > 0 && <span className="badge">{o.unread > 99 ? '৯৯+' : o.unread}</span>}
          </button>
          {o.user.isAdmin && (
            <button
              className="icon-btn admin"
              aria-label="অ্যাডমিন প্যানেল"
              onClick={() => setTab(tab === 'admin' ? 'home' : 'admin')}
            >
              ⚙️
            </button>
          )}
        </div>
      </header>

      <main className="content">
        {tab === 'home' && <HomePage {...pageProps} />}
        {tab === 'tasks' && <TasksPage {...pageProps} />}
        {tab === 'bonus' && <BonusPage {...pageProps} />}
        {tab === 'refer' && <ReferPage {...pageProps} />}
        {tab === 'wallet' && <WalletPage {...pageProps} />}
        {tab === 'notifications' && <NotificationsPage {...pageProps} />}
        {tab === 'admin' && <AdminPanel toast={toast} onExit={() => setTab('home')} refresh={refresh} />}
      </main>

      {tab !== 'admin' && (
        <nav className="bottomnav">
          {navItems.map((n) => (
            <button key={n.tab} className={`nav-item ${homeTab === n.tab ? 'active' : ''}`} onClick={() => setTab(n.tab)}>
              <span className="nav-ic">{n.icon}</span>
              {n.label}
            </button>
          ))}
        </nav>
      )}

      {toastState && <div className={`toast ${toastState.kind === 'err' ? 'err' : ''}`}>{toastState.msg}</div>}
    </div>
  );
}
