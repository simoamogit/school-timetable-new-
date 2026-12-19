// worker/src/routes/auth.js
import { Hono } from 'hono';
import timetableData from '../../../backend/utils/timetableData.js';
import {
  hasClassicPassword,
  hashPasswordPbkdf2,
  resolveJwtSecret,
  signJwt,
  verifyJwt,
  verifyPassword,
} from '../crypto.js';
import {
  linkGoogleToUser,
  resolveGoogleLogin,
  unlinkGoogleFromUser,
  verifyGoogleCredentialEdge,
} from '../googleAuth.js';
import { createAuthMiddleware, createRateLimit } from '../rateLimit.js';

const { fetchTimetableBundle } = timetableData;
const authRouter = new Hono();
const authGuard = createAuthMiddleware(resolveJwtSecret, verifyJwt);

const authRegisterLimit = createRateLimit({ windowMs: 15 * 60_000, max: 20 });
const authLoginLimit = createRateLimit({ windowMs: 15 * 60_000, max: 30 });
const authGoogleLimit = createRateLimit({ windowMs: 15 * 60_000, max: 30 });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function safeJson(c) {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
}

authRouter.get('/config', (c) => {
  const clientId = String(c.env?.GOOGLE_CLIENT_ID || '').trim();
  return c.json({
    googleEnabled: Boolean(clientId),
    googleClientId: clientId,
  });
});

authRouter.get('/me', authGuard, async (c) => {
  const db = c.get('db');
  const userCtx = c.get('user');
  try {
    const userRes = await db.query('SELECT * FROM users WHERE id = $1', [userCtx.id]);
    const user = userRes.rows[0];
    if (!user) return c.json({ error: 'Utente non trovato' }, 404);
    return c.json({
      id: user.id,
      username: user.username,
      email: user.email,
      googleLinked: Boolean(user.google_sub),
      hasPassword: hasClassicPassword(user.password),
    });
  } catch (e) {
    return mapAuthError(c, e);
  }
});

function mapAuthError(c, e) {
  console.error('Auth route error:', e?.code || e?.name || 'ERR', e?.message || e);
  if (e?.code === 'MISSING_JWT_SECRET') {
    return c.json(
      { error: 'Configurazione Worker mancante: imposta JWT_SECRET in Settings → Variables and Secrets.' },
      503
    );
  }
  if (e?.code === 'MISSING_DB_CONFIG') {
    return c.json(
      { error: 'Configurazione Worker mancante: imposta HYPERDRIVE oppure DATABASE_URL in Settings → Variables and Secrets.' },
      503
    );
  }
  if (e?.code === '28P01') {
    return c.json({ error: 'Connessione al database rifiutata: password di Supabase non valida.' }, 503);
  }
  if (e?.code === 'ENOTFOUND' || e?.code === 'ECONNREFUSED' || e?.code === 'ETIMEDOUT') {
    return c.json({ error: `Impossibile raggiungere Supabase (${e.code}). Usa l'URI Transaction pooler porta 6543.` }, 503);
  }
  if (e?.code === '42P01') {
    return c.json({ error: 'Tabella database mancante su Supabase.' }, 503);
  }
  const rawMsg = String(e?.message || '').replace(/postgres(?:ql)?:\/\/\S+/gi, '[DB_URL]');
  if (
    !c.env?.HYPERDRIVE?.connectionString
    && /connection terminated unexpectedly|tls|certificate|self[- ]signed|handshake/i.test(rawMsg)
  ) {
    return c.json(
      {
        error:
          'Connessione TLS diretta a Supabase interrotta da Cloudflare Workers. Collega Cloudflare Hyperdrive (binding HYPERDRIVE) nella dashboard Cloudflare e in worker/wrangler.toml.',
      },
      503
    );
  }
  const dbMeta = [e?.dbSource, e?.dbStage].filter(Boolean).join('/');
  const safeDetail = [
    dbMeta ? `[${dbMeta}]` : '',
    e?.code,
    e?.name,
    rawMsg.slice(0, 140),
  ].filter(Boolean).join(' ');
  return c.json({ error: `Errore del server (${safeDetail || 'sconosciuto'})` }, 500);
}

authRouter.post('/register', authRegisterLimit, async (c) => {
  const db = c.get('db');
  const body = await safeJson(c);
  const username = String(body?.username || '').trim();
  const email = String(body?.email || '').trim().toLowerCase();
  const password = String(body?.password || '');

  if (!username || !email || !password) {
    return c.json({ error: 'Tutti i campi sono obbligatori' }, 400);
  }
  if (username.length < 2 || username.length > 40) {
    return c.json({ error: 'Username tra 2 e 40 caratteri' }, 400);
  }
  if (email.length > 120 || !EMAIL_RE.test(email)) {
    return c.json({ error: 'Email non valida' }, 400);
  }
  if (password.length < 6 || password.length > 128) {
    return c.json({ error: 'Password tra 6 e 128 caratteri' }, 400);
  }

  try {
    const secret = resolveJwtSecret(c.env);
    const hash = await hashPasswordPbkdf2(password);
    const userRes = await db.query(
      'INSERT INTO users (username, email, password) VALUES ($1, $2, $3) RETURNING id',
      [username, email, hash]
    );
    const userId = userRes.rows[0].id;
    await db.query('INSERT INTO user_settings (user_id) VALUES ($1)', [userId]);

    const token = await signJwt({ id: userId, username }, secret);
    return c.json({
      token,
      username,
      setupComplete: false,
      googleLinked: false,
      hasPassword: true,
    });
  } catch (e) {
    if (e.code === '23505') {
      return c.json({ error: 'Username o email già esistenti' }, 400);
    }
    return mapAuthError(c, e);
  }
});

authRouter.post('/login', authLoginLimit, async (c) => {
  const db = c.get('db');
  const body = await safeJson(c);
  const email = String(body?.email || '').trim().toLowerCase();
  const password = String(body?.password || '');
  if (!email || !password || password.length > 128) {
    return c.json({ error: 'Email e password obbligatorie' }, 400);
  }

  try {
    const secret = resolveJwtSecret(c.env);
    const userRes = await db.query('SELECT * FROM users WHERE LOWER(email) = $1', [email]);
    const user = userRes.rows[0];
    if (!user) return c.json({ error: 'Credenziali non valide' }, 400);

    if (!hasClassicPassword(user.password)) {
      return c.json(
        { error: "Questo account usa l'accesso con Google. Usa il pulsante 'Continua con Google'." },
        400
      );
    }

    const { valid, needsUpgrade } = await verifyPassword(password, user.password);
    if (!valid) return c.json({ error: 'Credenziali non valide' }, 400);

    // Upgrade legacy bcrypt hash transparently to Web Crypto PBKDF2 so future logins cost ~0ms CPU.
    if (needsUpgrade) {
      try {
        const upgradedHash = await hashPasswordPbkdf2(password);
        await db.query('UPDATE users SET password = $1 WHERE id = $2', [upgradedHash, user.id]);
      } catch {
        // Non-blocking upgrade failure
      }
    }

    const [timetableDataBundle, token] = await Promise.all([
      fetchTimetableBundle(user.id, { runCleanupInBackground: false }),
      signJwt({ id: user.id, username: user.username }, secret),
    ]);
    const setupComplete = Boolean(timetableDataBundle.settings?.setupComplete);

    return c.json({
      token,
      username: user.username,
      setupComplete,
      googleLinked: Boolean(user.google_sub),
      hasPassword: true,
      timetableData: setupComplete ? timetableDataBundle : null,
    });
  } catch (e) {
    return mapAuthError(c, e);
  }
});

authRouter.post('/google', authGoogleLimit, async (c) => {
  const db = c.get('db');
  const body = await safeJson(c);
  try {
    const secret = resolveJwtSecret(c.env);
    const profile = await verifyGoogleCredentialEdge({
      idToken: body?.idToken,
      accessToken: body?.accessToken,
      clientId: c.env?.GOOGLE_CLIENT_ID || '',
    });
    const { user, created, autoLinked } = await resolveGoogleLogin({ pool: db, profile });

    const [timetableDataBundle, token] = await Promise.all([
      fetchTimetableBundle(user.id, { runCleanupInBackground: false }),
      signJwt({ id: user.id, username: user.username }, secret),
    ]);
    const setupComplete = Boolean(timetableDataBundle.settings?.setupComplete);

    return c.json({
      token,
      username: user.username,
      setupComplete,
      created,
      autoLinked,
      googleLinked: true,
      hasPassword: hasClassicPassword(user.password),
      timetableData: setupComplete ? timetableDataBundle : null,
    });
  } catch (e) {
    if (e.status) return c.json({ error: e.message }, e.status);
    if (e.code === '23505') {
      return c.json({ error: 'Account Google o email già associati, riprova tra poco.' }, 409);
    }
    return mapAuthError(c, e);
  }
});

authRouter.post('/link-google', authGuard, authGoogleLimit, async (c) => {
  const db = c.get('db');
  const userCtx = c.get('user');
  const body = await safeJson(c);
  try {
    const profile = await verifyGoogleCredentialEdge({
      idToken: body?.idToken,
      accessToken: body?.accessToken,
      clientId: c.env?.GOOGLE_CLIENT_ID || '',
    });
    const result = await linkGoogleToUser({ pool: db, userId: userCtx.id, profile });
    return c.json(result);
  } catch (e) {
    if (e.status) return c.json({ error: e.message }, e.status);
    if (e.code === '23505') {
      return c.json({ error: 'Questo account Google è già collegato a un altro account.' }, 409);
    }
    return mapAuthError(c, e);
  }
});

authRouter.delete('/link-google', authGuard, async (c) => {
  const db = c.get('db');
  const userCtx = c.get('user');
  try {
    const result = await unlinkGoogleFromUser({ pool: db, userId: userCtx.id });
    return c.json(result);
  } catch (e) {
    if (e.status) return c.json({ error: e.message }, e.status);
    return mapAuthError(c, e);
  }
});

export default authRouter;
