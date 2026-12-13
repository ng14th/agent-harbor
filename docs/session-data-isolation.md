# Session data isolation and test repairs

## Problem

Session galleries scanned all newly modified images under a shared folder. Code change showed the folder's entire HEAD diff, including edits predating the session. Every first-time web preview opened localhost:5173, so unrelated sessions appeared to own the same page. An outdated installer test expected populated profile folders to be rejected, while registering such a Codex folder could overwrite its existing config.

## Solution

- Images are associated by upload/generated-image scope or references in that terminal's output. A shared folder alone does not grant gallery membership or image reads.
- Code change records a persisted Git-tree baseline before an agent/team terminal launches. A private temporary index leaves the user's index and files unchanged. A private `refs/harbor/reviews/` reference retains baseline objects across Git garbage collection. Review decisions and revision hashes are scoped to the session; team/terminal aliases share only their own run.
- Existing sessions start tracking from the upgrade snapshot. Earlier changes cannot be reliably attributed and are not imported as that session's edits.
- Known sessions with overlapping folders are marked ambiguous. Review returns HTTP 409 rather than presenting another session's edits. The ambiguity mark survives deleting a sibling session; deleting it cannot reattribute its edits to the remaining session.
- Preview URLs use a fresh per-server/per-session storage key. A session without its own URL starts blank. Enter its URL once; subsequent opens automatically load it. Legacy auto-saved localhost:5173 defaults are not migrated as explicit associations. Switching sessions closes the previous viewer and releases its preview grant.
- Registering a populated Codex profile preserves its existing config; missing configs still receive the normal default. Tests now assert preservation and reuse rather than contradictory rejection/overwrite behavior.

## Handling Plan

1. Reproduce cross-session gallery, review and default-preview behavior with two sessions.
2. Repair scope checks, baseline tracking and stale-viewer lifecycle; update installer/config regressions.
3. Run the complete main and native-refactor suites, build both and merge main changes into refactor while retaining Go/Rust and independent cookies.
4. Restart only the existing main and refactor services; compare pre-existing terminal PIDs and validate both deployed browser/API flows.

## Verification Run Set

- Full `node --test --test-concurrency=1 test/*.test.js` in main and the clean refactor deployment checkout.
- Targeted session tools, images, account/installer and monitoring/terminal suites.
- `npm run build` on both branches; refactor uses its existing built native binaries.
- Actual deployed desktop/mobile browser checks with two independent sessions: distinct image galleries and diffs, blank initial preview, explicit session URL, automatic reopening, independent decisions and shared-workspace rejection.
- Existing main/demo terminal PIDs, refactor test fixture and demo port 5173 remain intact.

## Results and Report

- Source revisions: main `0e3594dc1976e889c8bcf6a234047c178e9614ec`, refactor `6c27b20d23b0617ca4c9ad2aa4e0fcec0c04ce55`. Main fixes were merged into refactor; native runtimes, 50-server support and independent test cookies remain intact.
- Full suites: main **311/311**, native refactor **317/317**, with no failures or skips. The installer failure is repaired; assertions now cover safe profile reuse and exact preservation of existing Codex configuration.
- Production builds passed on both branches. The existing bundle-size warning remains; it is not a test failure.
- Targeted regressions passed, including private-index preservation, pre-session-diff exclusion, baseline persistence, distinct session revision/approval scopes, and refusal to reattribute edits after deleting a shared-workspace sibling.
- Actual deployed API and desktop/mobile browser checks passed on both main and refactor: two independent sessions had distinct galleries, distinct diff markers and independent review decisions. A new session did not open another session's preview; entering its own URL and automatic reopening both worked. Overlapping-workspace review returned 409.
- Uploaded images opened through scoped references, absolute paths and file URLs in their owning session. The other session was denied access, including when it supplied the absolute path.
- Both existing main pane PIDs and the retained refactor fixture PID were preserved across service restarts. Demo port 5173 stayed HTTP 200. Only disposable diagnostic sessions/folders created by the checks were removed.
- The retained refactor fixture was changed from sample value 2 to 3 after baseline initialization, demonstrating that its persisted review reports only that session-era delta after another restart.
- Main continues on its existing service/ports. The test service remains on HTTPS port 4389 with loopback administration port 4390 and isolated data/cookies. Physical-phone microphone and remote WARP-client connectivity are not claimed by these local browser checks.

## Scope limit

Shared physical files cannot be attributed exactly to one of multiple writers without separate workspaces or complete write instrumentation. This patch refuses ambiguous review data. It does not silently move running sessions, create Git worktrees or copy project files. A choice about separate workspaces for new sessions was requested; no automatic workspace migration is claimed.
