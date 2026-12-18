const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');

const GOOGLE_ONLY_PASSWORD = '!google-only';

let cachedOAuthClient = null;
function getOAuthClient(clientId) {
  if (!cachedOAuthClient || cachedOAuthClient._clientId !== clientId) {
    cachedOAuthClient = new OAuth2Client(clientId);
  }
  return cachedOAuthClient;
}

function hasClassicPassword(passwordHash) {
  return typeof passwordHash === 'string' && (/^\$2[aby]\$/.test(passwordHash) || /^pbkdf2\$/.test(passwordHash));
}

function makeHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

async function verifyGoogleCredential({
  idToken,
  accessToken,
  clientId = process.env.GOOGLE_CLIENT_ID || '',
  fetchImpl = globalThis.fetch,
  oauthClient = null,
} = {}) {
  const trimmedClientId = String(clientId || '').trim();
  if (!trimmedClientId) {
    throw makeHttpError(503, 'Accesso con Google non configurato sul server (manca GOOGLE_CLIENT_ID)');
  }

  if (typeof idToken === 'string' && idToken.trim()) {
    const client = oauthClient || getOAuthClient(trimmedClientId);
    let ticket;
    try {
      ticket = await client.verifyIdToken({
        idToken: idToken.trim(),
        audience: trimmedClientId,
      });
    } catch {
      throw makeHttpError(401, 'Token Google non valido o scaduto');
    }
    const payload = ticket?.getPayload?.();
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

  if (typeof accessToken === 'string' && accessToken.trim()) {
    if (typeof fetchImpl !== 'function') {
      throw makeHttpError(500, 'Fetch non disponibile per la verifica Google');
    }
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
      tokenInfo.email &&
      String(tokenInfo.email).trim().toLowerCase() !== String(userInfo.email).trim().toLowerCase()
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
  if (candidate.length < 2) candidate = 'Studente';
  return candidate;
}

async function pickAvailableUsername({ pool, name, email }) {
  const base = sanitizeBaseUsername(name, email);
  const existingBase = await pool.query('SELECT id FROM users WHERE LOWER(username) = $1', [base.toLowerCase()]);
  if (!existingBase.rows.length) return base;

  for (let i = 0; i < 6; i += 1) {
    const suffix = String(crypto.randomInt(100, 9999));
    const candidate = `${base.slice(0, 40 - suffix.length - 1)}_${suffix}`;
    const check = await pool.query('SELECT id FROM users WHERE LOWER(username) = $1', [candidate.toLowerCase()]);
    if (!check.rows.length) return candidate;
  }

  const hexSuffix = crypto.randomBytes(3).toString('hex');
  return `${base.slice(0, 40 - hexSuffix.length - 1)}_${hexSuffix}`;
}

async function resolveGoogleLogin({ pool, profile }) {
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

  const username = await pickAvailableUsername({
    pool,
    name: profile.name,
    email: profile.email,
  });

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

async function linkGoogleToUser({ pool, userId, profile }) {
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

async function unlinkGoogleFromUser({ pool, userId }) {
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

module.exports = {
  GOOGLE_ONLY_PASSWORD,
  hasClassicPassword,
  verifyGoogleCredential,
  sanitizeBaseUsername,
  pickAvailableUsername,
  resolveGoogleLogin,
  linkGoogleToUser,
  unlinkGoogleFromUser,
};
