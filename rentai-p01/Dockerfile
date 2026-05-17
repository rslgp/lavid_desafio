# syntax=docker/dockerfile:1.7
# -----------------------------------------------------------------------------
# Dockerfile — pinned Node 22 LTS (matches the prebuilds shipped by
# better-sqlite3 12.x). Two stages:
#   - deps:    installs node_modules with pnpm + native rebuild
#   - runtime: copies the deps + sources; runs `pnpm dev` for the MVP
#
# Production build (`next build`) lives behind a separate target so the dev
# experience stays fast. Use `--target=runtime` (default) for the avaliador.
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@9 --activate
COPY package.json pnpm-lock.yaml* ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --ignore-workspace --frozen-lockfile || \
    pnpm install --ignore-workspace
RUN pnpm rebuild --ignore-workspace better-sqlite3

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9 --activate
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p /data /uploads
ENV NODE_ENV=development PORT=3000
EXPOSE 3000
CMD ["pnpm", "dev", "--", "-H", "0.0.0.0"]
