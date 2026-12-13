# Markdown links in the terminal

## Problem

Codex can render a blue underlined caption without an OSC8 URL. A plain-path link provider cannot recover its hidden destination. Tmux also needs hyperlink feature negotiation, and local selection previously intercepted xterm hyperlink button events in TUI mouse mode.

## Solution

Enable tmux hyperlink negotiation on versions supporting OSC8 (3.4+). Allow xterm link activation while keeping mouse reports out of the agent. For Codex caption-only document references, resolve the caption against assistant final messages in the matching account/session transcript; return only a unique local Markdown target inside that session workspace. Refuse ambiguous sessions/targets. Existing scoped document reads still enforce realpath boundaries and size/text limits.

## Handling Plan

1. Fix tmux attach arguments and link/selection event routing.
2. Add a bounded, account/session-scoped Codex caption resolver and connect single taps/clicks to the fullscreen document viewer.
3. Verify desktop/mobile TUI flows, update both branches and restart the main deployment while preserving tmux sessions.

## Verification Run Set

- `node --test test/codex-document-links.test.js test/documents.test.js test/tablet-controls.test.js test/terminal-clipboard.test.js`
- `npm test` and `npm run build`.
- Real app + isolated tmux TUI with mouse reporting enabled, in headless Chromium desktop and mobile (390 × 844): test both OSC8 references and blue underlined captions without OSC8. Assert one click/tap opens the report and the fixture receives zero mouse input bytes.
- Resolve the actual report caption from the existing Codex session without sending terminal input. Check authenticated live APIs after deployment and compare running pane PIDs before/after restart.

## Results and Report

- Related tests: 29/29 passed, including wrapped Vietnamese captions, disposal cancellation, large session metadata, ambiguous session/target refusal, workspace/account separation, scrolling, selection and clipboard behavior.
- Full main Node suite before the additional native-link bypass regression: 302/303 passed. Sole failure: existing `test/installer-command.test.js:43` missing expected exception (`/phải trống/`), previously reproduced on original main.
- Vite production build passed; existing bundle-size warning remains.
- Actual tmux/browser fixtures passed for desktop and mobile in both modes (OSC8 and caption-only); no mouse bytes reached the fixture agent. These are mobile browser emulation checks, not a physical-phone test.
- Existing Codex session caption resolved to `docs/NATIVE-RUNTIMES.md` inside its workspace. Transcript text is never returned to the browser.
- Caption fallback is scoped to Codex sessions with an unambiguous primary rollout starting within the terminal creation window; it refuses to guess when identity or destination is ambiguous. Other providers retain standard URI/plain-path links.
- Live main verification: authenticated caption and document APIs returned 200 for the exact workspace `docs/NATIVE-RUNTIMES.md`, and the updated frontend bundle was served. Both preexisting running pane PIDs survived; the retained demo on localhost:5173 still returned HTTP 200.
- Native OSC8 links in a new Codex-session fixture bypassed deliberately unavailable caption lookup on desktop and mobile, with zero mouse bytes reaching the host. Caption-only fixtures still passed on both layouts without a native hyperlink pointer.
