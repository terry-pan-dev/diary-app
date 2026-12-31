# Build context: the repository root (see compose.yaml).
FROM node:26.13.0-alpine3.23 AS build
WORKDIR /app
# Git hooks are for developers' machines, not image builds.
ENV LEFTHOOK=0
# Same version as packageManager in package.json.
RUN npm install --global pnpm@12.21.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY shared/package.json shared/
COPY server/package.json server/
RUN pnpm install --frozen-lockfile --filter . --filter @diary/server...
COPY shared shared
COPY server server
# Only what this image ships; the web app has its own image (web/Dockerfile).
RUN pnpm -C shared run build && pnpm -C server run build \
  && rm -rf node_modules shared/node_modules server/node_modules \
  && pnpm install --frozen-lockfile --prod --filter @diary/server...

FROM node:26.13.0-alpine3.23
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
# pnpm links each package's dependencies from its own node_modules into the root one, so all three are needed.
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/shared/package.json shared/
COPY --from=build /app/shared/node_modules shared/node_modules
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/node_modules server/node_modules
COPY --from=build /app/server/dist server/dist
COPY db/migrations db/migrations
USER node
EXPOSE 3000
CMD ["node", "server/dist/main.js"]
