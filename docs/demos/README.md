# Demo clips

Both READMEs embed these English dark-theme demos, captured on isolated local instances of the current Agent Harbor build.

| Clip | Loop duration | Frames | Size |
| --- | ---: | ---: | --- |
| [Terminal sessions](en/agent-terminal-dark.gif) | 25.00 s | 17 | 1280 × 872 |
| [Agent Teams](en/agent-team-dark.gif) | 25.00 s | 11 | 1280 × 992 |

- **Terminal:** open the server connection menu, follow the local tmux prerequisites, register the machine and import sample CLI settings. Create Codex, Claude, Antigravity and Shell terminals in the UI. All four run real local commands: a Node test, a syntax check, Markdown heading extraction, and `ls`. Switch among sessions, pause and resume the same Claude session, then confirm deletion by exact name. The three provider processes are labeled offline CLI fixtures, not authenticated vendor services.
- **Team:** create a team, apply shared skills, save a role in `agent.md`, pick a leader, and submit a request. The actual Agent Harbor backend and runner use isolated tmux and an offline Codex protocol fixture to evaluate a sample project, then persist the request, assignment, worker reply, and team result. Open **Agent information** via the robot menu to inspect the role, model, effort, input/output tokens, and quota. The agent flow and raw prompt log are from that run; provider responses and token/quota values come from the fixture, not billing or live provider telemetry.

Newly captured keyframes condense form entry and idle waiting. All frames were decoded to verify dimensions, exact durations, and looping. No authentic provider credentials were used; port 4310 was untouched. The older Vietnamese clips remain unchanged in `vi/` and are not embedded in the READMEs.
