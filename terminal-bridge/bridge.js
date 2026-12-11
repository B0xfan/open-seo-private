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
//
// SECURITY (added 2026-09-23 after a security review of the first cut):
// binding to 127.0.0.1 does NOT stop another website open in the same
// browser from reaching this port — browsers happily let page JS fetch()
// or open a WebSocket to 127.0.0.1, and this server can spawn processes.
// Every request (HTTP and the WS upgrade) is gated by:
//   1. Origin allowlist — only the OpenSEO app's own origins. The Origin
//      header is set by the browser and cannot be forged by page JS, so
//      this alone blocks any other site's page from talking to us.
//   2. Host header check — guards against DNS rebinding (a domain that
//      first resolves elsewhere, then to 127.0.0.1): the Host we're asked
//      for must actually be this bridge's own address.
//   3. A random per-launch token, fetched by the OpenSEO page itself over
//      an Origin-gated GET, then required on every /session WebSocket
//      connect. Defense in depth in case an Origin check ever regresses —
//      the one route that actually spawns a shell-capable process gets a
//      second, independent gate. Not written to disk: it only has to
//      survive for this process's lifetime, and the OpenSEO page (the
//      only party allowed to ask for it) can always fetch it fresh.
// projectId is validated as a UUID (it doubles as a directory name, so
// this also rules out path traversal); projectName/domain are length- and
// control-character-bounded before they reach the system prompt. `claude`
// is spawned via execve with an argv array (node-pty, like
// child_process.spawn, never goes through a shell), so there is no shell
// metacharacter/injection surface from those values. Concurrent sessions
// are capped to stop a script from exhausting this Mac by opening many
// connections.

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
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

// The bridge's own process env is NOT what `claude` should inherit. In
// practice (and always, if the bridge itself was ever started from inside
// a Claude Code session, which is how this was built and tested) that env
// carries: Claude Code session/child-session markers
// (CLAUDE_CODE_CHILD_SESSION, CLAUDECODE, CLAUDE_CODE_ENTRYPOINT,
// CLAUDE_CODE_SESSION_ID, CLAUDE_CODE_SESSION_ATTENDED,
// CLAUDE_CODE_EXECPATH, CLAUDE_CODE_MESSAGING_SOCKET/_TOKEN,
// CLAUDE_CODE_BRIDGE_SESSION_ID, CLAUDE_PID, CLAUDE_EFFORT) that make the
// spawned session act like a child of another one (the "transcript saving
// is off" warning John saw) instead of its own normal session; an
// ANTHROPIC_API_KEY if one happens to be set (which would silently switch
// `claude` off John's subscription login and onto API-key billing); and,
// on a real dev machine, an assortment of unrelated tool secrets that have
// no business being visible to this session at all (an OpenRouter key, a
// Google service-account credential path, etc — verified present in this
// environment while building this).
//
// Rather than trying to enumerate and block an open-ended, ever-growing
// list of things that might leak, `claude` gets an ALLOWLISTED clean env:
// only what a normal terminal session needs (identity, locale, terminal
// type, PATH) is copied over; everything else — every CLAUDE_*, CLAUDECODE,
// every *_API_KEY/*_TOKEN/*_SECRET, every CMUX_*/A3_*/SHOPIFY_* stray var —
// is simply never there to begin with. `claude` still authenticates itself
// via the macOS Keychain exactly as it does in a normal Terminal window;
// this process never reads or passes through any auth material.
const ENV_ALLOWLIST = [
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERMINFO",
  "TMPDIR",
  "SSH_AUTH_SOCK",
];

function buildCleanEnv() {
  const env = {};
  for (const key of ENV_ALLOWLIST) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.PATH = process.env.PATH;
  // Matches the PTY's own "xterm-256color" name so `claude` and anything
  // it shells out to sees a consistent, correct terminal type regardless
  // of what the bridge's own parent terminal happened to be.
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  return env;
}

const CLEAN_ENV = buildCleanEnv();

const CLAUDE_BIN = (() => {
  try {
    return execFileSync("which", ["claude"], { encoding: "utf8" }).trim();
  } catch {
    return "claude";
  }
})();

const HOST = "127.0.0.1";
const PORT = Number(process.env.OPENSEO_BRIDGE_PORT || 4319);
const OPENSEO_URL = process.env.OPENSEO_MCP_URL || "http://127.0.0.1:3001/mcp";
const OPENSEO_APP_PORT = process.env.OPENSEO_APP_PORT || "3001";

// Only the OpenSEO app itself may talk to this bridge.
const ALLOWED_ORIGINS = new Set([
  `http://127.0.0.1:${OPENSEO_APP_PORT}`,
  `http://localhost:${OPENSEO_APP_PORT}`,
]);
// What the bridge itself may be addressed as (defeats DNS rebinding: a
// request whose Host is some other domain that merely resolves to
// 127.0.0.1 right now is refused even if it somehow carried an allowed
// Origin).
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

const SESSION_TOKEN = crypto.randomBytes(32).toString("hex");
const MAX_CONCURRENT_SESSIONS = 10;
const activeSessions = new Set();

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NAME_LEN = 200;
const MAX_DOMAIN_LEN = 255;

// Strips control/ANSI characters and caps length — projectName/domain end
// up in a `claude` argv string (append-system-prompt), never in a shell,
// so this is about keeping the terminal/prompt sane, not shell-escaping.
function sanitizeText(value, maxLen) {
  // eslint-disable-next-line no-control-regex -- intentionally stripping control chars
  const cleaned = String(value || "").replace(/[\x00-\x1f\x7f]/g, "");
  return cleaned.slice(0, maxLen);
}

const CHIPS_PATH = path.join(__dirname, "chips.json");
const CHIP_MODALS_PATH = path.join(__dirname, "chipModals.json");
const WORK_ROOT = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  "openseo-terminal",
);

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

// Origin/Host gate shared by every HTTP route and the WS upgrade. Returns
// the validated origin string on success, or null (caller must refuse).
function checkOriginAndHost(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return null;
  if (!host || !ALLOWED_HOSTS.has(host)) return null;
  return origin;
}

function cors(res, origin) {
  // Never a wildcard, and only ever echoed back once the origin has
  // already been validated by checkOriginAndHost — an unlisted origin
  // gets no CORS header at all (and, separately, a 403 body).
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, status, body, origin) {
  if (origin) cors(res, origin);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function refuse(res) {
  // No CORS header, no body content beyond a fixed string — nothing about
  // paths, project ids or auth state leaks to a disallowed caller.
  res.writeHead(403, { "Content-Type": "text/plain" });
  res.end("forbidden");
}

// Non-interactive, no-network-call auth check. `claude auth status --json`
// reads local session state only (verified: it answers instantly and the
// same way whether or not the Mac is online).
function checkAuthStatus(cb) {
  execFile(
    CLAUDE_BIN,
    ["auth", "status", "--json"],
    { timeout: 8000, env: CLEAN_ENV },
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
  // projectId is validated as a UUID by the caller before this runs, so
  // it is safe to use directly as a single path segment (no separators,
  // no "..").
  const dir = path.join(WORK_ROOT, projectId);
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
    ...cfg.projects[dir],
    hasTrustDialogAccepted: true,
  };
  try {
    fs.writeFileSync(claudeJsonPath, JSON.stringify(cfg, null, 2));
  } catch (e) {
    console.warn(
      `[openseo-terminal-bridge] could not pre-trust ${dir}: ${String(e)}`,
    );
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
    ` For any SEO/search data — rankings, keyword volume, SERP results, `,
    `backlinks, local/Maps data, AI-search visibility, and so on — use `,
    `OpenSEO's own tools (the openseo MCP server) as the source. Some `,
    `installed skills mention an optional separate DataForSEO MCP server; `,
    `none is configured here and none should be set up — skip that part `,
    `of a skill's instructions and get the same data through OpenSEO's `,
    `tools instead.`,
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
  const origin = checkOriginAndHost(req);

  if (req.method === "OPTIONS") {
    if (!origin) return refuse(res);
    cors(res, origin);
    res.writeHead(204);
    res.end();
    return;
  }

  if (!origin) {
    refuse(res);
    return;
  }

  if (url.pathname === "/health") {
    // Liveness only — no project/session data, safe to answer without the
    // token (still Origin/Host-gated above).
    sendJson(res, 200, { ok: true }, origin);
    return;
  }

  if (url.pathname === "/token") {
    // The one thing the page needs before it can do anything else. Gated
    // by Origin/Host like every other route, so a disallowed page can't
    // fetch it either.
    sendJson(res, 200, { token: SESSION_TOKEN }, origin);
    return;
  }

  if (url.pathname === "/status") {
    checkAuthStatus((status) => sendJson(res, 200, status, origin));
    return;
  }

  if (url.pathname === "/chips") {
    try {
      sendJson(res, 200, readJson(CHIPS_PATH), origin);
    } catch (e) {
      sendJson(res, 500, { error: String(e) }, origin);
    }
    return;
  }

  if (url.pathname === "/chip-modals") {
    try {
      sendJson(res, 200, readJson(CHIP_MODALS_PATH), origin);
    } catch (e) {
      sendJson(res, 500, { error: String(e) }, origin);
    }
    return;
  }

  sendJson(res, 404, { error: "not_found" }, origin);
});

const wss = new WebSocketServer({ noServer: true });

// Handled manually (instead of letting WebSocketServer listen on the http
// server directly) so an invalid Origin/Host/token gets refused at the
// HTTP-upgrade level with a real status code, before any WebSocket
// handshake completes.
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname !== "/session") {
    socket.destroy();
    return;
  }
  if (!checkOriginAndHost(req)) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }
  const token = url.searchParams.get("token");
  if (token !== SESSION_TOKEN) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  if (activeSessions.size >= MAX_CONCURRENT_SESSIONS) {
    socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const projectId = url.searchParams.get("projectId") || "";
  const projectName = sanitizeText(
    url.searchParams.get("projectName") || "this project",
    MAX_NAME_LEN,
  );
  const domain = sanitizeText(
    url.searchParams.get("domain") || "",
    MAX_DOMAIN_LEN,
  );

  if (!UUID_RE.test(projectId)) {
    ws.send(
      JSON.stringify({
        type: "error",
        message: "invalid or missing projectId",
      }),
    );
    ws.close();
    return;
  }

  activeSessions.add(ws);

  const cwd = projectWorkDir(projectId);
  const systemPrompt = buildSystemPrompt({ projectId, projectName, domain });
  const mcpConfig = mcpConfigFile();

  const args = [
    "--append-system-prompt",
    systemPrompt,
    "--mcp-config",
    mcpConfig,
    // xterm.js can't draw kitty pictures; John's user settings force them
    // on, which fills the Chat tab with placeholder boxes.
    "--settings",
    JSON.stringify({ env: { CLAUDE_CODE_FORCE_TERMINAL_IMAGES: "0" } }),
  ];

  let child;
  try {
    // argv array, not a shell string — node-pty (like child_process.spawn)
    // calls execve directly, so nothing in args/cwd is ever interpreted by
    // /bin/sh. projectName/domain are also length- and control-char-
    // bounded above before reaching here.
    child = pty.spawn(CLAUDE_BIN, args, {
      name: "xterm-256color",
      cols: 80,
      rows: 30,
      cwd,
      env: CLEAN_ENV,
    });
  } catch (e) {
    activeSessions.delete(ws);
    ws.send(
      JSON.stringify({
        type: "error",
        message: `failed to start claude: ${String(e)}`,
      }),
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
    activeSessions.delete(ws);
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
    activeSessions.delete(ws);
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
