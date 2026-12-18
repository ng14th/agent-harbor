# Terminal subagents

Create a terminal and open its **Subagents** tab, or click **Session details** on an
existing agent terminal. The session-details tab also contains optional sudo authorization. Settings are stored per terminal, separately from the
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
four tabs: task, session details (coordination and sudo), members/leader, and subagents.
The task tab opens first in Team creation and editing;
busy sessions show details, an editable task, and the subagent policy. Saving a task steers active work, queues a new request while idle, or holds the request while paused. Existing history and native conversations are retained. Team members select their single Leader with an inline switch; changing the Leader turns all other switches off and refreshes the model catalog. Required-field
validation opens the tab containing the first missing field. Panels scroll
independently, with the tabs and save actions fixed. Subagent and sudo switches keep
their fields visible but dimmed and disabled when off. Subagent selections are
retained when switched back on; turning sudo off clears any typed password.

## Session sudo

In **Session details**, enable **Allow this terminal agent to use sudo** and enter
the password for the execution account on the selected macOS/Linux server.
Credentials are checked on that server, including for SSH connections. Shell-only
and direct API terminals do not expose this option.

The existing authenticated askpass broker keeps the password only in memory.
Per-terminal files contain a revocable socket capability rather than the password.
A terminal-local `sudo` wrapper and `SUDO_ASKPASS` helper route authorized commands
to the broker; agents can also use `$HARBOR_SUDO_WRAPPER` or `sudo -A`. The CLI's
own command permissions and sandbox rules still apply.

Native terminals created with the bridge can enable, renew and revoke sudo without
restarting their CLI. Older terminals are restored to their exact conversation
only while positively idle; busy/unknown sessions reject the upgrade. Saving sudo
for a paused terminal restores it and authorizes the resumed session. Disabling,
pausing, ending, or restarting the service revokes the grant. A saved enabled flag
does not restore credentials: re-enter the password in Session details.

The UI never fills an existing password back into the field, clears it after a
save attempt, and allows a blank field to keep a still-valid grant.

Endpoints:

- `GET /api/accounts/:id/subagent-models` returns native support and model/effort choices.
- `GET /api/sessions/:id/configuration` includes sudo support/authorization and saved subagent settings.
- `PUT /api/sessions/:id/configuration` validates settings and sudo credentials together with revision checking.
- `GET /api/sessions/:id/subagents` returns the saved policy and applied revision.
- `PUT /api/sessions/:id/subagents` accepts `{enabled, settings, revision}` and rejects stale writes.

An older execution server must be updated and restarted to register these routes.
For SSH servers, update the selected remote checkout as well.

References: [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents),
[Claude subagents](https://code.claude.com/docs/en/sub-agents),
[Antigravity custom subagents](https://antigravity.google/docs/subagents/?app=cli).

Verified with native launch fixtures, API validation, exact-ID hibernation/resume,
and browser create/edit/default/provider/tab/validation flows at 320, 390 and
900 pixels. The local production terminal configuration endpoint returned HTTP
200 after the service reload.
