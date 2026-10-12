// Replaces SamSidebarPanel in the Chat tab. The terminal runs one live
// `claude` process per open project (see TerminalChatPanel) rather than a
// list of saved sessions in the database, so there is no history list here
// yet — just a short explainer. Sam's own session-history sidebar code is
// untouched in ./SamSidebarPanel for when it's used elsewhere.
export function TerminalChatSidebarPanel() {
  return (
    <div className="px-4 py-6 text-center text-xs text-muted-foreground">
      A live terminal session for this project. Switching projects starts a
      fresh one.
    </div>
  );
}
