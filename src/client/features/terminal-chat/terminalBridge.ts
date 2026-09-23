// Client for the host-side terminal bridge (terminal-bridge/bridge.js at the
// repo root). The bridge is a small Node process that runs on 127.0.0.1 on
// John's Mac, outside the Docker container, spawning the real `claude` CLI.
// This page is served from the container but runs in the browser on the
// same Mac, so it can reach 127.0.0.1 directly.

export const BRIDGE_PORT = 4319;
export const BRIDGE_HTTP_ORIGIN = `http://127.0.0.1:${BRIDGE_PORT}`;
export const BRIDGE_WS_ORIGIN = `ws://127.0.0.1:${BRIDGE_PORT}`;

export type BridgeAuthStatus = {
  loggedIn: boolean;
  email?: string;
  subscriptionType?: string;
  error?: string;
};

export type BridgeState =
  | { kind: "checking" }
  | { kind: "bridge-down" }
  | { kind: "not-signed-in"; status: BridgeAuthStatus }
  | { kind: "ready"; token: string };

const FETCH_TIMEOUT_MS = 4000;

async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks the bridge is reachable, whether `claude` is signed in, and (once
 * both are true) fetches the per-launch session token every /session
 * connect must present. The bridge only answers /token for the OpenSEO
 * app's own origin (see bridge.js) — a disallowed page can't get one
 * either, so this isn't a secret this code is protecting from its own
 * page, just a second gate alongside the Origin/Host check the bridge
 * already applies to everything.
 */
export async function checkBridgeState(): Promise<BridgeState> {
  try {
    const health = await fetchWithTimeout(`${BRIDGE_HTTP_ORIGIN}/health`);
    if (!health.ok) return { kind: "bridge-down" };
  } catch {
    return { kind: "bridge-down" };
  }

  try {
    const statusRes = await fetchWithTimeout(`${BRIDGE_HTTP_ORIGIN}/status`);
    const status: BridgeAuthStatus = await statusRes.json();
    if (!status.loggedIn) return { kind: "not-signed-in", status };
  } catch {
    return { kind: "bridge-down" };
  }

  try {
    const tokenRes = await fetchWithTimeout(`${BRIDGE_HTTP_ORIGIN}/token`);
    const body: { token: string } = await tokenRes.json();
    return { kind: "ready", token: body.token };
  } catch {
    return { kind: "bridge-down" };
  }
}

export type ChipDefinition = {
  id: string;
  label: string;
  tooltip: string;
  skill: string | null;
  prompt: string;
  leaveOpenForUser?: boolean;
  /** True for the 8 chips that open a pop-up form first (all but Audit). */
  hasModal?: boolean;
};

export type ChipCategory = {
  id: string;
  label: string;
  chips: ChipDefinition[];
};

export async function fetchChipCategories(): Promise<ChipCategory[]> {
  const res = await fetchWithTimeout(`${BRIDGE_HTTP_ORIGIN}/chips`);
  const body: { categories: ChipCategory[] } = await res.json();
  return body.categories;
}

/** Fills {domain} / {projectName} placeholders in a chip's prompt template. */
export function renderChipPrompt(
  chip: ChipDefinition,
  vars: { domain: string; projectName: string },
): string {
  return chip.prompt
    .replaceAll("{domain}", vars.domain || "the site")
    .replaceAll("{projectName}", vars.projectName);
}

export function sessionWsUrl(opts: {
  projectId: string;
  projectName: string;
  domain: string;
  token: string;
}): string {
  const params = new URLSearchParams({
    projectId: opts.projectId,
    projectName: opts.projectName,
    domain: opts.domain,
    token: opts.token,
  });
  return `${BRIDGE_WS_ORIGIN}/session?${params.toString()}`;
}
