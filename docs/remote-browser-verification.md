# Remote browser fixes — 2026-12-19

Antigravity model selection described below was subsequently replaced by the
original-profile policy documented in the user guides: no clone, inherited
model/effort, and one team per original profile.

## Changes

- All folder fields use the authenticated host directory browser. Desktop clients
  no longer open a Finder dialog on the Mac hosting Harbor.
- Image paste and file selection accept supported images with an empty MIME type,
  generic binary MIME, or JPEG aliases, and normalize the uploaded MIME header.
  The server still validates the actual image bytes.
- Real clipboard images are retained when accompanied by a path or URL. Ordinary
  rich text keeps its existing text-paste behavior. Both clipboard items and files
  are supported, including null items with a file fallback.
- Consecutive pastes are processed in order. File dialogs keep their original
  session; ending that session invalidates late file selections and queued work.
- File dialogs reset after selection or cancellation, allowing the same file to be
  selected again. Read failures and unsupported formats leave controls usable.
- Remote HTTP pages use getRandomValues when randomUUID is unavailable, for image
  drafts and durable prompt IDs. Prompt retries retain the same ID.
- Antigravity agent settings discover account-scoped models and thinking levels
  through ACP. Changing a model refreshes its effort choices and ignores stale
  replies. Saving validates the supported combination; existing saved models that
  are no longer advertised do not prevent selecting a current model.

## Verification

141 relevant tests passed with zero failures:

```sh
env -u TLS_CERT_FILE -u TLS_KEY_FILE -u ALLOWED_CLIENT_CIDRS \
  -u PUBLIC_ORIGIN -u LOCAL_PORT node --test --test-concurrency=1 \
  test/image-browser-input.test.js test/image-input.test.js \
  test/images.test.js test/image-lifecycle.test.js test/tablet-controls.test.js \
  test/monitor.test.js test/terminal-composer.test.js test/composer-paste.test.js \
  test/prompt-composer.test.js test/team-agent-settings.test.js \
  test/agent-model-options.test.js test/mixed-teams.test.js test/i18n.test.js
```

The environment overrides apply only to test processes, to isolate them from the
running host's TLS and network configuration. `npm run build` and
`git diff --check` also passed. The build retains its existing chunk-size warning.
Live Antigravity metadata discovery confirmed Neon offers low/medium/high/xhigh,
while Carbon offers low/medium/high, without sending a model prompt.

The broader suite initially recorded 625 passed, 4 failed and 1 skipped across
630 tests. Separate reruns of the affected suites and clean HEAD snapshots showed:

- The team wake/reconnect test fails on clean HEAD and on this working tree.
- The privileged-worker team test fails on clean HEAD and on this working tree.
- The member-addition and missing-run checks passed when the team suite was rerun;
  that rerun and clean HEAD each finished with 42 passed and the same single
  privileged-worker failure. These unrelated areas were left unchanged.

## Applied service and limits

The existing `vn.lab14.terminal-monitor` launch agent was restarted. Local auth,
HTML, and the current built JavaScript asset returned HTTP 200. The service is
listening on its configured remote HTTPS and loopback administration ports.
Connecting to the remote domain/address from this Mac timed out, so that route
has not been verified end to end from Windows.

Clipboard, file chooser and touch differences were exercised through browser API
fixtures. Physical Windows/Linux/macOS/iOS/Android browser coverage was not
available in this session; this is not a claim that every OS/browser was tested.
If a browser exposes no image bytes from a file-manager copy, use Add image.
PNG, JPEG, WebP and GIF remain supported; HEIC/TIFF require conversion. Originals
are limited to 12 MB, optimized uploads to 1 MB, and each request to four attachments.
