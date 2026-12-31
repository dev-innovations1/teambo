import { DrizzleQueryError } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { DATABASE_TIMEOUT_MS, STORED_TEXT_MAX_LENGTH } from './db-constants';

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

export function describeError(error: unknown) {
  const sourceError = error instanceof DrizzleQueryError ? error.cause : error;

  if (!(sourceError instanceof Error)) {
    return String(sourceError);
  }

  return sourceError.message || (sourceError as NodeJS.ErrnoException).code || sourceError.name;
}

export function toStoredText(text: string) {
  return text.replaceAll('\u0000', '').slice(0, STORED_TEXT_MAX_LENGTH);
}
