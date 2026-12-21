<p align="center"><img src="public/icons/agent-harbor-192.png" width="120" height="120" alt="Agent Harbor logo"></p>

<h1 align="center">Agent Harbor</h1>

<p align="center"><strong>A self-hosted browser workspace for coding agents, shell sessions, and agent teams.</strong><br>
Run Codex, Claude Code, and Antigravity on your own machines. Open a terminal, coordinate a team, or review its work from desktop or mobile.</p>

<p align="center">
  <a href="https://github.com/ng14th/agent-harbor/actions/workflows/native.yml"><img src="https://github.com/ng14th/agent-harbor/actions/workflows/native.yml/badge.svg?branch=main" alt="Native CI on main"></a>
  <a href="https://github.com/ng14th/agent-harbor/releases/latest"><img src="https://img.shields.io/github/v/release/ng14th/agent-harbor?logo=github" alt="Latest GitHub release"></a>
  <a href="#installation"><img src="https://img.shields.io/badge/npm-ci-CB3837?logo=npm" alt="Install dependencies with npm ci"></a>
  <a href="#requirements-and-libraries"><img src="https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=nodedotjs&amp;logoColor=white" alt="Node.js 22.13 or later"></a>
  <a href="docs/native-runtimes.md"><img src="https://img.shields.io/badge/Go-1.24%2B-00ADD8?logo=go&amp;logoColor=white" alt="Go 1.24 or later for native builds"></a>
  <a href="docs/native-runtimes.md"><img src="https://img.shields.io/badge/Rust-1.88%2B-CE422B?logo=rust&amp;logoColor=white" alt="Rust 1.88 or later for native builds"></a>
  <a href="#requirements-and-libraries"><img src="https://img.shields.io/badge/install-macOS%20%7C%20Linux%20%7C%20WSL-64748B" alt="Service installation on macOS, Linux and WSL"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="License: MIT"></a>
  <a href="https://github.com/ng14th/agent-harbor/pulls"><img src="https://img.shields.io/github/issues-pr/ng14th/agent-harbor?logo=github" alt="Open pull requests"></a>
  <a href="https://github.com/ng14th/agent-harbor/graphs/contributors"><img src="https://img.shields.io/github/contributors/ng14th/agent-harbor" alt="GitHub contributors"></a>
  <a href="https://github.com/ng14th/agent-harbor/stargazers"><img src="https://img.shields.io/github/stars/ng14th/agent-harbor?logo=github" alt="GitHub stars"></a>
</p>

<p align="center"><strong>English</strong> · <a href="README.vi.md">Tiếng Việt</a> · <a href="docs/user-guide.en.md">Full user guide</a></p>

<p align="center"><a href="#installation">Installation</a> · <a href="#what-it-does">What it does</a> · <a href="#demos">Demos</a> · <a href="#highlight-features">Features</a> · <a href="#requirements-and-libraries">Requirements</a> · <a href="#versions-and-updates">Versions and updates</a> · <a href="#configuration">Configuration</a> · <a href="#operations-and-further-reading">Operations</a> · <a href="#license">License</a></p>

---

## What it does

Agent Harbor gives you one place to work with terminals and coding agents across your own machines. The browser is the workspace; the commands and agent CLIs run on the machine you select.

- **Run and reconnect.** Open an agent terminal or a project shell on the service host or an SSH-connected machine. Reopen the browser and reattach to a running tmux session.
- **Give work to a team.** Put Codex, Claude Code, and Antigravity in the same team, assign a leader and individual roles, and follow delegation and progress from one conversation.
- **Review work and get notified.** Inspect Git changes, images, and web previews alongside the session. Enable notifications to find out when a terminal, agent, or team finishes.

## Demos

**Terminal · 25-second demo:** connect to a machine, add a profile, create all four terminals, run commands, and manage sessions. [Connection guide](docs/user-guide.en.md#en-servers).

![Agent terminal, project Shell, and switching between sessions](docs/demos/en/agent-terminal-dark.gif)

**Team · 25-second demo:** configure skills and roles, assign a leader, follow a request through to its result, and open Agent information, usage, flow, and raw prompts.

![Start an agent team, follow coordination, and read the result](docs/demos/en/agent-team-dark.gif)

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

The current release is [v1.2.1](https://github.com/ng14th/agent-harbor/releases/tag/v1.2.1). [Release notes](docs/release/v1.2.1.md).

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

## License

Agent Harbor is distributed under the [MIT License](LICENSE). [Third-party asset notices](src/assets/ai/LICENSE) still apply.
