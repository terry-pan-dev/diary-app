# Developing

How to run, test and change the app. How it works is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Running it

First time: `pnpm install`, then `pnpm dev:setup`, which writes `.env` with throwaway keys and leaves an existing one alone.

| | Whole stack in Docker | Dev servers, reloading on save |
| --- | --- | --- |
| Start | `docker compose up -d --wait --build` | `pnpm db:up`, then `pnpm dev` and `pnpm dev:web` in two terminals |
| Open | http://localhost:8080 | http://localhost:5173 |
| Good for | Checking what will ship | Changing code |

Both use the same database and port 3000, so run `docker compose stop server web` before `pnpm dev`. The server applies
new migrations when it starts.

Other commands:

```sh
pnpm seed --reset         # wipe the database and load sample data
pnpm check                # formatting, lint, types, unit and integration tests
pnpm format               # fix formatting
docker compose down       # stop; add -v to delete the database too
```

The API explorer is at http://localhost:3000/docs.

### Development shortcuts

`pnpm dev:setup` switches these on in `.env`. Restart the server after changing one. The server refuses to start with any of
them in production.

| Setting | Effect |
| --- | --- |
| `CAPTCHA_FIXED=true` | The CAPTCHA answer is always 3 |
| `EMAIL_CODE_FIXED=true` | Every emailed code is 123456, and nothing is sent |
| `SKIP_TOTP=true` | SYS_ADMINs sign in without an authenticator code |

`RECITATION_ENABLED=true` shows the Recitation tab, which is off by default.

## Sample data

Every password is `password123`. Usernames say what each account shows, and the seed command prints the full list.

| Username | Good for seeing |
| --- | --- |
| `student.full` | Entries in every state, homework, comments |
| `student.new` | An empty diary |
| `student.locked` | An account that can't sign in |
| `leader.voice` | A leader's own diary, with voice notes |
| `leader.reviewer` | Different roles in different classes, and an archived class |
| `ta.helper` | What a TA can and can't read |
| `admin.main`, `admin.backup` | The management screens |

## Accounts from the command line

```sh
docker compose exec server node server/dist/cli.js create-sysadmin <name>   # the first administrator
docker compose exec server node server/dist/cli.js set-password <name>      # recover any account
docker compose exec server node server/dist/cli.js reset-totp <name>        # lost authenticator
docker compose exec server node server/dist/cli.js test-email <address>     # check SMTP settings
```

To try the authenticator, set `SKIP_TOTP=false` and restart the server. The seed command prints each administrator's key, and
`pnpm -C server cli totp-code <key>` gives the current code.

## On a phone

Installing the app needs HTTPS or `localhost`.

- **Android, by USB:** turn on USB debugging, run `adb reverse tcp:8080 tcp:8080`, and open http://localhost:8080 in Chrome.
- **iPhone:** use an HTTPS tunnel, such as `cloudflared tunnel --url http://localhost:8080`. This puts the app on the public
  internet with well-known passwords, so stop it when you're done and never do it with real data.

## Tests

| Kind | Checks | Command |
| --- | --- | --- |
| Unit | Rules, with no database | `pnpm test:unit` |
| Integration | The API on a real database, for every role | `pnpm db:up`, then `pnpm test:integration` |
| End-to-end | The web app in a browser | `pnpm -C web exec playwright install chromium` once, then `pnpm test:e2e` |
| Functional | Per-IP limits on the running stack | `docker compose restart server`, then `pnpm test:functional` |

- Integration tests each make their own database, and end-to-end tests run their own stack on port 8081. Neither touches your
  data. `pnpm e2e:down` removes that stack.
- To run one file: `pnpm exec vitest run server/test/integration/account.test.ts`.
- Vercel CI runs formatting, lint, types and unit tests. Integration, image, secret-scan, dependency-audit and browser checks are not yet migrated to Vercel CI.
- Git hooks check formatting and lint on each commit. A push that changes the app also runs the end-to-end tests, which take
  about 5 minutes; `LEFTHOOK_EXCLUDE=e2e git push` skips them once.

More in [web/e2e/README.md](../web/e2e/README.md) and [server/test/functional/README.md](../server/test/functional/README.md).

## Vercel CI

`turbo.json` registers the existing repository-wide checks as root tasks, tagged `ci`:

```sh
pnpm exec turbo run format:check lint typecheck test:unit
```

The original `pnpm` commands still work unchanged. They check `server`, `shared` and `web` together;
no package-level test subset replaces the root unit suite. Typechecking is not cached because it
also emits TypeScript build files.

Vercel CI installs with `pnpm install --frozen-lockfile`. Its standard image currently ships Node 24,
so the `ci-node` development dependency supplies Node 26.13.0 (matching `.nvmrc`) through the normal
local `node` executable. It is an npm alias of `node`, not a second package manager or application
runtime change. Its install script is explicitly allowed in `pnpm-workspace.yaml`. Keep this pin
in sync when changing `.nvmrc`.

The original four checks do not need application secrets or a database. The guarded
`ci:preview-release` task additionally waits for the exact deployment, migrates an explicitly
opted-in isolated Preview database, and checks `/readyz`. It fails closed until configured;
see [DEPLOYING.md](DEPLOYING.md). The PostgreSQL integration
suite, Docker smoke checks, browser suite, secret scan and report-only dependency audit must be
migrated and validated before treating this as equivalent to all checks proposed in the separate
GitHub Actions setup. Vercel CI can run Docker; those tasks need their own service and cleanup setup.

Application deployment now uses Vercel Services. See [DEPLOYING.md](DEPLOYING.md) for the
request lifecycle, scheduled jobs, explicit migrations and production release prerequisites.

## Rules to keep

Breaking these can leak diaries, lose writing, or break apps already installed.

**Privacy**

- Only `server/src/services/diary/` handles diary content and its keyring. Never work around the lint rule.
- Never log diary text, comments, profile fields, codes, passwords or email addresses.
- Never add `/api/` responses to the service worker's cache.
- Never keep other people's writing on the device. A Word file that a class admin chooses to download is the one exception.
- Downloads must use the same conditions as the lists on screen, and must not mark anything read, seen or reviewed.
- Asking for a sign-in code must look the same whether or not the address has an account.
- Ask the project owner before changing encryption, sign-in, or who may issue sign-in codes.

**Permissions**

- Guard routes with `onRequest: requireCapability(…)` or `requireAuth()`, and put the rules in `domain/authz/policy.ts`.
- Check the role in the class concerned (`roleIn`, `isAdminIn`; `useRuns` in the web app), not the account's highest role.
- `isSysAdmin` is for management only. It must never widen what someone can read.

**Server**

- Every route declares zod schemas for its input and all its responses.
- Take the time from `ctx.clock()` and a user's day from `todayOf`, so tests can control them.
- Don't keep anything in memory that must outlast a request. Use `Throttle` for limits.
- Don't use session-level PostgreSQL features such as `LISTEN` or session locks, which fail through a connection pooler.
- Throw `HttpError` with a code from `ErrorCode` for anything the user should understand.
- Read settings only through `config.ts`. Add new ones to `.env.example`, and secrets to `scripts/dev-setup.mjs` too.

**Web app**

- Put all text in `web/src/i18n/`, in all four languages, and note new Vietnamese and Simplified Chinese for review.
- Call the server only through `api()`, inside TanStack Query.
- The editor (`screens/diary/schema.ts`) and the sanitiser (`domain/diary/sanitize.ts`) must allow the same formatting.
  Otherwise the server silently drops it on save. Downloads need it too, in `web/src/lib/docx.ts`.
- An editor that can lose typing uses `useDeviceCopy` and `useReportUnsaved`.
- New screens must work at 360 px wide with 22 px text, and get an accessibility check in `web/e2e/`.

**Installed apps can be older than the server.** New request fields must be optional, and leaving one out must not clear what is
saved.

**Tests.** Fix a bug by first writing a test that fails. Cover each role, both allowed and refused. Fakes are only for outside
services: email and translation.

## Common changes

### The database

1. Edit `server/src/db/schema.ts`.
2. Run `pnpm -C server db:generate` and review the SQL.
3. Restart the server, or run `pnpm db:migrate`.

- Once a migration has been deployed, never edit it; add another.
- Prefer adding to removing, so the previous version of the server still works during an update.
- `0000_init.sql` ends with rows written by hand. If you ever regenerate it, keep them.
- All pending migrations run in one transaction, and PostgreSQL can't use a new enum value in the transaction that adds it.
- If two branches each add a migration, the second to merge must delete its own and generate it again. Otherwise some
  databases skip it silently.

### A recitation or practice

Add a key to `RECITATIONS` (`shared/src/count.ts`) or `PRACTICES` (`shared/src/practices.ts`), and its name to all four
language files as `recitation.<key>` or `practice.<key>`. No migration is needed. Never rename or remove a key that has been
used; to stop offering a recitation, add it to `RETIRED_RECITATIONS`.

### A language

Leave it out of `OFFERED_LANGS` (`web/src/i18n/messages.ts`) until its wording is reviewed. Opening any page with
`?lang=<code>` previews it.

## Troubleshooting

- **The commit hook says `node: not found`:** your git client doesn't have Node on its PATH. Create `lefthook-local.yml`
  containing `rc: ./.lefthook-node.sh`, put Node on PATH in that script, and run `pnpm exec lefthook install`. Git ignores both files.
- **http://localhost:8080 shows an old version:** run `docker compose build web && docker compose up -d web`.
- **Migrations fail, or `/readyz` stays unready, after switching branches:** the database has another branch's migrations.
  `docker compose down -v` deletes it, so you can start again.
- **`pnpm audit` reports problems in development tools:** CI fails only for packages that ship.
