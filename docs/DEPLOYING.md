# Deploying on Vercel

The root `vercel.json` keeps the CI configuration and deploys two Services together:
`web/` builds Vite into `dist/`; `server/` starts the Fastify API through `src/vercel.ts`.
Public `/api/`, `/healthz` and `/readyz` requests reach the API on the same origin as the web app.
Frontend paths fall back to `index.html`. `/internal/` is rejected by the Vercel API entrypoint,
including the existing internal auto-run endpoint. Do not expose it through another service.
The existing nginx security headers are also applied by Vercel.

## Environment setup (before testing or release)

Configure Preview and Production separately. Preview must use an isolated database and separate keys.
The API explicitly uses production-mode validation on Vercel, including Preview: never enable
`CAPTCHA_FIXED`, `EMAIL_CODE_FIXED` or `SKIP_TOTP` there.

Required names:

- `NODE_OPTIONS=--experimental-require-module`: Vercel disables require-of-ESM by default, but
  the installed CommonJS sanitize-html uses ESM htmlparser2. The actual preview runtime was tested
  with this documented Node option; do not downgrade the sanitizer to bypass this incompatibility.
- `DATABASE_URL`: runtime Postgres connection string (pooled is fine).
- `DATABASE_DIRECT_URL` (or integration-provided `DATABASE_URL_UNPOOLED`): direct migration connection.
- `DIARY_KEYRING` and `PROFILE_KEYRING`: different, backed-up keyrings in the existing documented format.
  For an existing database, retain its existing keys. Generating replacement keys loses access to data.
- `SESSION_SECRET` and `CRON_SECRET`: existing documented formats in `.env.example`.
- `TRUST_PROXY_HOPS`: verified number of trusted proxies for the deployed request path. Do not guess:
  verify per-client limits and resistance to forged forwarding headers on the actual deployment.

`DATABASE_POOL_MAX` defaults to 3 in the Vercel entrypoint. Size database capacity for concurrent
function instances. `attachDatabasePool` manages idle connections when instances suspend.
SMTP (`SMTP_URL`, `MAIL_FROM`) and translation variables remain optional as documented in `.env.example`.
Set `API_DOCS=false` unless deliberately exposing the API explorer; no public `/docs` route is configured.

The Vercel project must use Node 26.x and include workspace sources outside service roots. No credentials
belong in the repository. Enter secret values directly in Vercel's environment-variable controls.

## Preview migrations in Vercel CI

`//#ci:preview-release` is an uncached root task. It waits for formatting, lint, types,
unit tests and the **same commit's root-project deployment** (`//#deployment`). The empty
`//#deployment` registration is only a root-task placeholder: do not add a `deployment`
script to package.json, which would replace Vercel CI's deployment dependency.

The task builds the existing release migrator, applies pending migrations using its
PostgreSQL advisory lock, then requires `/readyz` to return HTTP 200 with both database
and migrations checks true. It never seeds, resets, or runs migrations during API startup.
A failed migration stops the task; a failed readiness check fails CI. Side effects and
readiness are never cached. The lock serializes cooperating migrators **per database**;
it does not mean a command executes only once. The migration journal skips applied SQL.

### Activation is deliberately fail-closed

Before enabling writes, confirm that the selected Preview database is isolated from
Production, and back up any existing data and its keyrings. A Preview label alone does
not prove database isolation. Never give unreviewed/fork code write access to a real database.
Use a separate database/branch for each independently evolving preview schema.

Set `CI_PREVIEW_MIGRATIONS=true` only on the intended trusted Preview branch/environment,
alongside its direct `DATABASE_DIRECT_URL` or `DATABASE_URL_UNPOOLED`. Do not store these
as repository-wide CI variables or constants. With `ci:oidc:deployments`, Vercel CI supplies
the matching deployment project's variables filtered by this task's `passThroughEnv`.
No application keyrings or session secrets are allowed into this task. The task also
preserves `NODE_EXTRA_CA_CERTS`, `NODE_USE_SYSTEM_CA` and `SSL_CERT_FILE` so Node trusts
Vercel CI's injected CA when calling the protected deployment. TLS verification stays enabled.

Until that opt-in exists, the task **fails before opening a database connection**. The PR
intentionally does not enable it or modify any database. Missing/malformed deployment metadata,
non-Preview targets (including Production), and missing direct connections also fail closed.
Keep `NODE_OPTIONS=--experimental-require-module` configured for the Preview API's branch too.

Push a fresh commit or rerun CI after activation. Inspect the migration/readiness task for
that exact commit and verify sign-in/CAPTCHA on its deployment. The task uses the exact
hostname in `VERCEL_DEPLOYMENT_URLS`; Vercel CI injects deployment-protection OIDC for it.
It does not follow redirects or send credentials to a moving alias. Readiness retries are bounded.

Preview URLs may already be assigned while this post-deployment task runs. A passing build
or existing Preview alias does not mean migrations finished. This is not a Preview traffic gate.
`cache: false` prevents reuse when selected; it does not force selection of an unaffected task.

### Production remains a separate, blocked release step

This task refuses Production even if the opt-in is set there. Before enabling any automatic
Production release, configure a required Deployment Check for `ci:preview-release` (root package
`//`, fail if no tasks match), in addition to the existing checks. That intentionally holds
Production until a separately reviewed Production migration/approval path replaces this guard.
A repository PR alone does **not** configure the live promotion gate. Do not switch the
Production branch or promote this Preview as part of activation.

Vercel CI runs on separate instances per task, so release compilation is performed in this
same task rather than relying on files emitted by the typecheck task. Keep migrations
backward-compatible with both the running version and the intended rollback version. A code
rollback never reverses database migrations.

## Explicit migrations

Migrations do **not** run during builds, requests or cold starts. Run this once against the intended
environment, from a trusted release environment where the direct database variable is already set:

```sh
pnpm install --frozen-lockfile
pnpm db:migrate:release
```

The release tool only needs the direct database variable, never the application keyrings. It serializes
other uses of the same release tool with a PostgreSQL session advisory lock on the direct connection.
Do not run the legacy CLI/startup migrator concurrently. Never use `seed --reset` for deployment.
Use backwards-compatible migrations so the previously deployed version remains functional during rollout.
Back up the database and keyrings before applying migrations. Code rollback does not roll back schema.
`/readyz` reports database connectivity and migration state; release verification must require HTTP 200.

## Scheduled jobs and email

Vercel Schedules invoke `POST /api/cron/<job>` with `Authorization: Bearer CRON_SECRET`:

| Job | UTC schedule | Original Beijing schedule |
| --- | --- | --- |
| alert-emails | Every minute | Every minute |
| alert-daily-summary | 00:00 | 08:00 |
| retention | 19:00 | 03:00 next day |
| count-auto-submit | 18:00 | 02:00 next day |

The optional recitation job returns skipped when disabled. Existing PostgreSQL job locks/run records
are reused; job failure returns 503. Schedule delivery is not an exact-time/exactly-once guarantee.
Verify retries and duplicate-delivery behavior before depending on a particular failure policy.
The local Docker entrypoint keeps its scheduler. Never run it alongside the Vercel deployment for the
same database: locks prevent concurrent runs, not two sequential runs at the same scheduled time.

Detached sign-in email promises are registered with `waitUntil`, preserving existing response timing
and sanitized failure logging. This keeps SMTP work alive within the invocation limit, **not** a durable
queue: no new retry/delivery guarantee is claimed. A durable outbox/queue is a separate enhancement.

## Payload compatibility

The app accepts requests up to 10 MiB, above Vercel Functions' default 4.5 MB request limit. To preserve
large-document uploads, enable Fluid compute, Performance (4 GB) function memory, and
`VERCEL_SUPPORT_LARGE_REQUEST_BODY=1` for the selected environment (20 MiB request-body Public Beta).
Validate large downloads too: buffered responses have a 4.5 MB limit; streaming or private object
storage is needed for larger responses. Do not call the deployment production-ready until the app's
maximum document/voice payload flows pass on Vercel. Do not move encrypted content into public storage.

## Production gate and verification

1. Review the PR and verify Vercel CI formatting, lint, types and unit tests.
2. Configure Preview secrets, apply migrations to the isolated preview database, and test the exact
   PR deployment: login, CAPTCHA, cookies/CSRF, API, frontend deep links, `/internal/` denial,
   unauthorized schedules, email, document/voice payloads and `/readyz`.
3. Configure required Vercel CI Deployment Checks and a deployed readiness/smoke check before
   automatic production promotion. CI passing alone does not prove the database is ready.
4. Only after production configuration/migrations and blocking checks are ready, change the
   production branch from `master` to `main` and merge. No production migration or branch switch is
   performed by this PR. Check the first scheduled invocations after release.

Integration/coverage and browser suites remain local until their isolated Vercel CI services are
configured. This deployment change does not silently remove or weaken them.
