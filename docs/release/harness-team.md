# Agent Harbor v1.1.0: Team Session Harness

## What's new

- **Team Session Harness:** Each request has its own task list, acceptance criteria, and attempt history. A request completes only after the team leader accepts every task. A worker failure does not discard the other workers' reports.
- **Checkpoint and resume:** Pausing and resuming preserves progress, acceptance criteria, and the 12-round limit. Interrupted work does not restart automatically.
- **Check progress in chat:** `/status` shows the current state without joining the queue, interrupting an agent, or making another model call. Each check appears at its own point in the conversation, alongside messages and agent replies.
- **Command suggestions:** Type `/` or `/s` to find `/status`. Tab or Enter selects it; Esc closes the suggestions. The input field suggests `/status` while the team is working.
- **Progress panel:** Status replies have a dedicated background and monospace text. The progress panel shows acceptance criteria, worker reports, and review comments in English or Vietnamese.
- **Live workflow diagram:** Session Harness now surrounds Team Runner in the diagram, showing assignments and replies, accepted task counts, and coordination rounds.

- **Leader subagents:** Opt in when creating or configuring a Team session. Set 1–10 concurrent review helpers (default 3), optionally choose their model/effort from provider metadata, or restore automatic choices with **Default**. Live policy changes preserve native threads and let active helpers finish. Main leaders retain final acceptance and session sudo.
- **Native terminal subagents:** Codex and Claude terminals now have a **Subagents** tab during creation and a **Session details** settings action on existing terminals. Configure session-scoped concurrency, model and effort without rewriting account profiles. New terminals apply settings immediately; existing CLIs use them on the next paused-session restore. See [native support and provider limits](../terminal-subagents.md).

- **Terminal session sudo:** Session details now accepts a server sudo password for native terminal agents. The password stays in the authenticated broker’s memory; grants can be renewed or revoked and expire on pause/end/service restart. Older terminals upgrade only while idle and retain their exact conversation.

## UI improvements

- Team and Terminal session options use switches. Disabled subagent and sudo fields remain visible, dimmed and read-only; switching subagents back on retains the selected values. The Team **Task** tab is first and opens by default during creation and editing.
- Team Leader selection uses an inline switch on each participating agent; enabling one turns the others off and updates subagent model choices.
- Team creation and configuration have a dedicated **Task** tab, alongside session details, members/Leader and subagents. Tasks can also be edited while the team is running: the leader reassesses the updated task while preserving worker evidence and conversation history. Idle edits become the next request; paused edits wait for continuation. The coordination prompt and sudo password remain in session details. Terminal configuration keeps its session details, agent/account and subagents tabs. Only the active panel is shown; tabs and save actions remain fixed. Validation reveals the correct tab, and subagent controls use compact spacing on mobile and desktop.
- Mobile users can select dialog, Team and terminal text using touch selection and the native copy menu. Redundant dialog/Team copy buttons are removed.
- Selected Team session cards keep one continuous border and background, including the delete action, in both light and dark themes.
- `/status` displays the status report without adding a user command bubble. The Team waiting status wraps on narrow screens.
- Connectors meet the edges of their nodes with right-angle segments and consistent arrowheads. Their positions use the SVG coordinate space and update as nodes resize.
- On narrow screens, branches to multiple workers run alongside the nodes rather than through them. Active lines appear above pending ones.

## Updating and compatibility

```sh
agent-harbor update
```

For a custom deployment, restart the service after updating and building. Reload the browser to get the new interface. The harness is enabled by default for **new Team sessions**. Previously saved sessions retain their existing protocol and conversation, and `/status` can still read their runtime state.

## Limitations

Antigravity and direct API terminals do not expose these native terminal overrides; Team sessions provide harness-controlled model/effort and concurrency. Native Codex and Claude precedence and concurrency exceptions are documented in the terminal guide. Already-running older Team runners need pause/resume to load the new helper scheduler.

Acceptance is based on worker reports and the leader's review, not on independently run tests. This release does not give each worker a separate Git worktree. The browser keeps the `/status` history; it is not sent to the native agent conversation.

## Verification

The updated v1.1.0 full test run on macOS covered **608 tests: 607 passed and 1 skipped**. The skipped check is native Windows ConPTY; the Windows CI job runs it on Windows. The final tab layout also passed focused API/native/header checks and browser create/edit/default/keyboard/required-field flows on mobile and desktop. The production build and whitespace checks passed. Live existing-terminal and Team task configuration requests returned HTTP 200 after reloading the service. Task editing also passed running harness reassessment, idle queue, paused hold, stale revision, history preservation and mobile tab checks. The switch update passed 23 focused UI/localization checks and Team/Terminal browser checks for disabled fields, retained values, keyboard operation, sudo validation and light/dark layouts at mobile and desktop sizes.

The earlier agent-profile failure is fixed. Invalid skills directories explicitly configured in agent metadata now produce a validation error. Stale team-managed entries can still be removed without making valid agents disappear. See [Team session harness](../team-session-harness.md#verification-results--2026-12-18) for the original verification history.
