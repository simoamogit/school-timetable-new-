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
  const rawConnectionString = hyperdriveUrl || directUrl || '';
  const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(rawConnectionString);
  const useSsl = hyperdriveUrl
    ? false
    : env?.DATABASE_SSL
      ? env.DATABASE_SSL === 'true'
      : !isLocal;

  let connectionString = rawConnectionString;
  if (!hyperdriveUrl && rawConnectionString && useSsl) {
    try {
      const parsed = new URL(rawConnectionString);
      if (parsed.searchParams.has('sslmode')) {
        parsed.searchParams.delete('sslmode');
        connectionString = parsed.toString();
      }
    } catch {
      // keep raw string if URL parsing fails
    }
  }

  const dbSource = hyperdriveUrl ? 'hyperdrive' : (directUrl ? 'database_url' : 'none');

  function annotateDbError(err, stage) {
    if (err && typeof err === 'object') {
      if (!err.dbSource) err.dbSource = dbSource;
      if (!err.dbStage) err.dbStage = stage;
    }
    return err;
  }

  let client = null;
  let connectPromise = null;

  async function ensureClient() {
    if (!connectionString) {
      const err = new Error(
        'Database non configurato sul Worker. Collega Hyperdrive oppure imposta DATABASE_URL.'
      );
      err.code = 'MISSING_DB_CONFIG';
      throw annotateDbError(err, 'config');
    }
    if (!connectPromise) {
      const clientConfig = {
        connectionString,
        connectionTimeoutMillis: 8000,
      };
      // Cloudflare's Hyperdrive docs omit `ssl` so pg negotiates with the local Hyperdrive proxy directly.
      if (!hyperdriveUrl) {
        clientConfig.ssl = useSsl ? { rejectUnauthorized: false } : false;
      }
      client = new Client(clientConfig);
      client.on('error', () => {
        // Handled per-query/connect promise; avoid unhandled EventEmitter crashes on dropped sockets.
      });
      connectPromise = client.connect().catch(err => {
        client = null;
        connectPromise = null;
        throw annotateDbError(err, 'connect');
      });
    }
    await connectPromise;
    return client;
  }

  return {
    async query(sql, params) {
      const c = await ensureClient();
      try {
        return await c.query(sql, params);
      } catch (err) {
        throw annotateDbError(err, 'query');
      }
    },
    async connect() {
      const c = await ensureClient();
      return {
        query: async (sql, params) => {
          try {
            return await c.query(sql, params);
          } catch (err) {
            throw annotateDbError(err, 'query');
          }
        },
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
