// worker/src/crypto.js
// Web Crypto API primitives for Cloudflare Workers (zero Node CPU bottlenecks on Free tier).

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const PBKDF2_ITERATIONS = 100_000;

export function bytesToBase64Url(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(input) {
  const normalized = String(input || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function timingSafeEqual(a, b) {
  const ab = a instanceof Uint8Array ? a : encoder.encode(String(a || ''));
  const bb = b instanceof Uint8Array ? b : encoder.encode(String(b || ''));
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

// 100% compatible with jsonwebtoken HS256 tokens so existing users stay logged in.
export async function signJwt(payload, secret, expiresInSec = 7 * 24 * 60 * 60) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const body = { ...payload, iat: now, exp: now + expiresInSec };
  const headerB64 = bytesToBase64Url(encoder.encode(JSON.stringify(header)));
  const bodyB64 = bytesToBase64Url(encoder.encode(JSON.stringify(body)));
  const signingInput = `${headerB64}.${bodyB64}`;
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput)));
  return `${signingInput}.${bytesToBase64Url(sig)}`;
}

export async function verifyJwt(token, secret) {
  if (typeof token !== 'string') throw new Error('Token mancante');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Formato token non valido');
  const [headerB64, bodyB64, sigB64] = parts;
  const header = JSON.parse(decoder.decode(base64UrlToBytes(headerB64)));
  if (header?.alg !== 'HS256') throw new Error('Algoritmo token non valido');
  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    base64UrlToBytes(sigB64),
    encoder.encode(`${headerB64}.${bodyB64}`)
  );
  if (!valid) throw new Error('Firma token non valida');
  const payload = JSON.parse(decoder.decode(base64UrlToBytes(bodyB64)));
  if (payload.exp && Math.floor(Date.now() / 1000) >= Number(payload.exp)) {
    throw new Error('Token scaduto');
  }
  return payload;
}

export function isPbkdf2Hash(storedHash) {
  return typeof storedHash === 'string' && storedHash.startsWith('pbkdf2$');
}

export function isBcryptHash(storedHash) {
  return typeof storedHash === 'string' && /^\$2[aby]\$/.test(storedHash);
}

export function hasClassicPassword(storedHash) {
  return isPbkdf2Hash(storedHash) || isBcryptHash(storedHash);
}

export async function hashPasswordPbkdf2(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
      keyMaterial,
      256
    )
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(derived)}`;
}

async function verifyPbkdf2Password(password, storedHash) {
  const parts = String(storedHash).split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 600_000) return false;
  const salt = base64UrlToBytes(parts[2]);
  const expected = base64UrlToBytes(parts[3]);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      keyMaterial,
      expected.length * 8
    )
  );
  return timingSafeEqual(derived, expected);
}

// Returns { valid, needsUpgrade }. Legacy bcrypt hashes auto-upgrade to Web Crypto PBKDF2 on login.
export async function verifyPassword(password, storedHash) {
  if (isPbkdf2Hash(storedHash)) {
    return { valid: await verifyPbkdf2Password(password, storedHash), needsUpgrade: false };
  }
  if (isBcryptHash(storedHash)) {
    const bcryptMod = await import('bcryptjs');
    const bcrypt = bcryptMod.default || bcryptMod;
    const valid = await bcrypt.compare(String(password), storedHash);
    return { valid, needsUpgrade: valid };
  }
  return { valid: false, needsUpgrade: false };
}

export function randomHex(byteLength = 18) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function resolveJwtSecret(env) {
  const raw = String(env?.JWT_SECRET || '').trim();
  const weak = ['', 'cambia_questa_chiave', 'school_super_secret_2024'];
  if (weak.includes(raw)) {
    const err = new Error('JWT_SECRET non configurato sul Worker. Impostalo tra i Secrets runtime.');
    err.code = 'MISSING_JWT_SECRET';
    throw err;
  }
  return raw;
}
