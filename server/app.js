import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuthMiddleware, requireAdmin } from './auth.js';
import { HttpError } from './services.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/user.js';
import adminRoutes from './routes/admin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self' https://telegram.org",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "frame-ancestors https://web.telegram.org https://*.telegram.org",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export function createApp({ db, cfg }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', cfg.trustProxy);

  const uploadsDir = path.join(cfg.dataDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    next();
  });

  app.use(express.json({ limit: '256kb' }));

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const requireAuth = createAuthMiddleware(db, cfg);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'easy-earning-bd',
      setup: { botToken: !!cfg.botToken, admins: cfg.adminIds.length > 0, db: !!db },
    });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      botUsername: cfg.botUsername || '',
      setupRequired: !cfg.botToken,
      adminConfigured: cfg.adminIds.length > 0,
    });
  });

  app.use('/api/auth', authRoutes(db, cfg));

  // Admin routes are mounted before user routes and always require an authenticated admin.
  app.use('/api/admin', requireAuth, requireAdmin, adminRoutes(db, cfg));

  app.use('/api', userRoutes(db, cfg, requireAuth));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API রুট পাওয়া যায়নি', code: 'NOT_FOUND' });
  });

  // Uploaded task screenshots (random, unguessable filenames)
  app.use(
    '/uploads',
    express.static(uploadsDir, {
      fallthrough: true,
      maxAge: '7d',
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      },
    })
  );

  // Built client (Vite -> dist/)
  const distDir = path.join(projectRoot, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Content-Security-Policy', PRODUCTION_CSP);
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    // Express 5 wildcard syntax: /{*splat} also matches the root path "/".
    // SPA fallback for non-API GET routes.
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
      res.setHeader('Content-Security-Policy', PRODUCTION_CSP);
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(200)
        .type('html')
        .send(
          '<!doctype html><html lang="bn"><head><meta charset="utf-8"><title>Easy Earning BD</title></head><body style="font-family:sans-serif;padding:24px"><h1>Easy Earning BD</h1><p>ফ্রন্টএন্ড এখনো বিল্ড হয়নি — <code>npm run build</code> চালান, অথবা ডেভেলপমেন্টে <code>npm run dev:client</code> ব্যবহার করুন।</p></body></html>'
        );
    });
  }

  // Central error handler
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    if (err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')) {
      return res.status(400).json({ error: 'অনুরোধের ডেটা সঠিক নয়', code: 'BAD_BODY' });
    }
    console.error('[error]', err);
    res.status(500).json({ error: 'সার্ভারে সমস্যা হয়েছে, একটু পরে চেষ্টা করুন', code: 'INTERNAL' });
  });

  return app;
}
