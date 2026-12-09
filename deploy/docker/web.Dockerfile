# Leadsmatics web (Next.js standalone server).
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json turbo.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
COPY apps/api/package.json ./apps/api/package.json
RUN npm ci --workspaces --include-workspace-root
RUN npm run build -w @leadsmatics/contracts && npm run build -w @leadsmatics/web

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
RUN groupadd -r lm && useradd -r -g lm lm
COPY --from=build --chown=lm:lm /app/apps/web/.next/standalone ./
COPY --from=build --chown=lm:lm /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=lm:lm /app/apps/web/public ./apps/web/public
USER lm
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
