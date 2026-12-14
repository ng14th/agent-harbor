# Refactor UI integration report

- Date: 2026-12-14 (Asia/Vientiane).
- Target: `http://localhost:8439/` on `refactor/architech`, starting revision `a49ef9a`.
- Controller: ChatGPT in-app webview on the user's Mac; desktop and 390 × 844 viewport.
- Scope: actual browser interactions plus separately identified supporting integration checks. This is not a claim that every provider, operating system or destructive flow passed.

## Coverage matrix

| Area | Browser evidence | Outcome |
| --- | --- | --- |
| Authentication | Existing authenticated session survives reload; separate loopback-host tab shows sign-in and rejects invalid credentials | Passed those paths; successful password entry and logout of the administrator were not exercised |
| Navigation/preferences | English/Vietnamese and dark/light persist after reload | Passed; English/dark restored |
| Server management | Local Check succeeds; add/edit loopback SSH configuration on refused port 1; Check displays failure; approved removal leaves local server intact | Passed; no reachable remote SSH host was supplied |
| Monitoring | Live CPU/RAM/disk, six RAM details and translated labels | Passed |
| Account status/filtering | Three installed default providers; root/clone grouping, search, provider filters and active-session logout guard | Passed |
| Personal account creation | Required-folder error; UI-created installer profile with a new server folder | Passed through browser folder fallback; an additional empty profile was prepared through the application module |
| Configuration import | Invalid JSON rejected; valid TOML saved for the empty test profile | Passed; no real token entered or disclosed |
| Login commands | macOS/Linux/PowerShell variants render; Check sign-in correctly reports unsigned empty profile | Passed those paths; new external OAuth/device login not performed |
| Account archive/restore | User-approved sign-out/archive of the empty profile; Removed list; Restore profile returns it to managed profiles | Passed; no system account logged out |
| Installer | Browser-created folder/profile; harmless printf/tee command; installation terminal completes with status 0 | Passed; sentinel file independently confirms execution in the chosen directory; no software downloaded |
| Folder browser | Native chooser failure injected only into the 8439 server's chooser child; fallback navigation, new-folder creation and selection | Passed fallback; successful Finder completion remains unverified |
| Shell | Empty-name and relative-path validation; create in own Git fixture; Unicode, shell state and command output | Passed |
| Reconnect/drafts | Unsent draft survives navigation; reconnect retains shell state; counter command produces exactly 1 | Passed |
| Input controls | Ctrl+C interrupts sleep; virtual Up/Enter; direct terminal typing; tool-written clipboard paste | Passed |
| Copy | App Copy reports success; independent async Clipboard API and execCommand control pages show the same unchanged automation clipboard | Environment observation limitation; device clipboard copy is not claimed as passed |
| Real Codex | PNG and Markdown uploaded with the file chooser; short real prompt reads both correctly | Passed: `UI_E2E_CODEX_OK`, correct document title and white 1×1 image, about 23 seconds |
| Images/isolation | Draft fullscreen, sent gallery/fullscreen/close; second session in the same workspace remains empty | Passed |
| Documents | Actual shell OSC8 link opens rendered Markdown/table; nested document; Back to terminal | Passed |
| Git review | Real session-baseline diff; approve/reject with notes | Passed; fixture change remains intact |
| Preview | Scoped loopback proxy, script interaction, refresh, fullscreen Back; external destination rejected | Passed using dedicated loopback 18439 fixture |
| Team folder/members | Browser-created team from two empty profiles; rename; provider-filtered Add agents preserves existing members | Passed; initial real-provider team was prepared through the application module before fallback testing |
| Team settings | Edit three providers' name/role; Codex/Claude effort; Gemini effort unavailable as designed; model catalog; skills apply/clear for 3 and shared directory apply/clear for 2 Codex agents | Passed configuration persistence; actual third-party plugin execution not exercised |
| Real team execution | Codex leader delegates to Claude/Gemini; actual stdio child commands, PIDs and conversation IDs appear in live WebSocket flow | Partial: Claude gateway HTTP 524; Gemini RPC session/new rejects unsupported client |
| Team follow-up | After provider error, retained Codex conversation returns `UI_E2E_TEAM_FOLLOWUP_OK` | Passed |
| Team lifecycle | Pause during a turn, Continue, confirmed idle Paused state, change session name/membership while retaining history, End session and follow-up-triggered resume | Passed; final real team session stopped with history kept |
| Team flow/usage | Live coordinator/agent selection and exchanges; source-account quota presentation and unavailable-source labels | Passed UI; quota includes activity outside this test |
| Mobile | Menu navigation, account dialog bounds, team conversation/draft, shell resize/control menu and actual command `UI_E2E_MOBILE_OK`; no horizontal document overflow at 390 × 844 | Passed viewport checks; physical touch keyboard/device not tested |
| Voice/sudo/security | Controls visible; baseline lifecycle/access tests | Actual microphone, sudo elevation and security expansion not exercised |
| Destructive paths | Approved SSH configuration removal and empty-profile archive/restore | Team deletion and permanent session deletion not exercised |

## Confirmed defect and fix

A real Claude failure arrived with `type: result`, `is_error: true`, `subtype: success` and an HTTP 524 diagnostic. Agent Harbor correctly showed an error turn, but its diagnostic headline incorrectly said `Claude: success`.

- Error results now use the failure headline when subtype is empty or `success`; meaningful error subtypes and sanitized provider details remain intact.
- Changed `server/modules/agents/agent-sessions.js` on refactor and `server/agent-sessions.js` on main.
- Regression uses an actual child-process stream protocol for success/empty/error subtypes. It failed before the fix, then passed after the fix; also checks HTTP detail preservation and credential redaction.
- Existing saved conversations are historical evidence and are not rewritten. The external 524 itself cannot be repaired by changing this diagnostic.

## Main/refactor parity follow-up

The build comparison exposed pre-existing main gaps: refactor’s compact mobile team/terminal styles and responsive terminal font sizing, plus SSH configuration capacity (main 16 versus refactor 50) and its English label. These existing refactor behaviors were copied to main without moving its flat source layout. Both final builds now produce byte-identical frontend assets. The refactor’s Go/Rust/native transport implementation remains its intended backend architecture.

## Provider and environment limits

- Claude's configured inference gateway returned HTTP 524 after its upstream timeout. A successful Claude member response is not claimed.
- Gemini's real ACP response rejected `session/new` with RPC -32000 and said this client is no longer supported for individual Code Assist. A successful Gemini response or complete three-provider team result is not claimed. No account migration or credential change was attempted.
- Finder opened during testing but completion could not be observed reliably. Its browser fallback was exercised by terminating only chooser subprocesses belonging to this isolated test server; this fault injection does not establish native Finder success.
- Clipboard uncertainty was reproduced on a separate minimal control page, preventing an unsupported application patch.
- Initial preview fixture had invalid inline-handler quoting; corrected the fixture. The shell printed a pre-existing missing-pyenv warning. Neither is an application defect.
- Browser console observations contained only the two earlier syntax errors from that preview fixture, with no additional captured application errors.

## Verification

- Fresh baseline: `npm test` — 333/333 passed, zero skips.
- Regression before fix: failed on the misleading `Claude: success` headline.
- Targeted agent-session suite after fix: 6/6 passed.
- Production builds: both branches passed. Existing bundle-size warning remains.
- Final complete suites after the Claude fix: refactor **334/334**, main **328/328**, zero skips/failures.
- After the additional main parity changes: 61 terminal/mobile/viewport/tool tests and 19 server/proxy/i18n tests passed.
- Supporting capacity boundary checks on both branches: accept 50 SSH configurations, reject the 51st, permit editing an existing configuration at capacity; no remote connection requested.
- Final JS and CSS production assets are byte-identical between main and refactor.
- Supporting checks confirm installer sentinel `UI_E2E_INSTALL_OK`, preserved Git fixture contents and stopped real team state.
- Final local-server restart: authenticated browser session remained valid, live monitoring resumed, and a real shell command returned `UI_E2E_AFTER_SERVER_RESTART:1`, proving its tmux variable survived. Desktop viewport was 909px with no horizontal overflow; app tab left on Monitoring server.

## Retained test data and cleanup

All new data is confined to `~/.local/share/terminal-monitor-refactor-local-8439`.

- Workspaces: `ui-e2e-20261214`, `ui-e2e-team-20261214`, `ui-e2e-install-20261214`, `ui-e2e-created-team-20261214`.
- Terminal records: `UI-E2E Shell`, `UI-E2E Codex`, the completed installer terminal and stopped `UI-E2E Real Team checked`.
- Teams: `UI-E2E Team` and `UI-E2E Created Team checked`; profiles/clones remain local for review. Empty personal profile was restored during its recovery test.
- The disposable SSH configuration was removed with the user's explicit confirmation.
- Temporary browser tabs closed; desktop viewport restored; authenticated app tab retained. No administrator/system-provider logout, password reset, main-service restart or existing user-session termination.
- The dedicated test preview server on 18439 was stopped after verification. Localhost 8439 stays available; open Preview after restarting that fixture server if needed.
- Screenshots and visible browser observations are in the chat's tool evidence. No credentials, account emails or raw authentication artifacts are committed in this report.
