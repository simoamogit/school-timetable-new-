// worker/src/index.js
// Cloudflare Workers entry point powered by Hono.
import { Hono } from 'hono';
import dbMod from '../../backend/db/database.js';
import { createRequestDb } from './db.js';
import authRouter from './routes/auth.js';
import timetableRouter from './routes/timetable.js';
import scheduleRouter from './routes/schedule.js';
import aiRouter from './routes/ai.js';

const { runWithRequestPool } = dbMod;

function parseAllowedOrigins(env) {
  return String(env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

function applyCorsHeaders(c) {
  const allowed = parseAllowedOrigins(c.env);
  const origin = c.req.header('origin') || '';
  if (!allowed.length) {
    c.header('Access-Control-Allow-Origin', origin || '*');
  } else if (origin && allowed.includes(origin)) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
  }
  c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Share-Token, Cache-Control, Pragma');
}

export function createWorkerApp() {
  const app = new Hono();

  app.use('*', async (c, next) => {
    applyCorsHeaders(c);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-DNS-Prefetch-Control', 'off');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }

    if (c.req.path.startsWith('/api')) {
      c.header('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      c.header('Pragma', 'no-cache');
      c.header('Expires', '0');
    }

    const db = createRequestDb(c.env);
    c.set('db', db);
    try {
      await runWithRequestPool(db, () => next());
    } finally {
      if (!c.get('deferDbClose')) {
        await db.close();
      }
    }
  });

  app.get('/api/health', (c) => c.json({
    ok: true,
    runtime: 'cloudflare-workers',
    db: c.env?.HYPERDRIVE?.connectionString
      ? 'hyperdrive'
      : (c.env?.DATABASE_URL ? 'database_url' : 'none'),
  }));
  app.route('/api/auth', authRouter);
  app.route('/api/timetable', timetableRouter);
  app.route('/api/schedule', scheduleRouter);
  app.route('/api/ai', aiRouter);

  app.notFound((c) => c.json({ error: 'Endpoint non trovato' }, 404));
  app.onError((err, c) => {
    console.error('Worker unhandled error:', err);
    return c.json({ error: 'Errore del server' }, 500);
  });

  return app;
}

const app = createWorkerApp();

export default app;
