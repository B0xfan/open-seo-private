#!/bin/sh
# Prints a hash of everything that changes build output: the envPrefix prefixes
# from vite.config.ts (keep in sync) plus POSTHOG_SOURCEMAPS. Shared by the
# image's prebuild (Dockerfile) and the start-up check (docker-entrypoint.sh).
set -e
FP="$(env | grep -E '^(VITE_|AUTH_MODE|BYPASS_EMAIL_VERIFICATION|POSTHOG_PUBLIC_KEY|POSTHOG_HOST|TURNSTILE_SITE_KEY|OPENAI_SIWC_CLIENT_ID|POSTHOG_SOURCEMAPS)' | sort | sha256sum | cut -d' ' -f1)"
# A missing sha256sum would yield an empty, always-matching fingerprint and
# silently disable rebuilds — fail loudly instead.
test -n "$FP"
printf '%s' "$FP"
