FROM node:22-alpine AS base

RUN apk add --no-cache redis && corepack enable

WORKDIR /app

COPY . .

RUN pnpm install --frozen-lockfile --prod=false
RUN pnpm --filter @revorbit/database generate
RUN sed -i 's/\r$//' infrastructure/docker/start-backend.sh && chmod +x infrastructure/docker/start-backend.sh

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    TRUST_PROXY=true \
    EMBEDDED_REDIS=true \
    REDIS_HOST=127.0.0.1 \
    REDIS_PORT=6379 \
    REDIS_DATA_DIR=/data/redis

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["./infrastructure/docker/start-backend.sh"]
