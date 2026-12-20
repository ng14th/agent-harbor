# Verification — 2026-12-04

## Stable desktop selection, collapsible queue and prompt v3 — 2026-12-20

- Reproduced both reported selection failures with real xterm in Chromium/WebKit: Codex-style clear/redraw erased its canvas selection, and queue polling detached the selected text node. The native text layer now supports desktop dragging and retains selected snapshots through redraws. Native Ctrl/Cmd+C stays in the browser even with xterm focus; explicit Copy retains the range, and Select all snapshots available history. TUI mouse events do not receive selection drags. Desktop Copy controls stay visible; touch retains its native path.
- Queue messages now precede Direct interaction. Processing/Cancel remain below that toolbar and before session tools. The queue starts collapsed with the first message and total count, remembers expansion per scope, and expands to at most three 64px rows before scrolling. Unchanged polls preserve DOM/scroll; changed display waits while text is selected, while the received queue state still advances. Controls and server revision guards remain active.
- Prompt v3 excludes the recipient from TEAM, aliases identical roles, removes the known default bilingual coordination duplicate and consolidates JSON/retry/evidence instructions. Worker policy is role-specific; custom coordination and distinct roles remain literal. v2 migration replaces bootstrap once while retaining compatible task/policy/checkpoint acknowledgements and native IDs. Audit history is unchanged.
- 94 focused unit/UI-controller tests passed across team prompts, queue/composer, clipboard, tablet controls and text-copy fallback. Native integration: 30 passed across mixed teams, API teams, leader review helpers and prompt controls; 15 parallel-delegation/prompt checks also passed. Tests use local fixture providers, with no paid model calls.
- 36 Chromium/WebKit cases passed: 16 desktop cases with Mac/Windows navigator-platform configurations, TUI redraws, native shortcut passthrough, local Copy event path, Select all across redraws and direct typing; 16 responsive queue cases at 320/390/768/1280px in both themes; four touch/coarse-pointer cases at 390/960px. System clipboard was not read or overwritten: Copy used synthetic clipboard events. Windows OS, Firefox and physical touch devices were not tested. Queue and desktop screenshots inspected.
- Deterministic comparison against the prior commit, using the user's two-agent same-role example and an empty harness checkpoint: leader bootstrap 4,385 → 3,192 characters (27.2%); worker 3,151 → 2,442 (22.5%). Acknowledged next payloads were 222/283 characters. These measure Harbor text, not total CLI input, provider-billed tokens or a live-model quality comparison. Existing native history may still contain older bootstrap text.
- Production build and whitespace checks passed; the existing Vite bundle-size warning remains. Broader tests encountered an intermittent SQLite lock at service restart and a member-addition failure with a dependent leftover-session assertion; the focused three-test account/member/deletion run and final serial `teams.test.js` retry (42 passed) succeeded without account/database changes. The known unrelated privileged-worker assertion was excluded from broad team runs.

## Team raw prompt audit timeline — 2026-12-20

- Records actual Harbor dispatch text before Codex/Claude/Antigravity submission, Codex steering and isolated leader review/planning/permission helpers. Direct API records every outgoing model JSON including tool rounds and reported usage, without collecting headers/environment; image byte strings are omitted from the readable JSON copy. Dispatch order is independent of completion order. Configured model/effort/access, role, native thread and team request are captured with the dispatch. Private files survive restart and stay outside messages/checkpoints, so logging does not add agent context.
- `node --test --test-concurrency=1 test/team-prompt-log.test.js test/mixed-teams.test.js test/api-connections.test.js test/leader-subagents-native.test.js test/agent-sessions.test.js test/team-prompts.test.js test/prompt-controls.test.js test/i18n.test.js`: 54 passed. Confirms exact text received by all three native fixture providers, exact semantic API payloads through tool rounds, no collected credentials, authenticated reads, helper ownership, selected settings, steering, scoped IDs, private file modes, partial-tail reads, restart durability and unchanged prompt acknowledgement behavior. No paid provider model was called.
- Related team/session/UI regressions: 113 passed using `--test-skip-pattern='workers send privileged work|waking a team'` for the two previously reproduced unrelated assertions. Runs included team lifecycle/configuration/permissions, native helper review, flow/header/conversation rendering and i18n. Server tests unset inherited TLS/listener/origin/cookie overrides.
- 16 Chromium/WebKit cases passed at 320/390/768/1280px, both themes. Checks cover dispatch ordering, full literal 106k-character text, attached schema, API usage display, leader/helper and worker filters, millisecond time display, responsive scrolling, focus/scroll retention on rerender and delayed old-session responses after switching. Mobile WebKit and desktop Chromium screenshots inspected. No physical device test.
- The log is a Harbor-to-CLI audit, not a reconstruction of unseen CLI system instructions, internal model/tool calls or KV cache. Historical prompts are not fabricated; old idle runners upgrade on their next request. Raw API JSON is formatted for reading with image bytes omitted; character counts are not token counts. See [input/cache explanation](team-input-tokens.vi.md).

## Team composer long placeholder alignment — 2026-12-20

- A long running-state placeholder was included in the textarea's `scrollHeight`, expanding an empty mobile composer from 44 to 69px at 390px width and 95px at 320px. The team textarea now keeps placeholder text on one clipped line while empty. Actual messages retain wrapping, automatic growth, scrolling and the existing height limits.
- 16 Chromium/WebKit composer cases passed at 320/390/768/1280px in both themes, using the production styles and current auto-resize formula. Verified Vietnamese/English and oversized placeholders, equal 44px empty field/control heights, aligned controls within the viewport, typed multiline growth and shrink after clearing. Mobile WebKit screenshot inspected. This was an isolated composer fixture, not a physical-device test.

## Question-scoped Code change tree — 2026-12-20

- The viewer now selects a question or the latest commit and shows a folder/file tree with Git status, line counts, rename sources and binary metadata. Only the selected file's diff is fetched. Before/after Git trees bracket Harbor queue execution; completed question diffs stay frozen across later edits and commits. Snapshots use private indexes and pinned refs, preserving the real index and project files. Deletion waits for in-flight terminal snapshots before clearing their metadata/refs; pending capture marks the terminal busy to prevent idle hibernation.
- `node --test test/question-reviews.test.js test/session-tools-ui.test.js test/session-tools.test.js test/terminal-prompts.test.js test/i18n.test.js`: 37 passed before the two additional root/merge and oversized-file cases. Covers old-question fallback, per-file requests, literal text, local/SSH APIs, scoped decisions, late responses, terminal execution boundaries and deletion during capture/pause.
- `node --test --test-concurrency=1 test/mixed-teams.test.js test/prompt-controls.test.js test/terminal-hibernation.test.js`: 30 passed, including a native fixture team whose second request modifies the same file while the first diff remains unchanged.
- `node --test --test-concurrency=1 --test-skip-pattern='workers send privileged work|waking a team' test/team-session-lifecycle.test.js test/teams.test.js test/team-flow.test.js`: 77 passed. Two previously reproduced unrelated assertions were excluded: privileged worker review in `teams.test.js` and waking a team in `team-flow.test.js`.
- Final `node --test --test-concurrency=1 test/question-reviews.test.js test/prompt-controls.test.js test/monitor.test.js`: 23 passed, including first/merge commits, an oversized selected-file diff retaining its tree entry, authenticated session deletion, prompt controls and service restart. Server test runs unset inherited TLS/listener/origin/cookie environment overrides. No provider model was called; native integration uses fixture executables.
- 16 real Chromium/WebKit cases passed at 320×568, 390×844, 1280×900 and 844×390 in both themes. Verified question selection, frozen older diffs, latest-commit exclusion of uncommitted files, rename/binary display, escaped filenames, scrollable responsive layout, hidden shared-workspace review actions and Back. Mobile WebKit screenshot inspected; no physical device test was performed.
- Production build and whitespace checks passed. Vite retains its existing bundle-size warning. Historical questions and raw CLI input have no per-question snapshots; the viewer offers latest commit instead. Shared-workspace snapshots describe time windows and cannot prove authorship when sessions edit concurrently. Both local and SSH backends must be updated for the new scoped API; legacy unscoped API callers retain their previous behavior.

## Vietnamese voice and microphone language menu — 2026-12-14

- Voice defaults to Vietnamese (`vi-VN`) even when the interface is English. The independent voice preference is saved for terminal and team composers; English remains available. The regression reproduced the previous `en-US` default before the fix. See [SpeechRecognition.lang](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/lang).
- Language choices stay hidden until the microphone is clicked. Choosing Tiếng Việt or English starts recognition; clicking the active microphone stops it. Escape, Tab and outside clicks dismiss the menu without requesting microphone access; arrow keys move between its choices.
- `npm test`: 340/340 passed, zero skips. The 14 voice tests cover language defaults/preferences, blocked storage, menu interaction, capture lifecycle, late results and draft preservation. Production build and `git diff --check` passed.
- Actual in-app webview checks on localhost:4310 passed for hidden/open menu state, both language choices, Escape/outside dismissal and keyboard navigation. At 390 × 844 the menu remains within the viewport with no horizontal overflow; opening it leaves recording inactive. Desktop viewport and English interface were restored.
- Real microphone audio and speech-service accuracy were not exercised. The test-only shell `Voice language check` is retained for review; no AI prompt was sent during this change.

## Mobile diff sizing and preview spacing — 2026-12-13

- The supplied iPhone Safari screenshot showed long code rows enlarged relative to diff headers despite the 12px base size. Scoped `-webkit-text-size-adjust:100%` / `text-size-adjust:100%` to the diff and its rows, with explicit font inheritance, to prevent per-row text inflation while retaining horizontal scrolling and page zoom. See [MDN text-size-adjust](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/text-size-adjust).
- Added bottom padding, a background and separator to the preview address toolbar so its input no longer touches the web frame, including on mobile.
- `npm run build`, `git diff --check` and the five `test/session-tools-ui.test.js` checks passed. Real iPhone/Safari rendering after the fix remains unverified because browser access is unavailable.

## Fullscreen images and mobile preview — 2026-12-13

- Session images now opens a fullscreen gallery with Back and Refresh, shared by terminals and teams. The former inline gallery and expansion state were removed. Loading remains visible until image reads finish; empty/error states remain visible.
- Web preview submits its saved per-server/session URL immediately on opening; first use defaults to `http://localhost:5173/`. URL editing, retry, refresh, sandboxing and capability revocation are retained. A response arriving after Back cannot reopen the frame.
- Mobile controls use 12px text, a compact back icon and a single-row address bar. URL editing retains a 16px font to avoid input zoom. The iframe uses the device width without scaling the website, and the proxy forwards the device User-Agent through local and SSH requests for server-rendered mobile layouts.
- `node --test --test-concurrency=1 test/session-tools-ui.test.js test/session-tools.test.js test/image-input.test.js test/image-lifecycle.test.js test/i18n.test.js`: 22/22 passed, covering automatic preview opening, default/saved URLs, retries, late responses, fullscreen/empty/error galleries, image cleanup and mobile User-Agent forwarding with cookie isolation locally and over SSH.
- `npm run build` and `git diff --check`: passed. The browser access host is unavailable, so desktop/mobile visual layout could not be checked in a real browser.

## Voice input — 2026-12-13

- Added a microphone/stop control inside terminal and team composers, with a 44px target, listening/interim status and Vietnamese/English recognition matching the UI language. Final text enters the editable draft; submission remains explicit.
- `node --test --test-concurrency=1 test/voice-input.test.js test/terminal-composer.test.js`: 24/24 passed. Covers final/interim deduplication, cursor replacement, retained team drafts across remounts, scope cancellation and stale events, permission/network errors, secure-context/API support, the WebKit constructor, a single active recorder, page hiding/disposal, composer limits/control characters and terminal submission only after Send/Enter.
- Existing i18n, image input, tablet controls and clipboard checks: 32/32 passed alongside the voice/composer regression run.
- `npm run build` and `git diff --check`: passed. Recognition events were mocked; real microphone capture, browser permission prompts and speech-service accuracy were not tested.
- Uses browser Web Speech recognition without a backend audio endpoint or recording storage. Browser support, service availability and recognition languages vary; browser services may send audio externally and require a network connection. The UI explains unsupported browsers, denied microphone access and insecure HTTP pages.

## Server monitoring — 2026-12-13

- Added CPU, RAM and Disk cards to the Server screen, refreshing with the 10-second overview poll. CPU measures elapsed busy time across logical cores; RAM states its total-minus-free definition; Disk identifies the filesystem by the default working directory. Desktop uses three columns; mobile stacks the cards.
- `node --test --test-concurrency=1 test/server-monitoring.test.js test/server-connections.test.js test/i18n.test.js`: 16/16 passed. Covers sampled CPU deltas, real capacity readings, concurrent sample reuse, missing filesystems, zero/unknown rendering, escaping/localization, authenticated local metrics and SSH metrics from the remote filesystem.
- `node --test --test-concurrency=1 test/monitor.test.js test/session-tools.test.js`: 17/17 passed, including auth/Origin protections, live terminal state across restart and local/SSH review and preview.
- `npm run build` and `git diff --check`: passed. No browser visual check was performed for this change.

## Session review and web preview — 2026-12-13

- `node --test --test-concurrency=1 test/session-tools.test.js`: 4/4 passed, including real local and SSH-companion HTTP flows, Git staged/unstaged/new/binary/symlink changes, subdirectory scope, uncommitted repositories, decision persistence, stale-diff rejection, destination validation, asset rewriting, sandbox headers, request bodies, cookie isolation, redirect handling and capability revocation.
- Relevant i18n, image lifecycle, tablet controls and terminal composer checks: 36/36 passed.
- `npm test`: 270/271 passed. The failure is the existing `installer profiles accept existing files...` assertion at `test/installer-command.test.js:43`, expecting `accounts.create()` to reject a nonempty folder. It also fails when run separately; its test and the account/installer implementation files are unchanged from HEAD. No unrelated installer change was made.
- `npm run build` and `git diff --check`: passed. Vite retains its bundle-size warning.
- Chrome and the in-app browser both reported `The browser access host is unavailable`; desktop/mobile visual interaction could not be verified. Fullscreen dialogs use the existing visual-viewport dimensions and safe-area insets, and mobile actions use at least 44px touch targets.
- Preview currently uses manual Refresh. WebSocket/HMR, cookie login, browser storage/service workers and applications requiring an unchanged origin/base path remain unsupported.

## Automated integration checks

`npm test`: **64/64 passed** on this Mac, using real tmux, PTY and SQLite in
temporary test directories. Covers unauthorized API access, Host/Origin checks,
local-only setup, password hashing and cookie attributes, invalid login/session
inputs, PTY input/output, simultaneous clients, resize, reconnection, server
restart preserving shell variables and metadata/authentication, WebSocket
authorization, manual usage validation, Codex log parsing, logout revocation,
and login throttling.

Folder picker checks also cover authentication, folder-only listings, Unicode
names and spaces, hidden directories, directory symlinks, root/parent navigation,
invalid paths, permission errors, and a real shell starting in the selected
directory. The follow-up picker UI was built successfully; it has not yet been
checked interactively in the browser.

`npm run build`: **passed**, Vite production bundle generated. Dependency install
audit reported **0 vulnerabilities**.

## Browser checks

Ran a separate disposable instance on port 4311. Logged in, created a shell
through the UI, typed a command that set a variable, reloaded the page, and
observed the same variable in the reattached shell (`AFTER_RELOAD:retained`).
Saved Gemini test quota/cost data and observed the manual source label and
remaining budget. Checked narrow-screen layout (390px) without page overflow.
Restored browser viewport, closed test tab, stopped the temporary server and
tmux, and removed test data. No provider model was called during these checks.

## Account management checks

Account tests use stand-in provider executables with real exec/tmux/PTY and a
disposable database. They verify separate provider configuration directories,
selected-account launch environment, removal of inherited API credentials,
login output remaining accessible after the CLI exits, status/email metadata
without credential disclosure, account-specific logout, confirmation and active
session guards, Gemini's interactive logout command, per-account usage/manual
reports and quota cutoff after reauthentication, and restart persistence.

Separately ran the installed Codex 0.173.0 and Claude 2.1.286 status commands in
new disposable profiles: both reported logged-out, with no inherited identity.
No actual account was logged in/out and no real provider OAuth flow was completed.
Provider browser authentication remains a user action. The new account UI has not
yet been checked interactively; production build validation passed.

## Agent folder library and team checks

Four new integration checks exercise the real HTTP API, SQLite, tmux and a
stand-in Codex executable: authenticated library discovery; invalid folders and
input rejection; selected-account/model/sandbox isolation; leader delegation,
worker response, revision and final synthesis; configuration snapshots; web
service restart during execution; stopping a team killing its detached Codex
child; and preserving results after terminal deletion. The UTF-8 locale
regression check also passes.

A separate live smoke run called installed Codex 0.173.0 with gpt-6.1-sol:
leader delegated, worker returned WORKER_LIVE_OK, leader returned TEAM_LIVE_OK.
This verifies actual CLI stdin, account access, model selection, JSON schema and
result routing. No tools or project file changes were requested in that run;
real code-editing workflows and additional account/model combinations remain
unverified.

The production frontend build passed. Interactive browser verification was
attempted, but computer-use reported local browser access unavailable for this
chat. The disposable UI fixture server was stopped and removed; no browser
result is claimed for the new tab. Deployed static assets contain the new team
interface. Production /api/agents and /api/team-runs reject unauthenticated
requests with 401. The library root remains unset for the owner to enter later.

## Folder selection and shared skills update

Agent Teams now reuses the Mac directory browser for the agent library, shared
skill folder and a team's working directory. Navigation stays in the web app
and uses the authenticated /api/directories endpoint, including for remote
clients. The existing terminal folder browser uses the same component.

Two additional integration checks verify saving the selected skill folder to
all valid displayed agent configs, rejection of anonymous/foreign-Origin and
invalid-path requests, Unicode/space/quote paths, preservation of account/model,
extra config fields, role contents and file permissions, persistence after
restart, and unchanged configs/no staging leftovers on a write-permission
failure. The production build passed. Interactive browser verification remains
unavailable as recorded above.

## Agent model, effort and role editor

Five new integration checks cover scoped native model-catalog discovery,
model-specific effort options, exact UTF-8/whitespace role editing, config field
and permission preservation, restart persistence, unauthorized/foreign-Origin,
invalid model/effort/oversized role rejection, stale-edit conflicts, role-only
editing when the catalog is unavailable, and staging both files before save.
The existing real tmux test now verifies model/effort snapshots remain unchanged
after source edits and checks the actual model_reasoning_effort CLI arguments
for leader and worker. After final validation changes, all 11 team checks passed
again; the production frontend build also passed.

A live smoke run used the existing Codex Business profile with gpt-6.1-sol/low
and Codex Plus with gpt-6.1-sol/high. The worker returned EFFORT_WORKER_OK and
the leader returned EFFORT_TEAM_OK. No tools or project file edits were requested.
Interactive browser verification was attempted again and remained unavailable;
no visual verification is claimed for the new editor dialog.

## Persistent sessions, real team folders and custom profile login

The team lifecycle test now covers an idle runner staying alive, authenticated
API follow-up, a follow-up typed through the real WebSocket/PTY, retained user
turns, unchanged runner PID across turns, backend restart, revival of a dead
completed pane in the same session, busy rejection, and restoring a deleted
terminal into the same saved conversation without replaying its initial prompt.

Five added checks cover custom profile folder validation, protected/default
folder isolation, directory creation and traversal rejection, provider-specific
login shell commands executed against fixture CLIs in quoted paths, auth/config
copies into private real team folders, copied file permissions/inode isolation,
no credential bytes in responses, per-team file selection/edit isolation,
folder import/restart persistence, and transaction rollback of copied accounts
and files when auth copying fails. Existing source model/role settings are
inherited by a new team. All 43 checks and the production frontend build passed.

A disposable real-server smoke copied the existing Business and Plus auth into
a private temporary team. It ran a first request to FIRST_LIVE_OK, remained idle,
then accepted an API follow-up and returned SECOND_LIVE_OK while referencing the
first result. Both turns used the same runner PID; hashes of both original auth
files were unchanged. The temporary server, runner, database and copied auth
were removed after the check. No tools or project edits were requested from the
model. No real Claude/Gemini browser login was automated; their generated login
commands were verified with stand-in CLIs and remain an owner action.

Before the production schema migration, a SQLite backup was saved with mode
0600 under the private service data directory (monitor-before-team-folders-*).

The production saved conversation had no remaining terminal metadata. It was
restored through the new resume endpoint into an idle terminal, retaining all
six messages and the previous result; no user turn or model request was replayed.
The final team checks also reject a corrupt history file before launching a
runner. Browser inspection was attempted again, but local browser access is
still unavailable, so the new dialogs have no visual verification claim.

## Logout removes private profiles from the active list

All 45 checks and the production build passed. Account checks now cover automatic
archiving after confirmed Codex/Claude logout, Gemini's pending logout surviving
backend restart, unchanged folders/history/manual usage, active-list exclusion,
authenticated archive/restore endpoints, restored IDs and paths, archived-profile
launch rejection, default Mac entries staying visible, and failed CLI logout
leaving the profile and credentials intact. A copied team's follow-up still
completes after its source profile is logged out and archived. New profiles that
have not logged in remain active until an explicit logout action.

Backed up the production SQLite database with mode 0600 before the archivedAt
migration, rebuilt assets, and restarted the LaunchAgent. Both existing Codex
Business and Codex Plus profiles were checked as logged-out, then archived via
the authenticated logout API. Their profile folders and the saved team record
remain present. Gemini công việc and all three Mac defaults remain active.
The archive endpoint rejects anonymous requests with 401. Listeners remain
100.96.0.3:8443 and 127.0.0.1:4310 only. No browser visual verification is claimed
for the new Đã gỡ tab and restore button.

## Personal/shared profile choice and signed-in controls

The account UI now renders only Logout in the authentication controls for a
confirmed signed-in profile, including Mac defaults and private profiles.
Add account offers Personal (choose/create a separate empty folder) and Shared
(reuse the selected provider's existing Mac default entry and root folder).
Shared selection checks status and offers the existing login flow when logged
out, without creating a duplicate account or writing a new profile directory.

A disposable Node VM harness executed the actual frontend functions and verified
button visibility, provider-specific shared paths, hidden/disabled personal form
fields, switching back to personal, shared status/login routing, required personal
folder selection and scoped account creation/login-command routing. This is a
function-level check, not browser visual verification. All 45 integration tests,
JavaScript syntax checking and the Vite build passed. The production HTTP server
serves the new bundle and anonymous account API access still returns 401. No
backend restart or production account/authentication changes were needed.

## Account profiles need no team metadata

Reproduced the reported error: .codex-leader and .codex-agent-one contained
native Codex auth/config files but no agent.md or config.json. These are account
profiles, not team member folders. Library discovery now skips a native profile
with neither team metadata file. Existing team creation generates role/config
files inside the new team's member folders when accounts are selected. Partial
legacy agent metadata still reports the missing file, and invalid skillsPath
reports a separate skills error.

The new regression check first failed against the old scanner, then passed after
the fix. It verifies discovery, creating a real team from an account with no role
files, copied auth, generated member metadata, unchanged original auth/config,
and skills validation. All 46 integration checks and the Vite build passed.

After deployment and LaunchAgent restart, both production profiles were checked
as logged-in. Their auth hashes were unchanged; neither profile acquired
agent.md or config.json, and neither was reported as a library error. Anonymous
agent API access remains 401. VPN/local listener bindings are unchanged. No model
task was run and no production team was created during this verification. No
browser visual verification is claimed.

## Open native profile folders without a team structure

The actual Open folder action now accepts a native Codex/Claude/Gemini profile or
a parent containing profiles. No team.json, agent.md, config.json, agents/ or
auth/ layout is required. Existing profiles are registered by canonical path
without rewriting credentials or changing folder permissions. Reopening reuses
the same account and folder IDs. Missing web metadata is represented in memory
and materialized on edit/skill save or session start, not on import/discovery.
Existing saved teams still open through the same action.

The regression check imports all three providers from a structure-free parent,
opens a .gemini directory directly, checks deduplication, no metadata writes on
read, later role/config creation, role inheritance into a new copied team,
provider-scoped model discovery, shared skills, restart persistence, unchanged
native credentials/config and rejection of unsupported mixed-provider team runs.
All 47 integration checks and the production Vite build passed. A disposable
Node VM also exercised the actual Open folder click/submit handler, verifying
its optional-file wording, parent-path request and selected-folder update.
This is not browser visual verification.

Backed up SQLite privately before importing the owner's existing Agents folder.
The deployed API opened /Users/mac-dev05/Agents and returned .codex-leader and
.codex-agent-one with no errors. Both still lack the optional metadata files;
credential hashes were unchanged and no team.json was created. Anonymous import
returns 401 and the private VPN/local listeners are unchanged. No production
model task was run during verification. Claude/Gemini profile import is supported;
the existing team orchestrator remains Codex, with other providers using their
individual terminals.

## Delete a team while preserving agent accounts

Added Delete team beside the team/folder selector. Its dialog explains that the
action removes the selected team from the registry only. Source and copied
account records, credentials, folders, saved conversations and running terminals
remain intact. Views that alias the same folder are removed together so a deleted
team does not immediately reappear as a legacy entry. Reopening the preserved
folder restores it.

Two integration checks verify authenticated/Origin-protected deletion, unknown
IDs, unchanged account database rows and native/team files, a running team
finishing and accepting a follow-up after deletion, reopening a saved team,
imported/legacy alias removal, native credential preservation and restart
persistence. All 49 checks and the Vite build passed. A disposable Node VM
executed the actual UI delete handler, checking selected-team targeting, the
retention explanation, clearing local selection and disabling Delete when no
team remains. This is not browser visual verification. Production teams are not
deleted as part of deployment validation.

## Create a new team or add agents to an existing team

The selector now explicitly offers existing-team selection beside Create new
team and Add agents. The add dialog excludes current source/copied member IDs,
validates the remaining capacity and targets the selected team's member endpoint.
Saved teams copy new profiles into new member folders and preserve existing
members and source auth/config. Opened native/legacy libraries store extra profile
references instead of moving or rewriting original folders.

Three added integration checks cover authentication/Origin guards, unknown teams,
empty/duplicate/already-present inputs, the six-member limit, independent auth
copies and file modes, inherited model/effort/role/skills, unchanged source files,
unchanged active job snapshots, restart/reimport persistence, failed-copy rollback
without account/directory/staging leftovers, and native/legacy profile references.
All 52 checks and the Vite build passed. A disposable Node VM exercised the actual
Add agents UI handler: selected-team targeting, existing-member filtering, empty
selection validation, request payload and disabled state when no team exists.
This is not browser visual verification. No production team members are added
or removed during deployment validation.

## Group originals, clones and per-profile usage

Accounts and Usage now show only original profiles as top-level cards. Each
original contains a clone count, team names and expandable per-clone status,
check and usage controls. Accounts retain Check and Logout for signed-in
profiles, hiding Login and login-command controls. Active profile login status
is checked automatically in batches with a one-minute cache and coordinated
authentication locks, including after a backend restart.

Immediate-source/team ownership is persisted on copies and recovered for older
profiles from registered members or bounded team metadata. Nested copies resolve
to their original root; removed team names remain available. An archived original
can still contain active clones. The new per-profile usage endpoint is
authenticated and refreshes only the selected profile; quota percentages and
manual billing fields are never summed between profiles.

Three grouping checks and an integration check cover original-only grouping,
archived/missing sources, deduplication, nested lineage, older/removed-team
recovery, restart login-state discovery, separate manual usage, exact-profile
checks and anonymous/unknown usage requests. All 56 checks and the Vite build
passed. A disposable Node VM also executed the actual render/viewer functions,
verifying two original cards for four profiles in both tabs, clone/team labels,
signed-in Check + Logout controls and a clone-specific usage request. This is
not browser visual verification.

Saved a private SQLite backup before production ownership recovery. The deployed
API now groups seven active profiles into five original cards. Both Team Agent
Test copies are identified as logged-in clones under their original profiles,
and their exact-profile usage endpoints return successfully. Account rows,
registered team membership and all sampled Codex credential hashes are unchanged.
Anonymous profile usage access remains 401. No model task was run during checks.

## Multiple skills folders and a shared Codex source

The teams UI now maintains a list of skill folders, supports adding/removing
entries, and has a separate Shared Codex directory picker and clear control.
The save endpoint canonicalizes/deduplicates paths, supports clearing, preserves
legacy skillsPath input/configs, and persists skillsPaths/sharedCodexPath while
preserving account/model/effort/role and file permissions. New copied members
inherit these fields. New-session prompts include every selected skills path
and shared AGENTS.md/RTK.md contents.

Only allowlisted plugin enablement/marketplace settings are passed to Codex.
Plugin cache, marketplace snapshots, skills and rules assets are linked into each
private profile, with a managed-link ledger for changing/disabling the source.
Private auth/config/MCP credentials/session files and preexisting private assets
are preserved. Shared resource contents remain live; new settings require a new
session. Plugin compatibility, connector authorization and hook trust remain
subject to the native CLI/account; Desktop-only tools are not transferred.

Three helper checks and one HTTP/tmux/PTY integration check verify asset sharing,
private auth/config preservation, idempotence, merging and source switching,
clearing, invalid TOML, metadata-only sources, multiple/deduplicated paths,
restart persistence, unchanged existing job snapshots and actual runner prompts
containing both selected skills folders and RTK instructions. All 60 checks and
the Vite build passed. A disposable Node VM exercised the picker/save handlers.
No browser visual verification is claimed.

Installed Codex CLI plugin discovery was also run in a disposable unauthenticated
profile using the shared source: it found six installed plugins, received RTK
instructions, and did not acquire auth.json. This checks native discovery, not
every plugin tool or external provider login. No real model inference was run.

Saved private SQLite and team-config backups, deployed, and applied the source
/Users/mac-dev05/.codex to both Team Agent Test members while retaining the
existing /Users/mac-dev05/.agents/skills selection. All sampled source/copied
Codex credential hashes were unchanged. The updated picker UI is served; a new
team session is needed to load the saved shared settings.

## Live usage for logged-in profiles with no local sessions

The reported Codex Leader profile had stored authentication but no session JSONL
files; the old implementation therefore had no local rate_limits/token_count
events to display. The per-profile usage action now queries native Codex App
Server account/rateLimits/read and account/usage/read using the selected profile.
It creates no thread or model task. Subscription quota works with zero local
session logs; account-wide token totals use a distinct label from session tokens.

The UI includes Refresh quota, a loading state, source/time labels and safe error
reasons. Logs and dated last-known live data remain fallback sources. Last-known
live data/errors remain available for normal polling only within the same login
generation. Authentication/check operations are serialized with usage reads;
API spend/budgets remain manual and quota percentages are not summed.

Four new checks exercise fragmented RPC responses, selected-profile environment
isolation, inherited API-key removal, no-log quota/token retrieval, absence of
model methods, unsupported token summaries, sanitized errors, last-known data,
reauthentication cutoffs and timeout child cleanup. The HTTP suite also checks a
409 during authentication. All 64 checks and the Vite build passed. A disposable
Node VM checked live quota/token labels, the refresh action and escaped failure
messages without fake zero values. No browser visual verification is claimed.

After deployment, the actual Codex Leader endpoint returned both subscription
quota windows and account token statistics with no local session token logs.
Normal usage polling retained that result, anonymous profile usage remained 401,
and the updated frontend bundle is served. No model inference was run for this
verification. The implementation uses the documented Codex App Server account
rate-limits/token-usage read methods; external provider billing was not fetched.

## Mixed Codex, Claude and Gemini teams

Removed the Codex-only restrictions from saved-team creation, member addition,
library validation, editing and execution. Existing Team Agent Test can now add
Claude/Gemini source accounts through the same Add agents dialog. Each copied
member retains its provider and private authentication directory; native models
use default or a user-entered CLI model/alias. Claude has native effort choices;
Gemini retains its CLI thinking settings. Codex catalog validation is unchanged.
This supersedes the earlier Codex-only team limitations recorded above.

The runner calls Codex exec, Claude print JSON/schema structured_output, or
Gemini prompt JSON/response as appropriate. Leaders delegate with Codex read-only,
Claude plan plus Read/Glob/Grep (so it can inspect skills), or Gemini plan; workers use Codex workspace-write,
Claude acceptEdits, or Gemini auto_edit. Claude uses permission-prompts none
to deny additional approvals without waiting for interactive input. These native permission modes are not
identical OS sandboxes. No bypass/yolo is enabled. Shared Codex plugins/rules
apply only to Codex members. Claude Keychain credentials are not exported when
copying a profile; the independent team profile may need its own login.

Verification: all 71 tests passed and production Vite build passed. Seven added
checks cover invocation/result normalization plus real tmux execution against
stand-in CLIs for all three providers: create/append/import, copied credentials,
native model/effort edits, every provider as coordinator, shared replies,
follow-ups across backend restarts, safe failure/retry, and worker termination.
The installed Claude/Gemini help and official headless docs were checked for
supported flags/envelopes. No real Claude/Gemini model request was made.

A Node VM harness executed the actual UI handlers for mixed source selection,
selected-team member submission, custom model/effort editing and mixed session
creation. This is functional handler verification, not visual browser testing.
After restarting the deployed LaunchAgent, authenticated APIs and the new bundle
were served successfully; anonymous team access remained 401. Team Agent Test
still has its two original members; its registry record and nine sampled native/
team credential, role and configuration files had unchanged hashes. Available
Claude and Gemini sources were confirmed without adding them to the user's team.

## Aligned account action rows

Account cards now use shared grid rows for headings, variable account information,
actions and clone details. Check, Usage, optional Login and Logout share one row
with equal button widths and heights. Terminal-login commands remain available
in the information area; signed-in accounts still omit Login. Archived restore
and usage actions use the same row styling.

Verified the actual account renderer with dummy account data in the in-app
browser: differing identity/path lengths, three/four actions, clone details,
desktop row alignment, equal button sizes, and a 320px viewport without action
text overflow. This used a disposable local fixture, not real account actions.
Syntax, production build and whitespace checks passed. No backend/auth changes.

## Persistent native sessions per team member

Replaced per-turn CLI spawning with one private, long-lived stdio connection per
member: Codex App Server thread/start + turn/start, Claude bidirectional stream
JSON, and Gemini ACP session/new + session/prompt. CLI processes stay alive while
the team is idle. Role/config context is seeded once, and per-member cursors send
only new shared messages on subsequent turns. Native session IDs/cursors are
stored in a mode-0600 agent-sessions.json journal. Reconnect resumes the exact
native ID; missing/corrupt metadata or unavailable native history fails safely
rather than silently resetting the conversation. The UI exposes per-agent native
IDs, PID and connection status. Authentication changes require stopping the team;
status/usage checks remain available. Older idle runners upgrade when opened or
sent a follow-up; active legacy work is not interrupted.

Regression checks now assert native PID/session identity across delegations,
follow-ups and backend restarts, native session restoration after stop/reopen,
recovery from each provider process exiting, one-time context seeding, incremental
shared history, no automatic model replay on reopen, safe missing-session errors,
corrupt metadata rejection, idle account locks, legacy-runner migration, and
termination of all workers. A macOS PTY-close failure was reproduced and sampled:
lazy stderr initialization after tmux teardown blocked shutdown and child reaping.
Initializing output streams before teardown and handling TTY input/output errors
resolved it; stop tests now verify native processes are gone.

A real installed Codex smoke run used a disposable private profile and working
directory: it remembered a random marker over two turns on the same PID/thread,
then remembered it after process reconnect with the same native thread ID and
without prompt-history replay. The source credential hash stayed unchanged and
the disposable profile was removed. Three small read-only model turns were used.
Claude/Gemini full lifecycle checks use protocol-compatible stand-in CLIs; their
installed flags and official stream/ACP protocol were verified, but no live
Claude/Gemini inference was performed for this change. The installed Gemini
ACP initialize handshake was also exercised without inference and confirmed
protocolVersion 1 plus loadSession support.

Final verification: all 76 tests, production build, syntax/whitespace checks and
an actual team-detail renderer harness passed. After restarting the LaunchAgent,
authenticated local APIs were healthy, and HTML/JS/CSS hashes matched the built
files over both localhost and verified HTTPS through the separate enrolled Mesh
node. Five sampled production credential/team files retained their hashes.
Listeners remain only 127.0.0.1:4310 and 100.96.0.3:8443; anonymous team API access
still returns 401. No production team members or saved tasks were changed.

## Deployment configuration

Deployment-specific service, VPN, DNS, and certificate records are maintained
outside this public repository. See [network configuration](network-access.md)
for the supported environment variables and default localhost service.

### Deployment separation — 2026-12-17

- The macOS installer now creates the generic `io.agentharbor.app` localhost
  service without consuming saved private VPN settings or certificate paths.
  The workspace header uses the current browser host.
- Service installation, uninstall, network access controls, HTTPS cookies, and
  localization checks passed: 19 tests, no failures. `npm run build` passed.
- The private service was restarted using its external controller. A separate
  enrolled VPN node received HTTPS 200 with certificate verification enabled;
  unauthenticated team API access returned 401. Local administration returned
  200, and both existing tmux pane PIDs were preserved.

## Live team flow diagram — 2026-12-07

Agent Teams now renders a selectable session diagram with the Team Runner as
the hub. Observed activity highlights the working member and routes the latest
assignment or worker reply through that hub. Nodes expose safe launch-command
descriptions, transport, PID and native thread/session IDs. The inspector shows
the complete selected shared message; history links can select older messages.
Older runners without telemetry remain readable without restarting their CLIs.

`npm test` passed 81/81, including authenticated/Origin-protected read-only team
WebSockets, activity/assignment/reply notifications, revision advancement, logout
revocation and preservation of running processes after viewer closure. Frontend
checks cover routing, idle states, escaped message text, absent legacy telemetry,
coalesced refreshes, disposal and reconnection after a stale-data failure.
`npm run build` and `git diff --check` passed. No dependencies were added.

The real application was exercised in the in-app browser against an isolated
temporary backend and protocol-compatible dummy CLIs, without model calls or
real account credentials. A delayed worker visibly received its leader's task
over WebSocket; mint arrows pointed leader → Runner → worker, and the inspector
displayed the assignment. After completion it displayed the worker reply and
idle state. Follow-ups retained both native PIDs/session IDs. Message selection,
draft preservation across polling/tab changes and workspace logout were checked.
Widths 375, 768 and 1440 had no horizontal document overflow; narrow layouts
used vertical connections. No browser console errors were recorded. Test data,
processes and the temporary browser tab were removed.

The macOS launchd service was redeployed. Loopback administration and HTTPS from
the separate enrolled Docker Mesh node returned identical HTML/JS/CSS hashes
(`index-RDEushln.js`, `index-CdnPtBpD.css`). A short-lived verification login read
the existing production run and received `team-changed` over its live channel;
the run remained available and reached idle after deployment. Twelve sampled
provider authentication/config files were byte-identical before/after. Listener
checks showed only 127.0.0.1:4310 and 100.96.0.3:8443, preserving WARP isolation.
This feature's browser verification used fixtures; it did not add another live
model-inference verification beyond the earlier native Codex smoke test.

## Team chat and separate terminal composer — 2026-12-07

Team sessions now use a three-column chat workspace: session history, per-session
question history, and a readable response stream with an anchored composer.
Question links scroll to the original turn without hiding context. Internal
agent exchanges are collapsible within each turn; final results are not repeated
in a separate result panel. The live flow diagram remains accessible through
the chat header, and team configuration is in a separate disclosure. Narrow
screens expose history through the Phiên/Câu hỏi controls.

Markdown uses Marked 18.4.0 followed by DOMPurify 3.5.1 with an allowlist limited
to prose, links, tables and code. Images, scripts, forms, event handlers and
JavaScript URLs are excluded. The isolated browser fixture included hostile HTML
and confirmed zero script/image/event-handler/JavaScript-link nodes in rendered
answers, with no browser console errors. Tables, headings, lists and fenced code
rendered correctly. Ordinary prose used the app's text font rather than monospace.

The terminal composer sends through the existing authenticated WebSocket/PTY,
with Enter to submit and Shift+Enter for multiline text. Multiline pastes respect
the terminal's bracketed-paste mode. Keyboard input goes through the composer by
default; direct interaction can be enabled for CLI menus. Terminal protocol
replies remain enabled. Drafts stay separate for each terminal and team session.
The browser sent a printf command through the new composer and visibly received
COMPOSER_OK from a real disposable shell. Direct-mode readonly state toggled
correctly. Switching terminals restored the right draft.

`npm test` passed 84/84, including turn grouping, legacy results, no stale answer
on an in-progress turn, and terminal payload framing. Browser checks exercised
Enter submission, busy-turn draft retention, question navigation, switching
sessions, and opening the live WebSocket graph. Widths 375, 768, 1024 and 1440
showed no horizontal document overflow; the composer stayed within the viewport.
Production dependency audit reported zero vulnerabilities. Build and whitespace
checks passed; Vite reports a nonblocking chunk-size advisory for the 512.93 kB
entry bundle (141.24 kB gzip) after adding the Markdown dependencies.

The rebuilt frontend is served by the existing macOS process; no backend or
running native agent needed restarting. Localhost and the distinct enrolled
Docker Mesh node returned matching HTML/JS/CSS hashes (`index-DW_OW1SW.js`,
`index-DSVnml5Y.css`). The authenticated production team API returned 200 and
its existing idle run remained available. Listener addresses remain
127.0.0.1:4310 and 100.96.0.3:8443. The disposable UI backend, shell/team processes,
temporary data and browser tab were cleaned up. Browser model responses used
protocol-compatible fixtures; no live model inference was needed for this UI.


## Local/SSH servers and CLI/API connections — 2026-12-07

The topbar server selector now switches operational HTTP and WebSocket traffic
between the current machine and saved SSH companions. SSH supports ssh-agent,
identity files, aliases/config and password askpass, with strict known_hosts
checking. The remote companion needs the current checkout, Node >=22.13, tmux
and installed npm dependencies. It runs over SSH stdio and opens only a temporary
loopback listener; setup is disabled and its temporary web login is revoked on
shutdown. A failed connection stays on the selected server's error screen.
Switching/closing viewers leaves detached native jobs running.

Accounts support CLI login, API Key through CLI, and direct provider API without
CLI. Keys and SSH passwords are write-only in HTTP responses, saved in private
0600 files, and absent from command arguments, settings JSON and browser values.
Team profile copies retain independent credentials and mode/model metadata.
Direct API conversations persist their IDs and message/tool history. Their tools
read/list/write within the workspace and read shared skills; no shell or CLI
plugins are available, and coordinators cannot write files. Billing stays manual.

`npm test` passed 98/98. Fourteen new tests exercise authenticated server CRUD,
password redaction, actual companion HTTP/PTY/WebSocket traffic via an SSH-process
fixture, detached-session continuity, safe quoting, disabled companion setup,
malformed JSON/ready metadata, independent API profiles and rotation, all three
provider tool protocols, persisted follow-ups, mixed API/CLI teams, path/symlink
restrictions, sanitized upstream errors and multiline terminal request framing.
Vite build and `git diff --check` passed. The bundle-size advisory remains
nonblocking (526.30 kB entry, 144.85 kB gzip); no dependencies were added.

Browser checks covered password SSH profile creation/check/edit, remote terminal
output SSH_UI_OK, switching hosts and reattaching, failure recovery without local
fallback, API account creation/check/key editing, and responsive widths 375, 768
and 1440 without horizontal overflow. Server controls disable while connecting.
An actual API-terminal process received a two-line prompt from the browser and
returned API_UI_MULTILINE_OK; the provider fixture recorded exactly one request
with the newline intact. No real SaaS key, model inference or external SSH host
was supplied: provider HTTP and SSH negotiation used isolated fixtures. Native
Codex 0.173 recognized the private API-key auth file without modifying default
credentials. Postman CLI was available but signed out; no Postman workspace or
hosted simulation was created or claimed as verification.

Production launchd was restarted after installing the verified build. Localhost
and a separate enrolled Docker Mesh node served identical HTML/JS/CSS hashes
(`index-BZUzSBjE.js`, `index-BOFadL1S.css`) with normal TLS validation. Bindings
remain 127.0.0.1:4310 and 100.96.0.3:8443. Production /api/servers returned 200
with an authenticated short-lived login and 401 anonymously; that login was
revoked. All three existing team run IDs/statuses survived (one idle, two stopped).
Eighteen original auth/config files, seven account records and nine settings
were byte/value unchanged after deployment. Test browser/backend and owned
fixture processes were closed; fixture data does not enter Git.

## Limits

- A live Codex team smoke call passed as recorded above; real coding workloads,
  Claude/Gemini model calls and provider login flows remain untested.
- Codex quota refresh reads live account rate limits, with local-log fallback.
  Claude/Gemini quota and API billing/budgets are manually reported.
- Existing SSH/Desktop terminals are discovered only; arbitrary PTYs cannot be
  attached. Codex app-server/exec-server/mcp services are excluded from discovery.
- No claim of surviving a Mac reboot, logout, sleep, or loss of network.
- No VPN-disconnect test was performed on the host (which would interrupt its
  other services). Negative access was verified from a non-Mesh Docker namespace
  and the LAN address; an owner test from a separate device with WARP off is a
  useful final environment check.

## Mobile Markdown reader — 2026-12-13

- Local Markdown links now open a full-screen reader instead of navigating to a filesystem-shaped web URL. Team Markdown and terminal OSC 8/plain paths are supported, including paths wrapped across phone terminal rows.
- Added authenticated, session/workspace-scoped reads for local and SSH servers. Tests cover relative links, file URLs, line suffixes, missing files, symlink/traversal escapes, UTF-8 and the 1 MiB limit.
- Real Chromium touch tests passed at 390×844 and 844×390: tap a report link, follow a relative document link, tap a wrapped terminal path, read in full screen and return using Back. Script/event-handler/javascript-URL payloads did not execute. This is browser emulation, not an actual iPhone/Safari test.
- The report and plan Markdown files are included on main as documentation; native Go/Rust implementation remains on refactor/architech.
- Main suite: 298/299 passed; the only failure is the previously reproduced installer-command.test.js:43 expectation. Production build passed. Reader/API regressions and mobile browser checks passed.
- Refactor validation: all 25 document/chat/session-tool/native-runtime checks passed after applying the same fix, retaining both native host and document-reader imports.
- Live launchd deployment now runs main from `/Users/mac-dev05/project/terminal-monitor-main`. The authenticated report endpoint returned 200 and the served frontend included the document reader. Both running terminal pane PIDs survived the web restart; the retained demo folder and localhost:5173 server remained available.


## Terminal hibernation — 2026-12-14

- Full Node suite: **351 passed, 0 failed, 0 skipped**. Final targeted lifecycle,
  native tmux, HTTP/WebSocket, API history and socket tests: **17 passed**.
- Frontend production build succeeded; the existing large-chunk warning remains.
- Controlled clocks verified 15-minute hibernation and complete 24-hour session
  deletion. Tests verified pane PID exit, shell cwd restoration, stable session
  IDs, native exact conversation arguments, API history without replay, attachment
  retention/deletion, authentication, silent background jobs, detached output and
  exclusion of Team/authentication terminals. Team regression suites passed.
- The installed Codex CLI completed a short real prompt, emitted its conversation
  ID, hibernated and resumed the same session with that ID.
- Real Gemini testing was blocked by an installed-CLI sign-in rejection saying
  the client was unsupported. The detached Claude harness did not pass workspace
  trust. Their native conversation completion was not verified; fixture checks
  passed and unknown states remain running.
- Main was restarted through its existing launchd service. localhost:4310 returned
  HTTP 200; existing session IDs/PIDs were preserved; a test-owned live shell ran
  a command through the native WebSocket PTY, activity tracking/auth/resume guards
  passed, and normal Stop removed the fixture.
- ChatGPT in-app browser access returned **Local browser access is unavailable for
  this chat**. Browser UI interaction was not verified in this run.


## Ten-agent team capacity — 2026-12-14

- Raised saved-team creation/import/addition and session creation/configuration
  limits from six to ten agents, including the leader. Updated both UI languages,
  default selection, remaining-capacity messages and English/Vietnamese guides.
- Full Node suite: **354 passed, 0 failed, 0 skipped**. Frontend build passed.
- Added HTTP integration checks for creating/importing ten members, adding eight
  members to an existing pair, ten-participant run snapshots/configuration,
  rejecting an eleventh without mutations and retaining ten across restart.
- A runner fixture verified one leader delegating to nine workers concurrently
  and collecting all nine replies before finishing.
- Oversized-input fixtures use invalid IDs beyond the request count limit, avoiding
  unnecessary account creation and interference with the separate 32-account cap.
- Updated the existing launchd service from the deleted main worktree to the
  current checkout. Service environment, network/TLS settings and stored data were
  retained; configuration and SQLite backups were saved before the update.
- Live localhost:4310 returned HTTP 200 and served the new frontend bundle. The
  authenticated API admitted ten IDs through the capacity guard, rejected eleven,
  and validated missing accounts without creating a test team.


## Prompt controls, UI, and network verification — 2026-12-16

- Production build passed with the locally bundled regular/bold terminal fonts.
- The complete test suite passed: 386 tests, 0 failures, 0 skipped. The test process cleared inherited `HOST`, `PORT`, `PUBLIC_ORIGIN`, `ALLOWED_CLIENT_CIDRS`, TLS paths, `LOCAL_PORT`, `VPN_ONLY`, `DATA_DIR`, and `WORKSPACE_ROOT`; production environment variables otherwise cause HTTP fixtures to start in HTTPS/VPN mode.
- The terminal composer checks passed again after adding an assertion that unsent multiline text does not show the routine draft hint.
- The routine draft hint is removed on desktop and mobile. Unsaved text is still retained, while connection and control-key messages remain available without the draft terminology.
- VPN HTTPS returned 200 with a valid certificate from a separate enrolled Mesh node. A non-Mesh Docker bridge could not connect. Localhost administration returned 200. See [network access](network-access.md).
- README demo clips were initially re-edits of existing dark recordings. Fresh native Safari captures subsequently replaced the English clips; see the fresh demo verification below and [demo provenance](demos/README.md).


## Live composer input and paused-only controls — 2026-12-16

- Removed routine queue/send hints below terminal composers and the team composer hint. Running and completed turns do not show the prompt-edit bar; it appears only for paused work that can continue, or while explicitly editing a request.
- Restored live typing for idle, ready agent terminals with no queued work. Busy/paused terminals retain local input for queued submission. The server advertises draft-streaming support so older servers keep their existing delivery behavior.
- Queued submission clears streamed Unicode characters on the server before pasting the full request. Tests verify actual tmux output, single delivery, retry preservation of a later input, and invalid character-count rejection.
- Build passed. Full isolated suite: **390 passed, 0 failed, 0 skipped**.
- Restarted the installed web service. Both existing terminal pane process IDs were preserved. Local authentication status and VPN HTTPS returned 200; TLS verification passed and private listener bindings were retained.


## Fresh English dark demos — 2026-12-16

- Recorded the current UI through native Safari Computer Use in a separate loopback-only demo instance with an isolated project and database. Production sessions were not used.
- Terminal clip: actual Codex request/response, Shell creation and command output, and repeated switching with retained session output. **13 frames, 63.20 seconds**, up from 35.00 seconds.
- Team clip: session creation, three selected agents, coordination prompt and task, real delegation/replies, a follow-up turn, and both specialists working in the live graph. **11 frames, 70.00 seconds**, up from 29.68 seconds.
- Both clips use English UI/captions, one dark theme, 1280 × 930 resolution, and infinite looping. All 24 source frames were reviewed; every encoded frame decoded successfully with the expected timing. Full-size decoded samples were inspected and README links checked.
- Both READMEs now show the new English recordings. No application code changed; the existing 390-test result above remains the latest code validation.


## Faster demos and usage reset times — 2026-12-16

- Halved every frame delay in both English GIFs: terminal/Shell **31.60 seconds**, team **35.00 seconds**. Fully decoded and compared all 24 frames with the previous files; pixels, dimensions, frame counts, and looping are unchanged.
- The terminal usage tooltip now shows a separate reset time for each quota window and manual fallback, using the selected UI language and the device timezone. Missing reset times display `—`.
- Usage indicator tests: **8 passed**, including English/Vietnamese reset dates, independent window dates, manual fallback, and unknown reset time. Related localization/account/team/status-line checks: **20 passed**. Production build passed with the existing chunk-size warning.


## Multiline drafts and false processing state — 2026-12-16

- Reproduced the reported stuck-processing state through a real WebSocket/tmux integration test: a newline inside an unsent bracketed paste marked Codex busy even though no turn started.
- Codex input tracking now distinguishes pasted newlines from submission, including paste markers split across packets. The detector retains only a partial marker, and resets when a terminal is removed or recreated.
- The regression failed before the fix and passed afterward. The same test verifies one delivery, return to idle after completion, and safe retries. Boundary tests cover every paste split, character-by-character packets, and Enter before/after a paste.
- Full isolated suite: **392 passed, 0 failed, 0 skipped**. Restarted the installed backend; local frontend/authentication returned 200 and the existing native terminal process ID was preserved.
- Removed the demo-recording description paragraph from both READMEs as requested.


## Current edits, paused steering, cancellation, and copy — 2026-12-16

- Applying a paused current edit now runs the revision before pending requests. Paused Steer drops the old continuation and starts the selected queued request first. Revision checks and retry deduplication remain enforced.
- Added a visible current-request Cancel action for running/paused work. It interrupts the turn, discards its continuation, and holds the remaining queue. Pending rows also show an explicit Cancel label. Native conversations and processes remain available.
- Native Copy now selects a temporary text field using a snapshot of xterm's selection, then restores focus. Safari Computer Use verified Cmd+C and Ctrl+C by pasting the exact Vietnamese sample into another field with xterm's input read-only. The isolated browser tab and loopback fixture were closed afterward.
- Real terminal/team integration tests cover Apply ordering, paused Steer, stale revisions, cancellation, retained pending work, and no replay of the replaced task. Full isolated suite: **398 passed, 0 failed, 0 skipped**. Production build passed with the existing chunk warning.
- Restarted the installed backend. Local frontend/authentication returned 200, the new frontend bundle was served, and the existing native terminal PID was preserved.

## Grouped request controls and status badges — 2026-12-16

- Current Edit/Cancel actions now share one nonwrapping button group on desktop and mobile. The status can wrap independently on narrow screens; paused/pausing badges use amber and processing uses green.
- Completed idle work still hides the controls. Composer tests verify adjacent Edit/Cancel buttons, processing/paused/pausing labels, empty pausing actions, and unchanged submit/resume behavior.
- Related composer, mobile-control, and localization checks: **59 passed**. Production build and whitespace checks passed; localhost serves the new assets. Native browser preview was unavailable in this run (`cgWindowNotFound`); no new visual browser verification is claimed.


### Team prompt reuse and worker consultation — 2026-12-20

Result: 167 related tests passed across the command groups below, with the two independently reproduced pre-existing failures noted at the end excluded from the passing runs. `npm run build` passed with the existing Vite bundle-size warning.

- `test/team-prompts.test.js`: bootstrap/change detection, complete evidence aliases, frozen parallel snapshots, and worker consultation/privilege boundaries.
- `test/agent-sessions.test.js`: acknowledgement persists across native/API reconnection; failed sends cannot acknowledge new context.
- `test/team-harness.test.js` and `test/provider-runs.test.js`: consultation stays blocked, preserves acceptance criteria, reaches the leader, resumes, and cannot be accepted as finished work or grant permissions.
- `test/mixed-teams.test.js`: durable Codex/Claude/Antigravity conversations, service restarts, idle runner upgrade, and native consultation round trips with each leader provider.
- `test/prompt-controls.test.js`, `test/team-access.test.js`, and `test/leader-subagents-native.test.js`: pause/edit/steer, authorization, and review helper regressions.
- A deterministic before/after fixture with one worker report reduced Harbor-authored prompt characters from 32,073 to 22,267 (30.6%). The leader received the complete report once instead of twice and both runs required acceptance. This measures application payload characters, not billed tokens or live model answer quality; CLI instruction/catalog overhead remains.
- The existing `test/team-flow.test.js` case “waking a team abandons a suspended fetch...” fails with `Cannot read properties of undefined (reading 'open')` on clean HEAD as well. Consultation flow tests and other flow cases are checked separately; the unrelated wake-up test is unchanged.
- The existing `test/teams.test.js` case “workers send privileged work to the leader...” also fails on clean HEAD (`null` versus `LEADER_PRIVILEGED_FLOW_OK`). The remaining teams/lifecycle tests pass with that case excluded; native privilege-boundary tests are run separately.


### Explicit terminal hibernation and idle heartbeat regression — 2026-12-20

- Native activity revisions ignore quota/status-only polling timestamps while busy/ready/session/completion transitions remain activity. Stable screen redraws do not renew idle time; new screen contents, actual input, busy transitions, shell jobs, unknown state and final destructive rechecks remain protected.
- `test/terminal-hibernation.test.js` reproduces status heartbeats between asynchronous sampling and commit, identical repaint output, changed native output, busy transitions, exact native resume IDs and process release.
- The authenticated manual hibernate API uses the same checkpoint/save/kill path, preserves attachments, sends the lifecycle event, revokes sudo and rejects active/ready queued work. Resume keeps the original terminal ID. HTTP/WS and Origin/auth tests are included.
- 75 relevant tests passed across lifecycle/activity, hibernation HTTP/WS, prompt controls, terminal I/O/sudo, composer/navigation and localization suites. A browser fixture checked the actual terminal header and sleep/resume handlers in Chromium and WebKit at widths 320, 390 and 1280, in light/dark themes: one action row, visible Hibernate/Resume states and busy-error recovery.


## Team-wide prompt reuse and active-agent logos — 2026-12-20

- The processing/approval row resolves the active member by ID and displays its existing provider logo next to its escaped name. Unassigned and paused states retain their localized messages. The existing shared identity styles handle long names without a new layout.
- Prompt protocol v2 applies to Codex, Claude and Antigravity leaders/workers. Own-role text is included once; long assignments and checkpoint task/report duplicates reference exact source text. Checkpoint stamps track each task per acknowledged native thread: updates include changed tasks, while initial/new-request/old-protocol ledgers replace the prior ledger. Failed sends leave acknowledgements unchanged. Full new shared messages, acceptance criteria, consultation and privilege boundaries remain available; no transcript pruning, model/effort changes or session resets are used.
- Review planners receive request objects without nested JSON serialization or the previous 16,000-character cut. Review context uses exact report references when the same requesting worker's complete report is present, and retains whole neighboring messages instead of slicing JSON at 24,000 characters. Helpers remain isolated/read-only and advisory.
- `node --test test/team-prompts.test.js test/team-harness.test.js test/leader-subagents.test.js test/agent-sessions.test.js test/team-conversation.test.js test/leader-subagents-native.test.js test/mixed-teams.test.js`: 58 passed. Covers all three native protocols, same-thread reconnect/restart, failed-send acknowledgements, full/delta ledgers, source provenance, frozen parallel checkpoints, complete long evidence and worker consultations.
- Related team lifecycle/API, configuration, provider, header, harness UI, flow and localization regressions: 113 passed. Excluded the two previously reproduced baseline failures (`workers send privileged work` and `waking a team`), documented in the earlier verification entries; this is not a clean full-suite claim.
- Deterministic before/after prompt measurements compare the previous commit with this change, using one leader, three provider workers, complete reports, a review and a later unchanged checkpoint. Short context: leader 13,073 → 9,681 characters (25.9%), workers 12,364–12,372 → 8,975–8,980 (27.4%). Detailed roles/tasks/evidence: leader 64,457 → 31,306 (51.4%), workers 65,913–65,934 → 30,591–30,596 (53.6%). These are Harbor-authored prompt characters, not measured total/billed token savings or a live-model quality comparison. Native CLI system/tool catalogs and previously consumed tokens remain separate.
- 18 responsive Chromium/WebKit cases passed at 320/390/1280px for all three logos, processing/approval states, long escaped names, Vietnamese/English and light/dark themes, with no horizontal overflow. Physical Windows/iPhone browser testing was not performed.
- Production build passed with the existing Vite chunk-size warning.


## Terminal Pause session labels and process release — 2026-12-20

- Terminal action, paused session status and filter now say **Tạm dừng phiên / Pause session**. Footer, resume notice and related server errors use pause terminology; the established `hibernated` storage/API identifiers remain compatible. A paused status takes precedence over a socket that has not closed yet.
- The action retains the existing resource-release path: persist output/native conversation metadata, close tmux/CLI, reopen only the saved conversation on explicit resume. Busy/unknown work is protected; finish or pause the current request before pausing the whole session. Prompt editing controls retain their existing behavior.
- 34 tests passed across terminal lifecycle/hibernation API, prompt controls, navigation and i18n. A new real-tmux regression verifies both the CLI PID and pane PID exit after manual pause, the pane cannot be attached, history survives runtime recreation, and resume uses the exact native ID and original session creation time. Authentication, Origin, attachments, busy guards and expiry checks remain covered.
- 12 Chromium/WebKit cases passed at 320/390/1280px in both themes, including Vietnamese/English labels, paused status while socket closure is pending, single-row controls, error recovery and resume.
- Production build and `git diff --check` passed; Vite retains its existing chunk-size warning.


## Actual team token audit, cache accounting and compact formatting — 2026-12-20

- Audited saved native transcripts for the same 33-character user request, selected models/efforts and 175-character role files. The v1 one-request Codex leader used 36,645 input / 292 output; the v2 leader used 40,654 / 288. Its first call decreased 17,976 → 17,562, but its concluding call increased 18,669 → 23,092; the latter transcript contains an extra 13,369-character CLI developer skill catalog. Harbor's two user payloads totaled 6,325 → 6,218 characters, so smaller Harbor text did not yield smaller total native input. Antigravity cold-start input changed only 24,699 → 24,627. Previous character-only benchmark percentages must not be interpreted as real token savings.
- Antigravity truncates USER_EXPLICIT content in its own transcript (`truncated_fields` includes content); those excerpts cannot support full prompt-length comparisons. Replaying the complete current job against the deployed formatter gives first leader 4,631 → 4,490 characters and first worker 4,179 → 3,999. These are formatting reductions, not a new live-model token result. Roles, instructions, acceptance, complete evidence, chosen models and effort are preserved.
- The latest audited v2 leader call reports 23,092 input = 17,559 cached + 5,533 outside cache. In the prior warm Antigravity session, the second model call reports 2,240 fresh input plus 23,397 cache reads = 25,637 total input. Its previous cumulative 26,939 omitted cache reads; corrected total is 50,336, including 23,397 cached. This is a reporting correction, not added model execution. Cold-start Antigravity usage remains unchanged.
- The agent modal now distinguishes accumulated session input/output from the latest model call's input/output and cache breakdown. Codex cumulative snapshots and Claude/Antigravity streamed records remain deduplicated. API responses persist latest-call/cache counters; missing old cache counters stay unknown. Across native replacements, latest-call timestamps must establish ordering rather than relying on reference enumeration. No old counters are reset or reduced artificially.
- Compact wire formatting preserves the deployed v2 context fingerprint, avoiding a forced role/bootstrap resend. A separate runner format marker upgrades idle runners before their next request without resetting native IDs or replaying tasks. Active work is not interrupted.
- 77 related token/API, agent-session, prompt, harness, provider, helper and modal tests passed; 65 team API/lifecycle regressions passed with the previously reproduced `workers send privileged work` baseline failure excluded. The formatting-upgrade regression covers all three native conversations and one role seed each. Token checks cover cumulative versus latest usage, cache inclusion/exclusion, streaming duplicates, unknown counters, missing latest-call usage, timestamp ordering and reconnect persistence.
- 12 Chromium/WebKit modal cases passed at 320/390/1280px and landscape, both themes/languages, long counters, unknown cache values, scroll/focus retention, blur/backdrop and close behavior. Physical-device testing and a new paid model A/B run were not performed. Production build and `git diff --check` passed with the existing Vite size warning.


## Shared workspace Code change visibility — 2026-12-20

- The Update session had a valid persisted review baseline and approximately 545 KiB of changes across 80 files. Its blank viewer came from the unconditional shared-workspace 409 guard; committed code remained in Git. GET now returns the baseline diff with `sharedWorkspace:true`, including commits made since that baseline. The UI labels workspace-wide scope, renders literal diff text and hides review controls.
- Shared workspaces still reject both Approve and Reject at the API, including decisions queued before sharing begins and sessions whose siblings were subsequently removed. Prior approvals are not shown as authoritative for a shared workspace. Existing baseline/scope checks, size limits, private-index behavior and revision validation remain intact.
- 27 related tests passed across review/API, UI and i18n. Covers staged/unstaged/new/binary/symlink files, already-committed changes, read-only shared diffs, queued approval races, unchanged real index/project files, retained shared flags after sibling removal, and authenticated local/SSH access.
- 12 Chromium/WebKit cases passed at 320/390/1280px in both themes using the actual 80-file diff. Verified exact escaped text, added/removed/heading colors, horizontal/vertical scrolling, reload, hidden review actions and Back. Physical iPhone testing was not performed.
- Production build and `git diff --check` passed; Vite retains its existing chunk-size warning.


## Team user-message bubble spacing — 2026-12-20

- Reproduced a mobile CSS override that restored 10px bottom margin on the last paragraph inside a user bubble: measured top inset 9px, bottom inset 19px in WebKit at 390px. Scoped first/last Markdown block margins to zero within team user messages; paragraph spacing inside the message and assistant styles remain unchanged.
- 12 Chromium/WebKit cases passed at 320/390/1280px in both themes, covering seven message types (short/long text, line breaks, multiple paragraphs, list, heading and code block). Verified balanced top/bottom insets, no horizontal bubble overflow and retained internal paragraph spacing.
- Production build and `git diff --check` passed with the existing Vite chunk-size warning. No backend restart or model requests are needed for this CSS change.
