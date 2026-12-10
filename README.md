# Agent Harbor

**A browser workspace for your coding agents, shell sessions, and agent teams.**

**English** · [Tiếng Việt](README.vi.md)

![Agent Harbor — demo team conversation](docs/screenshots/en/18-team-conversation.jpg)

> **About the screenshots:** All screenshots were captured from this application using isolated demo data. Agent replies, account status, models, and quota values are simulated for documentation; no external AI provider was called. Screenshots in this English guide show the English interface and English demo content. Screenshots use temporary example paths/ports. The application now supports both English and Vietnamese, with English as the default. Your normal startup address is **http://localhost:4310**.

<a id="en"></a>
## User guide

- [Requirements](#en-requirements)
- [Clone and start](#en-start)
- [Add servers](#en-servers)
- [Add agents](#en-agents)
- [Agent and shell sessions](#en-sessions)
- [Create teams](#en-teams)
- [Work with teams](#en-team-work)
- [Usage](#en-usage)
- [Operations and data](#en-operations)

### What does Agent Harbor do?

Agent Harbor provides a browser interface for terminals and coding-agent teams running on your own machines. The application supports English and Vietnamese, with English selected by default. Use the language selector on the sign-in page or workspace top bar; your choice is saved in this browser. The screenshots and action labels in this guide use English. For Vietnamese instructions and screenshots, see [README.vi.md](README.vi.md).

| Feature | Typical workflow | Screenshot |
| --- | --- | --- |
| Multiple servers | Register this host or an SSH host and switch from the top bar | [Server menu](docs/screenshots/en/03-server-menu.jpg) |
| Agent profiles | Manage separate or shared Codex, Claude, and Gemini CLI profiles | [Accounts](docs/screenshots/en/08-agent-accounts.jpg) |
| Agent terminals | Select a provider, account, and project directory | [Agent session](docs/screenshots/en/13-agent-session.jpg) |
| Shell terminals | Run project commands on the selected machine | [Shell session](docs/screenshots/en/12-shell-session.jpg) |
| Agent teams | Create a 2–6-member team and choose a leader for each session | [Create team](docs/screenshots/en/14-create-team.jpg) |
| Team conversations | Submit work, read Markdown results, and send follow-up requests | [Conversation](docs/screenshots/en/18-team-conversation.jpg) |
| Coordination flow | Inspect delegation, replies, process connections, and activity | [Agent flow](docs/screenshots/en/19-team-flow.jpg) |
| Team configuration | Edit roles, models, effort, permissions, skills, and shared resources | [Settings](docs/screenshots/en/15-team-settings.jpg) |
| Usage | Inspect available account quota/token data with its source and timestamp | [Usage](docs/screenshots/en/20-team-usage.jpg) |

<a id="en-requirements"></a>
### 1. Dependencies and environment

The recommended startup uses Docker Compose. Install **Git**, **Docker Desktop** (macOS/Windows) or **Docker Engine** (Linux), and the **Docker Compose plugin** on your computer. Start Docker before running the quickstart. Check:

```sh
git --version
docker version
docker compose version
```

See [Docker Desktop installation](https://docs.docker.com/desktop/) or [Docker Engine installation](https://docs.docker.com/engine/install/). The included [Dockerfile](Dockerfile) builds the frontend and runtime dependencies; [compose.yaml](compose.yaml) runs the application.

| Component | Docker quickstart | Remote execution host |
| --- | --- | --- |
| Node.js / npm | Included in the image; no host Node installation needed | Node.js ≥22.13 and npm are required on an SSH destination |
| tmux | Included in the image | Install on each SSH machine that executes terminals/teams |
| Git, SSH client, Bash, curl, process tools | Included in the image | Install the tools required by your work; an SSH destination needs a running SSH server |
| Codex / Claude / Gemini CLI | Install only the providers you use inside the container; not bundled by default | Install and authenticate the providers on the SSH machine |
| Native build tools | Used during image build; not required on the host for Compose | Needed only if a native dependency must be compiled when installing the remote checkout |

The **UI host** is the running container. The **execution host** can be that Linux container or a machine connected over SSH. Docker does not automatically expose host folders, macOS Keychain logins, host CLI profiles, or the Docker socket to the application.

The following tmux installation examples are for **external SSH machines or an optional native installation**. You do not need to run them on your computer just to start Compose.

**macOS — Homebrew:**

```sh
brew install tmux
tmux -V
```

Install Homebrew from [brew.sh](https://brew.sh/) if needed. If a native dependency fails because a compiler is missing, run `xcode-select --install`, complete installation, and retry `npm ci`.

![macOS tmux installation guidance](docs/screenshots/en/04-local-macos.jpg)

**Linux — use your distribution's package manager:**

```sh
# Ubuntu / Debian
sudo apt update
sudo apt install -y git tmux

# Fedora
sudo dnf install git tmux

tmux -V
```

![Ubuntu, Debian, and Fedora installation commands](docs/screenshots/en/06-linux-tmux.jpg)

**Windows — Ubuntu inside WSL:**

Open an Administrator PowerShell and run:

```powershell
wsl --install -d Ubuntu
```

Restart if requested, open Ubuntu, and finish creating your Linux user. Install Git, Node/npm, and tmux **inside Ubuntu**, then clone and run this repository there:

```sh
# Inside Ubuntu / WSL
sudo apt update
sudo apt install -y git tmux
node --version
npm --version
tmux -V
```

See [Microsoft's WSL guide](https://learn.microsoft.com/windows/wsl/install). This is a Linux/WSL workflow, not native tmux support in PowerShell or cmd.

![Windows installation guidance using WSL](docs/screenshots/en/05-windows-wsl.jpg)

**Folder selection:** Docker/Linux uses the web folder browser; macOS native installations can use Finder. Native file dialogs still require a macOS server, so type container/remote file paths into editable path fields when needed. Paths always refer to the selected execution machine. The optional `service:install` LaunchAgent is macOS-only and is not used by Compose.

Install the AI CLIs you intend to use **inside the running container**. The writable npm prefix and CLI files are kept under the persistent `/home/node` volume:

```sh
# Codex
docker compose exec app npm install -g @openai/codex

# Gemini
docker compose exec app npm install -g @google/gemini-cli

# Claude Code native installer
docker compose exec app bash -lc 'curl -fsSL https://claude.ai/install.sh | bash'
```

You can also use **Agent accounts → Add account → CLI · install with a command** to install into a separate profile. For an SSH execution machine, run the provider's installation command on that machine instead, without the `docker compose exec app` prefix.

Consult the official [Codex](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/setup), and [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/get-started/installation.mdx) instructions. Installing a CLI does not sign it in: authenticate the profile you will use before assigning work. Additional tmux instructions: [tmux Installing](https://github.com/tmux/tmux/wiki/Installing).

<a id="en-start"></a>
### 2. Clone and start with Docker at localhost:4310

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
docker compose up -d --build
docker compose ps
```

Docker builds the frontend, installs dependencies, and starts the app in the background. The published web port is bound to **127.0.0.1:4310** on your computer.

Open **http://localhost:4310** in your computer’s browser. On first launch, create an administrator account: username length 3–64 characters, password length 12–256 characters. Compose enables the Docker local-setup mode for this loopback-published deployment; Host/Origin checks and login requirements remain enabled. Keep the Compose port binding on `127.0.0.1` when using this mode.

![First-run administrator setup](docs/screenshots/en/01-first-run.jpg)

To change the interface language, choose **English** or **Tiếng Việt** in the language selector on the sign-in page or top bar. English is the default when no preference is saved; the preference belongs to this browser. Names you enter, prompts, conversation content, and terminal output remain in their original language.

![English interface and language selector](docs/screenshots/en/26-language-english.jpg)

A new installation starts with no registered machines. After signing in, click **Add server**, or **Servers** in the top bar.

![A new workspace before registering a machine](docs/screenshots/en/02-empty-workspace.jpg)

To follow startup output or rebuild after pulling changes:

```sh
docker compose logs -f app
git pull
docker compose up -d --build
```

If a native `npm start` process or the old macOS LaunchAgent already uses port 4310, stop it before starting Compose. For a previously installed LaunchAgent, run `npm run service:uninstall` from the old native checkout; this removes the web service without deleting its data. Compose does not automatically import native data or running tmux processes.

<details>
<summary>Optional: native development without Docker</summary>

Install Node.js ≥22.13, npm, tmux, and the native dependency build tools if needed, then run:

```sh
npm ci
npm run dev
```

For a native production-style run, use `npm run build` followed by `npm start`. Existing `dist` builds are preferred over Vite's development middleware.

</details>

<a id="en-servers"></a>
### 3. Add this machine or a remote SSH server

![Local and SSH server choices](docs/screenshots/en/03-server-menu.jpg)

#### This machine

1. Choose **Servers → Add this machine**.
2. Select macOS, Windows/WSL, or Linux to read the tmux instructions.
3. For the bundled container, tmux is already installed; verify it with `docker compose exec app tmux -V`. Install it yourself only on an external host.
4. Confirm **Add this machine** to register and select the machine.

With Compose, “This machine” means **the Linux container**, not your Mac/Windows computer or browser device. Node/npm and tmux are already installed in the image; AI CLIs and provider authentication must be configured separately. Use `/home/node/workspaces` for persistent project files, or explicitly mount the host project folders you want to expose. No SSH credentials are needed for the container itself. Registration does not clone your projects or create an AI provider account.

![Prerequisites before registering the local host](docs/screenshots/en/04-local-macos.jpg)

#### Remote SSH machine

Prepare Node.js ≥22.13, npm, tmux, the required AI CLIs, and a running SSH server on the **destination host**. Then run there:

```sh
git clone https://github.com/ng14th/agent-harbor.git ~/agent-harbor
cd ~/agent-harbor
npm ci
```

From the **container**, test SSH. Its SSH configuration, keys, and `known_hosts` belong to `/home/node/.ssh`, not your host account. Verify the destination fingerprint with its administrator before accepting it into `known_hosts`:

```sh
docker compose exec app ssh developer@server.example.com
```

Choose **Servers → Add SSH server** and fill in:

| Field | Meaning |
| --- | --- |
| Server name | A recognizable display name |
| Host / SSH alias | IP, hostname, or an alias from `~/.ssh/config` |
| Username / Port | SSH user and port; leave blank to use applicable SSH configuration |
| Authentication | SSH key/ssh-agent or password |
| File private key | A path inside the **container**, such as `/home/node/.ssh/id_ed25519`, not a Mac/Windows host path |
| Proxy | SSH config, SOCKS5, HTTP CONNECT, or an SSH Jump Host |
| Agent Harbor folder | The actual remote checkout, such as `~/agent-harbor` |

![SSH prerequisites and destination details](docs/screenshots/en/07a-ssh-prerequisites.jpg)

![SSH authentication, proxy, and checkout configuration](docs/screenshots/en/07-ssh-configuration.jpg)

To manage your Mac from Docker Desktop, you may use `host.docker.internal` as the SSH host after configuring Remote Login and suitable SSH authentication on the Mac. Agent Harbor does not enable Remote Login automatically.

Save with **Save configuration**, use **Check**, and select the machine. A companion worker runs over SSH stdio; the destination does not need a separate `npm start`, public web port, or installed web service. Automatic remote installation of Node/tmux/the repository is not implemented. For Windows destinations, SSH must reach the Linux/WSL environment.

Accounts, teams, files, and terminals belong to each machine. Switching machines does not synchronize their data. **Remove machine** unregisters it and removes stored SSH connection secrets; it does not erase the workspace or stop its terminals. Re-registering this host reveals its existing workspace again.

<a id="en-agents"></a>
### 4. Add an agent account

Select a machine, then open **Agent accounts**. The automatically listed **Default on Mac/server** entries refer to the existing operating-system CLI profiles. Their presence does not mean Agent Harbor installed the provider or created a subscription.

![Personal agent profiles and team clones](docs/screenshots/en/08-agent-accounts.jpg)

1. Click **Add account**.
2. Select Codex, Claude, or Gemini.
3. Choose **Personal · separate folder**, give it a name, and select/create an empty profile directory.
4. Choose a connection method, save, and finish authentication.

| UI choice | Workflow |
| --- | --- |
| CLI · account login | Create a profile and run its generated login command on the execution host, or use its Login action when available |
| CLI · import configuration | Import Codex `config.toml`, `auth.json`, and/or a model catalog, or Claude `settings.json`; Gemini currently has no JSON import option here |
| CLI · install with command | Provide an appropriate installer command; monitor it in a dedicated terminal with a separate profile environment |
| Shared · host default folder | Use the provider's default host profile; login/logout may affect other CLI applications using that profile |

![Creating a separate agent profile](docs/screenshots/en/09-add-agent.jpg)

![Importing CLI configuration](docs/screenshots/en/10-agent-config-import.jpg)

Use **Check** to refresh account status. Web authentication and CLI authentication are separate. Create multiple personal profiles for separate AI accounts. Avoid changing credentials while the profile or its clones are in use. The backend also supports direct API modes, but the current Add account form exposes the CLI workflows above rather than a dedicated direct-API creation option.

<a id="en-sessions"></a>
### 5. Open an agent or shell session

#### Agent session

1. Open **Terminals** and click **+ / Create terminal** in the session list.
2. Choose Codex/Claude/Gemini and a **root agent account**.
3. Name the session and select/type the project directory on the **selected execution host**.
4. Click **Create and open terminal**, complete any CLI onboarding, and enter your task.

![Selecting the provider, account, and project](docs/screenshots/en/11-create-session.jpg)

Example request: “Read README and app.js, explain the structure, and propose one focused test. Do not edit files yet.”

![Agent terminal with a simulated documentation response](docs/screenshots/en/13-agent-session.jpg)

The composer synchronizes with the terminal: **Enter** submits, **Shift + Enter** inserts a newline. **Control keys** supplies Esc, Tab, arrow keys, and Ctrl+C. Enable **Direct interaction** to operate an interactive CLI when the composer is empty. Supported agent sessions expose image/file attachment controls; inspect outputs and images within their session.

#### Shell session

In the same creation dialog, select **Shell**, name it, and choose a project. It runs as the backend/SSH user and needs no AI account. Run commands such as `git status`, project scripts, or tests here.

![A shell session in the project directory](docs/screenshots/en/12-shell-session.jpg)

Closing the browser or switching machines detaches the viewer; tmux sessions continue. **Stop session** stops a process; **Delete session** removes a stopped terminal record. Rebooting/shutting down the host or terminating processes at the OS level does not preserve live processes. External processes are informational: Agent Harbor cannot attach the PTY of an arbitrary existing desktop/SSH terminal.

<a id="en-teams"></a>
### 6. Create a team and configure its agents

First create and authenticate at least **two agent profiles**. Teams can use multiple accounts from one provider or combine Codex, Claude, and Gemini.

1. Open **Agent Teams → Create team** (the Add team icon).
2. Name the team and choose/create an **empty folder on the selected host**.
3. Select **2–6 accounts** and click **Create team**.
4. Select it in the team dropdown and open **Team and agent settings**.

![Naming a team and choosing its folder](docs/screenshots/en/14a-create-team-details.jpg)

![Selecting accounts for a new team](docs/screenshots/en/14-create-team.jpg)

Team members receive separate profile copies of file-based configuration/authentication. Keychain-only authentication or missing auth files may require signing in to a member's own copy. A typical team folder contains:

```text
my-team/
  team.json
  agents/
    1-planner/
      agent.md
      config.json
      auth/
    2-developer/
      agent.md
      config.json
      auth/
```

Use the settings tab to configure:

- **Edit agent**: display name, model, effort, `agent.md` role instructions, and permissions. For example: Planner coordinates, Developer implements, Reviewer checks.
- **Skills:** add skill directories and apply them with **Apply skills to all agents**.
- **Shared resources:** choose a provider and its Codex/Claude/Gemini resource directory, then apply to agents of that provider. This is not an authentication-sharing mechanism.
- **Permissions:** Default preserves CLI policy; Full access expands tool permissions; Ask leader routes approval requests to the leader. Choose permissions appropriate for the task.

![Skills, shared resources, and team members](docs/screenshots/en/15-team-settings.jpg)

![Editing model, effort, permissions, and role instructions](docs/screenshots/en/16-edit-agent.jpg)

Choose models supported by the account. Codex reads its profile's model catalog; Claude/Gemini accept appropriate model names/aliases. Library/model/skill changes apply to new sessions; existing sessions retain their captured configuration except for changes saved through **Session configuration**.

**Add another member:** open settings → **Add agents**, choose an account not already in the team, and confirm. Created teams allow up to six members. Start a new session to use the newly added member.

![Adding an account to an existing team](docs/screenshots/en/21-add-team-agent.jpg)

Read removal confirmations carefully: **Remove from team** currently permanently deletes the profile directory of a team-owned clone, while preserving the source account and history. An externally linked source profile is unlinked instead. **Delete team** unregisters a team and archives its clones while keeping files/history; stop related sessions first. The controls are shown in [team settings](docs/screenshots/en/15-team-settings.jpg).

<a id="en-team-work"></a>
### 7. Assign work and continue a team conversation

1. Select a team, open **Working sessions**, and click **Create session / +**.
2. Name the session and select the project directory.
3. Select 2–6 participants and a **Leader**.
4. Provide a shared coordination prompt and the team's task.
5. Click **Start team**.

![Team session name, project, and participants](docs/screenshots/en/17a-team-participants.jpg)

![Team session leader, coordination prompt, and task](docs/screenshots/en/17-create-team-session.jpg)

Example coordination prompt: “Analyze the request, delegate by specialty, wait for replies, request revisions if needed, and summarize results with the checks performed.” Example task: “Review app.js and propose a focused test for greeting. Report findings without changing the code.”

The leader can delegate to several members in parallel, collect replies, and coordinate another round. Each member maintains its own CLI conversation within the team session. A request is bounded to 12 delegation rounds and a final synthesis turn; it is not an unlimited execution loop.

**Read results and follow up:** choose a session on the left and a question to revisit a turn. Expand the agent exchange section to inspect shared messages. Results support Markdown, tables, and code blocks. Use the bottom composer for follow-ups: Enter sends, Shift + Enter adds a newline. Draft while the team works and submit after the current turn completes.

![A team conversation with Markdown results and follow-up input](docs/screenshots/en/18-team-conversation.jpg)

**Pause / Continue** pauses between agent turns; it is not guaranteed to interrupt the current command immediately. **Session configuration** lets you change a session's name, project, participants, leader, or coordination prompt when permitted; changes apply to the next request and preserve history. **End session** stops work while retaining the conversation. **Open team terminal** opens the runner's terminal.

![Editing an existing team session](docs/screenshots/en/22-team-session-settings.jpg)

Only enable leader **full access + sudo** when administrator actions are required. The password is verified on the execution host, kept in memory, and expires when the session ends or the service restarts; workers route privileged requests through the leader. The repository includes an administrator sudo setup script; it is not required for the quickstart.

**Inspect coordination:** click **Agent flow**, or the **Agent flow · live coordination** tab. Select a node/message to inspect assignments, activity, PID, session/thread IDs, and shared exchanges. These are coordination messages, not a model's private chain of thought.

![Leader, Team Runner, and workers in the coordination graph](docs/screenshots/en/19-team-flow.jpg)

<a id="en-usage"></a>
### 8. Usage, quota, and cost

Open **Agent Teams → Usage** and click **Refresh usage**. Measurements belong to source accounts and may include activity outside the team. Clones can share an account's quota: **do not add their quota percentages together**. Unavailable data is displayed as unknown, not zero.

![Usage grouped by source account — simulated values](docs/screenshots/en/20-team-usage.jpg)

Use account **Check** actions to refresh authentication status; supported Codex sources can update quota information. Manually entered API costs/budgets are user reports, not automatic provider billing. Root profiles and their clones are shown in [agent accounts](docs/screenshots/en/08-agent-accounts.jpg).

<a id="en-operations"></a>
### 9. Operations, data, and troubleshooting

**Manage the Docker application:**

```sh
# Status and logs
docker compose ps
docker compose logs -f app

# Open a shell inside the application container
docker compose exec app bash

# Stop and start again without removing the container or its volume
docker compose stop
docker compose start

# Rebuild/recreate after code changes
docker compose up -d --build

# Remove containers/network, keeping persistent data
docker compose down
```

The `harbor_home` named volume is mounted at `/home/node`. It keeps accounts, profiles, SSH configuration, workspaces, and application data when containers are replaced. The Compose project names the volume `agent-harbor_harbor_home`. **Stopping/restarting/recreating the container stops its tmux and agent processes**; saved files/history remain, but live processes do not survive. Closing the browser or disconnecting its viewer does not stop the container. If Docker Desktop or the host shuts down, the app is unavailable until Docker starts again.

**Destructive reset:** `docker compose down -v` also deletes the named volume, including credentials, project files stored there, and application data. Do not use `-v` for routine shutdown or updates.

Project files outside `/home/node` are not persistent unless you configure another volume or bind mount. Add only the specific folders you intend to expose; the default Compose configuration does not mount your host home or Docker socket. The macOS `npm run service:install` LaunchAgent is an alternative for native installations, not part of Docker startup.

| Data | Location / behavior |
| --- | --- |
| Database, server registration, sessions, logs, temporary images | Docker: `/home/node/.local/share/terminal-monitor/` in the persistent home volume; configurable with `DATA_DIR` |
| Personal/team agent profiles | Keep inside `/home/node` or an explicitly mounted persistent folder |
| Default profiles | Container CLI configuration under `/home/node`; not the Mac/Windows host profiles |
| Administrator password / web tokens | Stored as hashes; web login sessions expire |
| Saved API keys / SSH passwords | Separate files with restricted permissions; file permissions are not disk encryption |
| Project files | Stay on the execution host; not automatically copied to the browser's machine |

Do not commit authentication files, tokens, private keys, databases, or runtime data to Git. Compose publishes only `127.0.0.1:4310` on the Docker host; the server listens on `0.0.0.0:4310` inside its isolated container. Localhost on another device is not your server. Remote access requires deliberate network, Host/Origin, TLS, and client restrictions. Changing `HOST` alone is not a complete deployment configuration. The `DOCKER_LOCAL_SETUP=1` mode is for this loopback-only Compose deployment; do not use it with a publicly published port. The optional native VPN service script contains deployment-specific values in `scripts/service.js`.

| Symptom | What to check |
| --- | --- |
| localhost:4310 does not open | Check Docker is running, `docker compose ps` / `docker compose logs app`, and that no native service occupies port 4310 |
| Registered local machine cannot start a session | tmux is bundled in the container; install the selected provider CLI there and authenticate its profile, or prepare the remote SSH host |
| Default agents appear immediately | They refer to system CLI profiles; create personal profiles to isolate accounts |
| Removing this machine is rejected after a UI update | Rebuild/recreate with `docker compose up -d --build` and reload the browser |
| SSH fails | Test with `docker compose exec app ssh …`; check container key/known_hosts paths, credentials, destination Node/tmux, dependencies, and checkout path |
| UI changes are missing | Run `docker compose up -d --build`, then reload the browser |
| Folder dialog does not open | Use the web folder browser in Docker; paths are inside the selected machine. Native macOS installations may need Automation/Finder permissions |
| Empty quota or uncertain CLI status | Check provider/account access; creating a profile does not grant model access |

Reference screenshots: [initial setup](docs/screenshots/en/01-first-run.jpg), [SSH configuration](docs/screenshots/en/07-ssh-configuration.jpg), [agent accounts](docs/screenshots/en/08-agent-accounts.jpg), [usage](docs/screenshots/en/20-team-usage.jpg).

Developer checks: `npm test`, `npm run build`. Further API and verification details: [docs/API.md](docs/API.md), [docs/VERIFICATION.md](docs/VERIFICATION.md).
