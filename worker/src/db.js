// worker/src/db.js
// Lazy per-request PostgreSQL client compatible with Cloudflare Hyperdrive and Supabase Transaction Pooler.

import { Client } from 'pg';

export function createRequestDb(env) {
  if (env?.__TEST_DB) {
    return {
      query: (...args) => env.__TEST_DB.query(...args),
      connect: () => env.__TEST_DB.connect(),
      close: async () => {},
    };
  }

  const hyperdriveUrl = env?.HYPERDRIVE?.connectionString;
  const directUrl = env?.DATABASE_URL;
  const connectionString = hyperdriveUrl || directUrl || '';
  const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(connectionString);
  const useSsl = hyperdriveUrl
    ? false
    : env?.DATABASE_SSL
      ? env.DATABASE_SSL === 'true'
      : !isLocal;

  let client = null;
  let connectPromise = null;

  async function ensureClient() {
    if (!connectionString) {
      throw new Error(
        'Database non configurato sul Worker. Collega Hyperdrive oppure imposta DATABASE_URL.'
      );
    }
    if (!connectPromise) {
      client = new Client({
        connectionString,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
        connectionTimeoutMillis: 8000,
      });
      connectPromise = client.connect().catch(err => {
        client = null;
        connectPromise = null;
        throw err;
      });
    }
    await connectPromise;
    return client;
  }

  return {
    async query(sql, params) {
      const c = await ensureClient();
      return c.query(sql, params);
    },
    async connect() {
      const c = await ensureClient();
      return {
        query: (sql, params) => c.query(sql, params),
        release: () => {},
      };
    },
    async close() {
      if (client) {
        const toClose = client;
        client = null;
        connectPromise = null;
        try {
          await toClose.end();
        } catch {
          // ignore close errors on terminated sockets
        }
      }
    },
  };
}
