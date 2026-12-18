# Leader subagents

## Problem

Worker permission requests are reviewed sequentially. Session configuration cannot
enable parallel helpers or update that policy during a running turn.

## Solution

Add an opt-in session setting. The leader plans independent reviews using valid
model/effort choices; the harness runs at most three isolated review conversations.
Helpers review permission requests and worker reports with read-only tools. The
main leader retains task acceptance and privileged execution.

## Handling Plan

1. Persist the setting and model choices. Add a revisioned live endpoint which
   changes only this policy without restarting native agents.
2. Implement leader planning, bounded scheduling, isolated conversations,
   cancellation, timeout handling, and progress snapshots.
3. Feed report reviews back to the leader and poll live policy changes.
4. Add creation/edit checkboxes and a live configuration form while busy. Show
   helper tasks, models, efforts, states, and results under the leader.

## Verification Run Set

- Node tests: opt-in defaults, persistence, live revisions, planning validation,
  concurrency, model selection, draining after disable, cancellation, isolation.
- Existing Team, permissions, harness, provider session, localization checks.
- Production build, whitespace checks, and browser checks of the new controls.

## Results and Report

Implemented and loaded into the local app service.

- Review scheduler/model selection/cancellation/UI unit tests and native fixture
  integration: passed. Native fixtures confirm separate conversations, actual
  model/effort transport parameters, unchanged leader profile files, and final
  task acceptance remaining with the main leader.
- Focused regression run: 105 tests passed. After the final settings changes,
  63 focused tests passed; the final scheduler/native additions passed 11 tests.
- Full Team integration rerun: 42/42 passed, including creation defaults,
  catalog persistence, live changes during a held native turn, stale revisions,
  and changing only the option without resetting native threads.
- Broad suite: 589 tests, 581 passed, 1 Windows-only test skipped. A transient
  SQLite lock while reopening the Team test service caused 7 failures, including
  cascading closed-database/teardown errors. The complete affected Team file
  subsequently passed 42/42 without a store implementation change.
- Browser checks passed for creation, saved settings, the running-only policy
  form, typed checkbox payloads, and helper details at 320/390/768 px.
- Production build and `git diff --check` passed. The existing bundle-size warning
  remains. External model calls were not used to test AI review quality.
- Reloaded only the matching local web service. Its auth endpoint and updated
  frontend bundle are healthy; the existing Team runner process stayed running.

Provider limitation: accounts without a model catalog retain the leader's
configured model and supported effort choices. Already-running older runner
binaries require pause/resume to load the new live policy handler.
