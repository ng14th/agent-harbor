# Terminal subagents

Create a terminal and open its **Subagents** tab, or click **Session details** on an
existing agent terminal. Full access + sudo is configured in Server information, not per session. Settings are stored per terminal, separately from the
account profile. The checkbox enables session overrides; leaving it unchecked
keeps the original CLI configuration.

Choose a maximum from 1 to 10 (default 3), with optional model and effort.
**Default** restores 3 and automatic model/effort selection. The account catalog
validates model/effort combinations before saving. Shells and direct API terminals
do not expose native CLI subagent overrides.

| Native terminal | Applied configuration |
| --- | --- |
| Codex | `agents.enabled`, `agents.max_concurrent_threads_per_session`, and optional `agents.default_subagent_model` / `agents.default_subagent_reasoning_effort`, supplied through session `-c` arguments. Explicit spawn arguments and custom agent definitions follow Codex precedence. |
| Claude | `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`, optional forced subagent model, a session-only `harbor-helper` definition with the chosen effort, and appended delegation instructions. The main model and main effort are unchanged. |
| Antigravity | Its native custom subagents do not expose the same complete model/effort/concurrency configuration. These overrides are unavailable in native terminals; use Team sessions for the harness-controlled settings. |

The controls use the provider's native subagent mechanism. Codex caps open spawned
threads, while Claude's native limit applies to new Agent-tool spawns and has
documented exceptions for forks, resumed agents and other agent products. Claude
subagent effort can also follow stronger provider/environment configuration.
These native controls differ from the Team harness queue, which enforces its own
concurrent review cap.

Existing running CLIs keep their current configuration when settings are saved.
The saved policy applies when the terminal is restored from its paused state;
the exact native conversation ID is retained. New terminals apply it immediately.
No project `AGENTS.md`, account model or shared profile is rewritten.

The creation dialog has tabs for session details, agent/account, and subagents.
Existing terminal settings show session details and subagents. Team settings have
three tabs for a new Team: session details (including coordination rule), members/leader, and subagents.
The task tab opens first in Team creation and editing;
busy sessions show details, an editable task, and the subagent policy. Saving a task steers active work, queues a new request while idle, or holds the request while paused. Existing history and native conversations are retained. Team members select their single Leader with an inline switch; changing the Leader turns all other switches off and refreshes the model catalog. Required-field
validation opens the tab containing the first missing field. Panels scroll
independently, with the tabs and save actions fixed. Subagent and sudo switches keep
their fields visible but dimmed and disabled when off. Subagent selections are
retained when switched back on; turning sudo off clears any typed password.

## Server-level Full access + sudo

In Admin **Server information**, enable **Full access + sudo** and authenticate
once on the selected execution host using a verified HTTPS connection or local
loopback. The password is kept only in memory in the host process. Only a
non-secret requested-mode preference is persisted. A daemon/SSH worker restart
revokes grants and requires a single new authorization at the server setting.

New and resumed Admin CLI/Shell terminals and eligible Teams inherit the host
setting; ordinary pause/reopen needs no separate password. Each terminal
capability is bound to its verified native process ancestry, and each Team's
sudo capability is bound to its verified Leader. Worker access modes remain
separate and restricted Employee tasks never inherit elevated permissions.
Direct API providers and native Windows do not have managed sudo.

Off revokes Harbor-managed sudo brokers immediately. Older running terminals
without a bridge or with immutable launch approval flags are marked pending and
apply new launch flags at the next reopen; active processes are not forcibly
restarted. Already-started privileged OS commands are not retroactively undone.
