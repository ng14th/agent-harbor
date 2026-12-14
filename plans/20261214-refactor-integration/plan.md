# Refactor integration deployment

## Problem

The integration build must include every feature currently on main and keep its Go/Rust runtime changes. A separate deployment on port 4389 is needed for the next day's testing, without replacing main, sharing its database, or interrupting existing terminal/demo sessions.

## Solution

Audit main/refactor commit ancestry and the final file differences, merge main into refactor, and deploy a clean checkout of the synchronized refactor commit. Use a separate macOS launchd service, database, tmux socket and logs. Reuse the existing web administrator's salted password record for login; do not copy production sessions, agent profiles or transcripts. Require native runtimes in the deployed process. Expose HTTPS on the existing WARP address at port 4389 and a separate loopback administration listener.

## Handling Plan

1. Fetch and compare main/refactor: verify shared feature files match and remaining differences are intentional native integration. Merge main into refactor and verify main ancestry.
2. Build Go/Rust and frontend from a clean deployment checkout. Run the full Node suite and native smoke checks.
3. Initialize isolated test data and install a distinct launchd service with KeepAlive/RunAtLoad. Preserve main's service, data, active terminal pane PIDs and demo.
4. Verify authenticated monitoring, native terminal I/O/reconnect, review approval/rejection, images, document reading, web preview and desktop/mobile UI. Record the deployed commit, URL, test results and known limitations.

## Verification Run Set

- Git fetch, semantic diff, `merge-base --is-ancestor main refactor/architech`, remote SHA equality.
- `npm ci`, `npm run build:native`, `npm run build`, `npm test`.
- Go race tests and Rust tests; native-required monitoring/PTY smoke.
- Live HTTPS and loopback API checks; browser checks at desktop and mobile dimensions; verify the running Rust process and isolated data/tmux paths.
- Compare main pane PIDs before/after; demo port 5173 remains HTTP 200.

## Results and Report

### Main synchronization

- Main audited: `f149718914bb843a467a4ba7479df50aaadb46c0`. Shared feature files match. The initial 22 tracked differences are Go/Rust integration, build/CI helpers, the 50-server limit and native tests; no main feature was semantically missing.
- Merged main ancestry into refactor with `d38533bda0a443838bc20887b84921155dcd7f85`; the committed native source tree was unchanged by the merge. Main is an ancestor of refactor.
- Deployment isolation fixes: `d70a616` adds `SESSION_COOKIE_NAME` with the unchanged default `tm_session`; `929d8c74fb6f0d82c86634278d8cb0a9f7d05866` pins the private SSH companion to its internal cookie name. This prevents same-host/different-port logins from overwriting main's browser cookie.
- Main and `backup/main-2026-12-13` were not modified. Existing uncommitted font/CSS/deploy work was preserved and excluded from the clean deployment checkout.

### Feature coverage

| Main feature | Verification on refactor |
| --- | --- |
| Terminal input, arrows, clipboard, Vietnamese/IME, persistence | Node suite; real native PTY input/resize/disconnect/reconnect on the deployed instance |
| Agent profiles, API/CLI settings, quota and history | Existing account/provider suites; no real paid provider prompts sent |
| Agent teams, workers, skills, pause/resume and sudo routing | Existing team/API/SSH fixtures in the full suite |
| Session images → Code change → Web preview | Actual desktop/mobile browser checks verified button order and fullscreen dialogs |
| Review approve/reject | Deployed API and browser checks, without changing reviewed files |
| Automatic local web preview and Back | Deployed preview proxy against the preserved demo at port 5173; mobile controls do not overlap the frame |
| Markdown reports and clickable Codex captions | Document API plus actual tmux TUI through Rust PTY, desktop/mobile OSC8 and caption-only fixtures; zero mouse bytes forwarded to the fixture agent |
| Voice in terminal/team composer | Voice unit tests and deployed terminal microphone button; physical microphone/provider transcription remains a manual check |
| Server CPU/RAM/Disk | Deployed overview reports real capacity; running Rust child verified |
| Multiple servers and remote sessions | Go race tests and 50-worker integration fixture, with dropped-peer/reconnect/channel isolation; not 50 physical servers |
| Login/HTTPS/network policy | Auth/network suite, separate-cookie HTTP/WS/logout checks; deployed source CIDR/Host/Origin policies retained |

### Build and checks

- Clean checkout: `npm ci` passed (0 audit vulnerabilities); `npm run build:native` and `npm run build` passed. Rust SDK was provided through the existing private toolchain at `~/.cache/agent-harbor-toolchain`; it is not needed by the running service.
- Go `go test -race ./...`: passed. Rust `cargo test --locked`: 2/2 passed.
- Full Node suite in the deployment checkout: **309/310 passed**, no skips. Sole failure remains the known baseline `test/installer-command.test.js:43`, missing expected exception `/phải trống/`, previously reproduced on original main. It was not changed by this deployment.
- Native-required smoke: monitoring + real PTY passed with `HARBOR_REQUIRE_NATIVE=1`.
- Deployed HTTP API/browser checks passed for monitoring, native shell reconnect, review approve/reject, Markdown, image upload/gallery, automatic web preview, desktop UI and mobile UI (390 × 844 emulation). These are not physical-phone or full real-provider end-to-end tests.
- Existing main's two running pane PIDs were unchanged; its report API and frontend still passed checks. Original demo port 5173 remained HTTP 200; its folder/session were not removed.

### Deployment and tomorrow's test

- Runtime source revision: `929d8c74fb6f0d82c86634278d8cb0a9f7d05866` from `refactor/architech`; clean detached checkout at `/Users/mac-dev05/project/terminal-monitor-refactor`. A subsequent documentation-only commit may advance the checkout without changing runtime code.
- Intended WARP URL: **https://terminal.lab14.io.vn:4389**. HTTPS listener verified on `100.96.0.3:4389`, reusing the existing certificate. Local administration/check URL: **http://localhost:4390**, verified HTTP 200.
- Separate launchd label: `vn.lab14.terminal-monitor-refactor`, with RunAtLoad and KeepAlive. Plist: `~/Library/LaunchAgents/vn.lab14.terminal-monitor-refactor.plist`. Native runtimes are required; the Rust host process was observed under this service.
- Data/logs: `~/.local/share/terminal-monitor-refactor`; separate database and tmux socket. Cookie: `tm_refactor_session`. Use the existing web administrator username/password; custom agent profiles, transcripts and main's sessions were not copied. Default provider profiles still refer to the CLI profiles on this same host.
- Retained test shell: **Refactor integration**, workspace `~/.local/share/terminal-monitor-refactor/integration-fixture`, containing a Markdown file, a Git diff and an uploaded image. Existing demo at `http://localhost:5173/` is available through Web preview. This fixture remains available for tomorrow.
- Logs: `service.log` and `service-error.log` in the isolated data directory. Restart only this service with `launchctl kickstart -k gui/$(id -u)/vn.lab14.terminal-monitor-refactor`; do not use the generic service command, which manages main's label.
- **Network verification limit:** this Mac's self-connection to its own WARP IP timed out on both the existing main HTTPS port 8443 and new port 4389. The new listener and loopback APIs are running; access from another WARP client/physical phone has not been verified. No global WARP routes or main proxy settings were altered.
