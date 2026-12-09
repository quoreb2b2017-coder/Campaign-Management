# Leadsmatics API + worker image (same image, different command).
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json turbo.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
# Workspace manifests only for apps not built here, so npm ci resolves the lockfile.
COPY apps/web/package.json ./apps/web/package.json
RUN npm ci --workspaces --include-workspace-root --ignore-scripts=false
RUN npm run build:packages && npm run build -w @leadsmatics/api
RUN npm prune --omit=dev --workspaces --include-workspace-root

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
RUN groupadd -r lm && useradd -r -g lm lm && mkdir -p /data/storage && chown lm:lm /data/storage
COPY --from=build --chown=lm:lm /app/node_modules ./node_modules
COPY --from=build --chown=lm:lm /app/package.json ./package.json
COPY --from=build --chown=lm:lm /app/packages ./packages
COPY --from=build --chown=lm:lm /app/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=lm:lm /app/apps/api/dist ./apps/api/dist
USER lm
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
