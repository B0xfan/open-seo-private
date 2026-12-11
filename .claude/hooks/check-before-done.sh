#!/bin/bash
# Before Claude finishes: type-check the app and lint the code files changed since the last push.
# Exit 2 hands the errors back to Claude to fix. Whole-repo lint and knip are left to CI
# because they already fail on older code that this hook should not hold every session to.
input=$(cat)
# One push back per stop, never a loop.
[ "$(jq -r '.stop_hook_active' <<<"$input")" = true ] && exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 0

base=$(git rev-parse -q --verify '@{u}' || git rev-parse HEAD)
files=$( { git diff --name-only "$base"; git ls-files --others --exclude-standard; } |
  grep -E '\.(ts|tsx|js|jsx|cjs|mjs)$' | sort -u | while read -r f; do [ -f "$f" ] && echo "$f"; done)
[ -z "$files" ] && exit 0

# Skip the ~30s check when the changed files are exactly as they were at the last pass.
stamp="$(git rev-parse --git-dir)/claude-check-passed"
# shellcheck disable=SC2086
key=$(cat $files | git hash-object --stdin)
[ "$(cat "$stamp" 2>/dev/null)" = "$key" ] && exit 0

fail=0
if ! out=$(pnpm -s types:check 2>&1); then
  printf 'Type check failed:\n%s\n\n' "$(tail -n 40 <<<"$out")" >&2; fail=1
fi
# shellcheck disable=SC2086 # file names in this repo have no spaces
if ! out=$(node_modules/.bin/oxlint --type-aware $files 2>&1); then
  printf 'Lint failed on changed files:\n%s\n' "$(tail -n 60 <<<"$out")" >&2; fail=1
fi
[ "$fail" = 1 ] && { echo "Fix these before finishing." >&2; exit 2; }
echo "$key" > "$stamp"
exit 0
