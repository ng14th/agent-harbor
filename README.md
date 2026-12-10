# Agent Harbor

**A browser workspace for your coding agents, shell sessions, and agent teams.**

**English** · [Tiếng Việt](README.vi.md)

![Agent Harbor — demo team conversation](docs/screenshots/18-team-conversation.jpg)

> **About the screenshots:** All screenshots were captured from this application using isolated demo data. Agent replies, account status, models, and quota values are simulated for documentation; no external AI provider was called. Most walkthrough screenshots show the Vietnamese interface; the language-selector examples show both languages. Screenshots use temporary example paths/ports. The application now supports both English and Vietnamese, with English as the default. Your normal startup address is **http://localhost:4310**.

<a id="en"></a>
## User guide

[Requirements](#en-requirements) · [Clone and start](#en-start) · [Add servers](#en-servers) · [Add agents](#en-agents) · [Agent and shell sessions](#en-sessions) · [Create teams](#en-teams) · [Work with teams](#en-team-work) · [Usage](#en-usage) · [Operations and data](#en-operations)

### What does Agent Harbor do?

Agent Harbor provides a browser interface for terminals and coding-agent teams running on your own machines. The application supports English and Vietnamese, with English selected by default. Use the language selector on the sign-in page or workspace top bar; your choice is saved in this browser. Most walkthrough screenshots show Vietnamese labels; the language-selector examples show both languages. The guide below uses English interface labels.

| Feature | Typical workflow | Screenshot |
| --- | --- | --- |
| Multiple servers | Register this host or an SSH host and switch from the top bar | [Server menu](docs/screenshots/03-server-menu.jpg) |
| Agent profiles | Manage separate or shared Codex, Claude, and Gemini CLI profiles | [Accounts](docs/screenshots/08-agent-accounts.jpg) |
| Agent terminals | Select a provider, account, and project directory | [Agent session](docs/screenshots/13-agent-session.jpg) |
| Shell terminals | Run project commands on the selected machine | [Shell session](docs/screenshots/12-shell-session.jpg) |
| Agent teams | Create a 2–6-member team and choose a leader for each session | [Create team](docs/screenshots/14-create-team.jpg) |
| Team conversations | Submit work, read Markdown results, and send follow-up requests | [Conversation](docs/screenshots/18-team-conversation.jpg) |
| Coordination flow | Inspect delegation, replies, process connections, and activity | [Agent flow](docs/screenshots/19-team-flow.jpg) |
| Team configuration | Edit roles, models, effort, permissions, skills, and shared resources | [Settings](docs/screenshots/15-team-settings.jpg) |
| Usage | Inspect available account quota/token data with its source and timestamp | [Usage](docs/screenshots/20-team-usage.jpg) |

<a id="en-requirements"></a>
### 1. Dependencies and environment

The **UI host** runs `npm start`. The **execution host** runs terminals and agents; it may be the same machine or a remote SSH machine.

| Dependency | Required where? | Notes |
| --- | --- | --- |
| Git | Wherever you clone/update the repository | Check `git --version` |
| Node.js ≥ 22.13 | UI host and every execution host | Use a supported Node release; check `node --version` |
| npm | Hosts installing/running this repository | Included with normal Node installations; check `npm --version` |
| tmux | Every host executing terminal, agent, or team sessions | A UI-only host controlling remote machines does not need tmux |
| Codex / Claude / Gemini CLI | Only for the providers you intend to use | Requires suitable provider authentication/access; shell needs no AI account |
| OpenSSH | For remote SSH management | Client on the UI host; a running SSH server on the destination |
| Docker | **Not required** | There is currently no Dockerfile or Docker Compose configuration; this guide runs Node directly on the host |
| Build tools | If `npm ci` builds native `node-pty` dependencies from source | macOS: Xcode Command Line Tools; Linux: Python 3, make, and a C/C++ compiler |

Install Node/npm using the [Node.js installation guidance](https://nodejs.org/en/download/). `npm ci` installs the locked application dependencies, including Express, WebSocket, node-pty, xterm, and Vite. You do not install these packages individually.

**macOS — Homebrew:**

```sh
brew install tmux
tmux -V
```

Install Homebrew from [brew.sh](https://brew.sh/) if needed. If a native dependency fails because a compiler is missing, run `xcode-select --install`, complete installation, and retry `npm ci`.

![macOS tmux installation guidance](docs/screenshots/04-local-macos.jpg)

**Linux — use your distribution's package manager:**

```sh
# Ubuntu / Debian
sudo apt update
sudo apt install -y git tmux

# Fedora
sudo dnf install git tmux

tmux -V
```

![Ubuntu, Debian, and Fedora installation commands](docs/screenshots/06-linux-tmux.jpg)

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

![Windows installation guidance using WSL](docs/screenshots/05-windows-wsl.jpg)

**Current platform limits:** `service:install` supports macOS only. Desktop native folder/file dialogs also require a macOS server. A web folder browser is available on touch devices; Linux/WSL desktop folder selection does not yet have feature parity. Fields that permit typing accept absolute paths; programmatic configuration is described in [docs/API.md](docs/API.md). The WSL instructions do not imply that every Windows UI workflow has been verified.

Install the AI CLIs you intend to use on the execution host:

```sh
# Codex
npm install -g @openai/codex

# Gemini
npm install -g @google/gemini-cli

# Claude Code native installer for macOS/Linux/WSL
curl -fsSL https://claude.ai/install.sh | bash
```

Consult the official [Codex](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/setup), and [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/get-started/installation.mdx) instructions. Installing a CLI does not sign it in: authenticate the profile you will use before assigning work. Additional tmux instructions: [tmux Installing](https://github.com/tmux/tmux/wiki/Installing).

<a id="en-start"></a>
### 2. Clone and start at localhost:4310

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
npm ci
npm start
```

Open **http://localhost:4310** on the UI host. On first launch, create an administrator account: username length 3–64 characters, password length 12–256 characters. Initial setup is restricted to localhost on the backend host.

![First-run administrator setup](docs/screenshots/01-first-run.jpg)

To change the interface language, choose **English** or **Tiếng Việt** in the language selector on the sign-in page or top bar. English is the default when no preference is saved; the preference belongs to this browser. Names you enter, prompts, conversation content, and terminal output remain in their original language.

![English interface and language selector](docs/screenshots/26-language-english.jpg)

![Vietnamese interface and language selector](docs/screenshots/27-language-vietnamese.jpg)

A new installation starts with no registered machines. After signing in, click **Add server**, or **Servers** in the top bar.

![A new workspace before registering a machine](docs/screenshots/02-empty-workspace.jpg)

If `dist` exists, `npm start` serves that build. Without `dist`, it serves the interface through Vite. To build explicitly:

```sh
npm run build
npm start
```

For development, use `npm run dev`. When `dist` already exists, rebuild it to see frontend changes. Restart the backend process/service after backend changes; refreshing the browser alone does not reload server code.

<a id="en-servers"></a>
### 3. Add this machine or a remote SSH server

![Local and SSH server choices](docs/screenshots/03-server-menu.jpg)

#### This machine

1. Choose **Servers → Add this machine**.
2. Select macOS, Windows/WSL, or Linux to read the tmux instructions.
3. Install tmux on the backend host and check `tmux -V`.
4. Confirm **Add this machine** to register and select the machine.

“This machine” means **the backend host**, not the device displaying the browser. No SSH credentials are needed. Registration does not install AI CLIs, clone your projects, or create an AI provider account.

![Prerequisites before registering the local host](docs/screenshots/04-local-macos.jpg)

#### Remote SSH machine

Prepare Node.js ≥22.13, npm, tmux, the required AI CLIs, and a running SSH server on the **destination host**. Then run there:

```sh
git clone https://github.com/ng14th/agent-harbor.git ~/agent-harbor
cd ~/agent-harbor
npm ci
```

From the **UI host**, test SSH. Verify the destination fingerprint with its administrator before accepting it into `known_hosts`:

```sh
ssh developer@server.example.com
```

Choose **Servers → Add SSH server** and fill in:

| Field | Meaning |
| --- | --- |
| Server name | A recognizable display name |
| Host / SSH alias | IP, hostname, or an alias from `~/.ssh/config` |
| Username / Port | SSH user and port; leave blank to use applicable SSH configuration |
| Authentication | SSH key/ssh-agent or password |
| File private key | A path on the **UI host**, not the remote destination |
| Proxy | SSH config, SOCKS5, HTTP CONNECT, or an SSH Jump Host |
| Agent Harbor folder | The actual remote checkout, such as `~/agent-harbor` |

![SSH prerequisites and destination details](docs/screenshots/07a-ssh-prerequisites.jpg)

![SSH authentication, proxy, and checkout configuration](docs/screenshots/07-ssh-configuration.jpg)

Save with **Save configuration**, use **Check**, and select the machine. A companion worker runs over SSH stdio; the destination does not need a separate `npm start`, public web port, or installed web service. Automatic remote installation of Node/tmux/the repository is not implemented. For Windows destinations, SSH must reach the Linux/WSL environment.

Accounts, teams, files, and terminals belong to each machine. Switching machines does not synchronize their data. **Remove machine** unregisters it and removes stored SSH connection secrets; it does not erase the workspace or stop its terminals. Re-registering this host reveals its existing workspace again.

<a id="en-agents"></a>
### 4. Add an agent account

Select a machine, then open **Agent accounts**. The automatically listed **Default on Mac/server** entries refer to the existing operating-system CLI profiles. Their presence does not mean Agent Harbor installed the provider or created a subscription.

![Personal agent profiles and team clones](docs/screenshots/08-agent-accounts.jpg)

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

![Creating a separate agent profile](docs/screenshots/09-add-agent.jpg)

![Importing CLI configuration](docs/screenshots/10-agent-config-import.jpg)

Use **Check** to refresh account status. Web authentication and CLI authentication are separate. Create multiple personal profiles for separate AI accounts. Avoid changing credentials while the profile or its clones are in use. The backend also supports direct API modes, but the current Add account form exposes the CLI workflows above rather than a dedicated direct-API creation option.

<a id="en-sessions"></a>
### 5. Open an agent or shell session

#### Agent session

1. Open **Terminals** and click **+ / Create terminal** in the session list.
2. Choose Codex/Claude/Gemini and a **root agent account**.
3. Name the session and select/type the project directory on the **selected execution host**.
4. Click **Create and open terminal**, complete any CLI onboarding, and enter your task.

![Selecting the provider, account, and project](docs/screenshots/11-create-session.jpg)

Example request: “Read README and app.js, explain the structure, and propose one focused test. Do not edit files yet.”

![Agent terminal with a simulated documentation response](docs/screenshots/13-agent-session.jpg)

The composer synchronizes with the terminal: **Enter** submits, **Shift + Enter** inserts a newline. **Control keys** supplies Esc, Tab, arrow keys, and Ctrl+C. Enable **Direct interaction** to operate an interactive CLI when the composer is empty. Supported agent sessions expose image/file attachment controls; inspect outputs and images within their session.

#### Shell session

In the same creation dialog, select **Shell**, name it, and choose a project. It runs as the backend/SSH user and needs no AI account. Run commands such as `git status`, project scripts, or tests here.

![A shell session in the project directory](docs/screenshots/12-shell-session.jpg)

Closing the browser or switching machines detaches the viewer; tmux sessions continue. **Stop session** stops a process; **Delete session** removes a stopped terminal record. Rebooting/shutting down the host or terminating processes at the OS level does not preserve live processes. External processes are informational: Agent Harbor cannot attach the PTY of an arbitrary existing desktop/SSH terminal.

<a id="en-teams"></a>
### 6. Create a team and configure its agents

First create and authenticate at least **two agent profiles**. Teams can use multiple accounts from one provider or combine Codex, Claude, and Gemini.

1. Open **Agent Teams → Create team** (the Add team icon).
2. Name the team and choose/create an **empty folder on the selected host**.
3. Select **2–6 accounts** and click **Create team**.
4. Select it in the team dropdown and open **Team and agent settings**.

![Naming a team and choosing its folder](docs/screenshots/14a-create-team-details.jpg)

![Selecting accounts for a new team](docs/screenshots/14-create-team.jpg)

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

![Skills, shared resources, and team members](docs/screenshots/15-team-settings.jpg)

![Editing model, effort, permissions, and role instructions](docs/screenshots/16-edit-agent.jpg)

Choose models supported by the account. Codex reads its profile's model catalog; Claude/Gemini accept appropriate model names/aliases. Library/model/skill changes apply to new sessions; existing sessions retain their captured configuration except for changes saved through **Session configuration**.

**Add another member:** open settings → **Add agents**, choose an account not already in the team, and confirm. Created teams allow up to six members. Start a new session to use the newly added member.

![Adding an account to an existing team](docs/screenshots/21-add-team-agent.jpg)

Read removal confirmations carefully: **Remove from team** currently permanently deletes the profile directory of a team-owned clone, while preserving the source account and history. An externally linked source profile is unlinked instead. **Delete team** unregisters a team and archives its clones while keeping files/history; stop related sessions first. The controls are shown in [team settings](docs/screenshots/15-team-settings.jpg).

<a id="en-team-work"></a>
### 7. Assign work and continue a team conversation

1. Select a team, open **Working sessions**, and click **Create session / +**.
2. Name the session and select the project directory.
3. Select 2–6 participants and a **Leader**.
4. Provide a shared coordination prompt and the team's task.
5. Click **Start team**.

![Team session name, project, and participants](docs/screenshots/17a-team-participants.jpg)

![Team session leader, coordination prompt, and task](docs/screenshots/17-create-team-session.jpg)

Example coordination prompt: “Analyze the request, delegate by specialty, wait for replies, request revisions if needed, and summarize results with the checks performed.” Example task: “Review app.js and propose a focused test for greeting. Report findings without changing the code.”

The leader can delegate to several members in parallel, collect replies, and coordinate another round. Each member maintains its own CLI conversation within the team session. A request is bounded to 12 delegation rounds and a final synthesis turn; it is not an unlimited execution loop.

**Read results and follow up:** choose a session on the left and a question to revisit a turn. Expand the agent exchange section to inspect shared messages. Results support Markdown, tables, and code blocks. Use the bottom composer for follow-ups: Enter sends, Shift + Enter adds a newline. Draft while the team works and submit after the current turn completes.

![A team conversation with Markdown results and follow-up input](docs/screenshots/18-team-conversation.jpg)

**Pause / Continue** pauses between agent turns; it is not guaranteed to interrupt the current command immediately. **Session configuration** lets you change a session's name, project, participants, leader, or coordination prompt when permitted; changes apply to the next request and preserve history. **End session** stops work while retaining the conversation. **Open team terminal** opens the runner's terminal.

![Editing an existing team session](docs/screenshots/22-team-session-settings.jpg)

Only enable leader **full access + sudo** when administrator actions are required. The password is verified on the execution host, kept in memory, and expires when the session ends or the service restarts; workers route privileged requests through the leader. The repository includes an administrator sudo setup script; it is not required for the quickstart.

**Inspect coordination:** click **Agent flow**, or the **Agent flow · live coordination** tab. Select a node/message to inspect assignments, activity, PID, session/thread IDs, and shared exchanges. These are coordination messages, not a model's private chain of thought.

![Leader, Team Runner, and workers in the coordination graph](docs/screenshots/19-team-flow.jpg)

<a id="en-usage"></a>
### 8. Usage, quota, and cost

Open **Agent Teams → Usage** and click **Refresh usage**. Measurements belong to source accounts and may include activity outside the team. Clones can share an account's quota: **do not add their quota percentages together**. Unavailable data is displayed as unknown, not zero.

![Usage grouped by source account — simulated values](docs/screenshots/20-team-usage.jpg)

Use account **Check** actions to refresh authentication status; supported Codex sources can update quota information. Manually entered API costs/budgets are user reports, not automatic provider billing. Root profiles and their clones are shown in [agent accounts](docs/screenshots/08-agent-accounts.jpg).

<a id="en-operations"></a>
### 9. Operations, data, and troubleshooting

**Run in the background on macOS:**

```sh
npm run build
VPN_ADDRESS='' npm run service:install

# Inspect / restart after server or build changes
launchctl print gui/$(id -u)/vn.lab14.terminal-monitor
launchctl kickstart -k gui/$(id -u)/vn.lab14.terminal-monitor

# Uninstall the web service; tmux sessions are not automatically stopped
npm run service:uninstall
```

The LaunchAgent runs when the macOS user is logged in. Sleep, logout, reboot, and shutdown can interrupt availability/processes. `VPN_ADDRESS=''` selects localhost; VPN/TLS deployment has separate requirements and is not needed for a fresh clone.

| Data | Location / behavior |
| --- | --- |
| Database, server registration, sessions, logs, temporary images | Defaults to `~/.local/share/terminal-monitor/`; configurable with `DATA_DIR` |
| Personal/team agent profiles | May live in directories you select outside the application data folder |
| Default profiles | Existing host CLI configuration, shared with other applications using it |
| Administrator password / web tokens | Stored as hashes; web login sessions expire |
| Saved API keys / SSH passwords | Separate files with restricted permissions; file permissions are not disk encryption |
| Project files | Stay on the execution host; not automatically copied to the browser's machine |

Do not commit authentication files, tokens, private keys, databases, or runtime data to Git. By default the application binds to `127.0.0.1:4310`; localhost on another device is not your server. Remote access requires deliberate network, Host/Origin, TLS, and client restrictions. Changing `HOST` alone is not a complete deployment configuration. The VPN service script contains deployment-specific values in `scripts/service.js`; review them before using it in another organization.

| Symptom | What to check |
| --- | --- |
| localhost:4310 does not open | Confirm `npm start` is running, Node meets requirements, and the port is free |
| Registered local machine cannot start a session | Install tmux and the selected provider CLI on that execution host; complete CLI authentication |
| Default agents appear immediately | They refer to system CLI profiles; create personal profiles to isolate accounts |
| Removing this machine is rejected after a UI update | Restart the backend/service to load matching server code |
| SSH fails | Test SSH from the UI host; check known_hosts, user/port/key, Node PATH, tmux, dependencies, and checkout path |
| UI changes are missing | Rebuild `dist`, restart when necessary, and reload the browser |
| Folder dialog does not open | macOS: check desktop login and Automation/Finder permissions; Linux/WSL: see the platform limits above |
| Empty quota or uncertain CLI status | Check provider/account access; creating a profile does not grant model access |

Reference screenshots: [initial setup](docs/screenshots/01-first-run.jpg), [SSH configuration](docs/screenshots/07-ssh-configuration.jpg), [agent accounts](docs/screenshots/08-agent-accounts.jpg), [usage](docs/screenshots/20-team-usage.jpg).

Developer checks: `npm test`, `npm run build`. Further API and verification details: [docs/API.md](docs/API.md), [docs/VERIFICATION.md](docs/VERIFICATION.md).
