# Live connection recovery, clipboard and Windows CI

## Problem

Terminal reconnect stopped after three failures and did not react to visibility, BFCache, focus or network recovery. A connection could remain OPEN after sleep while no longer delivering realtime updates. A suspended team HTTP read could block newer reconciliation. Paste into the terminal surface was discarded outside direct mode, and team updates replaced the focused composer while mobile paste/IME was active.

A native PTY attach could also accept its first input before tmux switched the client terminal to raw mode, allowing the first command or paste to be flushed.

Windows native CI failed at the missing-filesystem Cargo test. [Windows volume lookup](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getvolumepathnamew) can resolve a volume for invalid trailing paths, so a nonexistent directory could incorrectly receive that volume's disk metrics. After that fix, the headless Node PTY test also needed to answer ConPTY's inherited-cursor query as a real terminal would.

## Solution

- A shared terminal/team socket controller reconnects on visibility/pageshow/focus/online, coalesces resume events, retries without a three-attempt cutoff and times out stalled handshakes and silent OPEN links. The server emits passive heartbeat frames; heartbeat data is never sent as terminal input. Disposed sessions ignore late frames; expired authentication remains subject to the login flow.
- Reconnecting replaces only the transport, keeping the terminal/composer and draft state. Input is not queued or replayed by the socket controller. Team wake aborts the old read and uses a generation check so a late response cannot overwrite fresh state; read requests have bounded timeouts.
- Text paste uses the user-initiated event clipboard, replaces the selected range, preserves Unicode/newlines and respects field limits. It does not request async clipboard permission or submit a prompt. Paste on the terminal surface is routed into the visible composer when direct mode is off. Physical Ctrl/Cmd+V remains a browser shortcut even with a virtual modifier selected.
- Image-only paste remains an attachment draft; Safari-style clipboard files are supported. A text clipboard representation is not swallowed as an image. Team live updates preserve the connected composer DOM node, selection and focus while replacing the surrounding messages.
- The backend holds at most 64 KiB of initial input until the first tmux screen output confirms the client PTY is ready. Pending input stays with that one connection and is discarded on close or expired authentication; early resize messages still apply.
- Rust disk values require an existing path and the regression uses a portable missing temp path. The Windows headless PTY fixture answers the cursor query; runtime bytes remain transparent. CI adds bounded failure annotations alongside the normal reporter for visible future diagnostics.

## Handling Plan

1. Add sleep/network/stale-channel and paste regressions; implement recovery and stable composer rendering on main.
2. Repair Windows runtime/test assumptions on refactor and verify all native OS jobs.
3. Merge shared main fixes into refactor, build both and run full suites plus desktop/mobile browser checks.
4. Restart the main and isolated refactor services, compare active pane PIDs and record deployment evidence.

## Verification Run Set

- Full Node suites in main and the clean refactor deployment checkout; production builds on both branches.
- Mock-clock recovery tests: silently dead OPEN socket, more than three failures, network return, watchdog, expired auth, stale/disposed callbacks and no input replay.
- Team fetch generation/abort regression; clipboard selection, Unicode, multiline, maxlength, native shortcuts, text/image discrimination and Safari file-list tests.
- Browser checks with a real tmux counter terminal: simulate sleep with no close event and a network transition without reload; assert new live output, stable draft and unchanged input bytes. Exercise actual browser clipboard paste on desktop/mobile emulation and retain the focused team input across a live update.
- Initial input readiness regressions cover ordered delivery exactly once, synchronous native buffered output, early resize, queue limits and discard after close/expiry.
- Cargo tests/Clippy/formatting and native CI on Windows/macOS/Ubuntu. Physical device screen locking/native Safari UI are separate from browser emulation.

## Results and Report

- Main full suite: 324/324 passed, no failures or skips; production build passed.
- Initial input readiness plus account/interactive logout regressions passed 18/18 in main and in three consecutive native refactor runs.
- Desktop and mobile-emulation browser fixtures on both branches passed reconnect-without-reload, preserved draft/no replay, text paste, team paste across live updates and image drafts without premature upload/submission.
- Rust tests 2/2 and Clippy/formatting passed locally. Native CI candidate `5a59a71` passed on all three OS runners, including Windows Cargo and Node PTY tests: [run 49145082956](https://github.com/ng14th/agent-harbor/actions/runs/49145082956).
- Clean refactor full suite: 330/330 passed, no failures or skips; native binaries and frontend production build passed. Shared fixes are present on main `81ba95d` and refactor `179e871`.
- Both deployed services were restarted: main HTTPS 8443/local 4310 and isolated refactor HTTPS 4389/local 4390. The two original main terminal pane PIDs and the one refactor integration fixture PID were unchanged. The retained demo on port 5173 still returns HTTP 200. No demo or user sessions were removed.
- Real deployed main/refactor WebSockets emitted the passive heartbeat. Main document API returned 200 and the fixture on refactor denied an out-of-workspace document with 403. Both served the rebuilt frontend; service error logs remained empty.
- Native CI after the first shared merge `96a280f` passed all three OS runners: [run 49146142665](https://github.com/ng14th/agent-harbor/actions/runs/49146142665). The final backend readiness merge `179e871` also passed all three OS runners, including Windows Cargo and Node PTY tests: [run 49147190310](https://github.com/ng14th/agent-harbor/actions/runs/49147190310).
- Existing open browser tabs need one reload to load the new frontend. Subsequent wake/network recovery is handled automatically. Validation used Chromium desktop/mobile emulation and synthetic lifecycle/network events; physical phone screen-lock and native Safari paste UI were not exercised on hardware. This Mac cannot loop back through its own WARP public address, so deployed HTTP checks used the loopback listeners.
