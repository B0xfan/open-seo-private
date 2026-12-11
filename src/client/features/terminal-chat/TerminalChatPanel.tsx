import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
// oxlint-disable-next-line import/no-unassigned-import -- xterm.js needs its stylesheet.
import "@xterm/xterm/css/xterm.css";
import { Lock, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { useProjectSummary } from "./useProjectSummary";
import {
  type BridgeState,
  type ChipCategory,
  type ChipDefinition,
  checkBridgeState,
  fetchChipCategories,
  renderChipPrompt,
  sessionWsUrl,
} from "./terminalBridge";
import { ChipModal } from "./ChipModal";
import { type ChipModalMap, fetchChipModals } from "./chipModalTypes";
import { useProjectContextData } from "./useProjectContextData";
import { buildModalPrompt } from "./promptBuilders";

// Messages the terminal helper sends over the socket.
const bridgeMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("data"), data: z.string() }),
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("exit") }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);

/**
 * Replaces the old Sam chat route's content for the Chat tab: a real,
 * unmodified Claude Code terminal running on John's Mac (his own
 * subscription, his own skills/plugins), bound to whichever project is
 * currently open. The Sam code (SamChat, SamBetaGate, etc.) is untouched —
 * this route just stops pointing at it.
 */
export function TerminalChatPanel({ projectId }: { projectId: string }) {
  const project = useProjectSummary(projectId);
  const [bridgeState, setBridgeState] = useState<BridgeState>({
    kind: "checking",
  });
  const [chipCategories, setChipCategories] = useState<ChipCategory[]>([]);
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  // Set when the WebSocket to the bridge closes/errors before the session
  // ever produced anything (a stale client talking to a newer bridge that
  // rejected it, the bridge restarting mid-connect, etc). Previously this
  // case left a blank terminal with just a blinking cursor — now it shows
  // the same kind of friendly message as "bridge not running".
  const [connectError, setConnectError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [chipModals, setChipModals] = useState<ChipModalMap>({});
  const [openModalChip, setOpenModalChip] = useState<ChipDefinition | null>(
    null,
  );
  const projectContext = useProjectContextData(projectId);

  const termContainerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // Re-checked whenever the panel mounts (e.g. switching back to the Chat
  // tab) so a bridge that came up/down in the meantime is reflected.
  useEffect(() => {
    let cancelled = false;
    void checkBridgeState().then((state) => {
      if (!cancelled) setBridgeState(state);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, retryNonce]);

  useEffect(() => {
    if (bridgeState.kind !== "ready") return;
    fetchChipCategories()
      .then((categories) => {
        setChipCategories(categories);
        setActiveCategoryId((current) => current ?? categories[0]?.id ?? null);
      })
      .catch(() => setChipCategories([]));
    fetchChipModals()
      .then(setChipModals)
      .catch(() => setChipModals({}));
  }, [bridgeState.kind]);

  // Project switch = fresh session. Simpler than trying to relabel a
  // continuing session mid-conversation, and matches what "New chat" already
  // means elsewhere in OpenSEO.
  useEffect(() => {
    if (bridgeState.kind !== "ready" || !project || !termContainerRef.current)
      return;

    setConnectError(null);
    let gotAnySessionData = false;

    const term = new XTerm({
      convertEol: true,
      fontSize: 13,
      fontFamily: '"SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
      theme: { background: "#1c1c1e" },
      cursorBlink: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(termContainerRef.current);
    fit.fit();
    term.focus();
    termRef.current = term;
    fitRef.current = fit;

    const ws = new WebSocket(
      sessionWsUrl({
        projectId,
        projectName: project.name,
        domain: project.domain ?? "",
        token: bridgeState.token,
      }),
    );
    wsRef.current = ws;

    // The PTY starts at a fixed 80x30 on the bridge; without telling it the
    // real size as soon as the socket opens, `claude` draws for a terminal
    // size that doesn't match what xterm.js is about to show. Sending this
    // immediately (rather than waiting for the first ResizeObserver tick)
    // avoids a garbled or seemingly-frozen first paint.
    ws.addEventListener("open", () => {
      fit.fit();
      ws.send(
        JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }),
      );
    });

    ws.addEventListener("message", (event) => {
      const parsed = bridgeMessageSchema.safeParse(
        JSON.parse(String(event.data)),
      );
      if (!parsed.success) return;
      const msg = parsed.data;
      if (msg.type === "data") {
        gotAnySessionData = true;
        term.write(msg.data);
      } else if (msg.type === "ready") {
        gotAnySessionData = true;
      } else if (msg.type === "exit") {
        term.write(`\r\n\r\n[session ended]\r\n`);
      } else if (msg.type === "error") {
        term.write(`\r\n\r\n[bridge error] ${msg.message}\r\n`);
        setConnectError(msg.message);
      }
    });

    ws.addEventListener("error", () => {
      setConnectError("Couldn't open a connection to the terminal helper.");
    });

    ws.addEventListener("close", (event) => {
      if (!gotAnySessionData) {
        setConnectError(
          event.code === 1006
            ? "The terminal helper closed the connection unexpectedly. It may need restarting."
            : "The terminal session didn't start.",
        );
      }
    });

    const inputDisposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "input", data }));
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      fit.fit();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }),
        );
      }
    });
    resizeObserver.observe(termContainerRef.current);

    return () => {
      resizeObserver.disconnect();
      inputDisposable.dispose();
      ws.close();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      wsRef.current = null;
    };
    // A change in projectId (or the project data resolving) intentionally
    // tears down and re-opens a fresh session — see comment above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridgeState.kind, projectId, project?.name, project?.domain, retryNonce]);

  function typeIntoTerminal(text: string) {
    const ws = wsRef.current;
    const term = termRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !term) return;
    ws.send(JSON.stringify({ type: "input", data: text }));
    term.focus();
  }

  if (bridgeState.kind === "checking") {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Checking for the terminal…
      </div>
    );
  }

  if (bridgeState.kind === "bridge-down") {
    return (
      <SignInLikeMessage
        icon={<RefreshCw className="size-5" />}
        title="The terminal isn't running"
        body="OpenSEO couldn't reach the terminal helper on this Mac. Start (or restart) OpenSEO and try again."
        actionLabel="Try again"
        onAction={() => checkBridgeState().then(setBridgeState)}
      />
    );
  }

  if (bridgeState.kind === "not-signed-in") {
    return (
      <SignInLikeMessage
        icon={<Lock className="size-5" />}
        title="Sign in to Claude Code"
        body="To chat here, Claude needs to be signed in on this Mac first. Open a Terminal, run `claude`, and sign in — this only has to be done once."
        actionLabel="I've signed in — check again"
        onAction={() => checkBridgeState().then(setBridgeState)}
      />
    );
  }

  if (connectError) {
    return (
      <SignInLikeMessage
        icon={<TriangleAlert className="size-5" />}
        title="Couldn't start the terminal session"
        body={connectError}
        actionLabel="Try again"
        onAction={() => setRetryNonce((n) => n + 1)}
      />
    );
  }

  const activeCategory =
    chipCategories.find((c) => c.id === activeCategoryId) ?? chipCategories[0];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b bg-background px-4 py-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span className="flex size-[18px] items-center justify-center rounded bg-foreground text-[11px] font-bold text-background">
            C
          </span>
          Claude Code
          {project ? ` · ${project.name}` : null}
        </div>
        <span className="rounded-full border bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">
          Saves results to this project
        </span>
      </div>

      {chipCategories.length > 0 && project ? (
        <div className="border-b bg-background px-3 pt-2 pb-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {chipCategories.length > 1 ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="secondary"
                      size="xs"
                      className="rounded-full font-semibold"
                    />
                  }
                >
                  {activeCategory?.label ?? "Category"} ▾
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-40">
                  {chipCategories.map((category) => (
                    <DropdownMenuItem
                      key={category.id}
                      onClick={() => setActiveCategoryId(category.id)}
                    >
                      {category.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold">
                {activeCategory?.label} ▾
              </span>
            )}
            {activeCategory?.chips.map((chip) => (
              <Tooltip key={chip.id}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="rounded-full border bg-muted px-2.5 py-1 text-xs hover:bg-accent"
                    />
                  }
                  onClick={() => {
                    if (chip.hasModal && chipModals[chip.id]) {
                      setOpenModalChip(chip);
                    } else {
                      typeIntoTerminal(
                        renderChipPrompt(chip, {
                          domain: project.domain ?? "",
                          projectName: project.name,
                        }),
                      );
                    }
                  }}
                >
                  {chip.label}
                </TooltipTrigger>
                {chip.tooltip ? (
                  <TooltipContent>{chip.tooltip}</TooltipContent>
                ) : null}
              </Tooltip>
            ))}
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 bg-[#1c1c1e] px-2 py-2">
        <div ref={termContainerRef} className="h-full w-full" />
      </div>

      {openModalChip && project && chipModals[openModalChip.id] ? (
        <ChipModal
          definition={chipModals[openModalChip.id]}
          project={{
            domain: project.domain ?? "",
            name: project.name,
            locationCode: project.locationCode,
            languageCode: project.languageCode,
          }}
          currentGoal={projectContext.currentGoal}
          competitors={projectContext.competitors}
          onCancel={() => setOpenModalChip(null)}
          onSubmit={(values) => {
            // "site" always means the open project's domain — set here
            // rather than trusting a field of the same name in the modal
            // config, so a modal like Outrank (no visible "site" field at
            // all) still gets it right.
            const text = buildModalPrompt(openModalChip.id, {
              ...values,
              site: project.domain ?? "",
            });
            typeIntoTerminal(text);
            setOpenModalChip(null);
          }}
        />
      ) : null}
    </div>
  );
}

function SignInLikeMessage({
  icon,
  title,
  body,
  actionLabel,
  onAction,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="flex h-full items-center justify-center px-6 py-8">
      <div className="w-full max-w-sm rounded-2xl border bg-card p-6 text-center">
        <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          {icon}
        </div>
        <h3 className="mt-4 text-base font-semibold">{title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {body}
        </p>
        <Button type="button" size="sm" className="mt-5" onClick={onAction}>
          {actionLabel}
        </Button>
      </div>
    </div>
  );
}
