import { useQuery } from "@tanstack/react-query";
import { getProjectContext } from "@/serverFunctions/projectContext";

export type ModalCompetitor = {
  id: string;
  domain: string;
  name: string | null;
};

export type ProjectContextData = {
  currentGoal: string;
  competitors: ModalCompetitor[];
};

const EMPTY: ProjectContextData = { currentGoal: "", competitors: [] };

/**
 * The project-context fields the chip modals prefill from: the saved
 * "current goal" section and the saved competitor list. Same
 * `getProjectContext` server function the Context settings page and the
 * openseo MCP tool both read from — not a separate source of truth.
 */
export function useProjectContextData(projectId: string): ProjectContextData {
  const query = useQuery({
    queryKey: ["projectContext", projectId],
    queryFn: () => getProjectContext({ data: { projectId } }),
  });

  if (!query.data) return EMPTY;

  const goalSection = query.data.sections.find(
    (section) => section.key === "current_goal",
  );

  return {
    currentGoal: goalSection?.content ?? "",
    competitors: query.data.competitors.map((c) => ({
      id: c.id,
      domain: c.domain,
      name: c.name,
    })),
  };
}
