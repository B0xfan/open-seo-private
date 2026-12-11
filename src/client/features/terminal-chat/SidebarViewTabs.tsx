import { useNavigate, useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { LayoutGrid, MessageCircle } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/client/components/ui/tabs";

type SidebarView = "browse" | "chat";

// Local fork: upstream hid SAM and dropped the Browse/Chat tabs (#795).
// We keep the tabs; the Chat tab opens the embedded Claude Code terminal
// (TerminalChatPanel), which renders on the /sam route.
export function useSidebarView(onLeave: () => void) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const onSamRoute = pathname.includes("/sam");
  const [view, setView] = useState<SidebarView>(onSamRoute ? "chat" : "browse");

  useEffect(() => {
    setView(onSamRoute ? "chat" : "browse");
  }, [onSamRoute]);

  const changeView = (next: SidebarView, projectId: string) => {
    setView(next);
    if (next === "chat" && !onSamRoute) {
      void navigate({
        to: "/p/$projectId/sam",
        params: { projectId },
        search: {},
      });
      onLeave();
    } else if (next === "browse" && onSamRoute) {
      void navigate({ to: "/p/$projectId", params: { projectId } });
      onLeave();
    }
  };

  return { view, changeView };
}

export function SidebarViewTabs({
  view,
  onChange,
}: {
  view: SidebarView;
  onChange: (next: SidebarView) => void;
}) {
  return (
    <Tabs
      value={view}
      onValueChange={(value) => onChange(value === "chat" ? "chat" : "browse")}
      className="pt-2"
    >
      <TabsList variant="line" className="w-full">
        <TabsTrigger value="browse">
          <LayoutGrid className="size-4" />
          Browse
        </TabsTrigger>
        <TabsTrigger value="chat">
          <MessageCircle className="size-4" />
          Chat
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
