/** Environment-aware release task. Production requires an explicit approved commit. Never imported by the application or run during its build. */
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// Turborepo identifies the workspace root as //; also accept its package.json name.
const ROOT_PACKAGES = ['//', 'cultivation-diary'];

class ReleaseError extends Error {}

function deploymentMap(raw) {
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Do not include metadata or connection strings in errors.
  }
  throw new ReleaseError('Missing or invalid Vercel CI deployment metadata.');
}

function checkoutCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function previewConfiguration(env, readCommit, report) {
  const targets = deploymentMap(env.VERCEL_DEPLOYMENT_TARGETS);
  const keys = ROOT_PACKAGES.filter((key) => Object.hasOwn(targets, key));
  if (keys.length !== 1) throw new ReleaseError('Expected one root-package deployment target.');
  const packageKey = keys[0];
  const target = targets[packageKey];
  if (target === 'preview') {
    if (env.CI_PREVIEW_MIGRATIONS !== 'true') {
      throw new ReleaseError(
        'Confirm an isolated Preview database, then set CI_PREVIEW_MIGRATIONS=true.',
      );
    }
  } else if (target === 'production') {
    const commit = readCommit();
    report(
      `Production approval inputs: optIn=${env.CI_PRODUCTION_MIGRATIONS === 'true'}, checkoutValid=${/^[a-f0-9]{40}$/.test(commit)}, approvedCommitMatches=${env.CI_PRODUCTION_MIGRATION_SHA === commit}, deploymentCommitPresent=${Boolean(env.VERCEL_GIT_COMMIT_SHA)}`,
    );
    if (
      env.CI_PRODUCTION_MIGRATIONS !== 'true' ||
      !/^[a-f0-9]{40}$/.test(commit) ||
      env.CI_PRODUCTION_MIGRATION_SHA !== commit ||
      (env.VERCEL_GIT_COMMIT_SHA && env.VERCEL_GIT_COMMIT_SHA !== commit)
    ) {
      throw new ReleaseError(
        'Production migrations require opt-in and approval of this exact commit after backups and promotion gates are verified.',
      );
    }
  } else {
    throw new ReleaseError(
      'Automatic migrations are restricted to Preview or approved Production.',
    );
  }
  const hostname = deploymentMap(env.VERCEL_DEPLOYMENT_URLS)[packageKey];
  if (typeof hostname !== 'string' || !/^[a-z0-9][a-z0-9-]*\.vercel\.app$/.test(hostname)) {
    throw new ReleaseError('Expected the exact deployment hostname from Vercel CI.');
  }
  const directUrl = env.DATABASE_DIRECT_URL || env.DATABASE_URL_UNPOOLED;
  try {
    const url = new URL(directUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error();
  } catch {
    throw new ReleaseError(
      'Set DATABASE_DIRECT_URL or DATABASE_URL_UNPOOLED for this deployment database.',
    );
  }
  return { hostname, directUrl };
}

function migrate(directUrl) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server/dist/migrate.js'], {
      // The migrator needs no app keyrings, session secrets or inherited production credentials.
      env: { DATABASE_DIRECT_URL: directUrl },
      stdio: ['ignore', 'inherit', 'inherit'],
      timeout: 120_000,
    });
    child.once('error', () => reject(new ReleaseError('Could not start the release migrator.')));
    child.once('exit', (code) => {
      if (code === 0) resolve();
      else reject(new ReleaseError('Database migration failed; readiness was not checked.'));
    });
  });
}

export async function releasePreview(env, dependencies = {}) {
  // Validate every guard before the first database operation.
  const report = dependencies.report ?? console.error;
  const config = previewConfiguration(env, dependencies.readCommit ?? checkoutCommit, report);
  await (dependencies.migrate ?? migrate)(config.directUrl);
  const request = dependencies.request ?? fetch;
  const wait = dependencies.wait ?? delay;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      // Vercel CI injects OIDC only for this exact deployment host. Never follow redirects.
      const response = await request(`https://${config.hostname}/readyz`, {
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      report(`Readiness HTTP status: ${response.status}`);
      const body = await response.json();
      if (
        response.status === 200 &&
        body?.status === 'ready' &&
        body.checks?.database === true &&
        body.checks?.migrations === true
      ) {
        return;
      }
    } catch (error) {
      const code = error?.cause?.code ?? error?.code ?? error?.name;
      // Standard transport identifiers only; never include error messages or URLs.
      const safeCode =
        typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code)
          ? code
          : ['TimeoutError', 'TypeError'].includes(code)
            ? code
            : 'request_or_json_error';
      report(`Readiness transport result: ${safeCode}`);
      // Bounded retry for cold starts; never print response bodies, URLs or transport errors.
    }
    if (attempt < 4) await wait(2_000);
  }
  throw new ReleaseError(
    'Deployment readiness failed after migration; inspect the deployment runtime logs.',
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  releasePreview(process.env).then(
    () => console.log('Database migrations and deployed readiness passed.'),
    (error) => {
      console.error(error instanceof ReleaseError ? error.message : 'Preview release task failed.');
      process.exitCode = 1;
    },
  );
}
