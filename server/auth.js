import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { HttpError } from './services.js';

/**
 * Verifies Telegram Web App initData per
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function validateInitData(initData, botToken, maxAgeSec = 86400) {
  if (typeof initData !== 'string' || !initData) {
    throw new HttpError(401, 'টেলিগ্রাম ডেটা পাওয়া যায়নি', 'NO_INIT_DATA');
  }
  if (initData.length > 8192) throw new HttpError(401, 'অবৈধ টেলিগ্রাম ডেটা', 'BAD_INIT_DATA');

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) {
    throw new HttpError(401, 'অবৈধ টেলিগ্রাম ডেটা', 'BAD_INIT_DATA');
  }

  const pairs = [];
  for (const [k, v] of params.entries()) {
    if (k !== 'hash') pairs.push(`${k}=${v}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest();
  const received = Buffer.from(hash, 'hex');
  if (computed.length !== received.length || !crypto.timingSafeEqual(computed, received)) {
    throw new HttpError(401, 'টেলিগ্রাম যাচাইকরণ ব্যর্থ হয়েছে', 'BAD_SIGNATURE');
  }

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || authDate <= 0) {
    throw new HttpError(401, 'অবৈধ টেলিগ্রাম ডেটা', 'BAD_INIT_DATA');
  }
  const ageSec = Math.floor(Date.now() / 1000) - authDate;
  if (ageSec > maxAgeSec) {
    throw new HttpError(401, 'টেলিগ্রাম সেশন পুরোনো হয়ে গেছে, অ্যাপটি আবার খুলুন', 'INIT_DATA_EXPIRED');
  }
  if (ageSec < -300) {
    throw new HttpError(401, 'অবৈধ টেলিগ্রাম ডেটা', 'BAD_INIT_DATA');
  }

  let user;
  try {
    user = JSON.parse(params.get('user') || 'null');
  } catch {
    user = null;
  }
  if (!user || !Number.isInteger(user.id) || user.id <= 0) {
    throw new HttpError(401, 'ব্যবহারকারীর তথ্য পাওয়া যায়নি', 'BAD_USER');
  }

  return {
    user,
    authDate,
    startParam: params.get('start_param') || '',
    queryId: params.get('query_id') || '',
  };
}

export function signSession(userId, secret) {
  return jwt.sign({ uid: userId }, secret, { expiresIn: '30d', algorithm: 'HS256' });
}

export function verifySessionToken(token, secret) {
  try {
    const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (!payload || !Number.isInteger(payload.uid)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function createAuthMiddleware(db, cfg) {
  return function requireAuth(req, _res, next) {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
      const payload = token ? verifySessionToken(token, cfg.sessionSecret) : null;
      if (!payload) throw new HttpError(401, 'লগইন প্রয়োজন', 'UNAUTHENTICATED');
      const user = db.prepare('SELECT * FROM users WHERE id=?').get(payload.uid);
      if (!user) throw new HttpError(401, 'ব্যবহারকারী পাওয়া যায়নি', 'UNAUTHENTICATED');
      if (user.is_banned) throw new HttpError(403, 'আপনার অ্যাকাউন্ট স্থগিত করা হয়েছে', 'BANNED');
      req.user = user;
      req.isAdmin = cfg.adminIds.includes(user.id);
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAdmin(req, _res, next) {
  if (!req.isAdmin) return next(new HttpError(403, 'শুধুমাত্র অ্যাডমিনের জন্য', 'ADMIN_ONLY'));
  next();
}

/** Simple in-memory fixed-window rate limiter. */
export function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, _res, next) => {
    const now = Date.now();
    const key = `${req.ip || 'unknown'}|${req.baseUrl}${req.path}`;
    let arr = hits.get(key);
    if (!arr) {
      arr = [];
      hits.set(key, arr);
    }
    while (arr.length && arr[0] < now - windowMs) arr.shift();
    if (arr.length >= max) {
      return next(new HttpError(429, 'অনেক বেশি অনুরোধ — একটু পরে চেষ্টা করুন', 'RATE_LIMITED'));
    }
    arr.push(now);
    if (hits.size > 5000) {
      for (const [k, v] of hits) {
        if (!v.length || v[v.length - 1] < now - windowMs) hits.delete(k);
      }
    }
    next();
  };
}
