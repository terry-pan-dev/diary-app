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
