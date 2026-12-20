# Agent Harbor v1.2.0 — Required native runtimes

## Team input and caching

Team agents share immutable role snapshots and reference long duplicate text in
Harbor prompts. Direct Claude team API calls request ephemeral prompt caching on
tool loops and recent follow-ups. Existing conversations retain their native
threads and resume with the new bootstrap. For behavior and measurements, see
[Team input tokens](https://github.com/ng14th/agent-harbor/blob/v1.2.0/docs/team-input-tokens.md) or
[the Vietnamese guide](https://github.com/ng14th/agent-harbor/blob/v1.2.0/docs/team-input-tokens.vi.md).

If you already run v1.2.0 from a Git checkout, run `agent-harbor update` to pull
this revision. The version indicator stays at v1.2.0.

## Installation and updates

`agent-harbor install` detects the operating system and CPU architecture, downloads
`harbor-host` and `harbor-transport` from the matching GitHub release, validates
the release manifest, SHA-256 checksums and executable versions, and installs the
verified pair in `native-bin/<platform>-<arch>/`. It then builds the browser UI
and starts the macOS LaunchAgent or Linux user service.

`agent-harbor update` installs the native binaries matching the updated application
before building and restarting the service. Missing assets, unsupported targets,
checksum failures or version mismatches stop installation before service startup.
An existing native installation is replaced only after both downloads validate.

Native release assets cover macOS, Linux and Windows on x64 and arm64. The
service installer supports macOS and Linux; Windows users use Ubuntu/WSL for the
full application. Native Windows shell support retains its existing limited scope.
Linux release binaries require glibc 2.35 or later (Ubuntu 22.04 or equivalent).
Other Linux distributions can build from source or use Docker.

## Language responsibilities

| Component | Language/runtime | Responsibility |
| --- | --- | --- |
| Browser | JavaScript | UI, xterm, session views, voice API and previews |
| Application and remote companion | Node.js | HTTP/WebSocket API, authentication, SQLite, profiles, provider integrations, agents and teams, tmux orchestration, native IPC routing |
| `harbor-host` | Rust | OS CPU/RAM/disk metrics and terminal PTY I/O; existing Windows ConPTY owner |
| `harbor-transport` | Go | SSH child lifecycle, framed transport, bounded buffers and SOCKS5/HTTP proxy tunnel |
| Existing macOS password verifier | Node.js + node-pty + Directory Services | Account password verification for session sudo grants; independent of terminal runtime selection |
| External system programs | tmux, OpenSSH, provider CLIs | Persistent Unix sessions, SSH authentication and provider execution |
| Python | No runtime | No Python worker is installed or started |

Node.js remains an application prerequisite. Native PTY, monitoring and SSH/proxy
operations have no Node fallback, including source checkouts. Missing native
binaries fail startup with installation/build instructions. The old
`HARBOR_REQUIRE_NATIVE` opt-in is no longer needed and cannot disable this rule.
Build locally with `npm run build:native`, or download with `npm run install:native`.

## Login terminal cleanup

Temporary agent login sessions are removed automatically within the next two-second
cleanup cycle after the CLI exits successfully and provider status confirms
`logged-in`. The tmux login session and its terminal record are removed; the saved
agent profile and credentials remain. Failed, unverified and still-running login
sessions remain available for diagnosis. Ordinary agent, shell and team sessions
are unaffected.

## Local verification

- macOS Node suite: 606 passed, 0 failed; 1 actual-Windows-owner test skipped.
- Go transport tests with the race detector, Rust unit tests, Clippy and rustfmt passed.
- Production UI build and GitHub Actions workflow validation passed.
- Real macOS release assets passed SHA-256 and executable-version verification,
  installation into a temporary `native-bin` directory and a Rust monitoring request.
- Download fixtures covered all six targets, invalid manifests/checksums/versions,
  preservation of an existing installation on failure and reuse of verified binaries.
- Login integration verified successful-session removal while credentials remain,
  and preservation of failed, unverified and still-running login sessions.
