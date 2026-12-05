#!/bin/sh
# Self-host container entrypoint. vite build inlines the envPrefix'd client
# envs (see vite.config.ts) into the bundle, so the build must run at container
# start — but the output stays valid until those envs or the image change.
# Fingerprint them and skip the build when dist/ matches. The image ships a dist/
# prebuilt for the default compose env (deploy/docker/Dockerfile), so a default
# install starts in seconds; any other build env rebuilds here.
set -e

echo 'OpenSEO sends an anonymous usage heartbeat (counts only). Disable: OPENSEO_TELEMETRY_DISABLED=1. Details: docs/SELF_HOSTING_DOCKER_LEGACY.md#telemetry'

# The preflight validates env BEFORE the slow steps, so misconfiguration fails
# in seconds with the exact fix instead of after a multi-minute build.
pnpm exec tsx scripts/selfhost-preflight.ts

pnpm run db:migrate:local

FP_FILE="dist/.openseo-build-env"

FINGERPRINT="$(sh deploy/docker/build-fingerprint.sh)"

if [ -f "$FP_FILE" ] && [ "$(cat "$FP_FILE")" = "$FINGERPRINT" ]; then
  echo "Reusing existing build (build-relevant env unchanged)."
else
  echo "Building client + server (first start, changed build env, or new image)..."
  rm -f "$FP_FILE"
  pnpm run build
  cp .wrangler/deploy/config.json dist/.wrangler-deploy-config.json
  printf '%s' "$FINGERPRINT" > "$FP_FILE"
fi

# The data volume mounted on .wrangler hides the image's copy of the build's
# worker map, so always refresh it from the build that is about to run.
mkdir -p .wrangler/deploy
cp dist/.wrangler-deploy-config.json .wrangler/deploy/config.json

# The local preview runtime exposes scheduled handlers but does not emit cron
# events by itself. The supervisor runs preview and the loopback scheduler together.
exec node scripts/selfhost-scheduler.mjs
