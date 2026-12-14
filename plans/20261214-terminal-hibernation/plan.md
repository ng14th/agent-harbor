# Terminal idle hibernation

## Problem

Ordinary shell/agent tmux sessions retain their processes while unused. The user
requested RAM-releasing hibernation after 15 idle minutes and deletion equivalent
to Stop session after 24 idle hours. Team Agent must retain its existing behavior.
The user accepted loss of shell in-memory state when hibernating.

## Solution

Track real pane output and accepted user input independently of browser viewers.
Only act on ordinary `kind=agent` terminals after positively identifying an idle
prompt; unknown/busy states fail safe. Capture terminal history before terminating
its owned process tree. Preserve the same session record, workspace, review and
image scope through hibernation; resume is explicit, never triggered by polling.
Require an exact native conversation ID from the provider activity hook before
hibernating; never guess with `--last` or `latest`. Direct API terminals retain a
stable history ID. The 24-hour deadline stays anchored to last activity and uses
the existing session removal/image cleanup path. Team/login/logout/check/install
terminals are outside this policy.

## Handling Plan

1. Add persisted lifecycle/activity policy and safe idle detection; test real tmux
   output without viewers and quiet foreground work.
2. Add hibernate/history/resume for ordinary terminals, stable API history and
   provider resume arguments; verify process exit, history and identity retention.
3. Connect background sweep, socket input tracking and normal deletion cleanup;
   test 15-minute/24-hour boundaries with a controlled clock and Team exclusion.
4. Add hibernated status and explicit Resume UI without automatic reconnect wake;
   verify shell/agent state, images/reviews and desktop/mobile behavior.
5. Run regression/integration/build checks, deploy main to 4310, verify the live
   service with test-owned sessions and record limitations.

## Verification Run Set

- Targeted lifecycle, terminal socket, API terminal and UI tests.
- Real tmux shell idle/output/foreground-job fixtures with a controlled clock.
- Native provider resume argument/identity fixtures; no guessed shared history.
- Existing Team suites unchanged; full `npm test` and `npm run build`.
- Browser UI checks through ChatGPT in-app webview where available.

## Results and Report

- Full Node suite: 351/351 passed, including existing Team suites.
- Real tmux/HTTP/WebSocket tests passed with controlled 15-minute/24-hour clocks;
  verified PID exit, cwd/identity/history retention, authentication, attachments,
  silent jobs, detached output, configuration preservation and Team PID exclusion.
- Real installed Codex completed a short prompt, reported its exact conversation
  ID through notify, hibernated and resumed the same session/conversation.
- Production frontend build passed; existing bundle-size warning remains.
- ChatGPT in-app browser returned "Local browser access is unavailable for this
  chat". Direct UI verification is blocked; no browser UI pass is claimed.
- Deployed main to localhost:4310 through the existing launchd service; HTTP 200,
  existing session IDs/PIDs preserved, real native-PTY shell command succeeded,
  accepted input updated activity, unauthorized history rejected, explicit resume
  guard checked and the test-owned live session removed through normal Stop.
- Additional native checks: Gemini could not authenticate because its installed
  CLI reported that this client was no longer supported. Claude did not get past
  the workspace trust prompt in the detached test harness. Neither is counted as
  a successful real-provider test; their hook/resume fixture tests passed.
- Final targeted lifecycle/socket/API checks: 17/17 passed after the last backend
  changes. No Team source files were modified.
- Existing CLI processes without activity hooks remain running while their state
  is unknown; fresh Codex needs its first completed turn to identify its history.
