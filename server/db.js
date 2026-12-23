import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  username TEXT,
  photo_url TEXT,
  language_code TEXT,
  balance INTEGER NOT NULL DEFAULT 0,
  total_earned INTEGER NOT NULL DEFAULT 0,
  referral_code TEXT UNIQUE,
  referred_by INTEGER,
  referral_rewarded INTEGER NOT NULL DEFAULT 0,
  bonus_streak INTEGER NOT NULL DEFAULT 0,
  last_bonus_date TEXT,
  is_banned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reward INTEGER NOT NULL DEFAULT 0,
  target_url TEXT NOT NULL DEFAULT '',
  requires_proof INTEGER NOT NULL DEFAULT 1,
  repeat_type TEXT NOT NULL DEFAULT 'daily',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  proof_url TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  reward INTEGER NOT NULL DEFAULT 0,
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewed_by INTEGER
);

CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  filename TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'bKash',
  account_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  trx_id TEXT NOT NULL DEFAULT '',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewed_by INTEGER,
  paid_at TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id INTEGER NOT NULL,
  referee_id INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  reward INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  rewarded_at TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER,
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_user ON submissions(user_id, task_id);
CREATE INDEX IF NOT EXISTS idx_submissions_status ON submissions(status);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_id);
`;

const PRAGMAS = ['PRAGMA foreign_keys = ON'];

/**
 * Opens (or creates) a SQLite database persisted to `filePath` using sql.js (WASM).
 * Returns a small synchronous API: prepare(sql) -> { run, get, all }, tx(fn), exec(sql), flush(), close().
 */
export async function openDatabase(filePath) {
  const SQL = await initSqlJs();
  if (filePath !== ':memory:') fs.mkdirSync(path.dirname(filePath), { recursive: true });

  let raw;
  if (filePath !== ':memory:' && fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
    raw = new SQL.Database(fs.readFileSync(filePath));
  } else {
    raw = new SQL.Database();
  }

  for (const p of PRAGMAS) raw.exec(p);

  let depth = 0;
  let dirty = false;

  function toParams(params) {
    return params.map((v) => {
      if (v === undefined) return null;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v;
    });
  }

  function runSql(sql, params) {
    const stmt = raw.prepare(sql);
    try {
      if (params && params.length) stmt.bind(toParams(params));
      stmt.step();
    } finally {
      stmt.free();
    }
  }

  function flush() {
    if (!dirty) return;
    dirty = false;
    if (filePath === ':memory:') return;
    const data = Buffer.from(raw.export());
    // export() reopens the connection: reapply connection-level pragmas.
    for (const p of PRAGMAS) raw.exec(p);
    const tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, filePath);
  }

  const db = {
    prepare(sql) {
      return {
        all(...params) {
          const stmt = raw.prepare(sql);
          try {
            if (params.length) stmt.bind(toParams(params));
            const rows = [];
            while (stmt.step()) rows.push(stmt.getAsObject());
            return rows;
          } finally {
            stmt.free();
          }
        },
        get(...params) {
          const rows = this.all(...params);
          return rows[0];
        },
        run(...params) {
          runSql(sql, params);
          const changes = raw.getRowsModified();
          const res = raw.exec('SELECT last_insert_rowid() AS id');
          const lastInsertRowid = res.length ? Number(res[0].values[0][0]) : 0;
          if (depth === 0) {
            dirty = true;
            flush();
          }
          return { changes, lastInsertRowid };
        },
      };
    },
    exec(sql) {
      raw.exec(sql);
      if (depth === 0) {
        dirty = true;
        flush();
      }
    },
    tx(fn) {
      if (depth > 0) return fn();
      runSql('BEGIN IMMEDIATE', []);
      depth++;
      try {
        const result = fn();
        depth--;
        runSql('COMMIT', []);
        dirty = true;
        flush();
        return result;
      } catch (err) {
        depth--;
        try {
          runSql('ROLLBACK', []);
        } catch {
          /* ignore rollback failure */
        }
        throw err;
      }
    },
    flush,
    close() {
      flush();
      try {
        raw.close();
      } catch {
        /* ignore */
      }
    },
    _raw: raw,
  };

  db.exec(SCHEMA);
  pool[filePath] = db;
  return db;
}

// Coarse per-path pooling so a maintained file handle can be tightened later if needed.
const pool = Object.create(null);

export function seedDefaults(db, nowIso) {
  const seeded = db.prepare("SELECT value FROM settings WHERE key='seeded'").get();
  if (seeded) return;
  const count = db.prepare('SELECT COUNT(*) AS c FROM tasks').get().c;
  if (count === 0) {
    const insert = db.prepare(
      'INSERT INTO tasks (title, description, reward, target_url, requires_proof, repeat_type, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)'
    );
    const starter = [
      {
        title: 'টেলিগ্রাম চ্যানেলে জয়েন করুন',
        description: 'আমাদের অফিসিয়াল টেলিগ্রাম চ্যানেলে জয়েন করুন। জয়েন করার পর স্ক্রিনশট তুলে জমা দিন।',
        reward: 300,
        url: 'https://t.me/telegram',
        proof: 1,
        repeat: 'once',
      },
      {
        title: 'ইউটিউব ভিডিও দেখুন',
        description: 'ভিডিওটি সম্পূর্ণ দেখুন, তারপর স্ক্রিনশট জমা দিন।',
        reward: 200,
        url: 'https://www.youtube.com',
        proof: 1,
        repeat: 'daily',
      },
      {
        title: 'অ্যাপ ইনস্টল করে স্ক্রিনশট দিন',
        description: 'অ্যাপটি ইনস্টল করুন এবং ইনস্টল হওয়ার স্ক্রিনশট জমা দিন।',
        reward: 500,
        url: '',
        proof: 1,
        repeat: 'once',
      },
    ];
    for (const t of starter) {
      insert.run(t.title, t.description, t.reward, t.url, t.proof, t.repeat, 1, nowIso, nowIso);
    }
  }
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('seeded', ?)").run(new Date().toISOString());
}
