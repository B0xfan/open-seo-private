#!/usr/bin/env node
"use strict";

// node-pty's macOS prebuilds ship `spawn-helper` without the executable
// bit (npm strips it during the tarball round-trip on some setups). If
// it isn't +x, node-pty's posix_spawn call fails with a bare
// "posix_spawnp failed" and no other clue. Verified 2026-09-23 building
// this bridge: chmod +x on the prebuild for the current arch fixed it.
// This runs after every `npm install` so the fix survives reinstalls.

const fs = require("fs");
const path = require("path");

const dir = path.join(
  __dirname,
  "node_modules",
  "node-pty",
  "prebuilds",
  `${process.platform}-${process.arch}`,
);
const helper = path.join(dir, "spawn-helper");

try {
  if (fs.existsSync(helper)) {
    fs.chmodSync(helper, 0o755);
    console.log(`[openseo-terminal-bridge] chmod +x ${helper}`);
  }
} catch (e) {
  console.warn(
    `[openseo-terminal-bridge] could not fix spawn-helper perms: ${String(e)}`,
  );
}
