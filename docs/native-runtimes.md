# Native runtimes

See [Infrastructure diagrams](infrastructure.md) for the browser, Node.js,
Go, Rust, SSH and build connections in the current implementation.

Updated for v1.2.0. See the [release notes and complete responsibility table](release/native-required.md). Main before this release is backed up at `backup/main-before-v1.2.0-20261218`.

## Responsibilities implemented

| Component | Language | Runtime work |
| --- | --- | --- |
| Browser | JavaScript | Existing UI, xterm, image viewer, voice recognition and preview UI. |
| Application | Node.js | Auth, accounts, review/approval, provider adapters, agent/team orchestration, remote business APIs. |
| `harbor-transport` | Go | One manager per monitor for up to 50 SSH processes: framing, stdio, bounded queues, child lifecycle and per-link failure. OpenSSH retains authentication, known-hosts, jump/proxy behavior. Node retains profile validation and RPC/channel routing. |
| `harbor-host` | Rust | CPU/RAM/filesystem monitoring and native PTY input/output/resize/exit. One lazy host process per monitor, shared by viewers. Existing POSIX sessions remain owned by tmux; Rust owns the attach PTYs. |
| Image/AI engine | Python, optional later | Not installed or started. Current resize/display and browser voice need no new Python runtime. |

This is an incremental migration with working application integration, not a complete replacement of the Node remote companion. `ssh-worker.js` still serves business APIs through its existing private Node backend. Preview/image transport still uses the existing scoped API/base64 protocol; binary streaming is a separate remaining migration.

## Build and use

Build prerequisites: Node.js >=22.13, Go >=1.24, Rust >=1.88 and the native linker/SDK for the target. Lockfiles pin dependencies. Only the resulting native executables ship to runtime machines; Go/Rust SDKs do not.

```sh
npm ci
npm run build:native
npm run build
npm start
```

The local Windows PowerShell/CMD subset and its verification requirements are described in the [optimization release notes](release/refactor-optimize.md). It does not provide Windows team, provider or SSH session support.

`build:native` writes `native-bin/<platform>-<arch>/harbor-host[.exe]` and `harbor-transport[.exe]`. The default target matches the build machine. `HARBOR_BUILD_OS` (`darwin`, `linux`, `win32`) and `HARBOR_BUILD_ARCH` (`x64`, `arm64`) choose a different target, which also requires its Rust target, linker and SDK. Go cross-build alone is not enough to produce both binaries.

Discovery uses those paths relative to the application. `HARBOR_HOST_BINARY` and `HARBOR_TRANSPORT_BINARY` override them. Missing binaries always fail startup; there is no Node fallback. `agent-harbor install` downloads native binaries matching the application version from GitHub Releases, validates the versioned manifest, SHA-256 checksums and executable versions, then installs both in `native-bin/<platform>-<arch>/` before starting the service. `npm run install:native` performs only that download/verification step; source developers can instead build locally. Docker builds both native executables and requires them.

```sh
npm run package:release
node scripts/smoke-native.js
```

Packaging creates a new `release/agent-harbor-<platform>-<arch>` directory. It refuses to overwrite an existing release. It copies only runtime areas, prunes dev dependencies and removes other platforms' node-pty prebuilds from the **copy**. It retains the matching PTY binary/helper and licenses. The development installation is never pruned. Node remains the application runtime; node-pty is used only for the existing macOS sudo password verifier, independently of native terminal selection.

No credentials, data directories, transcripts, Git history, tests, Rust targets or SDKs are copied into a release. Existing images/session data are not deleted. Installed Node.js, tmux, OpenSSH, Git and vendor agent CLIs remain external prerequisites and are excluded from package size.

## IPC and lifecycle

Codex account usage can use a second, lazy Rust process from the same binary,
started with `--token-scan`. Node chooses up to 24 regular JSONL files inside the
selected profile and retains authentication, login timestamps, caching and the
public usage response. The worker returns the latest quota and cumulative token
measurement independently. Equal timestamps retain the last record in scan order.

The scanner uses the stdio ready handshake with runtime `rust-token-scan` and
protocol 1. Node allows eight in-flight scans including startup. Each request
is capped at 128 KiB on the Rust side and 120 KiB for the file list on the Node
side. The worker scans sequentially using one 2 MiB tail buffer and retains
two measurements of at most 64 KiB each. It skips partial first lines in truncated
tails, malformed rows, symlinks and files lost during rotation. Timestamps must
use RFC 3339. These limits bound application buffers, while allocator and runtime
overhead also contribute to RSS.

Requests for the same profile and login generation share one scan. A full queue
or failed scanner returns a retryable log-read error and can retain cached data
from the same login. Failures are not cached. A 45-second timeout closes only
the scanner process, allowing a new scan to start a fresh one. Closing the monitor
closes both processes. Scanner failure does not close PTYs.

The normal host handshake advertises `tokenScanV1`. Older installed binaries
continue using the JavaScript log reader until rebuilt or upgraded. Rebuild
with `rtk npm run build:native` to enable the new worker in a source checkout.
This migration covers Codex account usage only. Session and Team transcript
parsers continue in Node. See [the measurements](release/rust-token-scanner.md)
and run `rtk proxy node scripts/bench-token-scan.mjs [baseline-checkout]` to
repeat the synthetic comparison.

The original host and SSH manager modes use parent-owned stdin/stdout with protocol/version/runtime ready handshakes. The [new Windows session owner](release/refactor-optimize.md) also uses a local same-user named pipe. They open no public RPC listener. Stdout contains JSONL protocol, not diagnostic/credential logs. Node decodes UTF-8 across pipe chunks and rejects invalid framing/events, cleans pending requests on exit and bounds pending work to 256 requests. Native calls time out after 45 seconds.

Go retains at most 50 SSH processes. A link has an 8 MiB input budget and at most 64 queued writes. Partial remote frames and queued writes share a 32 MiB logical byte budget across links; one remote frame is capped at 16 MiB. Exceeding a link/buffer limit closes the offending link. Logical budget is not a hard RSS cap: allocators, JSON encode/decode buffers, goroutine stacks and OS pipes also consume memory. Go queues writes independently so a server not draining stdin does not block requests to others. Child stderr is discarded to keep secrets outside protocol. Reconnection remains demand-driven in the existing Node server manager; OpenSSH keepalive settings remain intact.

Rust has a bounded output queue, one bounded metrics worker queue and bounded per-PTY input queues. Metrics sampling never waits on the PTY request loop. CPU samples use elapsed counters; macOS memory uses Mach VM counters to separate physical RAM, reclaimable cache and compression; other systems use OS-available memory. See [memory accounting](monitoring-memory.md). Disk values come from the requested filesystem; missing filesystems omit usage rather than inventing zero. The UI/API shape remains unchanged.

PTY bytes use base64 only across the local Rust stdio boundary; Node's streaming decoder preserves split UTF-8. Output waits for subscriptions with a 2 MiB startup bound. Browser input arriving while an attach opens has a 64 KiB bound. Unix PTY writers duplicate the live master descriptor because portable-pty's default writer sends newline/EOF on drop; disconnect must not send EOF into the shell behind tmux. The unsafe descriptor borrow is confined to a documented duplicate while the owner remains live.

On monitor close, viewers and native runtimes close their own attach/SSH children. Persistent tmux sessions remain running. On failure, pending native requests reject; new work can start a fresh runtime. No fallback starts a second backend for a live session.

## Validation of the original native runtime migration

- Go tests with race detector: passed, including 50 simultaneous helper processes and a non-reading peer; shared-budget, oversized/incomplete frame and Unicode tests passed.
- Node's 50-worker integration passed: one Go parent, separate profiles/responses/channels, Unicode, dropped connection and reconnect.
- Rust unit tests: 2 passed; Clippy with warnings denied and rustfmt passed.
- Native integration on macOS: monitor/PTY/SSH/proxy/registration tests passed, including multiple viewers, resize, UTF-8, shell state across disconnect and gateway restart, and auth/logout behavior.
- Full Node suite: 295/296 passed. The sole failure is the pre-existing `test/installer-command.test.js:43` missing expected exception, reproduced on original main before migration.
- Production Vite build and multi-stage native Docker build passed. Linux container integration: 22/22 native/monitor/SSH tests passed; remote fixture explicitly scopes WORKSPACE_ROOT to avoid inheriting container deployment settings.
- Native-required release smoke passed for the monitoring HTTP API and a real PTY command, using the pruned package rather than the development dependencies.
- Go cross-builds passed: Windows amd64/arm64, Linux amd64/arm64, macOS amd64/arm64. Rust `cargo check` passed for Windows x64 MSVC and Linux x64 GNU. Cross-checks are not execution tests.
- GitHub Actions includes real Windows/Linux/macOS native tests and artifacts. A workflow definition alone is not a successful CI run.

One local release snapshot: approximately 21 MiB total, with 17 MiB runtime node_modules and 2.7 MiB combined native binaries. Development node_modules was approximately 96 MiB before release pruning; these are different packaging conditions, not a language-only performance comparison. A small standalone snapshot measured Rust host RSS ~3.5 MiB after one metrics request and idle Go transport RSS ~4.8 MiB. Those exclude Node, SSH processes, provider CLIs, browser and OS cache, and do not predict RAM under 50 active agent teams.

## Remaining compatibility and performance work

1. Verify and expand the local Windows shell subset without changing tmux on Unix/WSL. Team/provider, SSH and persistence across host reboot are outside the current subset.
2. Native Windows launchers, shell quoting, SSH askpass helper, service installation, path/ACL handling and provider-specific behavior. Current remote launcher remains POSIX `cd ... && exec node ...`. WSL2 continues to run the Linux path; Windows and WSL are separate hosts/scopes.
3. Replace only the remote business capabilities that can leave the full Node companion; preserve team/provider resume semantics and credential boundaries.
4. Measure the versioned binary preview path under WAN load before extending it to additional image/file payloads.
5. Profile transcript persistence, synchronous tmux/process discovery and hidden-view polling before moving additional code. Do not start Python/model workers on all 50 hosts by default.
6. Run sustained tests against actual remote Windows/WSL/Linux/macOS servers, representative WAN latency and real provider/team concurrency. Fixture concurrency is not a 50-machine production soak test.

These remaining items are not claimed complete by v1.2.0.
