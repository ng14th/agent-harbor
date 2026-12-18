# Team session harness

New Team sessions enable harness version 1 automatically. A Team remains a reusable
configuration; its sessions do not share task state. Existing saved jobs without
`harnessVersion` keep their original coordinator protocol and native conversations.

## Task lifecycle

Each user request has its own ID and task ledger under `state.json.harness` in the
session's `team-runs/<id>/` directory. Follow-up requests append a ledger without
changing prior requests. Task IDs are local to a request.

The leader assigns a worker, a stable task ID, an instruction and concrete
acceptance criteria. The runner validates the complete batch before starting any
worker. Independent tasks still run in parallel, with at most one assignment per
worker in a round.

Workers return ordinary reports. These move tasks from `running` to `reported`,
not to completion. The leader reviews reports against their criteria, recording
`passed`, `evidence`, and the provenance `leader-review`. Accepted tasks become
`accepted`; rejected tasks become `rejected`. Criteria cannot be weakened on a
retry. Each attempt retains its report, error and review.

A privileged request leaves a task `blocked`. The leader handles the prerequisite
through the existing permission flow and explicitly reassigns the task. A worker
error marks only that task `failed`; other workers finish and preserve their
reports. The next leader turn can retry the failed task using its existing ID or
return an incomplete explanation.

`finish` is allowed only after at least one worker task and acceptance of every
task in the request. `incomplete` preserves outstanding tasks and displays an
error explanation rather than emitting a successful completion notification.
The existing 12-round delegation limit applies to each request, including its
continuations. After the twelfth round the leader can review and finish, or
explain incomplete work; it cannot dispatch another round.

## Pause and recovery

The checkpoint is saved atomically alongside messages and native session IDs.
Pausing or stopping marks unfinished attempts interrupted. A process lost during
dispatch is also treated as interrupted when its checkpoint is continued. Neither
case automatically replays worker actions: the leader must explicitly decide
what remains necessary using the reports and existing workspace.

The generated Continue request retains the original harness request ID, task
criteria and round budget. A new user request or an edited queued continuation
starts a new ledger. Steering adds the user's update to the current request.
Native provider conversation recovery continues to use `agent-sessions.json`.

## Progress while agents are busy

The Team conversation contains an expandable **Task progress** panel with the
latest request's tasks, criteria, reports and leader reviews.

Type `/status` into the Team chat and send it to receive a fresh progress snapshot
immediately. This command reads the existing authenticated Team GET endpoint. It
does not enter the prompt queue, call a model, resume paused work, interrupt an
agent, or submit any attachments currently in the composer. Other text follows
the normal task/queue behavior.
While a request is running, the composer placeholder suggests `/status`; it
returns to the normal message placeholder when the Team is no longer running.
Typing `/` or a partial command such as `/s` opens a suggestion above the composer.
Click the suggestion or press Tab/Enter to insert `/status`; press Enter again
to request progress. Escape dismisses the menu. Status replies use a separate
tinted background and the terminal's monospace font.

The progress reply shows active agents, task states, accepted counts, rounds and
errors. It stays separate from the native agents' conversation. Each reply is
kept in browser view state at its observed message boundary, together with its
own `/status` message. Later snapshots do not replace earlier replies; later
agent output appears after the status queried before that output arrived.
Legacy sessions can show runtime status even without a task ledger.

The realtime flow diagram shows a Session Harness node inside a dashed scope
around Team Runner. Delegation travels leader → harness → runner → worker;
replies travel back in the opposite direction. The harness inspector displays
the current request's acceptance count and explains its responsibility. It is
part of Team Runner, not another agent process. Saved sessions without a harness
keep their original diagram.
Connectors use orthogonal segments anchored to the SVG viewport with fixed-size
arrowheads and a small gap at card borders. On narrow screens, multiple workers
connect through a side rail rather than crossing cards above them. Resizing any
node redraws its connections; active paths are painted above shared inactive rails.

## Optional leader subagents

**Allow the leader to create subagents** is off by default in creation and session
settings. With it enabled, independent permission requests and batches of worker
reports can be reviewed in parallel. The maximum is configurable from 1 to 10 (default 3); a separate read-only leader planning conversation selects each helper's
assignment, model and effort. A single uncomplicated permission request retains
the normal leader review path unless a model or effort override is selected. Helpers have unique native conversations under
`leader-subagents/` and inherit the leader account and role, without changing its
`agent.md`, profile model, or reasoning effort.

Model and effort/thinking overrides are optional and apply to every new helper.
The **Default** button restores max 3 and automatic leader/provider selection.
Codex choices come from its account catalog. Claude choices and model-specific
effort levels come from CLI initialization metadata. Antigravity choices use ACP
session configuration options; changing a model reloads its advertised thinking
levels, and runtime applies these through `session/set_config_option`. Legacy ACP
uses `session/set_model` and does not invent effort choices. Metadata probes send
no model prompts and close temporary ACP sessions when supported. If metadata is
unavailable (including expired authentication), the UI displays a warning and
retains the configured leader choice. Direct API accounts retain that configured
model and default effort.

Invalid model/effort pairs are rejected before saving. Invalid planner responses
fall back to the selected overrides or leader defaults, with a note in helper
details. CLI/model failures and timeouts never grant an action by default.

Permission reviewers decide only the exact requested action. Report reviews are
advisory evidence sent back to the main leader; harness acceptance still requires
a `leader-review` for each task. Helpers use read-only tools, receive no session
sudo grant, and are instructed not to create nested agents. The main leader
continues handling privileged prerequisites.

The expandable **Subagents** summary under the leader shows running/queued counts,
tasks, worker names, models, effort, status and results. It preserves native text
selection during live updates. Recent helper details and isolated provider conversations are retained with the
session; deleting a session removes these conversations with its other files.

`PUT /api/team-runs/:id/leader-subagents` accepts `{enabled, settings: {maxConcurrent, model, effort}, revision}` using the
`leaderSubagentsRevision` returned by session configuration. It changes this
policy, including during a running turn, and rejects stale or unrelated fields.
The same live endpoint also accepts optional `taskPrompt` and `taskRevision`
from session configuration. The dedicated **Task** tab uses these fields to
steer running work without restarting native agents. The leader reassesses a
decision if the task changed while that decision was in flight. Completed
worker evidence and the original first question remain intact. Idle edits queue
the next request; paused edits wait for continuation. Stale task revisions and
competing pending steering requests return HTTP 409. Full idle configuration
also accepts these task fields.
New work uses the changed policy; reducing the limit or disabling lets active helpers drain. Pending
permission requests then use ordinary sequential leader review. Changing only
these settings from the idle full configuration also preserves native threads.
A full configuration edit keeps the existing next-turn application behavior.

Model metadata is available at `GET /api/agents/:id/subagent-models?teamId=...`
and `GET /api/team-runs/:id/leader-subagent-models`. Both accept an optional
`model` parameter for model-dependent thinking levels. Successful catalogs are
cached for five minutes per account/configured model/selected model.

New runners advertise `leaderSubagentSettingsSupported`, poll policy updates while busy and reload them before the next
request. Already-running older binaries cannot acquire the new code mid-turn;
the UI reports when a pause/resume is needed. Old idle runners are upgraded when
new prompts are submitted, retaining the saved conversation.

## Verification limits

Version 1 enforces the task/report/review workflow. Its acceptance evidence is
agent-reported and leader-reviewed, not an independent test execution result.
It does not execute arbitrary test commands on behalf of the leader or isolate
workers in Git worktrees. Worker access policies and the existing provider
sandboxes remain responsible for tool permissions. File edit conflicts are still
avoided through coordination instructions.

The ledger does not prove that the leader decomposed the entire user request or
that its review is correct. Concrete acceptance criteria and separate verification
assignments help the leader assess results. The UI explicitly identifies the
source of acceptance evidence.

## Checks

```sh
npm test
npm run build
```

Focused coverage lives in `test/team-harness.test.js`,
`test/team-harness-ui.test.js`, `test/team-progress.test.js`, and the existing
Team, mixed-provider, API conversation and prompt queue integration suites.

## Verification results — 2026-12-18

- Full Node suite with `--test-force-exit --test-timeout=60000
  --test-concurrency=1`: 548 tests, 546 passed, 1 failed, 1 skipped. The skipped
  test requires Windows. Integration checks used isolated localhost servers,
  tmux sessions, fixture CLIs and HTTP provider fixtures.
- The remaining failure is `auth-only profiles need no role files until added
  to a team and keep their credentials unchanged` in `test/teams.test.js`.
  The same missing `issue.error` was reproduced on an isolated checkout of
  unmodified `main` at `c65a0c4`; unrelated profile behavior was left unchanged.
- After the running-only `/status` placeholder update, all 24 progress,
  task panel and Team header checks passed. Production build and
  `git diff --check` passed; the existing bundle-size warning remains.
- Real model quality and visual layout in a native browser were not exercised.
  Acceptance remains leader review of worker evidence, as described above.
- Slash suggestions and the styled status reply: all 38 command, progress,
  header and localization checks passed, along with build and whitespace checks.
  Native browser verification was unavailable (`cgWindowNotFound`); the local
  service served the updated frontend bundle.
- Ordered status history and the realtime harness diagram: all 59 conversation,
  progress, command, flow, header and localization checks passed. Coverage includes
  status → message → working → status ordering, later replies after earlier
  snapshots, reverse reply paths and SVG connections in horizontal/vertical
  layouts. Build passed and localhost:4310 served the updated bundle.
- Connector alignment regression: both new geometry checks failed before the
  fix; all 12 flow tests passed afterward. These cover SVG/container offsets,
  orthogonal docks, node resizing, mobile rails and reversed replies. Build and
  whitespace checks passed; native browser visual verification remains unavailable.
- Release v1.1.0: final complete suite ran 564 tests, with 562 passing, the same
  pre-existing profile test failing and the Windows-only ConPTY test skipped.
  Production build, app/lockfile/CLI version consistency and whitespace checks
  passed. Remote `backup/main-before-v1.1.0` preserves pre-merge main at `c65a0c4`.
