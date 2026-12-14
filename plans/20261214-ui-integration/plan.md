# Refactor integration and in-app UI test

## Problem

The refactor branch needs a fresh integration and UI pass on the user's own Mac
at `http://localhost:8439/`. Passing Node tests alone does not verify interactive
forms, terminal behavior, fullscreen tools, responsive layout or real provider
integration. The user authorized fixing defects found during testing.

## Solution

Use ChatGPT's in-app webview for UI actions. Exercise the existing local test
instance with newly created `UI-E2E` data and a dedicated workspace. Preserve
existing profiles, sessions, server configurations and production services.
Record observed results separately from fixture tests or provider/OS-dependent
checks. Fix reproducible defects on `refactor/architech` and retest their flows.

## Handling Plan

1. Inventory current data and UI; create isolated workspace fixtures and a live
   preview. Verify: fixture paths and existing-data baseline recorded.
2. Exercise navigation, authenticated state, language, theme, server management
   and monitoring. Verify: visible states, form errors and console observations.
3. Exercise account/profile creation, configuration, status, model selection,
   generated login commands and installer flows using test-owned profiles.
4. Exercise shell and agent terminals: create, type, multiline/Unicode, direct
   controls, drafts, selection/copy/paste, reconnect, stop and persistence.
5. Exercise images, Markdown/document links, Git review approve/reject and local
   web preview, including fullscreen navigation and refresh.
6. Exercise team creation, members/settings, sessions, leader/worker responses,
   follow-up, configuration, flow, usage, pause/continue and end/resume.
7. Repeat critical flows at mobile dimensions; check overflow and control
   accessibility. Distinguish emulation from a physical-device test.
8. Reproduce and fix failures; add meaningful regression coverage, rebuild,
   reload only the test instance and repeat affected UI flows.
9. Record the feature matrix, evidence, limitations and retained test data in
   `report.md`; run final integration checks and publish authorized fixes.

## Verification Run Set

- `npm test`, `npm run build`, native-required smoke when runtime paths change.
- Interactive in-app webview at `http://localhost:8439/`.
- Desktop and 390 × 844 responsive viewport checks; restore the viewport after
  testing.
- Fresh browser console observations and visible UI results for each group.
- API/runtime checks as supporting integration evidence, explicitly identified
  as API checks rather than browser clicks.
- Verify existing user sessions and profiles survive; delete only approved
  test-owned data or record retained fixtures.

## Results and Report

Completed the browser pass and supporting checks from starting revision `a49ef9a`.
Fixed the misleading Claude error headline with a failing-then-passing regression.
Refactor passed 334 tests; main passed 328, then 80 relevant checks after mobile/SSH
parity alignment. Both production frontend assets match byte for byte. Real Codex
and team follow-up passed; real Claude/Gemini and OS-specific limitations remain
explicitly documented. Detailed evidence, retained data and limits are in
[report.md](report.md).
