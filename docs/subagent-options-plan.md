# Subagent settings

## Problem

The session checkbox enables helpers, but concurrency is fixed at three and users
cannot optionally choose provider-specific helper models and reasoning effort.

## Solution

Reveal concurrency (1–10, default 3), model and effort/thinking controls when enabled.
Empty model/effort means automatic leader/provider selection. Reset restores all
defaults. Persist and apply this policy in creation, full editing and live editing.

## Handling Plan

1. Share validation/defaults between the policy and UI; apply changed concurrency
   only to new dispatches and preserve selections for active helpers.
2. Discover model capabilities from Codex, Claude initialization and ACP metadata.
   Apply ACP thought levels through the advertised configuration option.
3. Add conditional controls with provider-specific choices, reset, loading/error
   states and protection against stale model requests after leader changes.
4. Update APIs, documentation and regression/native/browser checks.

## Verification Run Set

- Policy tests: defaults, invalid values, overrides, reset, changed limits.
- Native fixtures: Claude model/effort metadata and transport; ACP model-dependent
  thought levels and setting application; Codex profile isolation.
- API persistence/live configuration and browser create/edit/running flows.
- Build, whitespace checks, and relevant existing provider/Team tests.

## Results and Report

Implemented in creation, saved configuration and live configuration. Shared
validation enforces max 1–10 and catalog-compatible selections; the scheduler
honors explicit overrides and drains existing work when the maximum is reduced.
Old busy runners report that pause/resume is needed; old idle runners upgrade on
new requests while preserving conversation IDs.

Verification completed:
- 34 policy/native/header/metadata tests passed across focused runs, including
  explicit Claude arguments and model-only Codex fallback to advertised effort.
- All 42 Team API/integration tests passed, including persistence, stale writes,
  invalid provider combinations, reset and busy updates without thread resets.
- All 68 related provider/conversation/access/lifecycle/localization tests passed.
- Browser smoke checks passed for create/edit/live settings, restored overrides,
  Default, changing leader, ACP model-dependent thinking and widths 320/390/768.
- Production build and `git diff --check` passed.

Installed Claude 2.1.286 returned model-specific effort choices through the real
CLI initialization probe with no model prompt. The global Antigravity 1.6.0
profile requires authentication for metadata: ACP behavior was verified with
isolated protocol fixtures, rather than a paid live model request.

Deployment: reloaded only `vn.lab14.terminal-monitor` after verifying its repository
path. Local health, served page and built asset returned HTTP 200; the served
bundle contains the new controls and catalog endpoints. Existing busy Team
runners need pause/resume to load the updated policy implementation.

Follow-up: added native Codex/Claude terminal overrides with per-session storage,
account catalogs and exact-ID restore; unsupported native providers are explicit.
Creation/editing now uses internal tabs with fixed actions and compact subagent
spacing. Full release verification: 601 tests, 600 passed, 1 Windows-only skip;
final tab-related checks and browser validation flows passed separately.
