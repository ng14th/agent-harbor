# Agent Harbor v1.1.0: Team Session Harness

## What's new

- **Team Session Harness:** Each request has its own task list, acceptance criteria, and attempt history. A request completes only after the team leader accepts every task. A worker failure does not discard the other workers' reports.
- **Checkpoint and resume:** Pausing and resuming preserves progress, acceptance criteria, and the 12-round limit. Interrupted work does not restart automatically.
- **Check progress in chat:** `/status` shows the current state without joining the queue, interrupting an agent, or making another model call. Each check appears at its own point in the conversation, alongside messages and agent replies.
- **Command suggestions:** Type `/` or `/s` to find `/status`. Tab or Enter selects it; Esc closes the suggestions. The input field suggests `/status` while the team is working.
- **Progress panel:** Status replies have a dedicated background and monospace text. The progress panel shows acceptance criteria, worker reports, and review comments in English or Vietnamese.
- **Live workflow diagram:** Session Harness now surrounds Team Runner in the diagram, showing assignments and replies, accepted task counts, and coordination rounds.

## UI improvements

- Connectors meet the edges of their nodes with right-angle segments and consistent arrowheads. Their positions use the SVG coordinate space and update as nodes resize.
- On narrow screens, branches to multiple workers run alongside the nodes rather than through them. Active lines appear above pending ones.

## Updating and compatibility

```sh
agent-harbor update
```

For a custom deployment, restart the service after updating and building. Reload the browser to get the new interface. The harness is enabled by default for **new Team sessions**. Previously saved sessions retain their existing protocol and conversation, and `/status` can still read their runtime state.

## Limitations

Acceptance is based on worker reports and the leader's review, not on independently run tests. This release does not give each worker a separate Git worktree. The browser keeps the `/status` history; it is not sent to the native agent conversation.

## Verification

The pre-release run covered **564 tests: 562 passed, 1 pre-existing failure, and 1 skipped**. The production build, app/lockfile/CLI version consistency checks, and whitespace checks passed. See [Team session harness](../team-session-harness.md#verification-results--2026-12-18) for details. The agent-profile failure also reproduced on `main` before the harness changes. The skipped ConPTY check requires a native Windows run.
