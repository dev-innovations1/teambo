import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { DATABASE_TIMEOUT_MS } from './db-constants';

export function createDatabase(connectionString: string, { queryTimeoutMs }: { queryTimeoutMs?: number } = {}) {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: DATABASE_TIMEOUT_MS,
    query_timeout: queryTimeoutMs,
  });

  pool.on('error', (error) => {
    console.error(`Database error: ${error.message}`);
  });

  return drizzle({ client: pool });
}

export type Database = ReturnType<typeof createDatabase>;
