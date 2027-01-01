/** Explicit release operation. Never imported by the API or run as part of a deployment build. */
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';

async function main(): Promise<void> {
  const url = process.env.DATABASE_DIRECT_URL ?? process.env.DATABASE_URL_UNPOOLED;
  if (!url) throw new Error('DATABASE_DIRECT_URL is required');
  const database = createDatabase(url, 2);
  const lock = await database.pool.connect();
  try {
    // A direct connection is required: this session lock must survive the migration transaction.
    await lock.query("SELECT pg_advisory_lock(hashtext('diary:release-migrations'))");
    await runMigrations(database, fileURLToPath(new URL('../../db/migrations', import.meta.url)));
    process.stdout.write('Migrations applied\n');
  } finally {
    try {
      await lock.query("SELECT pg_advisory_unlock(hashtext('diary:release-migrations'))");
    } finally {
      lock.release();
      await database.close();
    }
  }
}

main().catch(() => {
  console.error('Migration failed; verify direct database connectivity and the migration files.');
  process.exitCode = 1;
});
