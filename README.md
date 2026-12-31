# Codex Teams

Codex Teams supports native teams inside an eligible Cloud/local chat and a separate persistent runner with a CLI, MCP server and dashboard. In the persistent runner, each goal snapshots an editable roster and gives each participating agent an independent durable Codex app-server thread. The goal chooses its lead. Direct messages, owned tasks/dependencies, captured evidence and lead verification coordinate work; idle roster members use no model turns.

## [Download the global MCP installer](https://github.com/VictorWong123/codex-teams/releases/tag/v0.1.5-rc.1)

**0.1.5-rc.1 prerelease** · [Release checks](RELEASE_CHECKLIST.md) · [MIT](LICENSE)

For fresh installations on macOS or Linux (arm64 or x64), install Node.js
22.22 or later with npm and Git. Download the **Codex-Teams-Global** ZIP
and its matching checksum from the release assets. Verify the checksum
and extract the full ZIP. Follow [Start Here.txt](packaging/global/Start%20Here.txt).
Open `Install.command` on macOS or run `sh Install.command` from the
extracted folder. Setup downloads the locked dependencies and private Codex
runtime. Use your own ChatGPT login, then restart Codex. The installer
refuses existing Teams installations. For an isolated check without registering
the service, run `sh Install.command --verify-only`.

The old v0.1.4 archive still contains dependencies flagged by the later audit;
use the reviewed candidate source when testing these changes. The npm registry
name `codex-teams` belongs to a different distribution.

| Platform/mode | Status |
| --- | --- |
| Local macOS runner | Global MCP discovery, previews in three projects and LaunchAgent controls passed. Delegation and correction used a mock app-server. See [validation](VALIDATION.md) for live test scope. |
| Linux portable runner | Automated and isolated package checks run here; no system boot integration |
| Native Cloud/local chat | Experimental; build/correction/failure/cancellation exercised in the existing Cloud chat; fresh-host and second-account checks pending |
| Windows | Unsupported/unvalidated |

The dependency updates remove the advisories found in the older lockfile. A clean
audit is not a guarantee of absence of vulnerabilities. See [validation](VALIDATION.md)
and [the release checklist](RELEASE_CHECKLIST.md) for exact boundaries. Model work
requires the user's own eligible host/account; the project supplies no shared
account or free model entitlement.

The primary command is **`cteam`**. **`codex-teams`** remains a compatible alias. The package/repository, MCP entry/tool names, configuration and environment variables retain their existing Codex Teams names.

## Delegating through a local team

After the one-time installation below, start a fresh Codex chat or terminal
session in a project. Ask **“Use Codex Teams to fix checkout and verify the
cart total.”** The calling agent selects the smallest useful hierarchy and
submits one `team_run` request. No dashboard setup is required. For a dry run,
ask **“Preview the Codex Teams plan for this project without starting it.”**
Ordinary tasks and setup questions do not authorize team execution. Native
chat subagents have separate histories.

The coordinator tool requires an absolute caller `cwd` or an explicit `project`
(absolute directory or registered ID). Supply only `project` for a different
project. It resolves worktree aliases, the nearest initialized project or a
verified Git root, and requires an explicit directory for a new non-Git project.
Execution saves the roster in `.codex-teams/team.json` and registers the project.
Existing roles keep their instructions, stable IDs and permissions. Changes
to existing reporting lines and permission narrowing apply only to this goal.

Example MCP arguments for a read-only preview:

```json
{
  "cwd": "/absolute/path/to/checkout",
  "objective": "Review the cart total calculation",
  "criteria": ["Identify rounding errors and cite the affected lines"],
  "lead": "coordinator",
  "roles": [
    {"name":"coordinator","purpose":"Coordinate review","instructions":"Verify evidence","permission":"read-only"},
    {"name":"researcher","purpose":"Inspect totals","instructions":"Report sourced findings","permission":"read-only","reportsTo":"coordinator"}
  ],
  "idempotencyKey": "cart-review-001",
  "preview": true
}
```

Submit only on an explicit run request, omitting `preview`. Give every new goal
a unique key. Retry a lost response with the same key and payload to get the
original goal and its current state. Reusing a key with a different hierarchy,
criteria, objective or baseline fails. Existing roles may use their stable ID
in `name`. New roles require purpose and instructions. Set each non-lead's
`reportsTo` to a selected manager or retain a saved selected manager.
For implementation use a read-only lead and manager plus one developer with
`inherit`. Multiple writers require a committed Git baseline. Choose
`baseline` equal to `HEAD` only after reviewing any excluded dirty changes.

Check progress in the same or a later chat with `team_goal_summary` and
`team_read`. Ask for `team_handoff` to inspect evidence and local files.
`cteam status --goal GOAL_ID` works from the initialized project. The local
service continues while the Mac is awake. It does not send chat notifications.
Approvals and recovery still require human action.

In this checkout, choose **Edit → Reports to** on an agent card, then save
before starting a goal. For example, using an initialized project with
the starter coordinator and developer:

```sh
cteam roster add manager --json '{"purpose":"Delegate implementation and inspect the result","permission":"read-only"}'
cteam roster edit developer --json '{"reportsTo":"manager"}'
cteam goal 'Have the manager assign the developer a regression test for the reported issue and review the result' --lead coordinator --participants coordinator,manager,developer
```

The CLI and `team_roster` accept a manager name or ID in `reportsTo` and
store the stable ID. Set it to `null` to report directly to the goal lead.
Reassign reports before removing their manager. Each goal keeps its own
reporting tree. The selected lead is the root. Omitted or disabled managers
default to the lead in legacy `team_goal` submissions. Adding a participant keeps existing assignments intact.

For nested teams, the lead briefs managers through actionable messages.
Managers assign deliverables with `create_task`. Members may assign only to
themselves and direct reports. Human controls and flat teams keep their
existing assignment behavior. A worker's result wakes each manager in turn.
The lead can verify only after manager review and captured evidence.
Review turns count against the goal budget. Each participant runs in its own
Codex thread, with the same sandbox and approval rules as other local goals.

**Goals & progress** shows each participant, started turns, task owners and
assigners, current reviewers, and actual workspace paths. Files already live
on the Mac in those folders. A participant without a turn may have a prepared
thread. Historical tasks without a recorded assigner show “unknown”.

### Standalone Mac package

See the [packaging guide](packaging/README.md) to build the compact version.

For a standalone bundle containing `Workspace` and the pinned `runtime`,
open `scripts/Team Dashboard.command` and keep its terminal open. It runs a
foreground service on loopback port 47832 with separate state in
`~/Library/Application Support/codex-teams-standalone`. Run
`"./scripts/Team Dashboard.command" status` from the bundle for this
workspace. Press Control-C in the service terminal to stop. No LaunchAgent,
global MCP registration or CLI replacement is performed. The ordinary
`cteam` command and an existing chat integration still use their original
service. Keep the extracted folder in place to retain the project identity.
The source checkout and npm package alone do not include the standalone
workspace or Codex runtime.

## Cloud or native chat teams (experimental, unreleased)

A separate [native chat workflow](CLOUD.md) uses the active chat's own subagents
in eligible Cloud or local hosts. A real Cloud researcher-to-builder correction
passed 20 tests plus independent lead assertions. The new `cteam native install`
command installs reusable instructions; it does not launch agents or grant host
capabilities. The local persistent runner below remains a separate choice.
Hosted plugin installation and multi-account availability are not yet verified.
The old v0.1.4 release does not contain this feature.

To set up native mode from a reviewed checkout **in the Cloud environment**:

```sh
node scripts/setup-cloud.mjs
```

Then ask the Cloud chat to read the installed `codex-teams-native` skill and use
it for your goal. This setup needs no npm dependencies or separate Codex login.
It reports instruction installation separately from the native tools the chat
must verify. Mac-installed personal skills do not sync into Cloud. See
[Cloud setup, project scope and 24/7 limits](CLOUD.md). Native mode runs within an
active task; an always-running research lab needs separate scheduling and hosting.

## Install the persistent runner

Requires Node **22.22.0 or later**, npm and **Codex CLI exactly 0.163.0**. Node's built-in SQLite may display an experimental warning on Node 22. Existing Codex-managed **ChatGPT login** is required only for model work. There is no API-key/provider fallback, shared account, token copying or credit purchase.

Build the candidate with `npm ci && npm pack` from this checkout. Run `npm run verify:install` before changing an existing installation. For a reviewed local installation:

```sh
npm install -g /absolute/path/to/codex-teams-0.1.5-rc.1.tgz
runtime="$(npm root -g)/codex-teams/runtime"
mkdir -p "$runtime"
npm install --prefix "$runtime" --no-save @openai/codex@0.163.0
"$runtime/node_modules/.bin/codex" --version
"$runtime/node_modules/.bin/codex" login status
cteam verify-install
cteam install --launchagent     # macOS, starts the service at login
cteam doctor
```

Use a user-owned npm prefix. These steps are for a fresh installation. Before
upgrading, inventory and pause existing work, back up state and configuration,
and rehearse migration on an isolated copy. Keep the previous package and
state together for rollback. Avoid opening upgraded stores with an old runner.
Reinstall the private runtime after replacing the package. The installer,
service and doctor prefer `CODEX_BIN`, then the private package runtime, then
`codex` from PATH. This leaves the system CLI unchanged. On other platforms
use `cteam install` followed by `cteam service start`. Restart Codex to refresh
MCP discovery and the global routing skill. If the service is missing, run
`cteam service status` and `cteam service start`. If versions differ, reinstall
the matching MCP and service together. Use `cteam init` only for manual setup.

The dashboard is optional: run `cteam dashboard` only if you want the browser view. If you are not already logged in, use `codex login` with your own supported ChatGPT account before requesting model work.

Credential-free public HTTPS installation, clean-prefix CLI/MCP/dashboard checks and package audits passed. Live Mac acceptance exercised `f596621f41966717e53aac558d4acd044c261e3d`; terminal recovery follow-up `85c6fc4480368f8431001dd432a54461becc54b1` additionally passed the full portable suite and fresh public-archive installation. Existing release tags remain unchanged. See `VALIDATION.md` for artifact/checksum and test boundaries.

Alternatively install the release tarball with `npm install -g /path/to/codex-teams-0.1.5-rc.1.tgz`. From a checkout: `npm ci && npm pack`, then globally install that tarball. The npm registry name `codex-teams` is occupied; do not install the bare package name. The candidate is built from reviewed `main` source; use immutable release archives once a final version is published. Restart Codex after adding the MCP entry/skill. Existing settings and unrelated MCP entries are preserved; either conflicting CLI alias (`cteam` or `codex-teams`) or an unrelated MCP entry named `codex-teams` cause installation to refuse before modifying configuration. Supported Codex registration is validated in a private staging config; only the owned MCP table is merged into the original text, preserving unrelated empty arrays/comments. Concurrent config edits detected before commit cause a safe retry.

For macOS background startup, after the portable steps run:

```sh
cteam service stop
cteam install --launchagent
cteam service status
```

This installs one `~/Library/LaunchAgents/com.codex-teams.service.plist` with absolute Node, script and Codex executable paths. The user LaunchAgent starts at login and keeps the service alive while the Mac is awake. `cteam service stop` bootouts only the owned job so KeepAlive cannot immediately restart it; the plist stays installed. `cteam service start` bootstraps the owned plist when unloaded or kickstarts the owned loaded job without forcing an active service restart. A separately detached instance is shut down before bootstrap to avoid a port conflict. Ownership checks cover a canonical regular plist, the marker, exact label, expected Node runtime/service script and loaded plist path, and reject executable overrides; changed integration paths require reinstalling. Closing the dashboard/chat does not stop work. Sleep/shutdown stops local execution; no Cloud hosting or wake guarantee is implied. Changing Node/package installation paths requires reinstalling the LaunchAgent. LaunchAgent start, stop and restart passed on macOS for this candidate. Verify startup on each new installation.

On the Mac, these are the reversible manual equivalents for the owned integration:

```sh
launchctl bootout "gui/$(id -u)/com.codex-teams.service"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.codex-teams.service.plist"
launchctl kickstart "gui/$(id -u)/com.codex-teams.service"
```

Linux supports the tested detached service and foreground `cteam service start --foreground`. There is no Linux boot integration. **Windows: coming soon.** Installation/service behavior has not been validated and is unsupported for this release. The dashboard binds **127.0.0.1 only**. `dashboard` opens a credential URL fragment locally; treat the printed URL as private. It is removed from the address bar and kept in tab session storage; **Lock** clears it. Do not forward the port or expose it publicly.

## Persistent runner reliability and usability

This update adds strict CLI validation, dashboard draft/retry protection, structured
approvals, filtered/paginated history, goal handoffs, explicit budget extensions,
pinned isolated-worktree baselines, fair scheduling, reusable specifications,
editable/archivable notes, and consistent backup/restore. Native chat mode still
does not promise durable handles across chats. Existing JSON status and notes-list
output remain supported; new paginated operations are explicit.

```sh
cteam doctor --project /path/to/project --json
cteam projects list
cteam status --goal GOAL_ID --format text --watch
cteam conversations --page --goal GOAL_ID --limit 50
cteam conversations --page --goal GOAL_ID --limit 50 --cursor RETURNED_CURSOR
cteam handoff --goal GOAL_ID
cteam goal --text-file /path/to/prompt.txt --preview
cteam goal --stdin --lead developer
cteam goal --spec 'Bug fix' --preview
cteam goal --spec 'Bug fix'
cteam goal budget --goal GOAL_ID --turns 5 --minutes 10
cteam resume --goal GOAL_ID
cteam notes edit NOTE_ID --json '{"title":"Updated decision","body":"Current guidance"}'
cteam notes archive NOTE_ID
cteam notes unarchive NOTE_ID
cteam notes list --search guidance
cteam notes list --page --limit 50
cteam service config --json '{"concurrency":2}'
```

`--file` retains its existing JSON meaning; `--text-file` and `--stdin` read literal
text. Use `--` before literal prompt text that resembles a command or option.
Unknown flags/subcommands and conflicting prompt sources are errors; help never
submits work. The unused `--disabled` option is replaced by `roster disable NAME`.
The dashboard can save specifications and add three starters without replacing
existing entries. Select read-only participants for the read-only review starter;
specifications do not silently change participant permissions.

Goal caps are totals: extending them retains consumed usage and requires a separate
resume. Acceptance-harness goals cannot be extended. Token caps that are already
unlimited cannot be extended. Global concurrency now lives in service state;
the first read migrates the minimum valid existing project setting (two for a new
installation). Project `globalConcurrency` remains readable for compatibility but
subsequent changes use `service config`; `projectConcurrency` remains effective.

New goals record the Git commit available at creation. Isolated writers always
start from that commit, even if root HEAD moves later. With dirty/untracked root
files, use `--baseline HEAD` only after reviewing that isolated worktrees exclude
those files. The dashboard exposes the same explicit choice. Single writers and
read-only participants retain their root-workspace behavior. Handoffs identify
actual workspaces and isolated branches; integration and cleanup remain manual.
Legacy goals require explicit baseline selection before new isolated workspaces.

New human MCP tools are `team_projects`, `team_doctor`, `team_read`,
`team_goal_summary`, `team_handoff`, `team_budget`, `team_note_update`, and
`team_preview`. `team_goal` accepts a named `spec` or a prompt and optional
`baseline:"HEAD"`. `team_read` returns `{items,nextCursor}` for goals, tasks,
conversations, messages, evidence, events, or notes. Cursors are bound to the
project, collection, and filters; reuse the same filters when advancing. Pages
are live views, not immutable snapshots of concurrently edited records.

Doctor performs read-only local setup/version checks and an HTTP health probe.
It does not inspect authentication files, launch teams, or repair settings.
Integration presence is reported separately from transport verification. Review
the exact Codex compatibility requirement before upgrades; executable paths in
installed integrations may require an explicit reinstall after moving Node or
the package. No automatic Codex upgrade is performed.

### Backup, restore, and evidence

```sh
cteam storage
cteam backup --destination /absolute/path/to/new-backup-directory
cteam restore --source /absolute/path/to/backup --destination /absolute/path/to/new-state
# After stopping the old service, use this same override for all clients:
CODEX_TEAMS_DATA=/absolute/path/to/new-state cteam service start
CODEX_TEAMS_DATA=/absolute/path/to/new-state cteam projects list
# Review original project roots and new-state/restored-configs first:
CODEX_TEAMS_DATA=/absolute/path/to/new-state cteam projects activate PROJECT_ID --acknowledge
```

Backup snapshots SQLite WAL state, registry associations, and canonical project
configuration while service writes are serialized. The destination must be new
and outside active state. Only a completed manifest marks a usable backup; an
`INCOMPLETE` directory is not restorable. Restore checks hashes, integrity, schema,
and project associations, writes to a new state directory, and retains originals.
Credentials, source files/worktrees, and Codex-managed threads are **not included**.
Backups contain private conversations, notes, and paths; store them privately.

Restored projects start inactive, with nonterminal goals paused. Activation requires
the original root configuration to match the saved copy, reconciles ambiguous
saved turns into recovery review, and expires old approvals. It does not replay
commands. Review recovery before explicitly resuming goals; restored thread IDs do
not guarantee Codex still has those threads. Moving source roots to different
paths is not supported by this restore command.

Database schema upgrades are ordered and transactional. Opening a project
upgrades its database to version 2 for task assignment and review history.
Back up existing state before upgrading. Version 1 backups can be restored by
this version. Older clients may refuse an upgraded database. Archived notes remain
inspectable with revision history but are excluded from newly assembled prompts.
Recovered command/search evidence is imported only when a durable item/task-attempt
binding exists; legacy unmatched history stays inspection-only. Recovery never
auto-verifies tasks or replays ambiguous deliveries.

Tasks now also support `build` and `typecheck` evidence. A captured successful
`tsc --noEmit`, or a configured `npm|pnpm|yarn|bun run build|typecheck` command,
can meet its matching requirement. Package scripts must invoke a recognized
validator: typechecks use `tsc --noEmit`, `vue-tsc --noEmit`, or `svelte-check`;
builds use emitting `tsc`, `vite|next|astro|nuxt build`, or `webpack`, `rollup`,
`tsup`, or `esbuild`. Arbitrary custom scripts, reporting/config-only commands,
help, dry-run, watch, trivial, and failed commands are rejected. Silent typecheck success is valid. These kinds cannot
satisfy a behavioral-test requirement, and goal-lead verification remains required.

For browser regressions, install development dependencies and provide Chromium at
`/usr/bin/chromium` or set `CHROMIUM_PATH`. The real-browser test skips when no
browser is available; DOM-based interaction tests still run. These tests use
mocked service responses and consume no model turns.

## Use

The CLI and MCP are first-class clients of the same local service. You can configure roles, submit goals, message agents and control work entirely from a terminal or a Codex chat using MCP. A browser is never required. Each participating agent gets its own durable Codex thread for that goal.

For a headless build, choose an existing project directory and add any role names you want. Initialize each project once; skip `cteam init` below if it is already initialized:

```sh
cteam service start
cteam init /absolute/path/to/project
cd /absolute/path/to/project
cteam roster add design-lead --json '{"purpose":"Plan and verify the build","instructions":"Break the goal into owned tasks. Inspect the builder workspace and captured tests before verifying completion.","model":"gpt-6.1-sol","permission":"read-only"}'
cteam roster add source-scout --json '{"purpose":"Research the project","instructions":"Inspect relevant project sources and directly message concrete findings to builder.","model":"gpt-6.1-sol","permission":"read-only"}'
cteam roster add builder --json '{"purpose":"Implement and test","instructions":"Implement assigned tasks, run focused tests and report captured evidence to design-lead.","model":"gpt-6.1-sol","permission":"inherit"}'
cteam goal 'Build the requested feature, add edge-case tests and have the lead verify the result' --lead design-lead --participants design-lead,source-scout,builder
```

Copy the returned goal `id` into `GOAL_ID` below. Only the selected participants join this goal; the starter roster remains available for other work. Model work uses your existing Codex-managed ChatGPT login.

```sh
cteam message source-scout --goal GOAL_ID --body 'Inspect the relevant interfaces and send findings directly to builder'
cteam status
```

The service is detached by default. CLI commands return while agents work; exiting the CLI terminal does not stop that service while the host is awake. Use goal controls when needed, and `service stop` to stop the local daemon:

```sh
cteam pause --goal GOAL_ID
cteam resume --goal GOAL_ID
cteam stop --goal GOAL_ID
cteam service stop
```

Ordinary Codex requests never start teams automatically. Ask explicitly for team execution. Normal MCP tools require the calling chat's `cwd` or an explicit `project`; they never infer the daemon's cwd. Service-backed goal, roster, task, history and approval operations require the persistent service. Help, init, installation, native commands, local doctor checks and restore do not need an existing service; self-test and verify-install manage their own isolated checks. CLI finds the nearest `.codex-teams/team.json`; `--project /path/or/registered-id` overrides. Created worktree aliases resolve to the owning project.

```sh
cd /path/to/project
cteam roster list
cteam roster add editor --json '{"purpose":"Review clarity","instructions":"Inspect and message findings","permission":"read-only","model":"gpt-6.1-sol"}'
cteam roster edit editor --json '{"name":"clarity reviewer","instructions":"Check acceptance criteria"}'
cteam roster model 'clarity reviewer' --model gpt-6.1-sol
cteam roster model 'clarity reviewer' --model inherit
cteam roster disable 'clarity reviewer'
cteam roster remove 'clarity reviewer'
cteam config get
cteam config set --file /path/to/team.json
cteam goal 'Implement the feature and test its edge cases' --lead developer --participants developer,researcher
cteam status
cteam message researcher --goal GOAL_ID --body 'Investigate the parser; send findings directly to developer'
cteam message developer --body 'A standalone assignment with its own fresh goal'
cteam message developer --goal GOAL_ID --body 'FYI: preserve compatibility' --informational
cteam tasks list
cteam tasks create --goal GOAL_ID --json '{"title":"Investigate","owner":"researcher","criteria":"Concrete source findings","evidenceType":"research"}'
cteam notes add --json '{"goalId":"GOAL_ID","title":"Decision","body":"Reusable project knowledge"}'
cteam conversations --search parser
cteam conversations --sync --search parser
cteam participant editor --goal GOAL_ID
cteam reopen GOAL_ID --prompt 'Continue from the original conversation and inspect current state'
cteam interrupt --goal GOAL_ID --agent developer
cteam pause --goal GOAL_ID
cteam resume --goal GOAL_ID
cteam stop --goal GOAL_ID
cteam pause                 # all work in this project
cteam resume
cteam approvals
cteam approvals resolve APPROVAL_ID --json '{"decision":"decline"}'
```

The dashboard supports the same roster/configuration/specification edits, participants/lead selection, goals, messages, conversations, tasks/dependencies, evidence, notes, limits/usage, activity, interruption, goal/project controls and human approval responses. The dashboard can create tasks, request corrections and verify captured evidence as the goal lead, and displays criteria, dependencies and ownership. Save reusable goals in canonical JSON `specifications: [{"name":"…","prompt":"…","criteria":"…"}]`.

Human MCP exposes 26 tools: `team_run`, `team_initialize`, `team_goal`, `team_message`, `team_status`, `team_control`, `team_interrupt`, `team_config`, `team_roster`, `team_reopen`, `team_add_participant`, `team_tasks`, `team_notes`, `team_conversations`, `team_approvals`, `team_recovery`, `team_service`, `team_dashboard`, `team_projects`, `team_doctor`, `team_read`, `team_goal_summary`, `team_handoff`, `team_budget`, `team_note_update`, and `team_preview`. Member MCP exposes only scoped status, task creation/claim/revision/verification, messages, notes and completion; identity is bound to service credentials. Members cannot approve human requests. Inherited MCP servers are disabled per member thread; their on-disk settings are preserved.

## Configuration, permissions and evidence

`.codex-teams/team.json` is validated canonical JSON. Agent names/purposes/instructions are arbitrary, stable IDs survive renames, `enabled:false` keeps an agent out of future goals, and missing/null `model` inherits `defaultModel` (`gpt-6.1-sol` initially). Explicit agent models override it. Active goal snapshots stay unchanged by roster/model edits. Starter lead/researcher have explicit `permission:"read-only"`; developer has `"inherit"`. Permission follows this editable field, never a role name. Other Codex permissions/approval settings and managed restrictions remain inherited. API keys are removed from child environment; `account/read` must confirm ChatGPT before every model turn, and provider/model fallback is rejected.

One writer uses the original project workspace. If a goal has multiple writable participants, each new writable participant gets a Git worktree/branch under the state directory. Git must support worktrees and the project needs a commit. The dashboard/status shows every participant workspace; the lead must inspect/test the actual developer workspace. **No automatic merge or worktree deletion** occurs. Integrate reviewed branches yourself, preserving dirty/unrelated work. Adding an agent to a goal updates that goal's roster snapshot and initializes a thread without running a model turn; missing login leaves explicit thread initialization blocked.

Messages persist before dispatch; actionable messages wake idle recipients and queue behind active turns. Informational messages are included in the recipient's next real prompt and never cause acknowledgment loops. Ready owned tasks dispatch after dependencies are verified. One turn runs per participant. Idempotency keys bind message scope/sender/payload; claims bind task/agent/attempt. Goals have turn/time/token caps, global/project concurrency, approval-aware active-time accounting, inactivity and repeated-exchange blocking. Time/token caps interrupt active work; turn caps allow the last permitted turn to finish and block the next. Reported tokens are advisory; money/cost is **unknown**.

Implementation tasks default to `evidenceType:"test"`: captured successful supported test commands need a positive passing test summary. Run commands separately (`npm test`, `node --test`, `pytest`, `cargo test`, `go test`, supported common JS runners); shell pipelines, comments, substitutions, compound commands and help/version/dry-run output are rejected as completion evidence. Research tasks use `evidenceType:"research"` with captured source-reading commands or nonempty actual returned search results containing sources and substantive text. Final model text and trivial `true`/`echo` do not satisfy evidence. Evidence binds to the current task attempt; corrections invalidate prior-attempt verification. The selected lead must inspect applicability and call verification. This is an audit gate, not a proof that arbitrary code/tests are correct or a security boundary against a malicious same-user model.

## Approvals and recovery

Approvals are human-only and method-aware. Command/file responses use `{"decision":"accept|decline|cancel"}`. Permissions use `{"permissions":{},"scope":"turn"}` (only requested subsets can be granted); input requests use `{"answers":{"question-id":{"answers":["text"]}}}`; elicitation uses `{"action":"decline","content":null,"_meta":null}`. Inspect full request parameters before responding. Unsupported request methods fail closed. Unanswered requests remain blocked; restarted/interrupted requests expire.

Restart marks running/dispatching/starting ambiguities as **recovery_review** and blocks scheduling. No ambiguous side effect, dispatching message or claimed task is blindly repeated. To reconcile:

```sh
cteam recovery inspect --goal GOAL_ID
# Inspect authoritative paginated Codex history, files, Git diff, task state and effects.
cteam recovery acknowledge --goal GOAL_ID --acknowledge-side-effects
# Create an explicit fresh message or revise a task after inspecting effects:
cteam tasks revise TASK_ID --json '{"instructions":"Continue only the remaining work"}'
cteam resume --goal GOAL_ID
```

Acknowledgement never retries held ambiguous deliveries/tasks. Known pre-dispatch cancellations restore only their exact queued message/task. Reopening completed goals reuses their original threads; new goals create fresh threads and receive saved notes with origin-goal references, not entire old transcripts. Conversation search uses persisted authoritative item/turn events; `--sync` explicitly hydrates paginated Codex history after login.

## Self-test and uninstall

```sh
cteam self-test             # isolated auth-blocked transport/version probe; zero model turns
cteam self-test --live      # your own logged-in machine ONLY; <=12 turns /15 wall minutes
```

The live command creates a disposable dependency-free Git project, submits the slugify goal through the CLI/service path, requires researcher→developer messaging, implementation/tests, captured evidence and lead verification, then independently checks the output. It writes a bounded report and preserves the disposable project for inspection. It refuses platform-managed Cloud authentication. A pending/blocked result is reported honestly; no API-key fallback is offered. Cloud used no model turns. Consumer acceptance across all attempts used **10 aggregate model turns /403.666 seconds**, including the earlier failed1-turn attempt, successful5-turn v0.1.2 rerun and successful4-turn v0.1.3 QA, within the shared12-turn/15-minute budget. No further acceptance turns are needed. An internal harness can request a strictly smaller allowance; no CLI budget-widening flags are exposed.

```sh
cteam service stop
cteam uninstall
npm uninstall -g codex-teams
```

`service stop` unloads the owned LaunchAgent and also shuts down any separately detached service. `service start` reverses that stop without rewriting configuration. Uninstall bootouts/removes only the owned LaunchAgent, both matching CLI symlinks, usage skill and matching MCP entry. Codex configuration is backed up before MCP edits. All project JSON, state databases, histories, notes, credentials and Git worktrees are preserved. Restart Codex to remove cached tools. No automatic purge exists. Optional state location override: `CODEX_TEAMS_DATA`; port override: `CODEX_TEAMS_PORT`; executable override: `CODEX_BIN`. Use consistent overrides when installing/starting/calling clients. Default state is `~/Library/Application Support/codex-teams` on macOS and `$XDG_STATE_HOME/codex-teams` or `~/.local/state/codex-teams` on Linux.

For source checks: `npm ci`, `npm run check`, `npm test`, `npm audit`, `npm pack --dry-run`. See `SECURITY.md` and `PROTOCOL.md`.
