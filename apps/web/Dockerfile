# syntax=docker/dockerfile:1
# RelayDock web app + API gateway. Build from the repository root:
#   docker build -f apps/web/Dockerfile -t relaydock/web .
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
# Optional: --secret id=extra_ca,src=ca.pem when building behind a TLS-intercepting proxy.
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm ci -w @relaydock/shared -w @relaydock/web --include-workspace-root
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build -w @relaydock/web

FROM node:22-bookworm-slim
# Version shown in Settings → Update app (set by the image workflow).
ARG RELAYDOCK_REVISION=dev
ARG RELAYDOCK_BUILT=
ENV RELAYDOCK_REVISION=$RELAYDOCK_REVISION RELAYDOCK_BUILT=$RELAYDOCK_BUILT
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN useradd -r -u 1001 relaydock
COPY --from=build --chown=relaydock /app/apps/web/.next/standalone ./
COPY --from=build --chown=relaydock /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=relaydock /app/apps/web/public ./apps/web/public
COPY --from=build --chown=relaydock /app/apps/web/drizzle ./apps/web/drizzle
# The deploy kit (compose file, Caddyfile, scripts): servers install and update from the image, not from the repository.
COPY --chmod=755 deploy/hostinger /deploy/hostinger
USER relaydock
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["node", "server.js"]
