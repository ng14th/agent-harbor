# Agent Harbor — User guide

**A browser workspace for your coding agents, shell sessions, and agent teams.**

**English** · [Tiếng Việt](user-guide.vi.md)

![Agent Harbor — demo team conversation](screenshots/en/18-team-conversation.jpg)

> **About the screenshots:** All screenshots were captured from this application using isolated demo data. Agent replies, account status, models, and quota values are simulated for documentation; no external AI provider was called. Screenshots in this English guide show the English interface and English demo content. Screenshots use temporary example paths/ports. The application now supports both English and Vietnamese, with English as the default. Your normal startup address is **<http://localhost:4310>**.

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

Agent Harbor provides a browser interface for terminals and coding-agent teams running on your own machines. The application supports English and Vietnamese, with English selected by default. Use the language selector on the sign-in page or workspace top bar; your choice is saved in this browser. The screenshots and action labels in this guide use English. For Vietnamese instructions and screenshots, see the [Vietnamese user guide](user-guide.vi.md).

![English selected in the sign-in language menu](screenshots/en/26-language-english.jpg)

| Feature | Typical workflow | Screenshot |
| --- | --- | --- |
| Multiple servers | Register this host or an SSH host and switch from the top bar | [Server menu](screenshots/en/03-server-menu.jpg) |
| Agent profiles | Manage separate or shared Codex, Claude, and Antigravity CLI profiles | [Accounts](screenshots/en/08-agent-accounts.jpg) |
| Agent terminals | Select a provider, account, and project directory | [Agent session](screenshots/en/13-agent-session.jpg) |
| Shell terminals | Run project commands on the selected machine | [Shell session](screenshots/en/12-shell-session.jpg) |
| Agent teams | Create a 2–10-member team and choose a leader for each session | [Create team](screenshots/en/14-create-team.jpg) |
| Team conversations | Submit work, read Markdown results, and send follow-up requests | [Conversation](screenshots/en/18-team-conversation.jpg) |
| Coordination flow | Inspect delegation, replies, process connections, and activity | [Agent flow](screenshots/en/19-team-flow.jpg) |
| Team configuration | Edit roles, models, effort, permissions, skills, and shared resources | [Settings](screenshots/en/15-team-settings.jpg) |
| Usage | Inspect available account quota/token data with its source and timestamp | [Usage](screenshots/en/20-team-usage.jpg) |

<a id="en-requirements"></a>

### 1. Dependencies and environment

Install **Git**, **Node.js ≥22.13**, **npm**, and **tmux** on the machine that will run agents. On macOS, the installer creates a user LaunchAgent; on Linux, it creates a user systemd service. Check:

```sh
git --version
node --version
npm --version
tmux -V
```

Install tmux with the commands below. On Linux, `systemctl --user` must be available in your login session. To keep the service running after logout, an administrator can enable user lingering with `sudo loginctl enable-linger "$USER"` ([systemd documentation](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html)).

| Component | Local service | Remote SSH host |
| --- | --- | --- |
| Node.js / npm | Required on this machine | Required on the SSH destination |
| tmux | Required for shell/agent terminals | Required on each SSH destination |
| Codex / Claude / Antigravity CLI | Install and sign in on this machine | Install and sign in on the destination |
| Native build tools | May be needed for `node-pty` during `npm ci` | Same requirement on the destination |

The service, local terminals, agent profiles, skills, and projects all use this machine and this user's home directory. Docker remains an optional isolated deployment; it does not use host CLI profiles or project folders automatically.

Install tmux on the local machine and on any SSH destination.

**macOS — Homebrew:**

```sh
brew install tmux
tmux -V
```

Install Homebrew from [brew.sh](https://brew.sh/) if needed. If a native dependency fails because a compiler is missing, run `xcode-select --install`, complete installation, and retry `npm ci`.

![macOS tmux installation guidance](screenshots/en/04-local-macos.jpg)

**Linux — use your distribution's package manager:**

```sh
# Ubuntu / Debian
sudo apt update
sudo apt install -y git tmux

# Fedora
sudo dnf install git tmux

tmux -V
```

![Ubuntu, Debian, and Fedora installation commands](screenshots/en/06-linux-tmux.jpg)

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

![Windows installation guidance using WSL](screenshots/en/05-windows-wsl.jpg)

**Folder selection:** all devices use the web folder browser, including Windows clients accessing a Mac. Paths refer to the selected execution machine.

Install the AI CLIs you intend to use **on the host machine**. Existing host installations and profiles are visible to Agent Harbor:

```sh
# Codex
npm install -g @openai/codex

# Antigravity
curl -fsSL https://antigravity.google/cli/install.sh | bash

# Claude Code native installer
curl -fsSL https://claude.ai/install.sh | bash
```

You can also use **Agent accounts → Add account → CLI · install with a command** for a separate profile. On an SSH machine, install the provider CLI there.

Consult the official [Codex](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/setup), and [Antigravity CLI](https://antigravity.google/docs/getting-started/) instructions. Installing a CLI does not sign it in: authenticate the profile you will use before assigning work. Additional tmux instructions: [tmux Installing](https://github.com/tmux/tmux/wiki/Installing).

<a id="en-start"></a>

### 2. Clone and install the service at localhost:4310

```sh
git clone https://github.com/ng14th/agent-harbor.git
cd agent-harbor
npm ci
npm link
agent-harbor install
agent-harbor status
```

`install` builds the UI, creates a user service, and starts it at **127.0.0.1:4310**. `npm link` makes the `agent-harbor` command available from your checkout; if your npm global bin directory is not on `PATH`, run `node bin/agent-harbor.js install` instead.

Open **<http://localhost:4310>** in your browser. On first launch, create an administrator account: username length 3–64 characters, password length 12–256 characters.

![First-run administrator setup](screenshots/en/01-first-run.jpg)

A new installation starts with no registered machines. After signing in, click **Add server**, or **Servers** in the top bar.

![A new workspace before registering a machine](screenshots/en/02-empty-workspace.jpg)

Update a Git checkout:

```sh
agent-harbor --version
agent-harbor update
```

Updates keep the existing service port and app data. Custom deployments need
their own service restart after the build. An open app shows a banner when its
browser or server version is outdated; see [versions and updates](../README.md#versions-and-updates)
for the first upgrade from an older checkout and Docker/package instructions.
`npm run service:install` remains an installation alias. If Docker currently owns
port 4310, stop it with `docker compose stop` before installing the native service;
Docker's volume is kept.

<details>
<summary>Optional: development without installing a service</summary>

Run:

```sh
npm ci
npm run install:native
npm run dev
```

Native runtimes are required. Download them with `npm run install:native`, or build from source with `npm run build:native` (Go/Rust required). For a one-off production-style run, prepare native binaries first, then use `npm run build` followed by `npm start`.

</details>

<a id="en-servers"></a>

### 3. Add this machine or a remote SSH server

![Local and SSH server choices](screenshots/en/03-server-menu.jpg)

#### This machine

1. Choose **Servers → Add this machine**.
2. Select macOS, Windows/WSL, or Linux to read the tmux instructions.
3. Confirm tmux is installed on this host with `tmux -V`.
4. Confirm **Add this machine**. In the top bar, check that the new machine is selected and connected.
5. To open Codex, Claude, or Antigravity, [add and sign in to its agent account](#en-agents) on that machine first. Shell does not require an agent account. Then open **Terminals → +**, choose the provider and project folder, and create the session.

“This machine” means the macOS or Linux host running the service. Existing project folders and CLI profiles in this user's home remain in place. Registration does not clone projects or create an AI provider account.

![Prerequisites before registering the local host](screenshots/en/04-local-macos.jpg)

#### Remote SSH machine

Prepare Node.js ≥22.13, npm, tmux, the required AI CLIs, and a running SSH server on the **destination host**. Then run there:

```sh
git clone https://github.com/ng14th/agent-harbor.git ~/agent-harbor
cd ~/agent-harbor
npm ci
npm run install:native
```

From the **host**, test SSH. Verify the destination fingerprint before accepting it into `~/.ssh/known_hosts`:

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
| File private key | A path on the **Agent Harbor host**, such as `~/.ssh/id_ed25519` (enter its absolute path) |
| Proxy | SSH config, SOCKS5, HTTP CONNECT, or an SSH Jump Host |
| Agent Harbor folder | The actual remote checkout, such as `~/agent-harbor` |

![SSH prerequisites and destination details](screenshots/en/07a-ssh-prerequisites.jpg)

![SSH authentication, proxy, and checkout configuration](screenshots/en/07-ssh-configuration.jpg)

The SSH connection starts from the machine running Agent Harbor. Its keys and `known_hosts` must be accessible to that user.

Save with **Save configuration**, use **Check**, and select the machine. A companion worker runs over SSH stdio; the destination does not need a separate `npm start`, public web port, or installed web service. Automatic remote installation of Node/tmux/the repository is not implemented. For Windows destinations, SSH must reach the Linux/WSL environment.

Accounts, teams, files, and terminals belong to each machine. Switching machines does not synchronize their data. **Remove machine** unregisters it and removes stored SSH connection secrets; it does not erase the workspace or stop its terminals. Re-registering this host reveals its existing workspace again.

<a id="en-agents"></a>

### 4. Add an agent account

Select a machine, then open **Agent accounts**. The automatically listed **Default on Mac/server** entries refer to the existing operating-system CLI profiles. Their presence does not mean Agent Harbor installed the provider or created a subscription.

![Personal agent profiles and team clones](screenshots/en/08-agent-accounts.jpg)

1. Click **Add account**.
2. Select Codex, Claude, or Antigravity.
3. Choose **Personal · separate folder**, give it a name, and select/create an empty profile directory.
4. Choose a connection method, save, and finish authentication.

In **Shared rules/skills and folders**, add directories containing instruction rules, skills, or both. Each selected directory is listed separately and can be removed without affecting the others. Then choose shared `.codex`, `.claude`, or `.gemini` directories if needed. Use `SKILL.md` for a skill and named guidance such as `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `RULES.md`, or Markdown in a `rules/` directory for instructions. The selected agent uses these resources alongside the profile’s own configuration. Selecting a guidance directory does not grant additional command permissions. Edit the same settings from the private account card. For profiles with Gemini CLI credentials, sign in with Antigravity and start a new session.

| UI choice | Workflow |
| --- | --- |
| CLI · account login | Create a profile and run its generated login command on the execution host, or use its Login action when available |
| CLI · import configuration | Import Codex `config.toml`, `auth.json`, and/or a model catalog, or Claude `settings.json`; Antigravity currently has no JSON import option here |
| CLI · install with command | Provide an appropriate installer command; monitor it in a dedicated terminal with a separate profile environment |
| Shared · host default folder | Use the provider's default host profile; login/logout may affect other CLI applications using that profile |

![Creating a separate agent profile](screenshots/en/09-add-agent.jpg)

![Importing CLI configuration](screenshots/en/10-agent-config-import.jpg)

Use **Check** to refresh account status. Web authentication and CLI authentication are separate. Create multiple personal profiles for separate AI accounts. Avoid changing credentials while the profile or its clones are in use. The backend also supports direct API modes, but the current Add account form exposes the CLI workflows above rather than a dedicated direct-API creation option.

<a id="en-sessions"></a>

### 5. Open an agent or shell session

#### Agent session

1. Open **Terminals** and click **+ / Create terminal** in the session list.
2. Choose Codex/Claude/Antigravity and a **root agent account**.
3. Name the session and select/type the project directory on the **selected execution host**.
4. Click **Create and open terminal**, complete any CLI onboarding, and enter your task.

![Selecting the provider, account, and project](screenshots/en/11-create-session.jpg)

Example request: “Read README and app.js, explain the structure, and propose one focused test. Do not edit files yet.”

![Agent terminal with a simulated documentation response](screenshots/en/13-agent-session.jpg)

The agent terminal header has a quota ring. Green means over 60% remaining, yellow over 20% through 60%, and red 20% or less. Hover or tap for individual quota windows; the ring uses the lowest current remaining percentage. Visible headers refresh once per minute; click the icon to refresh immediately. Missing or expired quota stays gray. Codex reads scoped account rate limits; supported Claude and Antigravity versions supply quota through their session status line after activity. Manual fallback values retain their source label.

Open **··· (Session actions)** in the Terminal header for **Session details**, **Pause session** or **Resume session**, and **Delete session**, when available. Pause saves history and stops the idle agent’s CLI and tmux session to free resources. Finish or pause the current request first if the agent is busy. After 15 minutes of inactivity a session can also pause automatically. Resume reopens the saved agent conversation; Shell restores its directory, not in-memory variables. **Session tools** is the separate checklist icon.

![Terminal session status, tools, and the Resume session action](screenshots/en/23-terminal-session-actions.jpg)

New Antigravity CLI terminals request **Auto mode** with the terminal sandbox enabled. Antigravity uses Default mode where Auto mode is unavailable. New Codex and Claude terminals start with **Full access**.

In the Admin **Terminals** tab, choose **Chat · Beta** to view the selected Codex, Claude or Antigravity session as a conversation with Markdown replies and expandable tool activity. **Terminal** returns to its original CLI screen. Switching keeps the same running session, queued requests, attachments and composer draft; the browser remembers your choice. Shell and sign-in sessions keep the terminal interface.

Chat Beta reads the CLI's saved conversation and updates while this view is open. A new session may show its first reply only after the CLI publishes its conversation ID. Use **Terminal** for onboarding, permission dialogs, CLI menus, and the complete terminal output. Beta shows the most recent conversation and does not expose internal reasoning. Both the web server and any SSH execution host need the updated backend.

On mobile, your messages appear in right-aligned bubbles and agent replies appear on the left. Chat Beta hides the separate status and Cancel command row; the small stop button remains in the composer. New text appears progressively as it arrives from CLI history, while older history appears immediately. This is progressive rendering: a CLI that saves only completed passages still delays the chat until it saves them; model tokens are not streamed directly.

When a terminal is idle, typing in the bottom composer streams directly into the terminal. While the agent is working, new text stays in the composer until Enter queues it. Paused and processing states appear as colored badges beside the grouped Edit/Cancel actions; completed idle work hides this bar.

In agent terminals, **Enter** sends an idle request or queues it while the agent is working; **Shift + Enter** inserts a newline. Queued requests appear above the composer with **Steer**, **Edit**, and **Cancel**. With an empty composer, Send becomes **Pause** during processing and **Continue** while paused. Pause interrupts the current turn and retains the conversation; Continue asks the agent to continue completed work. **Edit request** appears only for paused work and restores the previous text and attachments; applying it runs the revised request before queued work. **Steer** while paused replaces the interrupted request with the selected queued request. **Cancel request** interrupts and discards the current continuation while leaving the remaining queue held. Shell terminals retain their direct command input. **Control keys** supplies Esc, Tab, arrow keys, and Ctrl+C. Enable **Direct interaction** to operate an interactive CLI when the composer is empty. Supported agent sessions expose image/file attachment controls; inspect outputs and images within their session.

**Attach images from your device:** paste a screenshot with Ctrl+V (Windows/Linux) or Cmd+V (macOS), or use **Add image** to choose a local file. PNG, JPEG, WebP and GIF are supported, with up to ten attachments per request; each original image can be up to 12 MB and is optimized to 1 MB when needed. If the browser does not expose image data copied from a file manager, use **Add image**. Convert HEIC/TIFF to a supported format first.

#### Session media

See [Session files and storage](session-media.md#session-files-and-storage) for paths on the execution host and pause, archive, and deletion behavior.

In a Terminal Agent or Team session, open **Session tools → Session media** for **Images**, **Video**, **Audio**, and **Other**. Supported audio files such as M4A, MP3 and WAV play directly in the session. The gallery shows session images and files referenced by the session in its working directory, rather than browsing the entire host. If an output file isn't listed, ask the agent to mention its file path and refresh the list. Agent Harbor keeps a private copy of referenced media on the execution host (up to 64 MiB per file and 512 MiB/512 files per session). Archived sessions keep these copies as read-only media. Deleting a session removes its managed copies, not files in the project.

Preview supported images and video codecs, Markdown, PDF, text, and the main text of Word DOCX. Other supported formats, including old Word DOC, can be downloaded. Files served through this panel are limited to 64 MiB. For a follow-up, select files across tabs and choose **Reply to agent**. Their paths are inserted into the composer; files stay on the execution host and the agent receives the references only when you send. In Team, **Reply** under a user or Agent Harbor message also lets you quote that message in a follow-up.

#### Shell session

In the same creation dialog, select **Shell**, name it, and choose a project. It runs as the backend/SSH user and needs no AI account. Run commands such as `git status`, project scripts, or tests here.

On macOS, new Zsh Shell sessions use a colored default prompt and colorize `ls` output. Existing shells and custom prompt settings stay unchanged.

![A shell session in the project directory](screenshots/en/12-shell-session.jpg)

Closing the browser or switching machines detaches the viewer; tmux sessions continue. To remove a terminal, click **×** in its list row or **··· → Delete session**. Type the exact session name to confirm. Ending a running terminal stops its agent and commands; simply closing the tab does not. Rebooting the host or killing the process loses live processes. External processes are informational: Agent Harbor cannot attach to an arbitrary existing desktop or SSH terminal.

![Delete confirmation asks you to type the exact session name](screenshots/en/24-terminal-delete-confirmation.jpg)

<a id="en-teams"></a>

### 6. Create a team and configure its agents

First create and authenticate at least **two agent profiles**. Teams can use multiple accounts from one provider or combine Codex, Claude, and Antigravity.

1. Open **Agent Teams → Create team** (the Add team icon).
2. Name the team and choose/create an **empty folder on the selected host**.
3. Select **2–10 accounts** and click **Create team**.
4. Select it in the team dropdown and open **Team and agent settings**.

![Naming a team and choosing its folder](screenshots/en/14a-create-team-details.jpg)

![Selecting accounts for a new team](screenshots/en/14-create-team.jpg)

Codex and Claude members receive private profile copies. Antigravity links directly to its original profile, including sign-in and model/effort, without copying credentials. Each Antigravity profile belongs to one team until unlinked or its team is deleted. Stop its team sessions before releasing it. A typical Codex/Claude copy contains:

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

- **Agent info**: display name, model, effort, `agent.md` role instructions, and permissions. For example: Planner coordinates, Developer implements, Reviewer checks. All providers expose **Model and effort** in Agent accounts. Antigravity allows selection in both Agent accounts and Team; either screen updates the same saved selection. Efforts follow the selected model. Account settings apply to new/restored individual terminals; team settings apply to new team sessions, while existing team conversations keep their saved snapshot. Agent information shows the sharing warning and original path. Existing cloned members resolve to their source in the team configuration; create a new team session to apply this to conversations that previously used clones.
- **Rules/skills:** add shared folders containing rules, skills, or both and apply them to all agents. Removing a shared folder removes that assignment from the team’s agents. Use the individual agent’s rules/skills list for private selections; a folder selected separately there remains assigned to that agent.
- **Shared resources:** choose a provider and its Codex/Claude/Antigravity resource directory, then apply to agents of that provider. This is not an authentication-sharing mechanism.
- Default workers send CLI permission requests to the leader. Ask leader also uses the stricter tool policy where available. Ordinary Full Access is independent per agent, including when the Leader has session sudo. The session sudo broker authorizes only the verified Leader process tree. Worker tool approvals apply to the requested action or turn.

![Skills, shared resources, and team members](screenshots/en/15-team-settings.jpg)

![A separate skill list for one team agent](screenshots/en/25-team-agent-skills.jpg)

![Editing model, effort, permissions, and role instructions](screenshots/en/16-edit-agent.jpg)

Choose models supported by the account. Codex reads its profile's model catalog; Claude/Antigravity accept appropriate model names/aliases. Library/model/rules and skills changes apply to new sessions; existing sessions retain their captured configuration except for changes saved through **Session configuration**.

**Add another member:** open settings → **Add agents**, choose an account not already in the team, and confirm. Created teams allow up to ten members. Start a new session to use the newly added member.

![Adding an account to an existing team](screenshots/en/21-add-team-agent.jpg)

Read removal confirmations carefully: **Remove from team** currently permanently deletes the profile directory of a team-owned clone, while preserving the source account and history. An externally linked source profile is unlinked instead. **Delete team** unregisters a team and archives its clones while keeping files/history; stop related sessions first. The controls are shown in [team settings](screenshots/en/15-team-settings.jpg).

<a id="en-team-work"></a>

### 7. Assign work and continue a team conversation

1. Select a team, open **Working sessions**, and click **Create session / +**.
2. Name the session and select the project directory.
3. Select 2–10 participants and a **Leader**.
4. Provide the shared coordination rule and the team's task.
5. Click **Start team**.

The default rule is loaded from the supplied English or Vietnamese Markdown in `server/modules/teams/rules/`, matching the UI language. Choose **Import .md from this device** or **Import .md from server** to fill the editor (up to 64 KiB UTF-8). The content is saved only for this session when starting or saving configuration. The Agent.md tab works the same way but saves only to the agent being edited.

![Team session name, project, and participants](screenshots/en/17a-team-participants.jpg)

![The task composer for a new team session](screenshots/en/17-create-team-session.jpg)

![Session name, project folder, and shared coordination rule](screenshots/en/17b-team-coordination.jpg)

Example coordination rule: “Analyze the request, delegate by specialty, wait for replies, request revisions if needed, and summarize results with the checks performed.” Example task: “Review app.js and propose a focused test for greeting. Report findings without changing the code.”

The leader can delegate to several members in parallel, collect replies, and coordinate another round. Each member maintains its own CLI conversation within the team session. A request is bounded to 12 delegation rounds and a final synthesis turn; it is not an unlimited execution loop.

**Read results and follow up:** choose a session from the left sidebar to see its conversation, creation time, and individual timestamps next to each request and response. The desktop sidebar shows only the selected team's folders and sessions. The mobile navigation groups sessions by team; choosing one also selects its team. Expand the agent exchange section to inspect messages between agents. Results support Markdown, tables, and code blocks. In the composer, Enter sends and Shift + Enter inserts a newline.

![A team conversation with Markdown results and follow-up input](screenshots/en/18-team-conversation.jpg)

![The robot menu and the agents in the selected session](screenshots/en/23-team-agents-roster.jpg)

The header’s **robot** menu contains **Agent list** and **Agent flow**. The **checklist** opens session tools; **···** contains **Session details**, **Pause / Resume session**, and **End session**. Session details opens the configuration editor for the project, participants, leader, and coordination rule. Changes to rules, permissions and timeouts during a running request take effect for the next request. Pausing saves the conversation and queue; the team resumes without replaying completed work. Teams pause automatically after one idle hour. **End session** or **×** in a session row permanently removes that session’s app-managed history, memory, queue, and attachments after you type its exact name. Agent profiles and project files stay in place.

While a request is running, Enter queues another request. Use **Steer**, **Edit**, or **Cancel** above the composer. Team steering is included in the leader’s next coordination turn; a running Codex leader can also receive it directly. **Edit request** for paused work restores its text and attachments so the revision runs before queued requests. **Cancel request** discards the current continuation and holds the rest of the queue. Older runtimes may not have all queue controls. None of these actions rolls back files already changed.

![Editing an existing team session](screenshots/en/22-team-session-settings.jpg)

Only enable leader **full access + sudo** when administrator actions are required. The password is verified on the execution host, kept in memory, and expires when the session ends or the service restarts; workers route privileged requests through the leader. Ordinary Full Access remains per-agent; only the Leader receives the bound session sudo grant. Agents sharing one OS user are trusted processes, not separate OS security identities. The repository includes an administrator sudo setup script; it is not required for the quickstart.

**Inspect coordination:** use the **robot → Agent flow** menu, or the **Agent flow · live coordination** tab. Select a node/message to inspect assignments, activity, PID, session/thread IDs, and shared exchanges. These are coordination messages, not a model's private chain of thought.

![Leader, Team Runner, and workers in the coordination graph](screenshots/en/19-team-flow.jpg)

### Archive and reopen a session

1. In the **···** menu of an open Terminal or Team session, choose **Archive** and confirm that its managed processes and connections will stop. Archiving keeps a compressed copy of the saved history and checkpoint, not the live process.
2. Click the archive icon beside **+** in the session list. You can also use the **Archived** filter in Terminal. The archive is grouped by project folder and shows when each session was saved. Select a session to read its saved output or conversation. Open its **···** menu to **Restore** or **Delete**; deletion still requires the exact session name.
3. Enter the **sudo password of the execution account on the selected host** only if the session had sudo enabled (or if an older CLI archive does not record that setting). Sessions without sudo reopen without asking for a password. Do this only from the application's direct localhost connection or HTTPS to the service. The password verifies reopening and does not give the restored session sudo. It is not saved in the archive.
4. Wait for the context to load. If a Team member was removed or changed, choose a compatible agent from that team. The new agent can use the team's shared history, but cannot inherit another agent's native conversation identity.

Use **Pin** or **Unpin** in a session row’s **···** menu. Pinned sessions move to the top of their project folder. A project folder’s menu can pin that folder to the top of its list. Pins are kept in the current browser for each server and workspace.

Restoration returns to the last saved checkpoint. Interrupted tasks are not replayed; send a new request when ready. A Shell regains its working directory and saved output, not jobs or in-memory variables. Provider-native resumes require a valid saved checkpoint and a compatible authenticated profile. Team providers reconnect on the next request. Sessions whose checkpoint or process shutdown cannot be verified will not be reported as safely archived. Native Windows sessions do not support this feature; use a macOS/Linux or WSL execution host. Processes that detached from the managed session are not guaranteed to stop. Archives may include sensitive conversation or terminal content: compression is not encryption, so keep the application data directory private.

<a id="en-usage"></a>

Workers can consult the leader before uncertain high-risk, hard-to-control, or complex work. The worker returns a question, reason, and proposed approach; the runner records a **Consult leader** exchange. The task stays blocked until the leader delegates follow-up guidance, and acceptance criteria and execution permissions remain enforced. The default coordination rule includes this guidance; custom rules remain specific to each session. Both Leader and Workers receive the rule, without changing their execution permissions.

The runner reuses acknowledged native context and sends instructions, roster, and user task again when they change. Both leaders and workers reference exact duplicate text across roles, assignments, conversation messages and checkpoints. Checkpoints send changed tasks after successful acknowledgement in the same native thread; failed sends do not advance acknowledgements. Full content, evidence and acceptance criteria are preserved without summarization or truncation. Processing and approval indicators show the active agent’s logo. Older idle runners upgrade on the next submission while preserving native history. CLI-generated instructions and skill catalogs can still account for substantial input tokens.

### 8. Usage, quota, and cost

Within a team session, open **robot → Agent list** and click an agent name or quota ring to see its **Input tokens** and **Output tokens** for the current team session. Account quota remains separate. A modal dialog blurs the background and shows the saved session’s role (including agent.md instructions), model, effort, and effective permissions. Input tokens include context and history sent again on each turn; five-hour and weekly quota is shared across the account’s sessions. Counts refresh while the dialog is open; missing data stays **—** and incomplete history is explicitly marked. **Latest model call** separates **Input read from cache** and **Input outside cache**; one model call is not necessarily an entire user request. Session totals accumulate and continue increasing across calls. Native Antigravity totals now include CLI-reported cache reads, consistent with Codex/Claude; old totals may rise from this accounting correction without new calls. Input outside cache does not replace provider quota or billing metrics.

Open **Agent Teams → Usage** and click **Refresh usage**. Antigravity reads live quota through `agy usage --json`, preserving each model group’s five-hour and weekly limits. Reset times appear only when supplied by the CLI; account token totals remain unknown when no source is available. Measurements belong to source accounts and may include activity outside the team. Clones can share an account's quota: **do not add their quota percentages together**. Unavailable data is displayed as unknown, not zero.

![Usage grouped by source account — simulated values](screenshots/en/20-team-usage.jpg)

Use account **Check** actions to refresh authentication status; supported Codex sources can update quota information. Manually entered API costs/budgets are user reports, not automatic provider billing. Root profiles and their clones are shown in [agent accounts](screenshots/en/08-agent-accounts.jpg).

### Raw prompt log and input tokens

The terminal request queue sits above **Direct interaction**. It starts collapsed with the first message and total count. Expand its heading to show up to three rows, then scroll; Steer/Edit/Cancel remain available. Expansion is retained per session in the interface. Queue display updates wait while its text is selected, preserving Copy.

On desktop, drag to select terminal text and use Ctrl+C/Cmd+C, the browser Copy menu or **Copy**. The selected text stays stable through Codex/TUI redraws; clear the selection to see the latest screen again. **Select all** captures all currently available terminal history for copying. The agent keeps running while text is selected. Mobile retains native device selection.

**Agent flow → Raw prompt log** lists actual Harbor dispatches in chronological order. Filter a leader/worker and select a row to inspect the complete text with configured model/effort/access. Steering and isolated leader reviews are included. Direct API entries also show each outgoing model JSON and reported usage when available. Recording begins with turns after the update; logs stay outside agent context. Internal CLI/provider context is not reconstructed. See the [input/cache walkthrough](team-input-tokens.md).

![Raw prompt log with a selected dispatch and sample token data](screenshots/en/24-team-raw-prompt.jpg)

### Code review and local web preview

Every terminal/provider and team session offers **Session images → Code change → Web preview**. Session images, Code change and Web preview open full viewport dialogs with **Back to terminal** and Escape, preserving the running terminal. Controls adapt to desktop and mobile.

Code change displays a Git-style folder/file tree with added/modified/deleted/renamed statuses and line counts. Select a file to read its diff. **By question** selects a request dispatched through Harbor and compares its before/after snapshots, including code committed during that request. Refresh while running to read current changes. Completed question diffs remain frozen, excluding earlier dirty work and later requests. **Latest commit** shows only the latest commit made since the session baseline, excluding uncommitted changes. Desktop places the tree beside the diff; mobile places it above.

Per-question capture starts with this update; old questions and input typed directly into the CLI have no before/after history to reconstruct. The viewer switches to latest commit when question history is unavailable. A workspace shared by multiple sessions still displays an attribution warning: edits within the same time window may come from another session. Review controls are hidden and the API refuses decisions. In a separate workspace, **Approve** or **Reject** records a decision and optional note for that question/commit scope; changing the code requires a new review. Decisions do not commit, roll back files or gate agent execution.

Start the dev server in a terminal on the selected host, then press Web preview. It immediately opens the session’s saved URL, or `http://localhost:5173/` when none is saved. Edit the address and press the arrow/Enter to navigate elsewhere. Mobile uses compact toolbar text and a single address row while keeping the website responsive to the phone viewport. Resources travel through the local or SSH connection without publishing the dev server port. Use **Refresh** after edits. The sandbox does not support WebSocket/HMR, cookie login, browser storage/service workers or every app with origin/path requirements. Update the backend on both the browser-facing host and SSH hosts.

### Voice input

Every terminal agent and team composer has a microphone button beside Send, with a 44px touch target on desktop/mobile. Press the microphone to open the Tiếng Việt/English menu, then choose a language to start recognition and grant microphone access when prompted. Press the microphone again to stop. Voice defaults to Vietnamese (`vi-VN`) independently of the UI language; the browser remembers the selected voice language for both terminal and team composers. Final text is inserted at the cursor for editing; **Send** or Enter submits it explicitly. Opening or dismissing the language menu does not start recording.

Voice requires HTTPS or localhost and a browser exposing `SpeechRecognition`/`webkitSpeechRecognition`. Unsupported browsers retain typing and can use their device keyboard microphone. Switching sessions, leaving the composer view, hiding the page or logging out cancels capture. Team conversation updates preserve an active recognition session. Agent Harbor receives text and does not upload/store recordings on the server; the browser's recognition service may send audio to an external service and require a network connection. See [Web Speech API limitations](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).

<a id="en-operations"></a>

### 9. Operations, data, and troubleshooting

**Completion notifications:** Use the bell in the top bar and grant notification
permission. On iPhone/iPad (iOS/iPadOS 16.4 or later), open the HTTPS site in Safari,
choose **Share → Add to Home Screen**, then launch Agent Harbor from that icon
and enable the bell there. If you already added a browser bookmark, add the site
again after updating the app. An unsupported browser shows setup guidance when
you tap the bell.

**Manage the native service:**

```sh
agent-harbor status
agent-harbor stop
agent-harbor start
agent-harbor restart
agent-harbor uninstall
```

To change the installed localhost service's port, run `agent-harbor start 4333`
and open `http://localhost:4333`. This restarts an already-running service and
saves the new port and browser origin. Later `start` and `restart` commands keep
that port; running `install` again resets it to 4310. Ports must be integers from
1 to 65535. Linux/WSL requires a working `systemctl --user` service manager.

On macOS, logs are at `~/.local/share/terminal-monitor/service.log` and `service-error.log`; on Linux use `journalctl --user -u agent-harbor -f`. The service is installed for the current user. Browser disconnects and web-service restarts leave tmux sessions running on the host.

`agent-harbor uninstall` stops and removes the web service and permanently deletes `~/.local/share/terminal-monitor/` (images, messages, database, configuration and profiles inside it). External profiles and projects are kept. Tmux sessions are not stopped; their socket is moved to a private sibling directory and its path is printed for manual `tmux -S <path> attach`. Reinstalling does not restore deleted web session records. Running agents that depend on deleted files may fail or recreate data.

**Optional Docker deployment:** `docker compose up -d --build` still works, but it is an isolated Linux execution host with its own named volume, CLI profiles, and workspaces. Stop the native service before using the same port. Do not run `docker compose down -v` unless you intend to delete that Docker volume.

| Data | Location / behavior |
| --- | --- |
| Database, server registration, sessions, logs, temporary images | `~/.local/share/terminal-monitor/` on the host; configurable with `DATA_DIR` for manual runs |
| Personal/team agent profiles | Host folders chosen when creating profiles and teams |
| Default profiles | The current user's `~/.codex`, `~/.claude`, and `~/.gemini` |
| Administrator password / web tokens | Stored as hashes; web login sessions expire |
| Saved API keys / SSH passwords | Separate files with restricted permissions; file permissions are not disk encryption |
| Project files | Stay on the execution host; not automatically copied to the browser's machine |

Do not commit authentication files, tokens, private keys, databases, or runtime data to Git. The installed service listens on loopback at port 4310 by default, or the port saved with `start [port]`; localhost on another device is not your server. Keep your VPN, domain, certificate paths, and custom service configuration outside the repository. Configure remote access through the app's environment variables in your own service definition; see [network configuration](network-access.md).

| Symptom | What to check |
| --- | --- |
| localhost:4310 does not open | Run `agent-harbor status`; check service logs and whether another process owns port 4310 |
| Registered local machine cannot start a session | Install tmux and the selected provider CLI on this host; authenticate its profile |
| Default agents appear immediately | They refer to system CLI profiles; create personal profiles to isolate accounts |
| Removing this machine is rejected after a UI update | Run `agent-harbor install` from the updated checkout and reload the browser |
| SSH fails | Test `ssh …` on the host; check key/known_hosts, destination Node/tmux, and checkout path |
| UI changes are missing | Run `agent-harbor install` after pulling and reload the browser |
| Folder dialog does not open | Reload the page; the folder browser opens inside the web app and requires a connection to the execution machine |
| Empty quota or uncertain CLI status | Check provider/account access; creating a profile does not grant model access |

Reference screenshots: [initial setup](screenshots/en/01-first-run.jpg), [SSH configuration](screenshots/en/07-ssh-configuration.jpg), [agent accounts](screenshots/en/08-agent-accounts.jpg), [usage](screenshots/en/20-team-usage.jpg).

Developer checks: `npm test`, `npm run build`. Project layout: [docs/project-structure.md](project-structure.md). Further API and verification details: [docs/api.md](api.md), [docs/verification.md](verification.md).
