<p align="center"><img src="common/public/icons/agent-harbor-192.png" width="120" height="120" alt="Agent Harbor logo"></p>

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

<p align="center"><a href="#installation">Installation</a> · <a href="#what-it-does">What it does</a> · <a href="#highlight-features">Features</a> · <a href="#demos">Demos</a> · <a href="#requirements-and-libraries">Requirements</a> · <a href="#versions-and-updates">Versions and updates</a> · <a href="#configuration">Configuration</a> · <a href="#operations-and-further-reading">Operations</a> · <a href="#license">License</a></p>

---

## What it does

Agent Harbor gives you one place to work with terminals and coding agents across your own machines. The browser is the workspace; the commands and agent CLIs run on the machine you select.

- **Run and reconnect.** Open an agent terminal or a project shell on the service host or an SSH-connected machine. Reopen the browser and reattach to a running tmux session.
- **Give work to a team.** Put Codex, Claude Code, and Antigravity in the same team, assign a leader and individual roles, and follow delegation and progress from one conversation.
- **Review work and get notified.** Inspect Git changes, images, and web previews alongside the session. Enable notifications to find out when a terminal, agent, or team finishes.

## Highlight Features

| Feature | Description |
| --- | --- |
| Flexible agent setup | Add Codex, Claude, and Antigravity agents through CLI account login or a custom install command; import configurations for Codex/Claude, use separate profiles, or reuse the host's default profile. **Local agent support coming soon.** |
| Mixed-provider teams | Coordinate 2–10 Codex, Claude, and Antigravity agents, with a leader, per-agent roles, models, permissions, and skills. |
| Employee Workspace | A separate, mobile-friendly task and media workspace with administrator-managed accounts, Team assignments, and per-task visibility. [Setup and security boundaries](docs/employee-workspace.md) |
| Live coordination | Follow delegation and replies in a visual flow, then continue the team conversation with follow-up requests. |
| Session task progress | Track tasks and leader acceptance per request. Send `/status` in Team chat for an immediate progress snapshot while agents keep working. [Details](docs/team-session-harness.md) |
| Local and SSH workspaces | Switch execution hosts and reconnect to tmux-backed agent or shell terminals after closing the browser. |
| Session media in Team and Terminal Agent | Preview images, play video and audio (including M4A), and open PDF, DOCX, Markdown, and source files without leaving the session. Search, filter by format or creator, sort files, download them, or reference several in a reply. [Storage and deletion](docs/session-media.md#session-files-and-storage) |

English and Vietnamese interfaces are available; English is the default. [Explore workflows, screenshots, usage, and voice input in the full guide](docs/user-guide.en.md)

## Demos

### Terminal

Connect to a host, add agent profiles, and open Codex, Claude, Antigravity, or a project Shell. [Connection guide](docs/user-guide.en.md#en-servers).

![Opening and switching between agent terminals and Shell](docs/demos/en/agent-terminal-dark.gif)

### Team

Set up roles and skills, choose a leader, and follow a request from delegation to the final result.

![Following a request from Team setup to the final result](docs/demos/en/agent-team-dark.gif)

### Media

Open Session media from the conversation, browse images, video, audio, and documents, then preview or download a file.

![Browsing, previewing, and downloading session files](docs/demos/en/session-media.gif)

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

### Quick install (macOS and Linux/WSL)

With Git, Node.js 22.13+, npm, and tmux installed, run:

```sh
installer="$(mktemp)" && curl -fsSLo "$installer" https://raw.githubusercontent.com/ng14th/agent-harbor/main/install.sh && bash "$installer" && export PATH="$HOME/.local/bin:$PATH"
```

When you are ready to start the app:

```sh
agent-harbor start 4333
```

The script downloads the official checkout into `~/.local/share/agent-harbor/checkout`, builds the app, and prepares the service without starting it. Open **http://localhost:4333** after starting. If a new shell cannot find the command, add `~/.local/bin` to its PATH. For an existing install, use `agent-harbor update` rather than rerunning the script. If the script stopped after downloading the checkout, run `node ~/.local/share/agent-harbor/checkout/bin/agent-harbor.js install --no-start` and link that executable in `~/.local/bin`.

### Manual install

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
npm ci
npm link
agent-harbor install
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

Current release: [v1.4.2](https://github.com/ng14th/agent-harbor/releases/tag/v1.4.2) · [Release notes](docs/release/v1.4.2.md)

Run `agent-harbor update` from a clean checkout with a tracking branch. It fast-forwards Git, installs the matching native runtimes, rebuilds the app, and **automatically restarts the running service** for that checkout on macOS (launchd) or Linux (systemd user). Custom labels/unit names are supported when their working directory and direct Node entrypoint identify this checkout. The service configuration, port and data are left unchanged. If the service is stopped, update leaves it stopped; if no matching user service is found, register one for this checkout or restart a manual process yourself. `agent-harbor restart` also recognizes a matching custom service. A failed build never triggers a restart. If server-wide Full access + sudo is enabled, reauthorize it once in Server information after the web service restarts; individual pause/resume does not require a password. The app checks for updates but does not install them until you run the command. When upgrading from an older updater that did not recognize custom services, run the updated command again if the first run still reports a manual restart.

## Configuration

- **Persistence:** SQLite remains the default. Versioned migrations and repositories are described in [Persistence architecture](docs/persistence.md). PostgreSQL/MySQL are future adapters, not supported database selections yet.

- **Servers:** add this machine or an [SSH host](docs/user-guide.en.md#en-servers).
- **Agents and Teams:** configure [profiles](docs/user-guide.en.md#en-agents), [Team roles and skills](docs/user-guide.en.md#en-teams), and [subagents](docs/terminal-subagents.md).
- **Storage and network:** data defaults to `~/.local/share/terminal-monitor/` (`DATA_DIR` for manual runs). The installed service binds to localhost. See [network configuration](docs/network-access.md).

### Server-side Team Browser (optional)

**Temporarily disabled:** Team Browser is hidden in Admin and Employee workspaces and its API and agent bridge are disabled. The implementation is retained for future re-enablement. Computer Use and Web Preview are unchanged.

When the feature is re-enabled, on a macOS or Linux server with Docker Compose, run `agent-harbor browser-setup` (or `npm run browser:setup` in a checkout). In Team chat, open **Browser** next to the conversation. Each task receives its own temporary Chromium context, separate cookies and tabs, and the Leader's next request can operate that same browser through a scoped local command bridge. Browser setup is a host operation, not an Employee API.

- Browser and proxy run in separate Docker network roles; only public HTTP/HTTPS websites are allowed. Private, loopback, metadata, custom ports and IPv6-only destinations are blocked. No host browser profile, CDP port or shared login is exposed. Local development sites continue to use **Web preview**.
- Employee access follows task ownership and execution grants. Desktop and mobile share the same browser context; hide the panel to return to chat, or choose Close browser to discard its temporary cookies and tabs. Inactive contexts expire after 20 minutes. Agent control is CLI Leader-only and subject to the agent's existing permissions.
- This is a remote browser viewport (not an iframe or desktop Computer Use). Browser-specific protected media, extensions, file uploads/downloads and GPU-heavy editing are not guaranteed in the current implementation.

## Operations and further reading

```sh
agent-harbor status    # Check whether the service is running
agent-harbor start     # Start the service
agent-harbor stop      # Stop the web service
agent-harbor restart   # Restart using the saved port
```

Web-service restarts leave tmux sessions running; a host reboot does not.

**Back up first.** The command below permanently deletes the app data directory. Projects and profiles outside it are kept.

```sh
agent-harbor uninstall
```

[User guide and troubleshooting](docs/user-guide.en.md) · [Infrastructure](docs/infrastructure.md) · [API](docs/api.md) · [Verification](docs/verification.md)

## License

Agent Harbor is distributed under the [MIT License](LICENSE). [Third-party asset notices](common/assets/ai/LICENSE) still apply.
