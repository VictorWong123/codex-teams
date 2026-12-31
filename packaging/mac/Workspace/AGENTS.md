# Codex Teams workspace

When the user explicitly asks this chat to run a Codex Teams goal, use this
workspace's standalone service. Use the commands below from this directory.
The global cteam command and global team MCP refer to a separate installation.
Native chat subagents have separate histories and do not report to this dashboard.

Check existing goals first and avoid duplicating work.

    "../scripts/Team Dashboard.command" status --project "$PWD"
    "../scripts/Team Dashboard.command" goal --project "$PWD" --prompt "The user's goal and acceptance criteria" --lead "Team Lead"
    "../scripts/Team Dashboard.command" tasks list --project "$PWD"

If the standalone service is offline, say so and explain how to open Team
Dashboard.command. Do not start substitute workers. Report real task status,
blockers, evidence and local file paths. Never reveal dashboard credentials.
Never approve a request on the user's behalf.

Participants already working on a goal must use only scoped member tools for
coordination. Do not start another team or run the commands above inside
a participant thread.
