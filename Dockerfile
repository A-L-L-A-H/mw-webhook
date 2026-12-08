# syntax=docker/dockerfile:1
# Minimal Coolify runtime image for mw-webhook (API + worker share this image).
FROM oven/bun:1.4.5-debian

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

# Install dependencies from the frozen lockfile first (cache-friendly layer).
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy application source.
COPY packages ./packages
COPY tsconfig.json ./

# Non-root runtime user.
USER bun

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:8080/health').then(r=>{if(!r.ok)process.exit(1)}).catch(e=>{process.exit(1)})"

# Default command: API entrypoint. The worker service overrides this command.
CMD ["bun", "run", "packages/api/src/index.ts"]
