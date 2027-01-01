/** Vercel entrypoint: no migrations or persistent timers during cold starts. */
import { waitUntil, attachDatabasePool } from '@vercel/functions';
import { buildApp } from './app.js';
import { loadConfig, ConfigError } from './config.js';
import { createContext } from './context.js';
import { createDatabase } from './db/client.js';
import { scheduledRoutes } from './routes/scheduled.js';
import { createSmtpMailer } from './services/mailer.js';
import { invocationMailer } from './vercel-mailer.js';

async function main(): Promise<void> {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'production',
    DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '3',
  });
  const database = createDatabase(config.databaseUrl, config.databasePoolMax);
  attachDatabasePool(database.pool);
  // Durable mode is constructed by createContext; only legacy SMTP needs waitUntil.
  const mailer =
    config.smtp && !config.emailOutboxKey
      ? invocationMailer(createSmtpMailer(config.smtp), waitUntil)
      : undefined;
  const app = await buildApp({ config, database, overrides: { ...(mailer ? { mailer } : {}) } });
  scheduledRoutes(
    app,
    createContext(config, database.db, { ...(mailer ? { mailer } : {}) }),
    database.pool,
  );
  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) {
    console.error(JSON.stringify({ level: 'fatal', variables: err.invalidVariables }));
  } else {
    // Configuration can contain database credentials: never log the raw startup error.
    console.error(JSON.stringify({ level: 'fatal', msg: 'API startup failed' }));
  }
  process.exit(1);
});
