# The web app: built with Vite, served by nginx, which also forwards /api to the server (docs/ARCHITECTURE.md §4).
# Build context: the repository root (see compose.yaml).
FROM node:26.13.0-alpine3.23 AS build
WORKDIR /app
ENV LEFTHOOK=0
# Same version as packageManager in package.json.
RUN npm install --global pnpm@12.21.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json shared/
COPY web/package.json web/
# Only what the web app and the shared schemas need; the server's (native argon2 and so on) aren't.
RUN pnpm install --frozen-lockfile --filter @diary/web...
COPY shared shared
COPY web web
RUN pnpm -C web run build

FROM nginx:1.29.8-alpine3.23
COPY web/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY web/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY web/nginx/app.conf /etc/nginx/snippets/app.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
EXPOSE 8080
