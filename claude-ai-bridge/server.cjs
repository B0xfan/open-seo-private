// Local stand-in for OpenRouter: answers OpenSEO's OpenAI-style chat calls with `claude -p` on
// John's Claude plan (John 2026-12-05: "it can use my claude plan"). No dependencies.
// Listens on 127.0.0.1 only; the container reaches it as host.docker.internal. Every call must
// carry the shared token (OPENROUTER_API_KEY in ../.env). Claude gets NO tools, so untrusted
// website text it reads can never run anything on the Mac.
// shortcut: tool calling is emulated through a JSON answer, not native; fine for OpenSEO's short
// research calls, revisit if SAM's long agent runs misbehave.
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const PORT = Number(process.env.AI_BRIDGE_PORT || 4320);
const MODEL = process.env.AI_BRIDGE_MODEL || "sonnet";
const MAX_RUNNING = 2; // 8 GB Mac: at most two claude processes at once
const TIMEOUT_MS = 240_000;
const CLAUDE =
  process.env.CLAUDE_BIN || path.join(os.homedir(), ".local/bin/claude");
const WORKDIR = fs.mkdtempSync(path.join(os.tmpdir(), "openseo-ai-")); // empty: no CLAUDE.md is loaded

function readToken() {
  const env = fs.readFileSync(path.join(__dirname, "..", ".env"), "utf8");
  const m = env.match(/^OPENROUTER_API_KEY=["']?([^"'\n]+)/m);
  if (!m) throw new Error("OPENROUTER_API_KEY missing from open-seo/.env");
  return m[1];
}
const TOKEN = readToken();

let running = 0;
const waiting = [];
const slot = () =>
  new Promise((res) =>
    running < MAX_RUNNING ? (running++, res()) : waiting.push(res),
  );
const release = () => (waiting.length ? waiting.shift()() : running--);

const text = (c) =>
  typeof c === "string"
    ? c
    : Array.isArray(c)
      ? c
          .map(
            (p) => p.text ?? (p.type === "image_url" ? "[image omitted]" : ""),
          )
          .join("\n")
      : c == null
        ? ""
        : JSON.stringify(c);

function buildPrompt(body) {
  const sys = [];
  const turns = [];
  for (const m of body.messages || []) {
    if (m.role === "system" || m.role === "developer")
      sys.push(text(m.content));
    else if (m.role === "tool")
      turns.push(`TOOL RESULT (call ${m.tool_call_id}):\n${text(m.content)}`);
    else if (m.role === "assistant") {
      const calls = (m.tool_calls || []).map(
        (c) => `CALLED ${c.function.name}(${c.function.arguments}) as ${c.id}`,
      );
      turns.push(
        `ASSISTANT:\n${[text(m.content), ...calls].filter(Boolean).join("\n")}`,
      );
    } else turns.push(`USER:\n${text(m.content)}`);
  }
  const tools = (body.tools || [])
    .filter((t) => t.type === "function")
    .map((t) => t.function);
  const fmt =
    body.response_format?.type === "json_schema"
      ? body.response_format.json_schema?.schema
      : null;
  let schema = fmt;
  if (tools.length) {
    const forced = body.tool_choice?.function?.name;
    sys.push(
      "You can call these tools. To call, put them in tool_calls (arguments must match the tool's parameters) and leave final empty; you will get the results in the next turn. When you have what you need, leave tool_calls empty and put your answer in final." +
        (forced
          ? ` You must call ${forced} now.`
          : body.tool_choice === "required"
            ? " You must call at least one tool now."
            : "") +
        "\n" +
        tools
          .map(
            (t) =>
              `- ${t.name}: ${t.description || ""}\n  parameters: ${JSON.stringify(t.parameters || {})}`,
          )
          .join("\n"),
    );
    schema = {
      type: "object",
      properties: {
        tool_calls: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", enum: tools.map((t) => t.name) },
              arguments: { type: "object" },
            },
            required: ["name", "arguments"],
          },
        },
        final: fmt || { type: "string" },
      },
      required: ["tool_calls"],
    };
  }
  return {
    system: sys.join("\n\n") || "You are a helpful assistant.",
    prompt: turns.join("\n\n") + "\n\nReply as ASSISTANT now.",
    schema,
    tools: tools.length > 0,
    fmt: !!fmt,
  };
}

function runClaude({ system, prompt, schema }) {
  const args = [
    "-p",
    "--output-format",
    "json",
    "--tools",
    "",
    "--no-session-persistence",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    // no mods: their hooks (clean-view's plan gate) block headless structured answers
    "--settings",
    JSON.stringify({ env: { CLAUDE_CODE_PLUGIN_DIRS: "" } }),
    "--model",
    MODEL,
    "--system-prompt",
    system,
  ];
  if (schema) args.push("--json-schema", JSON.stringify(schema));
  return new Promise((resolve, reject) => {
    const p = spawn(CLAUDE, args, {
      cwd: WORKDIR,
      env: { ...process.env, USER: process.env.USER || os.userInfo().username },
    });
    let out = "",
      err = "";
    const timer = setTimeout(() => {
      p.kill("SIGTERM");
      reject(new Error("claude timed out"));
    }, TIMEOUT_MS);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      try {
        const r = JSON.parse(out);
        if (r.is_error)
          return reject(new Error(String(r.result || r.subtype).slice(0, 300)));
        resolve(r);
      } catch {
        reject(new Error(`claude exit ${code}: ${(err || out).slice(0, 300)}`));
      }
    });
    p.stdin.end(prompt);
  });
}

function toMessage(job, r) {
  const so = r.structured_output;
  if (job.tools && so) {
    const calls = (so.tool_calls || []).map((c, i) => ({
      id: `call_${Date.now().toString(36)}_${i}`,
      type: "function",
      function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) },
    }));
    if (calls.length)
      return {
        message: { role: "assistant", content: null, tool_calls: calls },
        finish: "tool_calls",
      };
    const f = so.final;
    return {
      message: {
        role: "assistant",
        content: typeof f === "string" ? f : JSON.stringify(f ?? ""),
      },
      finish: "stop",
    };
  }
  return {
    message: {
      role: "assistant",
      content: job.fmt && so ? JSON.stringify(so) : r.result,
    },
    finish: "stop",
  };
}

function send(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health")
    return send(res, 200, { ok: true, running, waiting: waiting.length });
  if ((req.headers.authorization || "") !== `Bearer ${TOKEN}`)
    return send(res, 401, { error: { message: "bad token" } });
  if (req.method === "GET" && req.url.endsWith("/models"))
    return send(res, 200, {
      object: "list",
      data: [{ id: MODEL, object: "model" }],
    });
  if (req.method !== "POST" || !req.url.endsWith("/chat/completions"))
    return send(res, 404, { error: { message: "not found" } });
  let raw = "";
  for await (const c of req) {
    raw += c;
    if (raw.length > 20e6)
      return send(res, 413, { error: { message: "too large" } });
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return send(res, 400, { error: { message: "bad json" } });
  }
  const job = buildPrompt(body);
  const started = Date.now();
  await slot();
  let r;
  try {
    r = await runClaude(job);
  } catch (e) {
    console.error(new Date().toISOString(), "FAIL", e.message);
    return send(res, 502, {
      error: { message: `Claude bridge: ${e.message}`, code: 502 },
    });
  } finally {
    release();
  }
  const { message, finish } = toMessage(job, r);
  const usage = {
    prompt_tokens: r.usage?.input_tokens ?? 0,
    completion_tokens: r.usage?.output_tokens ?? 0,
  };
  usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
  const id = `chatcmpl-${started.toString(36)}`,
    created = Math.floor(started / 1000);
  console.log(
    new Date().toISOString(),
    "ok",
    finish,
    `${Date.now() - started}ms`,
    job.tools ? "tools" : "",
    job.fmt ? "json" : "",
  );
  if (!body.stream)
    return send(res, 200, {
      id,
      object: "chat.completion",
      created,
      model: MODEL,
      choices: [{ index: 0, message, finish_reason: finish }],
      usage,
    });
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const chunk = (delta, finish_reason = null, extra = {}) =>
    res.write(
      `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: MODEL, choices: [{ index: 0, delta, finish_reason }], ...extra })}\n\n`,
    );
  chunk({
    role: "assistant",
    ...(message.content != null ? { content: message.content } : {}),
  });
  if (message.tool_calls)
    chunk({
      tool_calls: message.tool_calls.map((c, index) => ({ index, ...c })),
    });
  chunk({}, finish, { usage });
  res.end("data: [DONE]\n\n");
});

server.listen(PORT, "127.0.0.1", () =>
  console.log(
    new Date().toISOString(),
    `claude-ai-bridge on 127.0.0.1:${PORT}, model ${MODEL}`,
  ),
);
