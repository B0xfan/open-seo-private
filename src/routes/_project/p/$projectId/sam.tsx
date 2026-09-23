import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { TerminalChatPanel } from "@/client/features/terminal-chat/TerminalChatPanel";

const samSearchSchema = z.object({
  // Active session id. Kept for URL/back-compat with the Sam chat this
  // route used to render; unused by the terminal, which has one live
  // session per open project rather than saved session ids.
  s: z.string().optional(),
});

export const Route = createFileRoute("/_project/p/$projectId/sam")({
  validateSearch: samSearchSchema,
  component: SamRoute,
});

function SamRoute() {
  const { projectId } = Route.useParams();
  return <TerminalChatPanel projectId={projectId} />;
}
