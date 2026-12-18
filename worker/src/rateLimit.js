// worker/src/rateLimit.js
// Lightweight per-isolate rate limiter (no global setInterval, which Workers disallow).

export function createRateLimit({ windowMs = 60_000, max = 60, keyGenerator = null } = {}) {
  const hits = new Map();

  function prune(now) {
    if (hits.size < 250) return;
    for (const [k, v] of hits) {
      if (v.reset <= now) hits.delete(k);
    }
  }

  return async (c, next) => {
    const now = Date.now();
    prune(now);
    const ip =
      c.req.header('cf-connecting-ip')
      || c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
      || 'unknown';
    const key = typeof keyGenerator === 'function' ? String(keyGenerator(c, ip)) : ip;
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      c.header('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return c.json({ error: 'Troppe richieste, riprova tra poco' }, 429);
    }
    await next();
  };
}

export function createAuthMiddleware(getJwtSecret, verifyJwtFn) {
  return async (c, next) => {
    const authHeader = c.req.header('authorization') || '';
    if (!authHeader) return c.json({ error: 'Token mancante' }, 401);
    const token = authHeader.split(' ')[1];
    if (!token) return c.json({ error: 'Token mancante' }, 401);
    try {
      const secret = getJwtSecret(c.env);
      const user = await verifyJwtFn(token, secret);
      c.set('user', user);
      await next();
    } catch {
      return c.json({ error: 'Token non valido o scaduto' }, 401);
    }
  };
}
