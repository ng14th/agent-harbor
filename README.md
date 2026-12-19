# Agent Harbor

**A browser workspace for coding agents, shell sessions, and agent teams on your own machines.**

**English** · [Tiếng Việt](README.vi.md) · [GitHub repository](https://github.com/ng14th/agent-harbor) · [Full user guide](docs/user-guide.en.md)

**Agent terminal, Shell, and session switching:** create an agent terminal, read its response, use a project shell, and return to a saved session.

![Agent terminal, project Shell, and switching between sessions](docs/demos/en/agent-terminal-dark.gif)

**Agent team:** choose participants and a leader, submit a task, watch delegation, and read the combined result.

![Start an agent team, follow coordination, and read the result](docs/demos/en/agent-team-dark.gif)

## Table of contents

- [Highlight Features](#highlight-features)
- [Requirements and libraries](#requirements-and-libraries)
- [Installation](#installation)
- [Versions and updates](#versions-and-updates)
- [Configuration](#configuration)
- [Operations and further reading](#operations-and-further-reading)

## Highlight Features

| Feature | Description |
| --- | --- |
| Flexible agent setup | Add Codex, Claude, and Antigravity agents through CLI account login or a custom install command; import configurations for Codex/Claude, use separate profiles, or reuse the host's default profile. **Local agent support coming soon.** |
| Mixed-provider teams | Coordinate 2–10 Codex, Claude, and Antigravity agents, with a leader, per-agent roles, models, permissions, and skills. |
| Live coordination | Follow delegation and replies in a visual flow, then continue the team conversation with follow-up requests. |
| Session task progress | Track tasks and leader acceptance per request. Send `/status` in Team chat for an immediate progress snapshot while agents keep working. [Details](docs/team-session-harness.md) |
| Local and SSH workspaces | Switch execution hosts and reconnect to tmux-backed agent or shell terminals after closing the browser. |
| Review in context | Inspect Git changes, session images, and local/SSH web previews alongside the work. |

English and Vietnamese interfaces are available; English is the default. [Explore workflows, screenshots, usage, and voice input in the full guide](docs/user-guide.en.md)

## Requirements and libraries

Install **Git, Node.js ≥22.13, npm, and tmux** on the service host and every SSH execution host. Install and authenticate the AI CLIs you intend to use on each execution host. SSH destinations also need an SSH server.

| Environment | Setup |
| --- | --- |
| macOS | `brew install tmux`; the installer uses a user LaunchAgent. If native dependencies need a compiler, run `xcode-select --install` and retry `npm ci`. |
| Ubuntu / Debian | `sudo apt update` then `sudo apt install -y git tmux` |
| Fedora | `sudo dnf install git tmux` |
| Windows | Run `wsl --install -d Ubuntu` in Administrator PowerShell, then install dependencies and run the repository **inside Ubuntu/WSL**. |
| Linux service | Requires `systemctl --user`. To run after logout, an administrator can enable lingering with `sudo loginctl enable-linger "$USER"`. |

Check the environment:

```sh
git --version
node --version
npm --version
tmux -V
```

Install the providers you need, then authenticate their CLI profiles:

```sh
# Codex
npm install -g @openai/codex
# Claude Code
curl -fsSL https://claude.ai/install.sh | bash
# Antigravity
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

Provider documentation: [Codex](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/setup), [Antigravity](https://antigravity.google/docs/getting-started/). More setup help: [tmux](https://github.com/tmux/tmux/wiki/Installing), [Homebrew](https://brew.sh/), [WSL](https://learn.microsoft.com/windows/wsl/install).

**Application libraries:** Express, `ws`, xterm.js + addon-fit, `node-pty`, Marked, DOMPurify, and smol-toml; Vite builds the UI. `npm ci` installs the versions pinned in [package-lock.json](package-lock.json); see [package.json](package.json) for dependency ranges. Building native binaries from source requires **Go ≥1.24, Rust ≥1.88**, and a target linker/SDK; see [native runtime setup](docs/native-runtimes.md).

## Installation

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
npm ci
npm link
agent-harbor install
agent-harbor status
```

The installer detects OS/CPU, downloads the matching native binaries from GitHub Releases, verifies SHA-256 checksums and executable versions, installs them in `native-bin/<platform>-<arch>/`, builds the UI, and starts a user service at **<http://localhost:4310>** (`127.0.0.1:4310`). If the npm global bin directory is missing from `PATH`, use `node bin/agent-harbor.js install`. `npm run service:install` remains an alias.

After installation, choose another localhost port with `start [port]`:

```sh
agent-harbor start 4333   # Start or restart at http://localhost:4333
agent-harbor stop
agent-harbor start        # Reuse the saved port: 4333
agent-harbor restart      # Reuse the saved port: 4333
```

The port must be an integer from 1 to 65535. An explicit port updates the saved
service port and browser origin; if the service is running, it restarts with the
new port. Without a port, `start` keeps the existing configuration. Running
`install` again resets the service to port 4310. This works on macOS and
Linux/WSL with `systemctl --user` available on Linux/WSL. If needed, use
`node bin/agent-harbor.js start 4333` instead of the linked command.

On first launch, create an administrator account (username 3–64 characters, password 12–256 characters), then choose **Servers → Add this machine**. Existing CLI profiles and projects belong to the user running the service.

Update from your checkout:

```sh
agent-harbor --version
agent-harbor update
```

For development, use `npm ci`, then `npm run install:native` (or `npm run build:native` with Go/Rust installed), then `npm run dev`. For a one-off production run, prepare native binaries first, then use `npm run build` and `npm start`. Native runtimes are required; there is no Node fallback. [Language responsibilities](docs/release/native-required.md#language-responsibilities). Optional Docker deployment: `docker compose up -d --build`; stop any service already using port 4310 first. Docker uses its own volume, CLI profiles, and workspaces.

## Versions and updates

Current release: [v1.2.0 — Required Native Runtimes](https://github.com/ng14th/agent-harbor/releases/tag/v1.2.0). [Release notes](docs/release/native-required.md).

Versioning starts at **1.0.0**, using `MAJOR.MINOR.PATCH`. `package.json` supplies
the server, browser build, and `agent-harbor --version` version.

An open, authenticated app checks for updates every minute and when focused.
When its server has a newer version, a banner offers **Reload app**. When the
server is behind the official GitHub `main` version, the banner shows the update
command; release checks are cached on the server for five minutes. Existing
notification opt-in and browser permission also enable a system notification
once per version. The app never reloads or runs update commands automatically.

`agent-harbor update` requires a clean Git checkout and a tracking branch. It
runs `git pull --ff-only`, `npm ci`, installs/verifies the matching native release, runs `npm run build`, then restarts the existing
default service without rewriting its port or deleting data. Custom deployments
and manual runs must restart their own process after the build. For Docker, run
`git pull --ff-only && docker compose up -d --build` from the host checkout.
Replace packaged releases using their distribution process.

For a checkout predating the update command, bootstrap once with
`git pull --ff-only`, `npm ci`, and `npm run build`, then restart your existing
service. Browsers opened before 1.0.0 need one manual reload to receive the
version checker. Maintainers bump with `npm version patch --no-git-tag-version`
(or `minor`/`major`), verify, commit, and push; each release uses a `vX.Y.Z` tag.

## Configuration

| Area | Configuration |
| --- | --- |
| SSH host | Prepare dependencies, clone the repo, and run `npm ci` on the destination. Test `ssh user@host` from the service host and verify its fingerprint. In **Servers → Add SSH server**, set host/alias, user/port, authentication, proxy, and remote checkout path. Keys and `known_hosts` belong to the service user. The worker runs over SSH stdio; no separate remote web service or public web port is needed. |
| Agent profiles | **Agent accounts → Add account** supports a separate profile, CLI login, configuration import, installation command, or the host default profile. Codex imports `config.toml`, `auth.json`, and model catalogs; Claude imports `settings.json`. Antigravity has no JSON import option here. Web login and CLI login are separate. |
| Skills and shared resources | Select skill folders and provider resource folders (`.codex`, `.claude`, `.gemini`). Shared resources do not share authentication. |
| Teams | Select 2–10 authenticated profiles and an empty team folder. Configure role instructions in `agent.md`, model, effort, permissions, skills, and a leader for each session. Codex/Claude members receive private profile copies. All agent accounts offer model/effort settings. Antigravity uses its original sign-in, synchronizes model/effort between Account and Team, and is reserved for one team until unlinked. |
| Subagents | Team session settings support 1–10 parallel leader review helpers and optional provider model/effort. Native Codex/Claude terminals expose per-session overrides in the **Subagents** tab; running CLI changes apply on paused-session restore. [Provider support and limits](docs/terminal-subagents.md) |
| Permissions | Default preserves CLI policy; Full access expands tool permissions; Ask leader routes approvals to the leader. New Codex/Claude terminals use Full access; Antigravity requests Auto mode with terminal sandbox, falling back to Default mode when unavailable. Native terminal **Session details** can authorize session sudo using the execution account password, retained only in memory and revoked on pause/end/service restart. |
| Session changes | Model/skill/library changes apply to new sessions; use **Session details** for terminal sudo/subagents and **Session configuration** for supported Team changes to an existing session. |
| Data | Default: `~/.local/share/terminal-monitor/`; manual runs can override it with `DATA_DIR`. Personal/team profiles use your chosen host folders; default profiles are `~/.codex`, `~/.claude`, and `~/.gemini`. Projects stay on the execution host. |
| Network | The installed service binds to loopback. Keep deployment-specific VPN, domain, TLS, and service settings outside the repository. [Network configuration](docs/network-access.md) |

[Detailed SSH setup](docs/user-guide.en.md#en-servers) · [Profile configuration](docs/user-guide.en.md#en-agents) · [Team configuration](docs/user-guide.en.md#en-teams)

## Operations and further reading

```sh
agent-harbor status
agent-harbor stop
agent-harbor start
agent-harbor restart
agent-harbor uninstall
```

Uninstalling stops and removes the web service and permanently deletes `~/.local/share/terminal-monitor/`, including images, messages, the database and profiles stored inside it. Projects and profiles outside that directory are kept. Tmux sessions are not stopped; their socket is moved to a private sibling directory and its path is printed for manual `tmux -S <path> attach`. Deleted web session records are not restored on reinstall. Running agents that depend on deleted files may fail or recreate data. Browser disconnects and web-service restarts leave tmux processes running; a host reboot does not preserve live processes. Removing a team-owned member can permanently delete its cloned profile; see the [team guide](docs/user-guide.en.md#en-teams).

Logs: macOS `~/.local/share/terminal-monitor/service.log` and `service-error.log`; Linux `journalctl --user -u agent-harbor -f`. Do not commit credentials or runtime data. `docker compose down -v` deletes the Docker volume.

[Full user guide and troubleshooting](docs/user-guide.en.md) · [Project structure](docs/project-structure.md) · [Infrastructure](docs/infrastructure.md) · [API](docs/api.md) · [Verification](docs/verification.md)

Developer checks: `npm test`, `npm run build`.
