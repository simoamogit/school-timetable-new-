// worker/src/googleAuth.js
// Pure Web Crypto + fetch Google OAuth verification (no google-auth-library Node bundle bloat).

import { base64UrlToBytes, hasClassicPassword, randomHex } from './crypto.js';

export const GOOGLE_ONLY_PASSWORD = '!google-only';

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const decoder = new TextDecoder();
const encoder = new TextEncoder();

let cachedJwks = { keys: [], expiresAt: 0 };

function makeHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

async function getGoogleJwks(fetchImpl = globalThis.fetch) {
  const now = Date.now();
  if (cachedJwks.keys.length > 0 && now < cachedJwks.expiresAt) {
    return cachedJwks.keys;
  }
  const res = await fetchImpl(GOOGLE_JWKS_URL);
  if (!res.ok) {
    throw makeHttpError(502, 'Impossibile verificare le chiavi pubbliche Google');
  }
  const data = await res.json();
  const cacheControl = String(res.headers?.get?.('cache-control') || '');
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  cachedJwks = {
    keys: Array.isArray(data?.keys) ? data.keys : [],
    expiresAt: now + Math.max(60_000, Math.min(ttlMs, 6 * 3600 * 1000)),
  };
  return cachedJwks.keys;
}

async function verifyGoogleIdToken(idToken, clientId, fetchImpl = globalThis.fetch) {
  const parts = String(idToken || '').trim().split('.');
  if (parts.length !== 3) {
    throw makeHttpError(401, 'Token Google non valido o scaduto');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(decoder.decode(base64UrlToBytes(headerB64)));
    payload = JSON.parse(decoder.decode(base64UrlToBytes(payloadB64)));
  } catch {
    throw makeHttpError(401, 'Token Google non valido o scaduto');
  }
  if (header?.alg !== 'RS256' || !header?.kid) {
    throw makeHttpError(401, 'Token Google non valido o scaduto');
  }

  let keys = await getGoogleJwks(fetchImpl);
  let jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) {
    cachedJwks.expiresAt = 0;
    keys = await getGoogleJwks(fetchImpl);
    jwk = keys.find(k => k.kid === header.kid);
  }
  if (!jwk) {
    throw makeHttpError(401, 'Chiave Google non riconosciuta');
  }

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const sigValid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlToBytes(sigB64),
    encoder.encode(`${headerB64}.${payloadB64}`)
  );
  if (!sigValid) {
    throw makeHttpError(401, 'Firma token Google non valida');
  }

  const now = Math.floor(Date.now() / 1000);
  if (!VALID_ISSUERS.has(String(payload?.iss || ''))) {
    throw makeHttpError(401, 'Emittente token Google non valido');
  }
  if (String(payload?.aud || '') !== clientId) {
    throw makeHttpError(401, 'Token Google non autorizzato per questa applicazione');
  }
  if (!payload?.exp || now >= Number(payload.exp)) {
    throw makeHttpError(401, 'Token Google scaduto');
  }
  if (!payload?.sub || !payload?.email || payload.email_verified !== true) {
    throw makeHttpError(401, 'Account Google non verificato o incompleto');
  }

  return {
    sub: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    name: String(payload.name || '').trim(),
    emailVerified: true,
  };
}

export async function verifyGoogleCredentialEdge({
  idToken,
  accessToken,
  clientId = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const trimmedClientId = String(clientId || '').trim();
  if (!trimmedClientId) {
    throw makeHttpError(503, 'Accesso con Google non configurato sul server (manca GOOGLE_CLIENT_ID)');
  }

  if (typeof idToken === 'string' && idToken.trim()) {
    return verifyGoogleIdToken(idToken.trim(), trimmedClientId, fetchImpl);
  }

  if (typeof accessToken === 'string' && accessToken.trim()) {
    const token = accessToken.trim();
    const infoRes = await fetchImpl(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`
    );
    if (!infoRes.ok) {
      throw makeHttpError(401, 'Sessione Google non valida o scaduta');
    }
    const tokenInfo = await infoRes.json();
    const tokenAudience = String(tokenInfo.aud || tokenInfo.azp || '').trim();
    if (tokenAudience !== trimmedClientId) {
      throw makeHttpError(401, 'Token Google non autorizzato per questa applicazione');
    }
    if (Number(tokenInfo.expires_in || 0) <= 0) {
      throw makeHttpError(401, 'Token Google scaduto');
    }

    const userRes = await fetchImpl('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!userRes.ok) {
      throw makeHttpError(401, 'Impossibile leggere il profilo Google');
    }
    const userInfo = await userRes.json();
    const verified = userInfo?.email_verified === true || userInfo?.email_verified === 'true';
    if (!userInfo?.sub || !userInfo?.email || !verified) {
      throw makeHttpError(401, 'Email Google non verificata');
    }
    if (
      tokenInfo.email
      && String(tokenInfo.email).trim().toLowerCase() !== String(userInfo.email).trim().toLowerCase()
    ) {
      throw makeHttpError(401, 'Verifica profilo Google non coerente');
    }
    return {
      sub: String(userInfo.sub),
      email: String(userInfo.email).trim().toLowerCase(),
      name: String(userInfo.name || '').trim(),
      emailVerified: true,
    };
  }

  throw makeHttpError(400, 'Credenziale Google mancante');
}

function sanitizeBaseUsername(name, email) {
  const fromName = String(name || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const fromEmail = String(email || '').split('@')[0].trim();
  let candidate = (fromName || fromEmail || 'Studente')
    .replace(/[^\p{L}\p{N} _.-]/gu, '')
    .trim()
    .slice(0, 32)
    .trim();
  if (candidate.length < 2) {
    candidate = fromEmail.replace(/[^\p{L}\p{N}_.-]/gu, '').slice(0, 32) || 'Studente';
  }
  return candidate.length < 2 ? 'Studente' : candidate;
}

async function pickAvailableUsername(pool, name, email) {
  const base = sanitizeBaseUsername(name, email);
  const existingBase = await pool.query('SELECT id FROM users WHERE LOWER(username) = $1', [base.toLowerCase()]);
  if (!existingBase.rows.length) return base;

  for (let i = 0; i < 6; i += 1) {
    const suffix = randomHex(2);
    const candidate = `${base.slice(0, 40 - suffix.length - 1)}_${suffix}`;
    const check = await pool.query('SELECT id FROM users WHERE LOWER(username) = $1', [candidate.toLowerCase()]);
    if (!check.rows.length) return candidate;
  }

  const hexSuffix = randomHex(3);
  return `${base.slice(0, 40 - hexSuffix.length - 1)}_${hexSuffix}`;
}

export async function resolveGoogleLogin({ pool, profile }) {
  const bySub = await pool.query('SELECT * FROM users WHERE google_sub = $1', [profile.sub]);
  if (bySub.rows.length) {
    return { user: bySub.rows[0], created: false, autoLinked: false };
  }

  const byEmail = await pool.query('SELECT * FROM users WHERE LOWER(email) = $1', [profile.email]);
  if (byEmail.rows.length) {
    const existing = byEmail.rows[0];
    if (existing.google_sub && existing.google_sub !== profile.sub) {
      throw makeHttpError(409, 'A questa email è già collegato un altro account Google.');
    }
    if (!existing.google_sub) {
      await pool.query('UPDATE users SET google_sub=$1 WHERE id=$2', [profile.sub, existing.id]);
    }
    return {
      user: { ...existing, google_sub: profile.sub },
      created: false,
      autoLinked: true,
    };
  }

  const username = await pickAvailableUsername(pool, profile.name, profile.email);
  const inserted = await pool.query(
    'INSERT INTO users (username, email, password, google_sub) VALUES ($1, $2, $3, $4) RETURNING id',
    [username, profile.email, GOOGLE_ONLY_PASSWORD, profile.sub]
  );
  const userId = inserted.rows[0].id;
  await pool.query('INSERT INTO user_settings (user_id) VALUES ($1)', [userId]);

  return {
    user: {
      id: userId,
      username,
      email: profile.email,
      password: GOOGLE_ONLY_PASSWORD,
      google_sub: profile.sub,
    },
    created: true,
    autoLinked: false,
  };
}

export async function linkGoogleToUser({ pool, userId, profile }) {
  const userRes = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
  const user = userRes.rows[0];
  if (!user) throw makeHttpError(404, 'Utente non trovato');

  const ownerRes = await pool.query('SELECT * FROM users WHERE google_sub = $1', [profile.sub]);
  const owner = ownerRes.rows[0];
  if (owner && owner.id !== user.id) {
    throw makeHttpError(409, 'Questo account Google è già collegato a un altro account.');
  }
  if (user.google_sub !== profile.sub) {
    await pool.query('UPDATE users SET google_sub=$1 WHERE id=$2', [profile.sub, user.id]);
  }
  return {
    ok: true,
    googleLinked: true,
    hasPassword: hasClassicPassword(user.password),
    googleEmail: profile.email,
  };
}

export async function unlinkGoogleFromUser({ pool, userId }) {
  const userRes = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
  const user = userRes.rows[0];
  if (!user) throw makeHttpError(404, 'Utente non trovato');

  if (!hasClassicPassword(user.password)) {
    throw makeHttpError(
      400,
      'Non puoi scollegare Google perché questo account è stato registrato solo con Google e non ha una password.'
    );
  }
  await pool.query('UPDATE users SET google_sub=$1 WHERE id=$2', [null, user.id]);
  return {
    ok: true,
    googleLinked: false,
    hasPassword: true,
  };
}
