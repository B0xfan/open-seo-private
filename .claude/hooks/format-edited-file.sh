#!/bin/bash
# After Claude edits a file: format it with the project's Prettier setup.
# Never blocks; .prettierignore and --ignore-unknown skip files Prettier shouldn't touch.
file=$(jq -r '.tool_input.file_path // empty')
case "$file" in "$CLAUDE_PROJECT_DIR"/*) ;; *) exit 0 ;; esac
[ -f "$file" ] || exit 0
cd "$CLAUDE_PROJECT_DIR" && node_modules/.bin/prettier --write --ignore-unknown --log-level warn "$file" >&2
exit 0
