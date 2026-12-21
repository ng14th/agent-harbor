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

<p align="center"><a href="#installation">Installation</a> · <a href="#what-it-does">What it does</a> · <a href="#demos">Demos</a> · <a href="#highlight-features">Features</a> · <a href="#session-files-and-storage">Session files</a> · <a href="#requirements-and-libraries">Requirements</a> · <a href="#versions-and-updates">Versions and updates</a> · <a href="#configuration">Configuration</a> · <a href="#operations-and-further-reading">Operations</a> · <a href="#license">License</a></p>

---

## What it does

Agent Harbor gives you one place to work with terminals and coding agents across your own machines. The browser is the workspace; the commands and agent CLIs run on the machine you select.

- **Run and reconnect.** Open an agent terminal or a project shell on the service host or an SSH-connected machine. Reopen the browser and reattach to a running tmux session.
- **Give work to a team.** Put Codex, Claude Code, and Antigravity in the same team, assign a leader and individual roles, and follow delegation and progress from one conversation.
- **Review work and get notified.** Inspect Git changes, images, and web previews alongside the session. Enable notifications to find out when a terminal, agent, or team finishes.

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

## Highlight Features

| Feature | Description |
| --- | --- |
| Flexible agent setup | Add Codex, Claude, and Antigravity agents through CLI account login or a custom install command; import configurations for Codex/Claude, use separate profiles, or reuse the host's default profile. **Local agent support coming soon.** |
| Mixed-provider teams | Coordinate 2–10 Codex, Claude, and Antigravity agents, with a leader, per-agent roles, models, permissions, and skills. |
| Live coordination | Follow delegation and replies in a visual flow, then continue the team conversation with follow-up requests. |
| Session task progress | Track tasks and leader acceptance per request. Send `/status` in Team chat for an immediate progress snapshot while agents keep working. [Details](docs/team-session-harness.md) |
| Local and SSH workspaces | Switch execution hosts and reconnect to tmux-backed agent or shell terminals after closing the browser. |
| Session media in Team and Terminal Agent | Preview images, play video and audio (including M4A), and open PDF, DOCX, Markdown, and source files without leaving the session. Search or filter by format, download files, or select several to reference in a reply. <a name="session-files-and-storage"></a><details><summary>Session files and storage</summary><p>Open <strong>Session tools → Session media</strong> in a Terminal Agent or Team session. Images, video, and playable audio have separate tabs; source code and documents such as Python and JSON appear under <strong>Other</strong>. Code previews show plain text and never run the file.</p><p>Files live on the <strong>Agent Harbor host that executes the session</strong>, not on the browser device. For SSH sessions, this is the remote host. The default data directory is <code>~/.local/share/terminal-monitor</code> for the service account. If <code>DATA_DIR</code> is configured, use that location instead.</p><table><thead><tr><th>File origin</th><th>Location under the data directory</th></tr></thead><tbody><tr><td>Images pasted or uploaded to the session</td><td><code>images/&lt;attachment-id&gt;.&lt;ext&gt;</code></td></tr><tr><td>Other files uploaded to the session</td><td><code>images/&lt;attachment-id&gt;/&lt;original-name&gt;</code></td></tr><tr><td>New agent deliverables saved to the session output folder</td><td><code>session-media/&lt;session-key&gt;/output/&lt;relative-path&gt;</code></td></tr><tr><td>Managed copies of files the session references in its project</td><td><code>session-media/&lt;session-key&gt;/artifacts/&lt;relative-path&gt;</code></td></tr></tbody></table><p>Uploads are linked to their session by metadata. Agent Harbor directs new deliverables to the session output folder and keeps related filenames and directories intact. Project edits stay in the project; unrelated workspace files are not copied.</p><p><strong>Pause or archive:</strong> stored files are retained. In an archived session, <strong>Session media</strong> is read-only: preview or download where supported. <strong>Delete session:</strong> Agent Harbor removes the files and copies it manages for that session. Original project files and copies you&#39;ve already downloaded are not deleted. Download anything you need to keep before deleting the session.</p></details> |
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

Current release: [v1.2.2](https://github.com/ng14th/agent-harbor/releases/tag/v1.2.2) · [Release notes](docs/release/v1.2.2.md)

Run `agent-harbor update` from a clean checkout with a tracking branch. It installs the matching native runtimes, rebuilds the app, and restarts the default service without changing its port or data. The app checks for updates but never installs or reloads them automatically.

## Configuration

- **Servers:** add this machine or an [SSH host](docs/user-guide.en.md#en-servers).
- **Agents and Teams:** configure [profiles](docs/user-guide.en.md#en-agents), [Team roles and skills](docs/user-guide.en.md#en-teams), and [subagents](docs/terminal-subagents.md).
- **Storage and network:** data defaults to `~/.local/share/terminal-monitor/` (`DATA_DIR` for manual runs). The installed service binds to localhost. See [network configuration](docs/network-access.md).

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

Agent Harbor is distributed under the [MIT License](LICENSE). [Third-party asset notices](src/assets/ai/LICENSE) still apply.
