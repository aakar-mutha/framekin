# Build from repo root:
#   docker build -f apps/api/Dockerfile -t framekin-api .
#
# Same image, two entrypoints:
#   API:    pnpm exec tsx src/index.ts
#   Worker: pnpm exec tsx src/worker.ts

# syntax=docker/dockerfile:1
FROM node:24-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.19.0 --activate
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/api ./apps/api
COPY packages ./packages
COPY tooling/typescript ./tooling/typescript
RUN pnpm install --filter @framekin/api-server... --frozen-lockfile \
  && pnpm -F @framekin/shared generate \
  && find node_modules -type f \( -name ffprobe -o -name ffmpeg -o -name '*.node' \) -exec chmod +x {} \;

FROM base AS runner
ENV NODE_ENV=production
WORKDIR /app
COPY --from=builder /app /app
WORKDIR /app/apps/api
EXPOSE 8080
CMD ["pnpm", "exec", "tsx", "src/index.ts"]
