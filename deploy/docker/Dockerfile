# Prebuild once on the build machine's own CPU (the output is plain JS), with the
# exact build env the self-host compose.yaml gives the container, so a start on
# the Mac finds a matching fingerprint and skips the ~20 minute boot-time build.
# Any other env just rebuilds at start, as before.
FROM --platform=$BUILDPLATFORM node:22 AS prebuild
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.30.1 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile
COPY . .
ENV VITE_OPENSEO_LEGACY_DOCKER=true AUTH_MODE=local_noauth VITE_SHOW_DEVTOOLS=false
RUN pnpm run build && cp .wrangler/deploy/config.json dist/.wrangler-deploy-config.json \
  && sh deploy/docker/build-fingerprint.sh > dist/.openseo-build-env

# Use the full Node image so workerd has a working CA trust store for outbound HTTPS.
FROM node:22

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.30.1 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile

COPY . .

EXPOSE 3001

# The app's boot-time build reads this to show the notice pointing to the
# standalone image (deploy/standalone/), which replaces this one.
ENV VITE_OPENSEO_LEGACY_DOCKER=true

COPY --from=prebuild /app/dist ./dist

# Readiness probe against the unauthenticated setup/health endpoint. The long
# start period covers migrations plus a boot-time vite build when the build env
# differs from the prebuilt one (see deploy/docker/docker-entrypoint.sh).
HEALTHCHECK --interval=30s --timeout=10s --start-period=300s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(function(r){process.exit(r.ok?0:1)}).catch(function(){process.exit(1)})"

# Startup (preflight, migrations, conditional build, serve) lives in
# deploy/docker/docker-entrypoint.sh. The repo .npmrc raises the V8 heap ceiling
# (node-options) so the ~7400-module SSR build doesn't OOM under Node's ~2GB
# default.
CMD ["sh", "deploy/docker/docker-entrypoint.sh"]
