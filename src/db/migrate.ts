import { migrate } from 'drizzle-orm/node-postgres/migrator';

import { parseMigrationEnv } from '../config/env';
import { createDatabase } from './client';

async function runMigrations() {
  const env = parseMigrationEnv();
  const database = createDatabase(env.DATABASE_URL);

  try {
    await migrate(database, { migrationsFolder: 'drizzle' });
    console.log('Migrations completed');
  } finally {
    await database.$client.end();
  }
}

runMigrations().catch((error: Error) => {
  console.error(`Migrations failed: ${error.message}`);
  process.exitCode = 1;
});
