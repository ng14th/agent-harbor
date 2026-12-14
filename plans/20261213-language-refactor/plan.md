# Language migration

## Problem

The web application combines UI/business logic with SSH process transport and OS monitoring. Remote workers boot a full Node web backend; server profiles are capped at 16. Windows native still depends on replacing POSIX/tmux assumptions. The target is Windows native, WSL2, macOS and Linux, with 50 connected servers, bounded resource use and feature parity.

## Solution

- JavaScript: browser UI/xterm.
- Node: authentication, review, account/provider adapters and agent/team orchestration.
- Go: SSH connection/process transport, one manager for up to 50 simultaneous links.
- Rust: OS host runtime/CLI, monitoring and PTY integration. Keep tmux session lifetime semantics while migrating attach I/O; add native PTY backend independently of browser/SSH lifetime.
- Python: optional OCR/CV/STT engine only when an actual feature needs it; ordinary image resize/display stays in browser/Node.

Existing UI edits and the running demo must survive. Back up main at `backup/main-2026-12-13`; implementation stays on `refactor/architech`, never merge into main implicitly. Native runtimes are separate responsibilities, not wrappers around the same work. Hostile/slow remote data must have bounded buffers and isolated failure.

## Handling Plan

1. Back up and push current main; verify exact SHA equality.
2. Implement and integrate Go stdio connection manager with bounded framing/queues, SSH child lifecycle and per-link failure isolation. Preserve OpenSSH key/password/proxy/known-hosts behavior.
3. Implement and integrate Rust host runtime for OS metrics and PTY attach; reuse one runtime per monitor. Keep auth/business decisions in Node and a versioned stdio protocol without a public listener.
4. Raise the tested SSH profile limit to 50. Test 50 concurrent fixture servers, dropped/slow peers, Unicode framing and request/channel isolation.
5. Build native release artifacts for explicit OS/CPU targets and wire build/packaging/CI. Verify native runtime use in existing remote/terminal/team flows; document remaining platform verification honestly.
6. Record validation, resource measurements, compatibility limits and follow-ups. Preserve fallback for unbuilt development checkouts; release builds include native binaries and require them explicitly.

## Verification Run Set

- Go unit/race tests, cross-compilation Windows/Linux/macOS.
- Rust unit tests/clippy/formatting and platform build checks where toolchains are available.
- Node runtime IPC tests: malformed/oversized frames, child exit, pending cleanup, Unicode and timeouts.
- Server routing/auth/proxy/registration tests; 50 simultaneous fake SSH workers and one failing peer.
- Real isolated PTY shell and tmux attach, resize, disconnect/reconnect; do not use or stop the user's demo.
- Existing Node suite and production Vite build. Known baseline: installer-command.test.js:43 fails before this migration (missing expected exception).
- Windows native and WSL2 runtime checks require an actual matching OS, not just successful cross-compilation.

## Results and Report

- Backup pushed at `6e825596c79d288276e76323b94a1df5292bd16a`, matching main.
- Existing unrelated UI/deploy edits and demo preserved.
- Implemented Go connection manager integrated into existing server profiles; raised/tested limit to 50. Partial frames and writes share a bounded memory budget; slow-input and dropped-peer isolation tested.
- Implemented Rust host metrics and PTY attach runtime, integrated into HTTP overview and terminal WebSocket flows. Preserved tmux lifetime across disconnect/restart; fixed portable-pty's EOF-on-writer-drop behavior.
- Native build/release scripts, dependency/prebuild pruning, multi-stage Docker and Windows/Linux/macOS native CI added. Python remains optional because no current task requires an OCR/CV/STT worker.
- Go race tests, Rust unit tests/Clippy/rustfmt, macOS native integration and 6 Go cross-build targets passed. Rust Windows x64/Linux x64 type-checks passed.
- Full Node suite: 295/296 pass, only the known baseline installer-command.test.js:43 failure. Vite and Docker builds passed.
- Release snapshot: 21 MiB app, including 17 MiB runtime dependencies and 2.7 MiB native executables; excludes system Node/tmux/SSH/Git/vendor CLIs. Small separate process snapshot: Rust ~3.5 MiB RSS, idle Go ~4.8 MiB RSS, not an overall app or production-load benchmark.
- Explicitly deferred compatibility work: Windows-native persistent session service, native Windows launchers/askpass/services/provider parity, replacing the full remote Node companion, binary preview/file transport and actual 50-machine soak tests. Cross-build is not proof of full application support. See docs/native-runtimes.md.
- Linux container integration: 22/22 passed. Native-required packaged release smoke (monitoring HTTP API and real PTY) passed. Updated SSH fixture to isolate WORKSPACE_ROOT from container environment.
- Final source review, Git verification and remote native CI in progress.
