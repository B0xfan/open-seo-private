// Opens every OpenSEO page in headless WebKit and fails on any page error.
// usage: PW_DIR=<dir with playwright installed> BASE=http://127.0.0.1:3001 [SEED=1] [SHOTS=dir] node scripts/ci/page-check.mjs
// SEED=1 creates one throwaway project through the app's own MCP tool when none exist (CI only).
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3001";
const SHOTS = process.env.SHOTS;
const { webkit } = createRequire(
  `${process.env.PW_DIR ?? process.cwd()}/package.json`,
)("playwright-core");

// /settings/organization and /connect are hosted-only (notFound / guest sign-in in local_noauth), so not listed.
const TOP = [
  "/",
  "/projects",
  "/ai",
  "/settings",
  "/support",
  "/help/dataforseo-api-key",
  "/help/openrouter-api-key",
];
const PER_PROJECT = [
  "",
  "/ai-visibility",
  "/ai-visibility/research",
  "/audit/",
  "/backlinks",
  "/brand-lookup",
  "/context",
  "/domain",
  "/keywords",
  "/local-seo",
  "/prompt-explorer",
  "/rank-tracking",
  "/reports/",
  "/reports/templates",
  "/sam",
  "/saved",
  "/search-performance",
  "/settings",
  "/settings/context",
  "/settings/integrations",
];
// Error screens the app draws itself; billing/balance and sign-in notices are expected states, not failures.
const CRASH_TEXT =
  /something went wrong|unexpected error|application error|page not found|not found\b.*404|404\b.*not found/i;

async function mcp(body, sessionId) {
  const res = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(sessionId && { "mcp-session-id": sessionId }),
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...body }),
  });
  const text = await res.text();
  const json = text.startsWith("{")
    ? text
    : text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5))
        .pop();
  return {
    sessionId: res.headers.get("mcp-session-id") ?? sessionId,
    msg: json ? JSON.parse(json) : null,
    status: res.status,
  };
}

async function seedProject() {
  const init = await mcp({
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "page-check", version: "1" },
    },
  });
  if (!init.msg?.result)
    throw new Error(
      `MCP initialize failed: ${init.status} ${JSON.stringify(init.msg)}`,
    );
  await mcp({ method: "notifications/initialized" }, init.sessionId);
  const made = await mcp(
    {
      id: 2,
      method: "tools/call",
      params: {
        name: "create_project",
        arguments: { name: "Page check", domain: "example.com" },
      },
    },
    init.sessionId,
  );
  if (!made.msg?.result || made.msg.result.isError)
    throw new Error(`create_project failed: ${JSON.stringify(made.msg)}`);
}

const browser = await webkit.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
let errs = [];
// "Failed to load resource" is skipped: our own failures are logged with their URL below, and other
// sites' misses (Google has no favicon for a domain) are not app errors.
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().startsWith("Failed to load resource"))
    errs.push(m.text().slice(0, 200));
});
page.on("pageerror", (e) => errs.push(`pageerror: ${String(e).slice(0, 200)}`));
page.on("response", (r) => {
  if (r.status() >= 400 && r.url().startsWith(BASE))
    errs.push(`${r.status()} ${r.url().slice(BASE.length, BASE.length + 120)}`);
});

const findProjects = async () => {
  await page.goto(`${BASE}/projects`, {
    waitUntil: "networkidle",
    timeout: 60000,
  });
  return page.$$eval("a[href*='/p/']", (as) => [
    ...new Set(
      as
        .map((a) => a.getAttribute("href").match(/\/p\/[^/?#]+/)?.[0])
        .filter(Boolean),
    ),
  ]);
};
let projects = await findProjects();
if (!projects.length && process.env.SEED === "1") {
  await seedProject();
  projects = await findProjects();
}
if (!projects.length) {
  console.error(
    "No projects found, so the per-project pages could not be checked.",
  );
  process.exit(1);
}

const urls = [
  ...TOP,
  ...projects.flatMap((p) => PER_PROJECT.map((s) => p + s)),
];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let failed = 0;
for (const url of urls) {
  errs = [];
  try {
    await page.goto(BASE + url, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(1000);
  } catch (e) {
    errs.push(`load: ${String(e).slice(0, 160)}`);
  }
  const text = (await page.innerText("body").catch(() => "")).replace(
    /\s+/g,
    " ",
  );
  const crash = text.match(CRASH_TEXT)?.[0];
  if (crash) errs.push(`screen says: ${crash}`);
  const bad = [...new Set(errs)];
  if (bad.length) failed++;
  console.log(
    `${bad.length ? "FAIL" : "ok  "} ${url}${bad.length ? `\n     ${bad.slice(0, 6).join("\n     ")}` : ""}`,
  );
  if (SHOTS)
    await page
      .screenshot({
        path: `${SHOTS}/${url === "/" ? "home" : url.replace(/[/]/g, "_")}.png`,
      })
      .catch(() => {});
}
await browser.close();
console.log(`\n${urls.length - failed}/${urls.length} pages clean`);
process.exit(failed ? 1 : 0);
