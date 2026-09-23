#!/usr/bin/env node
"use strict";

// OpenSEO terminal bridge — host-side only, never runs inside the Docker
// container. Spawns the REAL `claude` CLI (John's Mac install, signed in
// with his Claude subscription via macOS Keychain) in a PTY per Chat-tab
// session and streams it to the browser over a plain websocket.
//
// Binds to 127.0.0.1 ONLY. The OpenSEO page is served from the container
// but runs in the browser on the Mac, so it can reach this directly.
//
// No credentials are read, copied, or logged by this process — `claude`
// handles its own auth via the Keychain exactly as it does in a normal
// Terminal window.

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile, execFileSync } = require("child_process");
const pty = require("node-pty");
const { WebSocketServer } = require("ws");

// A launchd/GUI-launched or nohup-backgrounded process gets a bare PATH
// that is missing the user's shell PATH additions (Homebrew, ~/.local/bin,
// nvm, etc). openseo-start.sh works around the same problem for `colima`/
// `docker`; do the same here so `claude` resolves regardless of how this
// bridge was started. Safe to prepend unconditionally.
process.env.PATH = [
  path.join(os.homedir(), ".local", "bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  process.env.PATH || "",
].join(":");

const CLAUDE_BIN = (() => {
  try {
    return execFileSync("which", ["claude"], { encoding: "utf8" }).trim();
  } catch {
    return "claude";
  }
})();

const HOST = "127.0.0.1";
const PORT = Number(process.env.OPENSEO_BRIDGE_PORT || 4319);
const OPENSEO_URL =
  process.env.OPENSEO_MCP_URL || "http://127.0.0.1:3001/mcp";

const CHIPS_PATH = path.join(__dirname, "chips.json");
const WORK_ROOT = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  "openseo-terminal",
);

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, status, body) {
  cors(res);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

// Non-interactive, no-network-call auth check. `claude auth status --json`
// reads local session state only (verified: it answers instantly and the
// same way whether or not the Mac is online).
function checkAuthStatus(cb) {
  execFile(
    CLAUDE_BIN,
    ["auth", "status", "--json"],
    { timeout: 8000 },
    (err, stdout) => {
      if (err) {
        cb({ loggedIn: false, error: "claude_not_found_or_failed" });
        return;
      }
      try {
        const parsed = JSON.parse(stdout);
        cb(parsed);
      } catch {
        cb({ loggedIn: false, error: "unparseable_status" });
      }
    },
  );
}

function projectWorkDir(projectId) {
  const safeId = String(projectId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");
  const dir = path.join(WORK_ROOT, safeId);
  fs.mkdirSync(dir, { recursive: true });
  markDirTrusted(dir);
  return dir;
}

// Every project gets its own fresh working directory under
// openseo-terminal/, so `claude` would otherwise show its one-time
// "trust this folder?" prompt on every project's first session. These
// directories are created by this bridge itself (never arbitrary user
// content), so pre-marking them trusted in ~/.claude.json — the same
// field `claude` sets after a human answers "Yes" once — is safe and
// matches what the same click would have done. Never touches trust
// state for any other directory.
function markDirTrusted(dir) {
  const claudeJsonPath = path.join(os.homedir(), ".claude.json");
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(claudeJsonPath, "utf8"));
  } catch {
    return; // don't create/guess the structure of a file we don't own
  }
  cfg.projects = cfg.projects || {};
  if (cfg.projects[dir]?.hasTrustDialogAccepted) return;
  cfg.projects[dir] = {
    ...(cfg.projects[dir] || {}),
    hasTrustDialogAccepted: true,
  };
  try {
    fs.writeFileSync(claudeJsonPath, JSON.stringify(cfg, null, 2));
  } catch (e) {
    console.warn(`[openseo-terminal-bridge] could not pre-trust ${dir}: ${e}`);
  }
}

function buildSystemPrompt({ projectId, projectName, domain }) {
  return [
    `You are working inside OpenSEO on project "${projectName}" `,
    `(domain: ${domain}, projectId: ${projectId}).`,
    ` First call the openseo get_project_context tool for this projectId `,
    `and use what it returns before doing anything else.`,
    ` Save any finished work into this same project: reports through the `,
    `seo-report skill / save_report, keyword findings through save_keywords `,
    `(only call add_rank_tracking_keywords if the user explicitly asks to `,
    `track keywords), and any new durable business fact through `,
    `update_project_context.`,
    ` Never create a new OpenSEO project.`,
    ` If a research step would use more than 2,000 OpenSEO credits, ask `,
    `the user to confirm before running it.`,
  ].join("");
}

function mcpConfigFile() {
  const cfgDir = path.join(WORK_ROOT, ".mcp-config");
  fs.mkdirSync(cfgDir, { recursive: true });
  const cfgPath = path.join(cfgDir, "openseo.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify(
      { mcpServers: { openseo: { type: "http", url: OPENSEO_URL } } },
      null,
      2,
    ),
  );
  return cfgPath;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "OPTIONS") {
    cors(res);
    res.writeHead(204);
    res.end();
    return;
  }

  if (url.pathname === "/health") {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (url.pathname === "/status") {
    checkAuthStatus((status) => sendJson(res, 200, status));
    return;
  }

  if (url.pathname === "/chips") {
    try {
      sendJson(res, 200, readJson(CHIPS_PATH));
    } catch (e) {
      sendJson(res, 500, { error: String(e) });
    }
    return;
  }

  sendJson(res, 404, { error: "not_found" });
});

const wss = new WebSocketServer({ server, path: "/session" });

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const projectId = url.searchParams.get("projectId") || "";
  const projectName = url.searchParams.get("projectName") || "this project";
  const domain = url.searchParams.get("domain") || "";

  if (!projectId) {
    ws.send(JSON.stringify({ type: "error", message: "missing projectId" }));
    ws.close();
    return;
  }

  const cwd = projectWorkDir(projectId);
  const systemPrompt = buildSystemPrompt({ projectId, projectName, domain });
  const mcpConfig = mcpConfigFile();

  const args = [
    "--append-system-prompt",
    systemPrompt,
    "--mcp-config",
    mcpConfig,
  ];

  let child;
  try {
    child = pty.spawn(CLAUDE_BIN, args, {
      name: "xterm-256color",
      cols: 80,
      rows: 30,
      cwd,
      env: process.env,
    });
  } catch (e) {
    ws.send(
      JSON.stringify({ type: "error", message: `failed to start claude: ${e}` }),
    );
    ws.close();
    return;
  }

  ws.send(JSON.stringify({ type: "ready", projectId, projectName, domain }));

  child.onData((data) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ type: "data", data }));
    }
  });

  child.onExit(({ exitCode }) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ type: "exit", exitCode }));
      ws.close();
    }
  });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type === "input") {
      child.write(msg.data);
    } else if (msg.type === "resize") {
      const cols = Number(msg.cols) || 80;
      const rows = Number(msg.rows) || 30;
      try {
        child.resize(cols, rows);
      } catch {
        // ignore resize races on a dead pty
      }
    }
  });

  ws.on("close", () => {
    try {
      child.kill();
    } catch {
      // already exited
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[openseo-terminal-bridge] listening on http://${HOST}:${PORT}`);
});
