# Terminal Monitor API

## Local Docker bootstrap

The Compose service publishes `127.0.0.1:4310` only. It sets
`DOCKER_LOCAL_SETUP=1` because Docker forwards host-loopback requests from a
bridge address. This opt-in permits initial `/api/setup` from the exact
`PUBLIC_ORIGIN` host only when that origin names `localhost` or `127.0.0.1`.
Host/Origin checks, rejection of forwarded client headers, and `allowSetup:false`
still apply. Native launches retain loopback-only bootstrap without this flag.
Do not enable this flag with a publicly published container port.

Folder selection uses the authenticated `/api/directories` web browser on all
clients, including remote Windows desktops and Linux containers.
Paths are paths inside the selected execution host; host files need an explicit
mount or an SSH connection to that host.

## Server selection

Server management always belongs to the local administration service and requires
its normal login, Host/Origin and configured client checks. `GET /api/servers` returns
registered machines; fresh installations start empty. `POST /api/servers/local`
registers the local host (201, idempotent), and `DELETE /api/servers/local` removes
its registration without deleting workspace data. `POST /api/servers` creates
`{name, host, username?, port?, authMethod: "key"|"password", identityFile?, password?, appPath, proxy?, proxyPassword?}` (201);
`PUT /api/servers/:id` updates the same fields and `DELETE` removes a profile,
without deleting files or stopping native jobs on that machine. Credentials and
SSH process output are never returned. `POST /api/servers/:id/check` verifies the
connection and reports machine metadata (200), or a sanitized error (502).

`POST /api/servers/identity-file/select` accepts `{path?}` and opens the native macOS file chooser on the local administration machine, even when a remote server is selected. Returns `{path}` (200) for a regular file, `{cancelled:true}` (200) on cancel, or `{error}` (400) when unavailable. Requires login and an allowed Origin. The chooser returns only the canonical file path; it never reads or returns private key bytes.

Operational API calls select a saved server with `X-Harbor-Server: <id>`; omitted
or `local` keeps existing behavior. Terminal and team-live WebSockets select the
same server with `?serverId=<id>`. Unknown servers fail 404 and failed SSH
connections fail 502, with no fallback to the local machine. Login/logout and
server management remain local. Each machine owns its accounts, files, sessions
and team state. Switching the UI only disconnects viewers.

`GET /api/overview` includes `monitoring: {observedAt,cpu,memory,disk}` for the selected machine, with the same authentication and SSH routing. CPU exposes `usedPercent` (0–100, averaged across logical cores over a 200 ms sample), `cores` and `model`. Memory exposes `totalBytes`, `usedBytes`, `availableBytes` and `usedPercent`; used RAM is OS total minus free RAM and may include caches. Disk exposes the same capacity fields plus `path`, using the filesystem containing the server's default working directory. Unavailable measurements are omitted/null instead of reported as zero. Concurrent sampling is shared and results are cached for one second. The Server screen refreshes through the existing 10-second overview poll and shows the sample time.

SSH uses the administration machine's SSH key/agent, strict known-host checks,
and the selected user's installed Agent Harbor directory (`appPath`). The remote
companion exposes its HTTP listener only on loopback and bridges authenticated
API/WebSocket traffic over SSH stdio. Closing it stops its web listener and
revokes its temporary login; detached tmux/native agent jobs remain on that host.

## Agent connection modes

Named account creation additionally accepts `connectionMode: "cli"|"api"`,
`authMode: "cli"|"api-key"`, write-only `apiKey`, and `model` for direct API.
Direct API requires a key and explicit model; default/shared CLI profiles stay
unchanged. Keys live in private 0600 profile files and are omitted from API
responses, process arguments, job metadata and source control. Account snapshots
include mode, model and `apiKeyConfigured`. PUT `/api/accounts/:id/connection`
rotates a key/model of a named key profile (409 while its terminal/team is active).
Check explicitly validates the key through the provider's model-list endpoint;
normal polling reports saved-key state without repeated provider requests.

CLI key mode retains the native coding CLI. Direct API uses OpenAI Chat
Completions, Anthropic Messages or Gemini GenerateContent without that CLI.
It retains a private conversation per member and bounded read/list/write tools
inside the chosen workspace (coordinator read-only). Configured rules/skills directories provide additional read-only resources. Direct API does not execute shell commands or load
native CLI plugins; choose CLI for those capabilities. Team members can mix
these connection modes. A normal terminal for a direct API account opens a
persistent API conversation with the selected model. Provider subscription quotas
do not describe API billing; existing API cost fields remain manually reported.

Single administrator; all terminal operations run as the Mac user running the service.
JSON requests and responses. Errors use `{ "error": "message" }`.
Mutating requests and WebSocket upgrades require an exact allowed Origin.
Authentication uses an opaque, HttpOnly, SameSite=Strict cookie, expiring after 12 hours.
The default listener binds to loopback. Deployments can set `HOST`, `PORT`,
`PUBLIC_ORIGIN`, TLS paths, and `ALLOWED_CLIENT_CIDRS` in an external service
definition; see [network configuration](network-access.md). HTTP and WebSocket
source restrictions use the actual socket IP, ignoring forwarded IP headers.
Disallowed peers receive 403 before login/static/API handling.
An optional second listener on `127.0.0.1`, enabled by `LOCAL_PORT`, permits local owner administration;
the exception requires both loopback socket addresses and that listener's actual
local port, not request headers. The main listener does not inherit this exception.

| Method | Path | Access | Contract |
| --- | --- | --- | --- |
| GET | /api/auth | Public | `{ configured, authenticated, setupAllowed, username? }` |
| POST | /api/setup | Unconfigured, loopback only | `{ username, password }`, creates sole admin and logs in; 403 remotely, 409 once configured |
| POST | /api/login | Public, rate limited | `{ username, password }`; 401 on invalid credentials |
| POST | /api/logout | Authenticated | Revokes cookie and its open terminals |
| GET | /api/overview | Authenticated | Managed sessions, discovered external processes, installed providers, host/workspace |
| GET | /api/directories?path=... | Authenticated | Lists Mac subdirectories only; defaults to the Mac user's home. Returns `{ path, parent, directories: [{ name, path }] }` with canonical current path. Absolute paths required; 400 for invalid input, 404 if missing, 403 if inaccessible |
| POST | /api/sessions | Authenticated | `{ name, provider, cwd, accountId? }`; provider one of codex, claude, gemini, shell. Account must match provider; omitted selects existing Mac account. Returns created session, 201 |
| GET | /api/accounts | Authenticated | Default Mac accounts and isolated named profiles; credential-presence status only, no tokens or passwords |
| POST | /api/accounts | Authenticated | `{ name, provider }`, creates an isolated profile, 201. Optional `resources` has the same fields as the resources endpoint. `gemini` launches Antigravity CLI |
| PUT | /api/accounts/:id/resources | Authenticated | Private profile settings `{ skillsPaths?, sharedCodexPath?, sharedClaudePath?, sharedGeminiPath? }`. Use absolute paths on the host. `skillsPaths` accepts resource directories and one optional Markdown file. The file is imported once and its saved path becomes `<profile>/agent.md`. Empty paths clear selections. Busy profiles return 409 |
| POST | /api/accounts/:id/check | Authenticated | Refresh local login status; Antigravity uses `agy login --status`; no model requests |
| POST | /api/accounts/:id/login | Authenticated | Opens a persistent login terminal, returns session, 201. Existing running sessions for the account block reauthentication (409). Codex uses device auth; Claude uses its interactive flow and Antigravity runs `agy login --no-browser` |
| POST | /api/accounts/:id/logout | Authenticated | Requires `{ confirmed: true }`. Blocks running sessions (409). Calls the provider logout command, including `agy logout` for Antigravity. Never logs out other profiles |
| DELETE | /api/sessions/:id | Authenticated | Stops this managed tmux session and removes metadata; 404 for unknown id |
| GET | /api/sessions/:id/history | Authenticated | Saved terminal output `{output}` for an ordinary terminal; 404 for unknown/Team id |
| POST | /api/sessions/:id/hibernate | Authenticated, Origin checked | Hibernates an idle ordinary terminal immediately, preserving its ID/history/attachments; 409 for busy/unknown state or ready queued work; sends the usual lifecycle event and revokes session sudo |
| POST | /api/sessions/:id/resume | Authenticated, Origin checked | Explicitly resumes a hibernated ordinary terminal with its existing ID; validates account and running-session limits |
| GET | /api/usage | Authenticated | Per-account quota snapshots and token metrics with accountId/name, source and observation time; missing values are null |
| PUT | /api/usage/:provider | Authenticated | Manual report `{ accountId?, remainingPercent, resetAt, apiCostUsd, apiBudgetUsd }`; account must match provider, nullable values, source always manual |
| WS | /terminal/:id | Authenticated, Origin checked | Client `{ type: "input", data }` or `{ type: "resize", cols, rows }`; server `{ type: "output", data }` or `{ type: "exit" }` |

Terminal disconnect only detaches the tmux client. Service restarts preserve tmux
agents and persisted metadata. Machine reboots do not preserve processes. External
processes are discovery only, without a fabricated attach capability. No arbitrary
executable or shell fragment is accepted by the session creation API.

The UI calls the idle resource-release operation and its `hibernated` state **Pause session**. It saves terminal output and native conversation metadata, then closes the tmux session and CLI process to free RAM. API/status identifiers remain compatible.

Ordinary Terminal Agent/Shell sessions hibernate after 15 verified idle minutes
and are removed like Stop session after 24 idle hours. Team/authentication
terminals are excluded. Overview may report `status:"hibernated"`, `canResume`
and `lastActiveAt`; WebSocket emits `{type:"lifecycle",action:"hibernate"|"remove"}`
before closing the viewer. Viewing history never wakes a process. Unknown or busy
provider states remain running. See [terminal hibernation](terminal-hibernation.md)
for restoration semantics and provider requirements.

Usage is account-level, not a per-terminal allowance. Codex snapshots come from
local CLI JSONL logs (version-dependent). Manual quota/cost/budget reports are
labelled as such. Local token totals are not treated as provider billing.

Login metadata is local CLI status, not proof of a valid/unexpired remote
subscription. Named profiles isolate provider configuration through CODEX_HOME,
CLAUDE_CONFIG_DIR and the private Antigravity home with file-based token storage. Authentication secrets remain with the CLI;
no credential file contents are returned. Default profiles intentionally share
Mac credentials. Auth terminals preserve their final output after CLI exit.

## Agent folder library and team runs (Codex)

All routes use the existing administrator cookie, Origin and VPN gate.

- GET /api/agents: { path, coordinationPrompt, coordinationRules: { en, vi }, agents, errors }. Scans direct child folders only. Each needs agent.md (role instructions, at most 64 KiB) and config.json with { accountId, model, effort?, skillsPaths? } (legacy skillsPath also accepted). Codex, Claude and Gemini accounts; skillsPath is an absolute existing resource directory, or empty for no shared rules/skills. Existing skillsPaths/skillsPath fields and endpoints retain their names for compatibility; directories may contain rules, skills, or both. Invalid folders produce errors without preventing other agents loading. Account references contain no credentials.
- GET /api/accounts/:id/models: supported models, efforts, current model/effort and revision for Codex, Claude and Antigravity. Optional ?model inspects model-specific Antigravity efforts. API profiles return custom model entry; Claude falls back to native model/alias entry if catalog discovery is unavailable.
- PUT /api/accounts/:id/model-settings: { revision, model, effort }. Validates supported choices, rejects stale revisions with 409, and preserves credentials. Codex CLI saves config.toml; Claude/Antigravity preferences persist in Harbor and apply to new/restored individual terminals. Antigravity Team and Account settings use the same original profile selection; existing team conversations retain their snapshots. Requires login and allowed Origin.
- GET /api/agents/:id/models: Codex returns its account-scoped model catalog; Claude returns its member account’s CLI model catalog with per-model efforts; if discovery is unavailable, it falls back to { models: [], custom: true, efforts, warning } for native model-name entry. Antigravity returns the original account’s supported models and model-specific efforts via ACP metadata (no model prompt). Optional ?model selects which model’s efforts to inspect. 404 unknown agent, 409 expired original authentication, 503 unavailable catalog.
- PUT /api/agents/:id: { revision, model, effort, instructions }. Saves model and nullable effort in config.json and exact UTF-8 instructions in agent.md (nonblank, at most 64 KiB), preserving other config fields and permissions. Requires current revision from GET /api/agents; 409 for a stale revision, 404 unknown agent, 400 invalid data/save failure. A changed Codex model/effort pair must appear in the selected account's catalog. Antigravity model/effort updates the original account selection and synchronizes both views. Its revision includes the shared selection, so stale edits return 409; failed shared saves restore role/config files. Changed Claude model/effort selections are checked against that member’s catalog, with native model-name entry and provider effort validation when discovery is unavailable. Unchanged selections allow role editing even if catalog discovery is unavailable. Both files are staged before saving and restored if a later write fails. Existing team runs keep their snapshot. GET /api/agents includes each agent's nullable effort and revision.
- PUT /api/agent-library: { path, coordinationPrompt? }. Saves an absolute existing library directory and optional legacy library default; 400 for invalid input.
- PUT /api/agent-library/skills: { paths?: string[], provider?: "codex" | "claude" | "gemini", sharedCodexPath?: string, sharedClaudePath?: string, sharedGeminiPath?: string }, with legacy { path } accepted. The provider filter restricts writes to matching agents in the selected team; a named shared source only applies to its own provider. A filtered request rejects other provider source fields. Omitted paths preserve rules/skills; [] clears them. An unfiltered skills update also saves the shared rules/skills directories by canonical team-library path, independently of current membership. GET /api/agents keeps this saved list when members are added; each member receives these directories in addition to its own configured rules/skills. Linked source profiles are not rewritten just by adding them. A failed metadata save rolls back the agent configuration writes. Source paths must be existing absolute directories; an empty source disables sharing, and an omitted source is preserved. At least one skills/source field is required. Writes are staged and rolled back on failure; invalid input or no matching agents returns 400. GET /api/agents returns each agent's matching source and the common source per provider, with defaultSharedCodexPath/defaultSharedClaudePath/defaultSharedGeminiPath. The updated count refers to matching agents. CLI sessions share only provider-specific resource assets and instructions; authentication, settings and history stay private. Existing sessions retain their configuration.
- Team skill removal: PUT /api/agent-library/skills?teamId=... with only { removePath }. Removes that saved absolute path from the team-wide selection immediately. An already-absent path is a no-op. Unfiltered bulk { paths } and single-path removal preserve each agent's personal selection; [] clears only team rules/skills.
- GET /api/agents?teamId=... returns team skillsPaths and, for each agent, personalSkillsPaths, skillsRevision, and the deduplicated effective skillsPaths. PUT /api/agents/:id/skills?teamId=... with { paths, revision } replaces the selected agent's personal directories for this team only. Use the current skillsRevision; stale revisions return 409, unknown agents 404, and invalid inputs 400. Up to 32 existing absolute directories; duplicate spellings resolve to one path. [] clears only the personal selection. Existing runs keep their snapshot; new sessions use the new effective list.
- Agent configuration supports `accessMode: "default" | "full-access" | "ask-leader"` in GET /api/agents and PUT /api/agents/:id. Omission on update preserves the current value; missing legacy values use default. Unknown modes return 400, and the existing revision guard applies. Team copies inherit the setting; new runs snapshot it, while saved runs retain their original permissions. Full access disables native CLI approval/sandbox restrictions where supported. Ordinary full CLI access remains per-agent even if Leader sudo is enabled. Only the configured Leader receives the session sudo environment, and the native broker validates the kernel peer PID and the actual managed Leader process ancestry; Worker possession of a copied token does not authorize a sudo request. Full CLI access is still a trust decision for the shared OS account, not a separate OS-user sandbox. Workers on Default or Ask leader send native permission requests and direct API file writes to a leader review session. Ask leader uses a stricter tool policy where the CLI supports it. A decision covers the specific action or turn, and errors or timeouts deny the request. The configured leader reviews these approvals directly in full-server sessions. Request and decision events are recorded in the team transcript. API agents retain their existing workspace tools and do not gain shell support.
- **Agent.md import:** `POST /api/agents/:id/import-markdown?teamId=...` takes `{path}` for an explicitly selected absolute regular Markdown file on the selected execution host and returns `{name,instructions}`. Only .md/.markdown, valid nonempty UTF-8 up to 64 KiB; final-file symlinks are refused. Authenticated read-only preview, no caching, no writes. Saving uses the existing revision-checked agent update endpoint. Device-file imports stay local in the editor until that save.
- Private profiles receive real resource copies on creation, save, launch and every 15 minutes while the server runs. Codex and Claude use `skills/`, `rules/`, `agents/` and `AGENTS.md` or `CLAUDE.md`. Antigravity uses `.gemini/config/{skills,rules,agents}` and `.gemini/GEMINI.md`. Team role imports and editor saves use the private copy, not the original import path. Native CLI prompts omit resource paths. Direct API agents use resource IDs for read-only tool calls. Restart the CLI session to reload cached instructions.
- **Session member policy:** `POST /api/team-runs` and `PUT /api/team-runs/:id/configuration` accept optional `memberSettings` keyed by selected session member IDs, with `timeoutSeconds` (integer 1–86400; legacy/default 1800) and `accessMode`. Configuration GET exposes a sanitized `members` snapshot. The live `PUT /api/team-runs/:id/leader-subagents` also accepts `agentIds` (a subset, still 2–10 including the leader), `memberSettings`, and `memberRevision` matching the configuration revision. Changes apply to the next request without interrupting active work; library roles and credentials are unchanged. Native CLI and direct API turns have per-agent deadlines. Team steer delivers to a supported unambiguous live Codex turn; unsupported or ambiguous delivery is retained for the next coordination turn, with explicit status in the transcript.
- POST /api/team-runs: { name, cwd, prompt, coordinationPrompt, leaderId, agentIds }. Selects two to ten distinct agent folders; leaderId must be selected. Reads fresh config/role files and snapshots them privately. The compatibility wire key coordinationPrompt contains the session-specific shared coordination rule; it never overwrites another session or the library default. New dialogs select the bundled English or Vietnamese Markdown matching the UI language. Returns { session, run }, 201. 409 if a member account is authenticating or 32 sessions are running; 400 for invalid files/input.
- GET /api/team-runs: saved run metadata with status; completed/failed/stopped records remain after terminal removal.
- GET /api/team-runs/:sessionId: persisted metadata and { status, messages, result?, error? }; 404 unknown run.

Detailed runs additionally expose monotonically increasing `revision`, observed
`runnerPid`, and `activity: { agentId, phase, startedAt } | null` while processing
a turn. Native `agentSessions` include observed `command` and `transport` when
their connection was launched by the updated runner. Older saved runs can omit
these fields; reading the diagram never restarts a runner to populate them.

`/team-runs/:sessionId` is a read-only WebSocket notification channel, separate
from the HTTP `/api` routes. It uses the same authenticated cookie, exact
Host/Origin and socket-source VPN guards as terminal sockets. Unknown or
unrestorable runs return 404, and a run is limited to eight viewers. Atomic state
changes emit `{ "type": "team-changed" }`; the client then fetches the normal
authenticated detail endpoint. Client application messages close the channel
with 1008. Logout/session expiry closes it; closing a viewer does not stop team
processes. The UI reconciles every two seconds and reconnects after interruption.
Full shared assignment/reply text is available after each turn completes, not
private chain-of-thought or an in-progress model token stream.

A run executes in its own tmux session. The leader delegates one task at a time, sees worker replies and can request revisions before final synthesis. Maximum 12 delegations, then one mandatory synthesis. Agents share the transcript and working directory. Codex uses read-only or workspace-write sandboxes for restricted agents and requests approval for protected worker actions. Claude uses bidirectional stream JSON with plan and Read/Glob/Grep for the restricted coordinator, and routes worker permission requests through stdio; result frames carry schema decisions. Gemini uses persistent ACP sessions with plan/auto_edit modes and streamed agent text. Codex uses a persistent App Server thread per member. Each native transport uses its provider’s configured permission mode. Model, optional provider-supported effort and scoped account come from each folder config. Selected skillsPaths represent rules/skills resource directories; recognized rule references and shared guidance are included in the initial role prompt. Selecting a generic resource directory does not grant additional command permissions. Later turns deliver only new shared messages and the current task/assignment; native sessions retain their own prior turns and tool context. For Codex members only, at new-session start shared plugin/cache, marketplace snapshots, skills and rules are linked into the private Codex profile; enabled plugin/marketplace allowlisted settings are passed as TOML CLI overrides. Private auth, config, MCP credentials and sessions are not sourced from the shared directory. A private managed-link ledger supports switching/disabling sources while preserving preexisting private files. Linked resource content remains live. Desktop-only plugins/tools and provider-specific plugin authorization are not transferred automatically.

Closing the browser or restarting the web backend preserves execution. DELETE /api/sessions/:id stops the runner and all native CLI processes, including idle members; saved transcripts survive. No unrelated terminals or their history are injected into a team.

## Persistent teams and folder-based profiles

- POST /api/directories: { parent, name } creates one new folder (0700) under an existing absolute parent. Rejects traversal/separators and existing targets.
- POST /api/accounts additionally accepts path: an empty, separate profile folder (or a new child of an existing parent). Default profile directories, their children, and existing profiles are rejected. GET accounts returns each profile path.
- GET /api/accounts/:id/login-command returns { command, path, provider } for a named profile. The generated shell command sets provider-scoped environment variables only for that invocation and contains no credentials. Default Mac profiles are rejected.
- GET /api/teams lists registered real team folders and the existing legacy library.
- PUT /api/teams/:id: { name }. Renames the team (200) with a trimmed name of 1–80 characters; invalid names return 400 and unknown IDs return 404. Persists registry and saved team.json names across restart/reimport; folder paths, members, accounts and existing run snapshots are unchanged. Requires login and an allowed Origin.
- DELETE /api/teams/:id removes the selected team/folder from the registry (200; unknown id 404). It archives team clones and deletes verified application-owned clone folders. Original accounts and saved runs are preserved. Stop active sessions first. Requires login and an allowed Origin.
- POST /api/teams/:id/members: { accountIds }. Adds 1–10 distinct existing accounts to the selected team (200). Saved teams accept Codex, Claude and Gemini accounts and have at most ten members; already included source/member accounts return 409. Codex/Claude members receive independent copies. Antigravity links to its original profile and returns 409 if another team holds it. Existing members, source profiles and saved/running job snapshots are unchanged. Failed copies roll back new account rows, directories and the manifest. Opened profile libraries/legacy views instead store additional account references, preserving native folder locations; these additions survive restart and reimport. Unknown team 404, invalid/unsupported/oversized input 400, authenticating source accounts 409. Requires login and an allowed Origin.
- DELETE /api/teams/:id/members/:agentId removes one displayed agent from the selected team (200); encode the folder agent ID in the URL. Owned clone folders are deleted; linked originals are detached without deleting their profiles. Applies to saved teams, imported profiles and legacy libraries; unknown team/agent returns 404, stale saved membership returns 409, and save failures return 400 with membership rolled back. Teams may have zero or one remaining members, but starting a new run still requires two to ten. Removed agents stay excluded after restart/reimport; use the existing add-members action to add an account again. New copied members use an unoccupied folder so removed profile directories are retained. Shared skill selections remain intact. Requires login and an allowed Origin.
- POST /api/teams: { name, path, accountIds }. Select 2–10 accounts and an empty folder. Creates team.json plus role/config metadata per member. Codex and Claude receive private auth/ profile copies. Antigravity links directly to the original account, including Keychain authentication; it creates no credential clone and shares the account model/effort selection (or original API model). Each original Antigravity profile is reserved for one team until removed, with 409 for cross-team reuse. No credentials are returned.
- POST /api/teams/import: { path } opens a native Codex/Claude/Gemini profile folder or a parent containing profiles, without requiring team.json, agent.md or config.json. Native profiles are registered by their existing paths; credentials are not rewritten or returned. The result has profileLibrary:true. Metadata is generated only when saving edits/skills or starting a run. Existing saved team.json folders remain supported and their member paths are validated. Reimport of the same team remains supported; importing an Antigravity original already held by another team returns 409.
- GET /api/agents?teamId=... and existing agent model/edit/shared-skill routes accept teamId to target that team's agents. Without teamId, the legacy library remains supported.
- POST /api/team-runs accepts teamId and selected agentIds. The runner remains alive with status idle after each response, keeping the shared conversation. Each member also keeps its CLI connection and native session alive. Detailed run state includes agentSessions: [{ id, provider, sessionId, pid, status }], with status not-started/running/ready/saved/stopped. Native IDs, context-seeding state and per-member shared-message cursors persist privately in agent-sessions.json. Reconnect uses thread/resume, Claude --resume or ACP session/load; unavailable native history fails without silently starting a replacement. Older idle runners upgrade on open/follow-up, bootstrapping their saved transcript once; active legacy requests are not interrupted. Account login/logout is blocked while a team keeps the account active, including idle time; checks/usage remain available.
- POST /api/team-runs/:id/resume: opens or restores the terminal without running a model request or replaying the initial prompt; returns { session }. Restores the existing transcript even if the old terminal metadata was deleted.
- POST /api/team-runs/:id/pause and /continue return 202 `{run}`. New `promptControlsVersion: 1` runners interrupt active native/API turns and retain conversations; Continue submits queued work or a continuation request. Pausing does not roll back completed tool side effects. Legacy active runners retain their turn-boundary pause. Unknown runs return 404 and stopped runs return 409. Pause state survives a web-service restart; stopping the terminal ends the runner.
- POST /api/team-runs/:id/messages: { prompt }. Queues the next user turn; 409 while busy or a turn is already queued. Restarts a completed old runner in its existing managed terminal if necessary, preserving history. 410 only if the saved job snapshot is missing. If the terminal was deleted, creates a fresh terminal for the same saved conversation. The conversation sessionId stays stable; terminalId identifies its current terminal. Browser disconnects and web-service restarts preserve execution and queued input. Terminal input also accepts a new line while idle.

Follow-up tasks use the saved member/model/effort/auth snapshot of the session. Changing a team template affects new sessions. Existing completed results remain readable; explicit deletion of a terminal stops execution. All routes retain administrator, Origin and VPN protections.

## Logout and profile removal

Successful logout of a named profile archives it automatically: GET /api/accounts excludes it, while its folder, usage data and references in saved teams/conversations remain. Default Mac profiles remain visible. Archive does not delete provider files beyond the official CLI logout itself.
Removing a named profile also archives its descendant clones and detaches all affected profiles from every registered team/library, deleting verified application-created profile directories after commit. Pre-existing directories and saved team conversation snapshots are retained. Only the selected profile runs its provider logout command. Any running/idle/paused team or terminal, including a descendant clone or unknown session status, blocks logout with 409. The entire affected family is locked during logout. Team manifests, membership exclusions and archive metadata are committed together, with manifest rollback on save failure. Previously archived profiles are reconciled once using a persisted completion marker; explicitly restored profiles are not repeatedly removed. GET /api/accounts reports family busy state, and active/archived account lists are rendered separately.

Account snapshots include sourceAccountId, rootAccountId and cloneTeam ({id,name,removed}, or null). Copy operations persist immediate-source and team ownership without storing credential contents. Existing copies are recovered from registered team members and bounded member/team metadata files, including folders of removed teams. GET /api/accounts continues returning every active profile for terminal/team selectors; the Accounts and Usage UI group snapshots into original-only top-level cards. Clone-of-clone descendants belong to the original root.

GET /api/accounts automatically checks local login state in batches of four with a 60-second cache; active authentication operations are skipped. Reads coordinate with login/logout/check locks. Manual POST /api/accounts/:id/check still forces a CLI check. Confirmed signed-in UI profiles retain Check and Logout while hiding Login and the login command.

GET /api/accounts/:id/usage returns fresh usage for exactly that profile, including archived profiles (authenticated; unknown id 404; authenticating/checking profile 409). For Codex it calls native account/rateLimits/read and account/usage/read through that profile's scoped app-server, without creating a thread/model request. For Antigravity CLI sign-ins it runs scoped `agy usage --json` and preserves each model group’s five-hour/weekly remaining percentage and optional reset time. API-key profiles do not query a CLI subscription. Command-envelope token counters are not treated as account token totals. Quota windows work without local session logs. Optional accountTokens.lifetimeTokens is account-wide and separate from local session tokens. Latest live results are retained in memory for normal /api/usage polling, with observation time; refresh failures include a sanitized quotaError and retain previous data only for the same login generation. Logs/manual fields remain fallback data. API-key-only auth may not supply ChatGPT subscription quota. Quota percentages are never summed, and one profile's refresh never overwrites another's. Clone-specific usage is opened inside its original's card. API spend/budgets remain manual entries, not provider invoices.

- GET /api/accounts/archived: archived named profiles, same safe metadata shape, including archivedAt.
- POST /api/accounts/:id/restore: restores the same profile ID/path to the active list, preserving references and history; does not sign in. 404 unknown, 400 default profile, 409 active-profile limit.
- POST /api/accounts/:id/logout: after confirming local logged-out status, returns { account, removed: true } for a named profile. Failed/unknown logout does not archive.

A newly created, not-yet-signed-in profile stays visible until the user requests logout. Archived profiles cannot be selected for new terminals/teams or used for follow-up work until restored. Existing team copies remain independent of their archived source profile.

### CLI profile JSON import

- POST /api/accounts accepts optional profileJson (JSON text, at most 48 KB) for private CLI accounts only. Claude writes settings.json in CLAUDE_CONFIG_DIR; Codex writes auth.json in CODEX_HOME. The selected folder is the profile root, not its parent.
- PUT /api/accounts/:id/profile-json: { profileJson } replaces that file for an existing active private CLI account (200); unknown account 404, running/authenticating account 409, system/API-mode/archived/unsupported account or invalid JSON 400. Requires login and an allowed Origin.
- Claude JSON requires an env object containing string values and ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY. ANTHROPIC_BASE_URL, if provided, must be a plain HTTP/HTTPS URL. Codex JSON requires OPENAI_API_KEY or tokens containing access_token, refresh_token and id_token.
- Import validates before replacement, writes atomically with mode 0600, refuses symlink targets, and never includes JSON contents in account responses. Existing cloned profiles retain their own files; newly cloned profiles copy the imported files. Stored Claude API configuration is marked as saved, not provider-verified.

Codex configuration import also accepts optional configToml (TOML text, at most 48 KB) on POST /api/accounts and PUT /api/accounts/:id/profile-json. At least one of profileJson (auth.json) or configToml is required for import. Blank/omitted fields retain their existing file; config-only creation supports gateways with credentials in config.toml. All supplied files are validated before writing and staged together; failed replacement rolls back the changed files. configToml is rejected for other providers. No TOML content or tokens are included in responses or parser errors.

POST /api/accounts accepts installProfile:true for CLI installation. It permits nonempty private profile folders and reuses a registered account of the same provider at that exact folder. Archived profiles are restored and old API connection metadata is switched to CLI; conversion is rejected with 409 if a session is using the account. Existing configuration files remain unchanged until the user runs the generated installer. Default/system folders, symlink profile roots and nested registered profiles remain protected. Installer commands are submitted separately to the install endpoint, never stored in account metadata.

- POST /api/directories/select: { path? }. Opens the native macOS directory chooser on the selected server. Returns {path} with a canonical folder path or {cancelled:true}; unsupported platforms or GUI/Automation failure return 400. Requires login and an allowed Origin.
- POST /api/accounts/:id/install: { command }. Runs a user-supplied shell installer (1–32000 characters) in that private CLI profile directory, using scoped provider environment variables. Returns a managed terminal with kind:install (201), preserving output and exit status. Unknown account 404, active account/session limit 409, unsupported/system/archived/API profiles or invalid commands 400. Requires login and an allowed Origin. Command text is not returned in the response or stored in account/terminal metadata; a temporary mode-0600 script removes itself when it starts. Concurrent auth, profile changes, native sessions and installs for the same account are blocked while installing.

### Session code review and web preview

Available to every managed terminal/provider and team run, using the selected server. The session toolbar orders Images → Code change → Web preview. All three tools open a full viewport dialog with Back to terminal; closing preserves the terminal and composer.

- GET `/api/session-tools/:id/changes?mode=question|commit&questionId=...&file=...`: `{cwd,repository,diff,revision,since,sharedWorkspace,decision,mode,questions,questionId,files,selectedFile,fileError,commit}`. `files` contains paths, Git statuses, additions/deletions, binary flags and optional rename sources; `diff` contains only the selected file (first file by default). Invalid mode 400; unknown question or file outside the chosen diff 404. File diff failures appear in `fileError` without discarding the file list.
  - `question` compares Git snapshots taken before and after a request dispatched through Harbor's terminal/team queue. While running, the end is the current working tree. Completed snapshots stay frozen, including edits committed during the request; earlier dirty files and later requests are excluded. `questionId` defaults to the latest captured question. Missing history returns `unavailable:true` with an empty diff/list; old questions and raw CLI input are not reconstructed. Idle older team runners upgrade on their next request.
  - `commit` reads only the latest commit made since the session baseline, excluding current staged/unstaged/untracked changes. No new commit returns an empty list. Subdirectory scope applies to both modes. Shared directories still return `sharedWorkspace:true` and no decision: snapshots identify time windows, not authorship when sessions overlap.
  - The new viewer always specifies a mode and switches to latest commit when old question snapshots are unavailable. Omitting mode retains the legacy session-baseline diff for existing API clients. Missing session 404, non-Git workspace/snapshot limits 400. Git snapshots use a private index and pinned refs; the real index and project files are unchanged. Over 200 new files or new files above 1 MiB prevent snapshots; individual file diffs are bounded to 1 MiB. New-file symlinks are diffed as links, never dereferenced. Deleting session memory removes its question snapshots and refs.
- POST `/api/session-tools/:id/changes`: `{revision,decision:"approved"|"rejected",note?,mode?,questionId?,file?}`. Include the same scope as GET. Persists a decision per question/commit and optional note (4000 characters); revision covers the entire selected scope, independent of the displayed file. An outdated diff, empty changes or shared workspace returns 409. Sharing is rechecked before and after diff generation, including queued decisions. Decisions survive restart and are shared between a team and its terminal. They record review only: no commit, rollback, agent message or execution gate is applied.
- GET `/api/session-tools/:id/context`: canonical tool scope key and session directory; used to validate remote preview sessions.
- POST `/api/session-tools/:id/preview`: `{url:"http://localhost:5173/"}` → `{url,token}`. Creates a one-hour capability tied to the authenticated login and selected server/session. HTTP loopback only, ports 1024–65535 excluding Agent Harbor listener ports. Start the dev server separately in the terminal. DELETE `/api/session-previews/:token` revokes the capability; the UI calls it on Back/Escape, replacement, language rebuild and server switch. Logout also invalidates access.
- `/preview/:token/*` proxies HTTP resources through the selected local or SSH server. HTML/module/CSS root-relative URLs are rewritten under the capability path. The device User-Agent is forwarded to preserve mobile/desktop server rendering; the frame uses the device viewport without CSS scaling. The Web preview button automatically opens its saved session URL (default http://localhost:5173/). Browser cookies, authorization headers and upstream Set-Cookie are not forwarded. Documents use an opaque-origin sandbox, including when opened directly, and cannot access the parent workspace. Local redirects are rewritten; external redirects are rejected. Request limit 1 MiB, response limit 6 MiB, timeout 20 seconds.
- POST `/api/session-tools/:id/preview-resource` is the authenticated JSON/base64 bridge used by the SSH companion. It validates the session and loopback destination on that server and enforces the same resource limits.

Use Refresh after code changes. WebSocket/HMR, cookie login, browser storage/service workers and apps requiring a particular origin or unmodified absolute paths are not supported by this sandbox preview. Install the updated backend on both the browser-facing host and SSH hosts.

### Session images

- POST /api/files: {scopeId,name,dataUrl}. Uploads a file of at most 1 MiB to an active managed terminal or resumable team run; returns {source,name,path} (201). Requires the same login, allowed Origin and selected-server routing as images. Malformed input/oversized content returns 400, unknown scope 404, ended scope 410. File names are sanitized and stored in private UUID directories with mode 0600; prompts carry the server path. File uploads remain in browser memory until Send and follow the same cleanup lifetime as session images. They are never served as executable browser content or included in the image gallery.

- POST /api/images: {scopeId,name,dataUrl}. Uploads a PNG/JPEG/WebP/GIF (validated by signature, at most 1 MiB), scoped to a managed terminal or saved team run; returns {source,name,path} (201). Byte/type mismatch or malformed input 400, unknown scope 404. Uses the selected server and requires login plus an allowed Origin. Files/metadata are mode 0600 in the private data directory.
- GET /api/images?scopeId=... lists up to 12 recent images from that scope, plus image files modified since the session started within its workspace (bounded scan, no symlink traversal). Each entry includes kind: input, generated or workspace. Codex CLI generated_images files are included only when their exec-UUID filename appears in that terminal output and their modification time is after session creation, using that account’s Codex profile.
- GET /api/images/read?scopeId=...&source=... returns {name,dataUrl}; source may be a harbor-image:UUID attachment or a workspace-relative/absolute raster image path (at most 8 MiB). Paths and symlinks escaping the canonical workspace and attachments belonging to another scope are rejected, except the explicitly discovered Codex generated images described above (also readable by filename). JSON responses support the SSH server bridge; no unauthenticated image URLs are exposed.
- Uploaded images use harbor-image:UUID references in prompt text. Team native input and legacy API adapters resolve only images owned by that team run; API request expansion is limited to four recent images, and durable history keeps references rather than embedded base64. API Gemini inline image output and native Codex image-generation output are saved in the same scoped image store.

CLI installers receive a private child-process home under the selected profile, with provider configuration directories linked to that profile. Native executables installed under its .local/bin are detected for that account (and cloned descendants). Credential-file changes invalidate cached login status immediately. A Claude gateway config with a missing token is reported as needsApiSetup:true instead of implying that signing in to a different/default profile authenticated it.

Session image lifetime: clipboard/file-picker drafts stay in browser RAM until Send. App-managed upload/generated copies are cleared by DELETE /api/sessions/:id (response includes imageScopeIds for clearing client caches), and a 5-second background reaper cleans confirmed stopped/removed scopes. Resumable team uploads awaiting submission have a 5-minute grace period. Missing expired image references are skipped by provider adapters so saved conversations remain resumable. Reads from ended scopes return 410; normal stopped terminals reject new uploads, while stopped resumable teams allow staging an upload for the next follow-up. The cleanup only removes UUID-named images/metadata in the app image store, never workspace/project image files. Running and indeterminate tmux sessions retain their files during service restarts or transient discovery failures.

SSH proxy configuration: `proxy` is `{type:"none"|"socks5"|"http"|"jump",host?,port?,username?,identityFile?}`. SOCKS5 and HTTP CONNECT require a host and port; username/password authentication is optional (HTTP uses Basic). Jump Host uses SSH key/agent, optionally its own local identityFile and port, preserving strict host verification. `none` adds no override to the user’s SSH config. Only one explicit route is selected per server. Invalid hosts, ports, credentials and jump keys return 400. `proxyPassword` is write-only; snapshots return `proxyPasswordConfigured`. Omitted passwords are retained when the endpoint and username are unchanged; changing them requires re-entering credentials. Clearing the proxy removes its saved password. Proxy secrets and helper configuration are in private mode-0600 files, never SQLite profiles or process arguments. Save closes the old connection so subsequent requests use the new route.

Team session configuration:
- GET /api/team-runs/:id/agents/:agentId/usage: authenticated read-only inputTokens/outputTokens for that agent in this team session, including its recorded native conversations before reconfiguration. Uses only matching native transcript IDs or persisted API response usage; account totals and quota are excluded. Unknown counters are null, known zero stays zero, and missing history sets partial when some counts are available. Additive cachedInputTokens/uncachedInputTokens describe cumulative input when cache counters are available; lastCall is the latest model response usage ({inputTokens,outputTokens,cachedInputTokens,uncachedInputTokens,observedAt}), not a whole user request. It is null when it cannot be identified safely across native replacements. Codex input already includes cache reads; Antigravity native input is normalized as input_tokens + cache_read_tokens, matching the total-input convention. This corrects earlier Antigravity totals which excluded cache reads. API counters persist across reconnects; legacy missing cache history remains null. Also returns sessionName and configuration (the saved session’s role, role instructions, model, effort, effective accessMode and readOnly flag); it never substitutes current account/library preferences. Unknown run/member returns 404.
- GET /api/team-runs/:id/configuration returns {name,cwd,coordinationPrompt,leaderId,agentIds,revision}; excludes private environment and authentication data. Unknown run: 404; missing saved job: 410.
- PUT /api/team-runs/:id/configuration accepts the same fields. Validates 2–10 distinct agents from the existing team, selected leader, existing absolute project directory, nonempty name (80 characters) and shared coordination rule (nonempty UTF-8 Markdown, maximum 64 KiB). Returns the updated configuration (200). Invalid input: 400; stale revision, active/paused/pausing turn, pause marker, queued input or authenticating member account: 409. Requires login, allowed Origin and selected-server routing as other team endpoints.
- Changes apply on the next user turn. Existing transcript is retained; agent connections and native conversation IDs are recreated and seeded from that transcript to apply the new project/member configuration. Editing a saved run does not change the team's defaults or another run. Original task and transcript are not replayed. Configuration and terminal metadata survive a backend restart.

Team prompt audit (authenticated, read-only, `Cache-Control: no-store`):

- GET `/api/team-runs/:id/prompt-log` returns `{entries}` in dispatch order. Metadata includes id, sequence, timestamp, agent/owner IDs, role, purpose, provider, configured model/effort, execution access, native session, request ID, character/byte counts, status and optional API usage. It excludes prompt bodies and attached schemas.
- GET `/api/team-runs/:id/prompt-log/:entryId` returns the same metadata plus the exact Harbor text in `prompt` and an optional attached schema in `payload`. Direct API child entries instead contain formatted outgoing provider JSON, including system/tools/history/tool results with image byte strings omitted, and reference the parent via `parentId`. No authentication headers/environment are collected. Unknown run/entry or invalid entry ID returns 404.
- Native turns, Codex steering and isolated leader review/planning/approval helpers record before dispatch. Direct API records each model HTTP request, including tool rounds, and provider usage when present. Completion updates never reorder dispatch entries. An interrupted runner may leave a dispatched entry without a completion. Old history is not reconstructed; idle old runners upgrade on their next request. Logs are private files under the run directory, survive restart and are removed with permanent session-memory deletion. They are never replayed into agent context. Full internal CLI/provider prompts and KV cache contents are not exposed by this audit.

The internal team prompt protocol v3 reuses acknowledged context per native conversation for every provider. TEAM excludes the recipient; exact duplicate roles reference the recipient's role or the first matching TEAM role. Default coordination boilerplate is represented once by the role-specific protocol; custom coordination text stays literal. JSON-only, retry and evidence boundaries remain explicit without repeated boilerplate. Exact task/report references and checkpoint updates preserve unchanged evidence. The complete shared transcript stays on disk. Stamps advance only after a successful response; v2 upgrades replace bootstrap context once while retaining compatible task/policy/checkpoint acknowledgements and native thread IDs. Older incompatible versions receive a replacement ledger; new user requests start a new ledger. Review helpers retain full requests and recent context messages rather than slicing serialized JSON. These changes reduce Harbor-authored input; CLI history/system/tool context and provider billing remain separate.

Team conversation messages can include `consultation_request` (worker → leader). The text contains a validated `consult_leader` question/reason and optional recommendation. This is advisory: the harness records a blocked attempt, requires subsequent delegation with the same acceptance criteria, and does not grant tool permissions or count it as a completed worker report.

Team member removal and source selection:
- POST /api/teams/:id/members only accepts original accounts (400 for a clone source).
- DELETE /api/teams/:id/members/:agentId permanently removes the member folder and account record when it is a clone owned by that team. It keeps original accounts, shared skills and saved transcripts. Running/idle/paused team sessions, authentication operations or other active terminals using the clone block deletion with 409; end those sessions first. Clones linked into other teams must be unlinked there first. Imported original profiles are only unlinked, preserving their files and account records.
- Owned folder paths and profile ownership are validated before removal. Folder staging, manifest and account changes roll back on a metadata failure. Re-adding an original creates a new clone rather than recovering the deleted profile. Old saved sessions with deleted members must choose replacements through configuration before resuming.

## Admin Terminal Chat Beta

GET /api/sessions/:id/conversation returns the managed agent session's visible native conversation: provider, busy, available, truncated, messages and pendingPrompt. Each message has a stable id, role (user, assistant or tool), text, optional timestamp, and optional tool name/output/status. The pending prompt contains only its id, visible text and creation time.

This authenticated, selected-server route reads the exact CLI session ID from its activity record and resolves its transcript within the account profile. It supports Codex, Claude, Antigravity and direct API histories, returns 404 for unsupported or unknown sessions, and uses Cache-Control: no-store. It never starts another agent or returns system instructions or reasoning records. Reads are bounded to the final 4 MiB; responses contain up to 160 recent messages and 512 KiB of message data. The Beta client polls only while visible; native CLI menus and approvals remain in Terminal.

## Prompt controls and terminal quota

Authenticated routes apply to both `/api/sessions/:id/prompts` (agent terminals) and `/api/team-runs/:id/prompts` (team conversation IDs):

| Method | Suffix | Request / response |
| --- | --- | --- |
| GET | base | Queue snapshot: `supported`, `available`, `processing`, `paused`, `pausing`, `active`, `last`, `items`, `canSteer` |
| POST | base | `{id?, text, prompt, attachments?, editingId?, revision?, resume?, replaceCurrent?}` → 202; UUID id deduplicates retries; a paused current replacement runs before pending work |
| POST | `/control` | `{action: "pause" | "edit-current" | "resume" | "cancel"}`; edit-current includes `restore` with original text/attachments; cancel interrupts the current request and holds the remaining queue without a continuation |
| POST | `/:promptId/edit` | `{revision}` holds the queued item and returns its next revision; save through base POST |
| POST | `/:promptId/cancel-edit` | `{revision}` releases the held item |
| POST | `/:promptId/steer` | `{revision}` steers the active turn, or replaces a paused turn by resuming with the selected queued item first; rejected while interruption is still in progress |
| DELETE | `/:promptId?revision=N` | Removes only the pending item at that revision |

Terminal prompt snapshots advertise `draftStreaming: true` when the server can safely clear live composer input before delivery. While idle and ready with no queued work, the client streams typing over the terminal socket. Submission includes optional `streamedCharacters` (integer 0–32000, normalized Unicode code points); the server clears those characters before pasting the full request. Retrying an accepted request never clears a later draft. Clients keep text local while processing, pausing, paused, or waiting for queued work, and when connected to older servers without this capability.

Queues persist in SQLite, accept up to 32 pending requests and 4 session-owned attachments per request, and claim requests transactionally. Terminal prompts allow 32,000 characters; team prompts allow 6,000. Claimed requests cannot be edited/deleted (409); failed delivery stays visible for editing or deletion. Editing holds that item while other eligible requests can advance. Text and uploaded attachment references are retained separately so editing restores thumbnails without uploading again. Resume runs eligible queued work first; with none, it sends a continuation instruction only when an active turn was interrupted. Enter in Harbor queues during processing; requests remain in Harbor until dispatch so they can still be edited or deleted.

Native terminal steering uses Codex Enter, Claude Ctrl+X Ctrl+S, and Antigravity Alt+M with session-local `queuedMessages: "queue"`. API terminals do not expose direct steering. Team updates enter shared history for the next coordination turn; a running Codex leader additionally receives `turn/steer` with `expectedTurnId`. Team interruption uses Codex `turn/interrupt`, Claude streaming `interrupt`, ACP `session/cancel`, or API cancellation. Older runtimes report unsupported controls until safely upgraded or replaced by a new session.

GET `/api/sessions/:id/usage` returns scoped native status-line quota when available, otherwise the account usage snapshot. Claude reads `rate_limits.five_hour` / `seven_day`; Antigravity reads quota `remaining_fraction` and reset time from status-line input. Existing custom status commands are preserved by a private per-session wrapper. The header uses the lowest nonexpired remaining percentage: green >60%, yellow >20–60%, red ≤20%, unknown gray. Visible terminal headers refresh once per minute and when returning to the browser tab after the cached data expires; clicking the icon forces a refresh. No model request is created to read Codex quota.

Provider references: [Codex CLI controls](https://learn.chatgpt.com/docs/developer-commands?surface=cli), [Codex App Server](https://learn.chatgpt.com/docs/app-server), [Claude interactive controls](https://code.claude.com/docs/en/interactive-mode), [Claude streaming interruption](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode), [Claude status line](https://code.claude.com/docs/en/statusline), [Antigravity input controls](https://antigravity.google/docs/cli/using/), [Antigravity status line](https://antigravity.google/docs/cli/statusline/).

## Version status

Authenticated GET `/api/version` returns `{version, latestVersion,
updateAvailable, updateCommand, releasesUrl}`. `version` is captured from the
running server's package metadata. The official `main` package version is checked
through a fixed HTTPS source, with a five-minute cache and a five-second timeout;
concurrent checks share the same request. No user credentials are forwarded.
`latestVersion` is null if no successful check is available; outages retain the
last valid result. Only stable `MAJOR.MINOR.PATCH` versions are compared.

This endpoint belongs to the administration server, regardless of the selected
SSH host. Browser builds embed their own version. Older open clients offer an
explicit reload; older servers show the Git or Docker update command. Packaged
deployments without Git link to update instructions. Existing notification
permission and opt-in permit a version notification while the app is open,
deduplicated per browser and version. No automatic reload or remote shell action
is performed. Clients predating 1.0.0 must first reload to obtain this checker.

## Completion notifications

After the user enables completion notifications and grants browser permission,
an authenticated Harbor tab can display OS notifications and open the matching
session on click. This uses no external push provider. At least one authenticated
Harbor tab must remain open, and the origin must be HTTPS or supported localhost.
Notifications cover the local server: shell process exit (not each shell command),
successful instrumented agent replies, and final Team results, not worker messages.

Authenticated GET /api/notifications/completions?language=en|vi returns
an events array of up to 100 recent {kind, id, serverId, at, tag, title, body}
objects, with sessionTitle, agentName, provider, and a bounded response when
available. The title combines the session title and replying agent/provider.
The body contains the first three nonempty response lines, capped at 200
characters with `...` when truncated; clients without reply text use a generic
fallback. Timestamps are Unix milliseconds; the tag is stable for deduplication.
Clients silently seed the first poll and do not show old events. User prompts,
tool output, and internal reasoning are excluded. Unauthenticated requests return 401.

### Web Push when the tab is closed

On a supported browser, enabling the bell and granting permission can register
this device for background Web Push. Harbor sends an encrypted notification
through that browser's push provider (Apple, Google or Mozilla). The payload
contains the same session/agent title and bounded response preview, plus an
opaque random click code, never the raw session ID or user prompt. The service
worker resolves the code with Harbor after the user
signs in. Harbor must stay running and reach the push provider. Completion
sources and local-machine scope are the same as above. Unsupported browsers
can use the open-tab notifications instead.

Authenticated API:

- GET /api/push/key returns {publicKey}, the persisted public VAPID key.
- POST /api/push/subscriptions accepts {subscription, language} and returns
  201 with {ok:true}. Only approved browser-vendor HTTPS endpoints are accepted.
- DELETE /api/push/subscriptions accepts {endpoint}. Explicit logout also
  removes subscriptions registered by that login session.
- GET /api/push/target/:handle returns {kind,id,serverId}; unknown or expired
  codes return 404. Link codes are retained for up to seven days.

This API is local to the administration server. PUSH_VAPID_SUBJECT can set the
application's public contact URL or mailto URI. Keep the same persistent
application data directory across restarts to preserve subscriptions and keys.

Antigravity exclusivity is checked for team creation, member addition, imports,
legacy library configuration, and starting/resuming/submitting to saved runs.
An active team runner, including an idle or failed runner still holding the
profile, prevents releasing that Antigravity member. Stop it before unlinking or
deleting its team. Unlinking preserves the original account and files. Existing
clone-based member metadata resolves to its original account without deleting or
rewriting old clone files; saved conversation snapshots retain their old scope,
so create a new team session to use the original profile there.

- POST /api/agent-library/import-markdown?teamId=:id with {path}: reads a selected absolute regular Markdown file from the execution host (64 KiB UTF-8); returns {name,instructions} without writing. Device import reads bytes locally. Both populate the rule editor; saving or starting persists only the target session. PUT /api/team-runs/:id/leader-subagents accepts coordinationPrompt and memberRevision to update the rule while active, effective at the next request boundary. Both Leader and Workers receive the complete rule; it supplements the protocol and existing permission boundaries.

- GET /api/overview includes `workState: "working" | "idle" | "unknown"` for live Terminal agents. It reuses the one coalesced tmux/process sample and existing provider activity hooks; unclassified sessions are not falsely counted as working or idle. Paused, stopped and archived sessions are excluded from the floating activity launcher.

- A denied tool action publishes the actual Leader reason as a non-final `approval_denied` event. The request ledger permits up to three recovery discussions per denied task; Leader retries keep its task ID and constraints. A denied action cannot be replayed by reassigning to Full Access or changing the task ID. If unresolved, Harbor summarizes actual reasons and outcomes without inventing Leader reports or upgrading permissions.
