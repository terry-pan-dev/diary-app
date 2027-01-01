# 修行日記 · Cultivation Diary

A cultivation diary and community groups led by teachers and assistants. A diary post can be shared with teachers, who can comment on them. Community groups/classes share announcements, homework and entries.
It runs in the browser, installs on phones by adding it to the home screen.
It is available in English, Vietnamese, simplified Chinese and traditional Chinese.

## Quick start

You need Node (the version in `.nvmrc`), [pnpm](https://pnpm.io/installation) and Docker with Compose.

```sh
pnpm install
pnpm dev:setup                         # writes .env with throwaway keys (keeps an existing one)
docker compose up -d --wait --build    # database, API and web app
pnpm seed --reset                      # sample data; WIPES the database first
```

Open http://localhost:8080 and sign in with the password `password123` as:

- `student.full`, a student
- `leader.voice`, a course leader
- `admin.main`, a teaching assistant who is also a system administrator

With the development settings the CAPTCHA answer is always **3**, and administrators aren't asked for an authenticator
code. You can try every API endpoint at http://localhost:3000/docs.

## Finding your way around

| Folder          | What it holds                                        |
| --------------- | ---------------------------------------------------- |
| `server/`       | The API (Fastify, Drizzle, PostgreSQL)               |
| `web/`          | The web app (React, Vite), served by nginx in Docker |
| `shared/`       | Schemas, types, limits and rules used by both        |
| `db/migrations` | The database schema, applied when the server starts  |
| `scripts/`      | Development setup                                    |

- [docs/DEVELOPING.md](docs/DEVELOPING.md): running, testing and changing the code
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it works and why, and what a deployment must provide

Vercel deployment configuration and release prerequisites: [docs/DEPLOYING.md](docs/DEPLOYING.md).
`compose.yaml` remains for local development only.
